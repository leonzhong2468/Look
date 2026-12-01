// ============================================================
//  账号识别 / 组织版检测 / 坏号调度 自检
//
//  为什么要有这个自检：旧项目（电商视觉流水线）2026-11-26 暴露过两类真问题，
//  都是「账号层面」的，不修就会一直误判：
//   1) 两个号都从头像 alt 抓到占位名 avatar → 都不是「账号 N」→ 自动识别永不
//      再触发 → 永久重名，用户分不清哪个号是哪个。
//   2) 组织版「豆包工作」工作台没有视频生成入口，任务分过去只会空等 20 分钟，
//      看起来像「假运行」。必须页面加载后就识别出来并让调度跳过。
//  这里把「名字归一化」「组织版判据」「坏号跳过 + 换号」钉成契约。
// ============================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

// pipeline.js 会连带 require 豆包驱动，驱动要 electron 的 clipboard / session。
// 本自检只跑纯逻辑，用一个最小 stub 顶掉（不改任何产品代码）。
const origLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') {
    return { clipboard: { writeText() {}, readText: () => '' }, app: {}, ipcMain: {}, session: {} };
  }
  return origLoad.apply(this, arguments);
};

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const errors = [];
let pass = 0;
const ok = (cond, msg) => { if (!cond) errors.push(msg); else pass++; };

const main = read('main.js');
const ext = read('lib/ext.js');
const pipe = read('lib/pipeline.js');
const drv = read('lib/driver.js');
const ui = read('renderer.js');
const css = read('style.css');
const probe = read('lib/page-agent.js');

// 从源码里抠出一个函数块（按大括号配对；够用于本文件的这些函数）
function sliceBlock(src, startIdx) {
  if (startIdx < 0) return '';
  const i = src.indexOf('{', startIdx);
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (!depth) return src.slice(startIdx, j + 1); }
  }
  return '';
}
function fnSrc(src, name) {
  const a = src.indexOf('async function ' + name);
  const idx = a >= 0 ? a : src.indexOf('function ' + name);
  return idx < 0 ? '' : sliceBlock(src, idx);
}
function methodSrc(src, name) {
  const idx = src.indexOf('async ' + name + '(');
  if (idx >= 0) return sliceBlock(src, idx);
  const idx2 = src.indexOf('  ' + name + '(');
  return idx2 < 0 ? '' : sliceBlock(src, idx2);
}

// ---------- 1. 昵称识别：占位名与「页面上直接显示的昵称」 ----------
const detect = sliceBlock(main, main.indexOf('const DETECT_NAME_SCRIPT'));
ok(!!detect, '找不到 DETECT_NAME_SCRIPT');
ok(/PLACEHOLDER/.test(detect) && /avatar/.test(detect), 'DETECT_NAME_SCRIPT 没有排除 avatar/头像 这类占位名（会导致永久重名）');
ok(/visible-user-name/.test(detect), 'DETECT_NAME_SCRIPT 缺少「直接读页面可见昵称」的策略（只靠头像 alt 永远是 avatar）');
ok(/用户/.test(detect) && /score/.test(detect), '可见昵称策略没优先认「用户+数字」形态');

// ---------- 2. 归一化：只动占位名/重名，真名优先，兜底加序号，中文排序 ----------
['isGenericName', 'detectNicknameOnce', 'normalizeAccountLabels', 'scheduleNormalize']
  .forEach(n => ok(fnSrc(main, n).length > 0, 'main.js 缺少 ' + n));
ok(/账号\\s\*\\d\+\|avatar\|头像/.test(main) || /账号\s*\\d\+/.test(main) || main.includes('avatar|头像'),
  'isGenericName 没覆盖 avatar/头像/账号 N');

const normFn = fnSrc(main, 'normalizeAccountLabels');
ok(normFn.includes('detectNicknameOnce'), '归一化没有去读真实昵称');
ok(normFn.includes("localeCompare") && normFn.includes("'zh-CN'"), '归一化没有按中文名排序（用户要求名字有序）');
ok(normFn.includes('pending'), '归一化没有跳过待登录账号');
ok(normFn.includes("' #'"), '归一化缺少撞名兜底序号');
ok(normFn.includes('saveAccounts'), '归一化没有落盘');

const schedFn = fnSrc(main, 'scheduleNormalize');
ok(/if \(normalizeTimer \|\| normalizing\) return;/.test(schedFn),
  'scheduleNormalize 每次都会重置定时器 → 多视图连续加载会把归一化无限推后（旧项目踩过）');

// 昵称来源只对豆包成立：WorkBuddy 这类工作台没有账号接口，硬读会把侧栏文字写进账号名
ok(/kind !== 'doubao'/.test(fnSrc(main, 'detectNicknameOnce')),
  'detectNicknameOnce 没限定豆包平台，其他工作台会被写进垃圾昵称');
ok(/kind !== 'doubao'/.test(fnSrc(main, 'tryAutoRename')),
  'tryAutoRename 没限定豆包平台，会在 WorkBuddy 上白跑 20 次识别');

// 触发时机（少一个就会出现「名字一直不修」）
[['页面加载', '页面加载完'], ['新账号登录', '登录成功'], ['手动改名', '用户手动改名'],
 ['启动预热', '启动预热'], ['识别昵称撞名', '手动识别撞名']]
  .forEach(([k, label]) => ok(main.includes("scheduleNormalize('" + k + "')"), '缺少「' + label + '」时的归一化触发'));

// ---------- 3. 归一化真跑一遍（vm + stub） ----------
function loadNormFuncs() {
  const ctx = {
    log: () => {}, pushToRenderer: () => {}, rebuildTrayMenu: () => {},
    _accounts: [], _saved: null, _detect: {},
    loadAccounts() { return ctx._accounts.map(a => Object.assign({}, a)); },
    saveAccounts(list) { ctx._saved = list.map(a => Object.assign({}, a)); ctx._accounts = list.map(a => Object.assign({}, a)); },
    detectNicknameOnce: async (id) => ctx._detect[id] || ''
  };
  vm.createContext(ctx);
  vm.runInContext(fnSrc(main, 'isGenericName') + '\n' + fnSrc(main, 'normalizeAccountLabels'), ctx);
  return ctx;
}

async function runNormCase(name, accounts, detectMap, check) {
  const ctx = loadNormFuncs();
  ctx._accounts = accounts;
  ctx._detect = detectMap || {};
  await ctx.normalizeAccountLabels('自检');
  try { check(ctx._saved || ctx._accounts, ctx); }
  catch (e) { errors.push(name + '：' + e.message); }
}

(async () => {
  // ① 两个 avatar：一个读到真名，一个读不到；另有一个读到真名但撞车
  await runNormCase('占位名/真名/撞名', [
    { id: 'a1', label: 'avatar', addedAt: 1 },
    { id: 'a2', label: 'avatar', addedAt: 2 },
    { id: 'a3', label: '我的常用号', addedAt: 3 },
    { id: 'a4', label: '账号 4', addedAt: 4 }
  ], { a1: '阿泽 TK', a4: '阿泽 TK' }, (list) => {
    const by = {}; list.forEach(a => { by[a.id] = a.label; });
    ok(by.a1 === '阿泽 TK', '占位名没被换成真实昵称，实际=' + by.a1);
    ok(by.a2 === 'avatar', '读不到真名的占位号应保留原名（唯一的那个不用加序号），实际=' + by.a2);
    ok(by.a3 === '我的常用号', '用户起的正常名字被改了：' + by.a3);
    ok(by.a4 === '阿泽 TK #2', '真名撞车没有加序号消解，实际=' + by.a4);
    const labels = list.map(a => a.label);
    const expect = labels.slice().sort((x, y) => String(x).localeCompare(String(y), 'zh-CN', { numeric: true }));
    ok(JSON.stringify(labels) === JSON.stringify(expect), '落盘顺序不是按中文名排序：' + labels.join(' / '));
  });

  // ② 全部读不到真名 + 同名：必须有唯一序号，不能两个都叫 avatar
  await runNormCase('纯重名去重', [
    { id: 'b1', label: 'avatar', addedAt: 1 },
    { id: 'b2', label: 'avatar', addedAt: 2 }
  ], {}, (list) => {
    const labels = list.map(a => a.label);
    ok(new Set(labels).size === labels.length, '归一化后仍然重名：' + labels.join(' / '));
    ok(labels.indexOf('avatar #2') >= 0, '重名兜底序号没生效：' + labels.join(' / '));
  });

  // ③ 待登录账号不参与（还没登录就改名没意义，还会打断登录流程）
  await runNormCase('跳过待登录', [
    { id: 'c1', label: 'avatar', pending: true, addedAt: 1 }
  ], { c1: '某某' }, (list) => {
    ok(list[0].label === 'avatar', '待登录账号被改名了：' + list[0].label);
  });

  // ---------- 4. 组织版判据：真跑页面脚本（假 DOM） ----------
  const wsSrcRaw = (main.match(/const WORKSPACE_CHECK_SCRIPT = `([\s\S]*?)`;/) || [])[1] || '';
  ok(!!wsSrcRaw, '找不到 WORKSPACE_CHECK_SCRIPT');
  const wsSrc = wsSrcRaw.replace(/\\\\/g, '\\');   // 还原模板字符串里被转义的反斜杠

  function fakeDoc({ body = '', placeholders = [], buttons = [] }) {
    return {
      body: { innerText: body },
      querySelectorAll(sel) {
        if (String(sel).indexOf('data-placeholder') >= 0) {
          return placeholders.map(p => ({
            getAttribute: (a) => (a === 'data-placeholder' || a === 'placeholder' ? p : null)
          }));
        }
        return buttons.map(b => {
          const item = typeof b === 'string' ? { t: b } : b;
          return {
            innerText: item.t || '',
            getAttribute: (a) => (a === 'aria-label' || a === 'title' ? (item.aria || null) : null)
          };
        });
      }
    };
  }
  function runWs(doc) {
    const ctx = { document: doc, String, Array, RegExp, Object };
    vm.createContext(ctx);
    return vm.runInContext(wsSrc, ctx);
  }

  let r = runWs(fakeDoc({ body: '豆包工作，让 AI 帮你干活 豆包工作 › 新工作任务 工作台 自动任务 云电脑 使用技能', placeholders: ['发消息或创建任务'], buttons: ['视频生成'] }));
  ok(r && r.on === false && r.why === 'personal-skill', '个人版有「视频生成」入口时被误判成组织版（绝不能误杀）');

  r = runWs(fakeDoc({ body: '随便什么', placeholders: ['发消息或按住空格说话'] }));
  ok(r && r.on === false && r.why === 'personal-composer', '个人版输入框「发消息或按住空格说话」没被当成个人版反证');

  r = runWs(fakeDoc({ body: '豆包工作，让 AI 帮你干活\n豆包工作 ›\n新工作任务 工作台 自动任务 云电脑 使用技能', placeholders: ['发消息或创建任务'] }));
  ok(r && r.on === true, '典型组织版工作台没被识别出来');
  ok(Array.isArray(r.sig) && r.sig.length >= 2, '组织版判据没要求两个以上信号（单靠侧栏词会误杀个人版）');

  // 个人版新版侧栏也有「新工作任务/工作台/资料库」：不能只凭侧栏词判组织版
  r = runWs(fakeDoc({ body: '新工作任务 工作台 资料库 我的对话', placeholders: ['发消息或按住空格说话'] }));
  ok(r && r.on === false, '只凭侧栏词就判组织版 —— 会误杀个人版新界面');

  // ---------- 5. 组织版打标接线 ----------
  const checkWs = fnSrc(main, 'checkWorkspaceBadge');
  ok(!!checkWs, 'main.js 缺少 checkWorkspaceBadge');
  ok(checkWs.includes("kind !== 'doubao'"), '组织版检测没限定豆包平台（用户自建平台会被误判）');
  ok(checkWs.includes('workspace') && checkWs.includes("'online'"), '组织版标记没有「拿到个人版反证才解除」的逻辑');
  ok(/setTimeout\(\(\) => checkWorkspaceBadge\(account\.id\), 2600\)/.test(main)
    && /setTimeout\(\(\) => checkWorkspaceBadge\(account\.id\), 6500\)/.test(main),
    '页面加载后没有延迟两档检测组织版（底栏渲染比 DOM 就绪晚）');

  ok(ext.includes('markBadAccount') && ext.includes("['workspace', 'novideo']"),
    'ext.js 缺少 markBadAccount 或没限定 workspace/novideo');
  ok(ext.includes('markBadAccount,') || ext.includes('markBadAccount\n'), 'markBadAccount 没交给 Pipeline（换号续跑调不到）');
  ok(ui.includes('组织版·不出片') && ui.includes('未识别视频生成'), '账号卡片没显示组织版/未识别视频生成的徽标文案');
  ok(css.includes('.acc-badge.workspace'), '样式表缺少 workspace 徽标配色');

  // ---------- 6. 调度：坏号跳过 + 换号续跑 ----------
  const { Pipeline } = require(path.join(root, 'lib', 'pipeline'));
  const baseHost = {
    store: { all: () => [], get: () => null, save() {}, taskDir: () => '.' },
    log() {}, emit() {}, accounts: () => [], markQuota() {}, markBadAccount() {},
    providerOf: (a) => (a && a.p) || { id: 'doubao', kind: 'doubao' },
    setActive() {}, ensureView: async () => null, view: () => null, releaseAccount() {},
    getRotation: () => 0, setRotation() {}, config: {}
  };
  const accOk = { id: 'ok1', label: '正常号', p: { id: 'doubao', kind: 'doubao' } };
  const accWs = { id: 'ws1', label: '组织版号', badge: 'workspace', p: { id: 'doubao', kind: 'doubao' } };
  const accNv = { id: 'nv1', label: '未识别号', badge: 'novideo', p: { id: 'doubao', kind: 'doubao' } };
  const needEcom = { refImages: true, ecom: true, out: 'video', kind: 'ecom' };

  const pl = new Pipeline(baseHost);
  ok(pl.suitable(accWs, needEcom) === false, '组织版账号仍会被分到任务（会白等 20 分钟）');
  ok(pl.suitable(accNv, needEcom) === false, 'novideo 账号仍会被分到任务');
  ok(pl.suitable(accOk, needEcom) === true, '正常账号被误拦');

  const plOnlyWs = new Pipeline(Object.assign({}, baseHost, { accounts: () => [accWs] }));
  ok(plOnlyWs.allocAccount({ id: 't1', params: { mode: 'ecom' } }) === null,
    '只有组织版账号时，任务不该被分配');
  const plMix = new Pipeline(Object.assign({}, baseHost, { accounts: () => [accWs, accOk] }));
  const picked = plMix.allocAccount({ id: 't2', params: { mode: 'ecom' } });
  ok(picked && picked.id === 'ok1', '混合账号时应跳过组织版号，实际=' + (picked && picked.id));

  // 换号续跑：标记坏号 + 重新排队 + forceSwitchAccount
  let marked = null;
  const updates = [];
  const plSwap = new Pipeline(Object.assign({}, baseHost, {
    accounts: () => [accWs, accOk],
    markBadAccount: (id, b) => { marked = [id, b]; }
  }));
  plSwap.update = (t, patch) => updates.push(patch);
  (async () => {
    await plSwap.switchForBadAccount({ id: 't3', params: {} }, Object.assign({}, accWs, { badge: 'online' }), 'workspace', '组织版');
    ok(marked && marked[0] === 'ws1' && marked[1] === 'workspace', '换号时没标记坏号');
    const u = updates[0] || {};
    ok(u.status === 'queued' && u.forceSwitchAccount === true, '换号后任务没有重新排队 / 没强制换号');
    ok(Number(u.badAccountRetry) === 1, '换号次数没累加（会无限换号）');

    // 没有别的可用号 → 明确失败并告诉用户怎么处理，而不是静默排队
    const plDead = new Pipeline(Object.assign({}, baseHost, {
      accounts: () => [accWs], markBadAccount: () => {}
    }));
    plDead.update = () => {};
    let threw = '';
    try {
      await plDead.switchForBadAccount({ id: 't4', params: {} }, accWs, 'workspace', '组织版');
    } catch (e) { threw = e.message; }
    ok(/切回个人空间/.test(threw), '全号不可用时没告诉用户「切回个人空间」，实际=' + threw);

    // 全是坏号时任务卡片要说清原因（不能只说「等待空闲账号」）
    const hints = [];
    const plHint = new Pipeline(Object.assign({}, baseHost, {
      accounts: () => [accWs]
    }));
    plHint.update = (t, patch) => hints.push(patch.stepText || '');
    plHint.hintNoAccount({ id: 't5' }, needEcom);
    ok(/组织版/.test(hints[0] || ''), '全号组织版时任务卡文案没说清原因：' + hints[0]);

    // ---------- 7. 驱动与视频触发语 ----------
    ['workspaceInfo', 'leaveWorkspace', 'forceNewChat', 'confirmVideoParams']
      .forEach(n => ok(methodSrc(drv, n).length > 0, 'driver.js 缺少 ' + n));

    const fnc = methodSrc(drv, 'forceNewChat');
    ok(fnc.includes("err.workspace = true"), 'forceNewChat 没把组织版拦截抛成 e.workspace（上层无法换号）');
    ok(fnc.includes('msgList'), 'forceNewChat 没用 msgList 验证上下文真的干净');
    ok(fnc.includes('waitUntil'), 'forceNewChat 导航没指定 waitUntil，网络抖动会误判失败');

    const cvp = methodSrc(drv, 'confirmVideoParams');
    ok(cvp.includes('确认，直接开始生成，不要再问我。'), '确认语又被写成带新要求的长句（会反复弹参数确认卡）');
    ok(cvp.includes('markAnswered'), '回文字确认后没有用豆包原话去重');
    ok(drv.includes('videoRefusal'), 'waitResult 没识别「当前界面不能生成视频」的拒绝文本，会空等 20 分钟');

    const gen = methodSrc(pipe, 'generateVideo');
    const bvr = methodSrc(pipe, 'buildVideoRequest');
    ok(gen.includes('forceNewChat'), '视频步骤还在用 openNewChat（豆包会恢复旧对话，上下文被污染）');
    // 首条请求正文在 buildVideoRequest 里（第 38 条定论），generateVideo 必须真的调用它
    ok(gen.includes('buildVideoRequest') && bvr.includes('请生成一个') && bvr.includes('带货 ai 视频'),
      '视频首条不是短自然语言请求');
    ok(!gen.includes('立刻开始生成视频') && !/const request = '【/.test(gen), '视频首条还带着元指令块（会被当成写方案）');
    ok(!gen.includes('promptByDoubao'), '视频步骤里还在让豆包代写提示词（会重新污染干净对话）');
    ok(gen.includes('分镜脚本_'), '完整分镜脚本没有写盘存档（直接丢掉等于白生成）');
    ok(gen.includes('confirmVideoParams'), '视频步骤没主动处理参数确认卡');
    ok(!/8 段按比例铺满/.test(pipe), '确认语里还带着「8 段铺满」这类新要求');
    ok(/retryVideoShortTrigger/.test(pipe), '缺少「短指令重试」兜底');
    ok(pipe.includes('e.noVideo = true'), '豆包拒绝出片时没抛 e.noVideo（上层无法标记坏号换号）');

    if (errors.length) {
      console.error('账号识别 / 组织版 / 坏号调度自检失败:');
      errors.forEach(e => console.error('  - ' + e));
      process.exit(1);
    }
    console.log('账号识别 / 组织版 / 坏号调度自检通过（' + pass + ' 项）：占位名与重名归一化（真名优先 + 中文排序）、组织版不误杀个人版、坏号跳过与换号续跑、视频真·新对话 + 短请求 + 短确认语');
    process.exit(0);
  })();
})().catch((e) => {
  console.error('自检异常: ' + (e && e.stack || e));
  process.exit(1);
});
