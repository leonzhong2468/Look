// 额度核对回归（11-28 第 44 条）
// 真机现场：13 号页面明晃晃挂着「今日视频生成免费额度已用完。开通订阅畅享更多额度。」，
// 侧栏却显示「在线」，调度继续往这个号派任务 → 白等到 20 分钟超时。
// 根因：旧判据只看「最后一条消息」，而这条横幅是**对话里的系统提示块**，
//       既不是 message_text_content，也不一定是最后一条消息；而且只有跑任务时才会看一眼。
// 本回归覆盖：① 探针 quotaBanner 的判据（视口内 / 不在侧栏 / 文案命中）
//            ② 探针 quotaExhausted 会回落到横幅
//            ③ 主进程巡检 / 手动核对 / 任务开始前预检 三条链路都接上了
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const AGENT_SRC = fs.readFileSync(path.join(ROOT, 'lib/page-agent.js'), 'utf-8');
const MAIN_SRC = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf-8');
const EXT_SRC = fs.readFileSync(path.join(ROOT, 'lib/ext.js'), 'utf-8');
const PIPE_SRC = fs.readFileSync(path.join(ROOT, 'lib/pipeline.js'), 'utf-8');
const DRV_SRC = fs.readFileSync(path.join(ROOT, 'lib/driver.js'), 'utf-8');
const PRELOAD_SRC = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf-8');
const RENDER_SRC = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf-8');
const HTML_SRC = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf-8');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}

// ---------- 假 DOM：支持 createTreeWalker + 输入框坐标 ----------
function makeDB({ texts = [], composerRect = null, bodyText = '', messages = [], innerWidth = 1400 } = {}) {
  const mkEl = (rect, txt, cls) => ({
    tagName: 'DIV',
    className: cls || 'notice',
    innerText: txt || '',
    getAttribute: () => null,
    querySelectorAll: () => [],
    contains: () => false,
    getBoundingClientRect: () => rect || { x: 0, y: 0, width: 0, height: 0, top: 0, bottom: 0, left: 0, right: 0 }
  });
  // 文本节点 → 父元素（供 TreeWalker 走）
  const nodes = texts.map(t => {
    const el = mkEl(t.rect, t.s, t.cls);
    return { nodeValue: t.s, parentElement: el };
  });
  const composerEl = composerRect ? mkEl(composerRect, '') : null;
  const sandbox = {
    console,
    innerWidth,
    innerHeight: 900,
    location: { href: 'https://www.doubao.com/chat/' },
    NodeFilter: { SHOW_TEXT: 4 },
    getComputedStyle: () => ({ visibility: 'visible', display: 'block', opacity: '1', pointerEvents: 'auto' }),
    getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
    document: {
      body: { innerText: bodyText, querySelectorAll: () => [] },
      title: '豆包',
      activeElement: null,
      createTreeWalker: () => {
        let i = -1;
        return { nextNode: () => (++i < nodes.length ? nodes[i] : null) };
      },
      querySelectorAll: (sel) => {
        if (sel === '[data-placeholder],[placeholder]') return composerEl ? [composerEl] : [];
        // editors() 只认 contenteditable / textarea（composer() 靠它算输入框左边界）
        if (/contenteditable|textarea/.test(sel)) return composerEl ? [composerEl] : [];
        if (sel === '[data-testid="message_text_content"]')
          return messages.map(t => mkEl({ x: 500, y: 300, width: 400, height: 40, top: 280, bottom: 320, left: 300, right: 700 }, t));
        if (sel === 'div,span,p,section') return texts.map(t => mkEl(t.rect, t.s));
        return [];
      },
      querySelector: () => null,
      createRange: () => ({ selectNodeContents() {}, collapse() {} })
    }
  };
  sandbox.window = sandbox;
  vm.runInNewContext(AGENT_SRC, sandbox, { timeout: 2000 });
  return sandbox.window.__DB;
}

const IN_VIEW = { x: 390, y: 388, width: 420, height: 26, top: 388, bottom: 414, left: 390, right: 810 };
const COMPOSER = { x: 340, y: 790, width: 520, height: 60, top: 790, bottom: 850, left: 340, right: 860 };
const BANNER = '今日视频生成免费额度已用完。开通订阅畅享更多额度。';
const SIDEBAR = { x: 20, y: 388, width: 200, height: 26, top: 388, bottom: 414, left: 20, right: 220 };

console.log('1) 探针 quotaBanner：横幅在对话区、在视口里才算');
{
  const db = makeDB({ texts: [{ s: BANNER, rect: IN_VIEW }], composerRect: COMPOSER });
  const r = db.quotaBanner();
  ok('聊天区的额度横幅被识别', r.hit === true, JSON.stringify(r));
  ok('带回原文，便于日志/核对照原话', /额度已用完/.test(r.sample || ''), r.sample);

  const db2 = makeDB({
    texts: [{ s: BANNER, rect: SIDEBAR }],
    composerRect: COMPOSER
  });
  ok('侧栏/历史列表里的同名文字不算（横坐标在输入框左边界的左侧）', db2.quotaBanner().hit === false);

  const db3 = makeDB({
    texts: [{ s: BANNER, rect: { x: 390, y: 1388, width: 420, height: 26, top: 1388, bottom: 1414, left: 390, right: 810 } }],
    composerRect: COMPOSER
  });
  ok('滚出视口的旧提示不算（避免把昨天的对话当今天没额度）', db3.quotaBanner().hit === false);

  const db4 = makeDB({ texts: [{ s: '帮我生成一个 15 秒的短视频', rect: IN_VIEW }], composerRect: COMPOSER });
  ok('普通聊天文字不会误判成额度提示', db4.quotaBanner().hit === false);

  const db5 = makeDB({ texts: [{ s: '今日视频生成额度不足，请明天再试', rect: IN_VIEW }], composerRect: COMPOSER });
  ok('「额度不足」这类变体也能认', db5.quotaBanner().hit === true);

  // 后台视图（被摘下去执行任务 / 预热）没有布局：getBoundingClientRect 全是 0，
  // 以前严格按坐标判会「永远看不到横幅」，13 号就是这么漏掉的。
  const bg = makeDB({ texts: [{ s: BANNER, rect: { x: 0, y: 0, width: 0, height: 0, top: 0, bottom: 0, left: 0, right: 0 } }] });
  ok('后台无布局的视图也能认出横幅（不能因为量不到坐标就漏）', bg.quotaBanner().hit === true, JSON.stringify(bg.quotaBanner()));
  ok('返回 laidOut 标记，便于日志区分判据', bg.quotaBanner().laidOut === false);

  const sideBg = makeDB({ texts: [{ s: BANNER, rect: IN_VIEW, cls: 'conversation-list' }] });
  ok('侧栏容器里的同名文字，即使没布局也不算', sideBg.quotaBanner().hit === false);
}

console.log('2) quotaExhausted 要能回落到横幅（横幅不是最后一条消息）');
{
  const db = makeDB({
    texts: [{ s: BANNER, rect: IN_VIEW }],
    composerRect: COMPOSER,
    messages: ['请生成一个 15 秒 9:16 竖屏的「压蒜器」带货 ai 视频，画面参考我上传的图。']
  });
  ok('最后一条是我们的请求、横幅在页面上 → 仍判「额度用完」', db.quotaExhausted() === true);
  const db2 = makeDB({ texts: [], composerRect: COMPOSER, messages: ['好的，正在为你生成…'] });
  ok('没有横幅也没有额度文案 → 不误判', db2.quotaExhausted() === false);
}

console.log('3) 静态检查：巡检 / 手动核对 / 任务预检三条链路都接上了');
{
  ok('探针版本到 v23', /v: 23,/.test(AGENT_SRC));
  ok('注入守卫同步到 >= 23', /window\.__DB\.v >= 23/.test(AGENT_SRC));
  ok('driver 有 quotaBanner 包装（走探针 quotaBanner）',
    /async quotaBanner\(\)/.test(DRV_SRC) && /__DB\.quotaBanner/.test(DRV_SRC));

  ok('ext 有自动巡检 auditQuota', /async function auditQuota\(/.test(EXT_SRC));
  ok('ext 有解除标记 clearQuota（手动核对才解封）', /function clearQuota\(/.test(EXT_SRC));
  // ===== 口径变更（第 69 条，2026-12-04）：默认「启动核对 + 每 5 分钟全量巡检」已删除 =====
  // 旧断言要求这两段定时器存在；新口径改为「任务页被动采集为主 + 手动全量 + 单号定向」。
  // 这不是放宽：下面用「不存在自动巡检」+「两个新入口都在」+「解封仍只有两条可控路径」
  // 三条反向/正向断言替代，覆盖强度高于原来的两条存在性断言。
  ok('默认不再自动全量巡检（第 69 条：以被动采集为主）',
    !/reason: '启动核对'/.test(EXT_SRC) && !/5 \* 60 \* 1000/.test(EXT_SRC));
  ok('保留手动全量核对，且只读已存在的页面（不新建/不跳转）',
    /reason: '手动核对'/.test(EXT_SRC) && /filter\(id => viewPool\.has\(id\)\)/.test(EXT_SRC));
  ok('核对只增不清：代码里已经没有 clearStale 开关', !/clearStale/.test(EXT_SRC));
  ok('解封只有两条路：人工右键（manual）/ 到达重置点（auto-expire）',
    /accounts:setQuota/.test(EXT_SRC)
    && /clearQuota\(id, '手动解除标记', \{ source: 'manual' \}\)/.test(EXT_SRC)
    && /clearQuota\(a\.id,[\s\S]{0,80}source: 'auto-expire'/.test(EXT_SRC));
  ok('巡检/核对里绝不解封（auditQuota 体内没有 clearQuota 调用）', (() => {
    const i = EXT_SRC.indexOf('async function auditQuota');
    const j = EXT_SRC.indexOf('第 69 条：启动后 / 每 5 分钟', i);
    const body = EXT_SRC.slice(i, j > i ? j : i + 4000);
    return !/clearQuota\(/.test(body);
  })());
  // ===== Look 独有逻辑：合并时必须保留，单独上断言 =====
  ok('Look 独有：自建平台（WorkBuddy / 通用网页）不参与额度巡检',
    /isDoubaoAccount\(acc\)/.test(EXT_SRC));
  ok('Look 独有：保留旧「定时核对」理由下的 60s 节流判据',
    /reason === '定时核对'[\s\S]{0,120}60000/.test(EXT_SRC));
  ok('ext 暴露被动采集三接口（recordReading / checkQuotaOne / quotaStatusOf）',
    /recordReading: recordQuotaReading/.test(EXT_SRC)
    && /checkQuotaOne,/.test(EXT_SRC)
    && /quotaStatusOf,/.test(EXT_SRC));
  ok('driver 有 quotaMeter 包装（探针 v23 顺手读数）',
    /async quotaMeter\(\)/.test(DRV_SRC) && /__DB\.quotaMeter/.test(DRV_SRC));
  ok('单号定向核对受 30 分钟节流（QSTATUS.directedAllowed）',
    /QSTATUS\.directedAllowed/.test(EXT_SRC));
  ok('preload 暴露 setQuota', /setQuota: \(id, quota\) => ipcRenderer\.invoke\('accounts:setQuota'/.test(PRELOAD_SRC));
  // Look 是自绘账号行（.acc-sub），右键同样能人工标记/解除
  ok('侧栏徽标右键可人工标记/解除', /addEventListener\('contextmenu'/.test(RENDER_SRC) && /setQuota\(a\.id/.test(RENDER_SRC));
  ok('手动核对走的也是只读巡检（reason 手动核对，不解封）',
    /accounts:checkQuota/.test(EXT_SRC) && /auditQuota\(\{ reason: '手动核对' \}\)/.test(EXT_SRC));
  ok('页面没横幅时只记账 quiet，不改状态',
    /没提示 ≠ 有额度，绝不能解封/.test(EXT_SRC) && /out\.quiet\+\+/.test(EXT_SRC));
  ok('页面加载完顺手核一次（号闲着也能发现）',
    /ext\.auditQuota\(\{ ids: \[account\.id\], reason: '页面加载' \}\)/.test(MAIN_SRC));

  ok('任务开始前额度预检（forceNewChat 之后、上传参考图之前）',
    PIPE_SRC.indexOf('const qb = await drv.quotaBanner()') > 0
    && PIPE_SRC.indexOf('const qb = await drv.quotaBanner()') < PIPE_SRC.indexOf('const up = await drv.uploadFiles(refList);'));
  ok('预检命中就直接换号（switchForQuota）',
    /qb && qb\.hit[\s\S]{0,220}switchForQuota\(t, acc\)/.test(PIPE_SRC));
  ok('waitResult 的额度判据仍走探针 quotaExhausted', /__DB\.quotaExhausted\(\)/.test(DRV_SRC));

  ok('preload 暴露 checkQuota', /checkQuota: \(\) => ipcRenderer\.invoke\('accounts:checkQuota'\)/.test(PRELOAD_SRC));
  ok('界面有「额度核对」按钮', /id="btnQuota"/.test(HTML_SRC) || /btnQuota\.id = 'btnQuota'/.test(RENDER_SRC));
  ok('按钮会刷新侧栏并如实报结果（没提示 ≠ 有额度）',
    /btnQuota\.addEventListener\('click'/.test(RENDER_SRC) && /checkQuota\(\)/.test(RENDER_SRC)
    && /refreshAccounts\(\)/.test(RENDER_SRC) && /没提示不代表有额度/.test(RENDER_SRC));
}

console.log('4) 额度判据的一致性：ext / pipeline / probe 用的是同一套文案');
{
  const pats = ['额度已用完', '免费额度已用完', '开通订阅畅享'];
  pats.forEach(p => {
    ok(`「${p}」在探针里命中`, AGENT_SRC.includes(p));
  });
  ok('pipeline 的 switchForQuota 仍会写 quotaDate（markQuota）', /markQuota\(acc\.id/.test(PIPE_SRC));
  ok('accounts:list 仍按 quotaDate===today 显示「今日额度用完」',
    /quotaDate === today \? 'quota'/.test(MAIN_SRC));
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
