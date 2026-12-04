// 回归：「豆包工作」组织版 + 豆包「当前界面不能生成视频」拒绝文本
// 运行：node _t/test-workspace.js
//
// 覆盖的真实事故（2026-11-26 17:13 / 17:16 / 17:22 用户截图）：
//   - 组织版账号（豆包工作/让 AI 帮你干活/发消息或创建任务/云电脑）没有视频生成入口，
//     但 URL 仍是 /chat/ 且有一个输入框 → 旧代码会把工作台输入框当成可用 composer 一路提交再空等 20 分钟。
//   - 个人版账号（底栏有「视频生成」、输入框「发消息或按住空格说话」）侧栏同样有
//     「新工作任务/工作台/资料库」，绝不能被误判成组织版 —— 用户实测「从新对话里可以让它生成」。
//   - 豆包回「我当前这个对话界面不能直接触发视频生成并输出成片」「很抱歉，我目前没办法直接生成
//     并输出视频成片」时，旧代码把它当普通文字，配合每 45s 自动确认不断刷新 lastChange，
//     idleAbort 永不触发 → 空等到 20 分钟超时。
//   - 探针注入守卫写死 v===11（实际 v=14）→ 每次 js() 都重建 DB，清空 said/answered 去重状态。
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}

// ---------- 1. 探针脚本：在假 DOM 里执行 page-agent.js，拿到 window.__DB ----------
const AGENT_SRC = fs.readFileSync(path.join(__dirname, '../lib/page-agent.js'), 'utf-8');
const MAIN_SRC = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf-8');

function fakeEl(o = {}) {
  const attrs = o.attrs || {};
  return {
    tagName: o.tagName || 'DIV',
    className: o.className || '',
    innerText: o.text || '',
    childNodes: o.nodes || [],
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    getBoundingClientRect: () => o.rect || { x: 10, y: 10, width: 120, height: 30, top: 10, bottom: 40, left: 10, right: 130 },
    querySelectorAll: (sel) => (o.children ? o.children(sel) : []),
    contains: () => false,
    disabled: false
  };
}

function makeDB(opts = {}) {
  const sandbox = {
    console,
    innerHeight: 800,
    location: { href: 'https://www.doubao.com/chat/' },
    getComputedStyle: () => ({ visibility: 'visible', display: 'block', opacity: '1', pointerEvents: 'auto' }),
    getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
    document: {
      body: {
        innerText: opts.text || '',
        // videoConfirmCard() 的整页兜底会遍历 body 下的按钮
        querySelectorAll: () => (opts.bodyButtons || []).map(b => fakeEl({
          text: b.text,
          tagName: 'BUTTON',
          attrs: b.attrs || {},
          rect: b.rect || { x: 400, y: 500, width: 90, height: 30, top: 500, bottom: 530, left: 400, right: 490 }
        }))
      },
      title: opts.title || '豆包',
      activeElement: null,
      querySelectorAll: (sel) => {
        if (sel === '[data-placeholder],[placeholder]')
          return (opts.placeholders || []).map(p => fakeEl({ attrs: { 'data-placeholder': p, placeholder: p } }));
        if (sel === 'button,[role=button],span,div')
          return (opts.skillEls || []).map(t => fakeEl({ text: t, attrs: { 'aria-label': t } }));
        if (sel === '[data-testid=receive_message]')
          return (opts.cards || []).map(c => fakeEl({
            text: c.text,
            children: (s) => /button|role=button|span\[class|div\[class|^a$/.test(s) ? (c.buttons || []).map(b => fakeEl({ text: b, tagName: 'BUTTON', rect: { x: 10, y: 10, width: 80, height: 28, top: 10, bottom: 38, left: 10, right: 90 } })) : []
          }));
        if (sel === '[data-testid="message_text_content"]')
          return (opts.messages || []).map(t => fakeEl({ text: t }));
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

// 从 main.js 抠出 WORKSPACE_CHECK_SCRIPT 的运行时字符串，验证与探针判据一致
function workspaceCheck(opts) {
  const m = MAIN_SRC.match(/const WORKSPACE_CHECK_SCRIPT = `([\s\S]*?)`;/);
  if (!m) throw new Error('main.js 里找不到 WORKSPACE_CHECK_SCRIPT');
  const script = new Function('return `' + m[1] + '`')();
  const sandbox = {
    innerHeight: 800,
    location: { href: 'https://www.doubao.com/chat/' },
    getComputedStyle: () => ({ visibility: 'visible', display: 'block', opacity: '1' }),
    document: {
      body: { innerText: opts.text || '' },
      querySelectorAll: (sel) => {
        if (sel === '[data-placeholder],[placeholder]')
          return (opts.placeholders || []).map(p => fakeEl({ attrs: { 'data-placeholder': p, placeholder: p } }));
        if (sel === 'button,[role=button],span,div,a')
          return (opts.skillEls || []).map(t => fakeEl({ text: t, attrs: { 'aria-label': t, title: t } }));
        return [];
      }
    }
  };
  sandbox.window = sandbox;
  return vm.runInNewContext(script, sandbox, { timeout: 2000 });
}

const ORG = {
  text: '豆包工作 ›  新工作任务 工作台 定时任务 插件·技能 资料库 更多  项目 创建新项目  '
      + '豆包工作，让 AI 帮你干活  为你推荐 创意设计 创意视频 Word 云文档  '
      + '使用技能 @添加资料  云电脑 项目 技能 插件',
  placeholders: ['发消息或创建任务… / 使用技能 @添加资料']
};
const PERSONAL = {
  text: '豆包 ›  新工作任务 新对话 工作台 定时任务 插件·技能 资料库 更多  置顶 主对话  '
      + '视频生成参数确认 模型：Seedance 2.0 Mini 时长：15 秒 比例：9:16 竖屏  '
      + '我将为你生成一条可爱小猫短视频，请先确认以下参数  确认后我再开始生成视频  '
      + '对话 项目 PPT 生成 图像生成 帮我写作 视频生成 更多技能 快速',
  placeholders: ['发消息或按住空格说话…'],
  skillEls: ['视频生成', '图像生成', 'PPT 生成']
};

(async () => {
  console.log('1) 探针版本与注入守卫');
  {
    const db = makeDB();
    ok('探针版本已升级到 v23（aiLen / sendFailed / quotaBanner / lastMineHasImage(needle) / chatImages / composerThumbSrcs / copyrightBlock 扩审核拒单 / imageDetour 出图跑偏）', db.v === 23, 'v=' + db.v);
    ok('注入守改用 >= 23（不再每次重建 DB、清空 said/answered）',
      /window\.__DB\.v >= 23/.test(AGENT_SRC));
    db.markSaid('确认，直接开始生成');
    db.markAnswered('确认后我再开始生成视频');
    // 再跑一次源码 = 模拟下一次 js() 的 inject()；已有 v16 应直接 return，状态保留
    vm.runInNewContext(AGENT_SRC, (() => { const s = { window: { __DB: db }, document: { body: { innerText: '' }, querySelectorAll: () => [] }, console }; s.window = s; return s; })(), { timeout: 500 });
    ok('重复注入后 said 未被清空', (db.said || []).length === 1, JSON.stringify(db.said));
    ok('重复注入后 answered 未被清空', !!(db.answered && db.answered.t));
  }

  console.log('1b) videoConfirmCard / videoOffTrack：点得到确认按钮、认得出「商品咨询」跑偏');
  {
    const CARD = '视频生成参数确认 请确认以下参数，确认后我再开始生成';
    const a = makeDB({ text: '视频生成参数确认 模型 时长 比例', cards: [{ text: CARD, buttons: ['确认生成'] }] }).videoConfirmCard();
    ok('卡片内的「确认生成」按钮能定位到', !!a && a.label === '确认生成', JSON.stringify(a));

    const b = makeDB({
      text: '视频生成参数确认 模型 时长 比例',
      cards: [{ text: CARD, buttons: [] }],
      bodyButtons: [{ text: '确认生成' }]
    }).videoConfirmCard();
    ok('按钮挂在卡片外节点时，整页兜底能定位到', !!b && b.label === '确认生成', JSON.stringify(b));

    const c = makeDB({ text: '随便聊聊这个产品怎么用', bodyButtons: [{ text: '确认生成' }] }).videoConfirmCard();
    ok('页面没有参数确认卡时返回 null（不误点）', c === null, JSON.stringify(c));

    const d = makeDB({
      text: '视频生成参数确认',
      cards: [],
      bodyButtons: [{ text: '确认生成', rect: { x: 10, y: 5, width: 80, height: 28, top: 5, bottom: 33, left: 10, right: 90 } }]
    }).videoConfirmCard();
    ok('顶栏/侧栏里的同名按钮不会被误点', d === null, JSON.stringify(d));

    // 豆包把视频请求当商品咨询来答（11-27 奶蛙勺子 / 衣架真机原文）
    const o1 = makeDB({
      text: '材质：大多是陶瓷款 用途：吃饭、挖酸奶',
      messages: ['材质：大多是陶瓷款，也有塑料版本 用途：吃饭、挖酸奶、甜品勺，很适合当搞怪小礼物送给朋友 要不要我帮你找这个勺子的购买关键词？']
    }).videoOffTrack();
    ok('videoOffTrack 命中「要不要我帮你找购买关键词」', !!o1, JSON.stringify(o1));

    const o2 = makeDB({
      text: '同款高匹配电商推荐',
      messages: ['同款高匹配电商推荐 1. 常硕日用品专卖店 金钩金闪粉款（5 支装）销量 9142']
    }).videoOffTrack();
    ok('videoOffTrack 命中「同款高匹配电商推荐」', !!o2, JSON.stringify(o2));

    const o3 = makeDB({ text: '视频生成参数确认 模型 时长 比例', messages: ['请确认以下参数，确认后我再开始生成'] }).videoOffTrack();
    ok('参数卡场景不误判跑偏', o3 === null, JSON.stringify(o3));

    const o4 = makeDB({ text: '已开始生成，预计等待 3 分钟', messages: ['已开始生成，预计等待 3 分钟'] }).videoOffTrack();
    ok('「已开始生成 / 预计等待」不误判跑偏', o4 === null, JSON.stringify(o4));
  }

  console.log('2) workspace()：组织版必须命中，个人版绝不误杀');
  {
    const org = makeDB(ORG).workspace();
    ok('组织版（豆包工作 + 创建任务输入框 + 云电脑）判定命中', !!org, JSON.stringify(org));
    ok('组织版命中至少 2 个强信号', !!org && org.sig.length >= 2, org && org.sig.join('/'));

    const personal = makeDB(PERSONAL).workspace();
    ok('个人版（底栏有「视频生成」）判定为 null', personal === null, JSON.stringify(personal));

    const personalByComposer = makeDB({
      text: '豆包 › 新对话 工作台 资料库 生成一条短视频',
      placeholders: ['发消息或按住空格说话…']
    }).workspace();
    ok('个人版（输入框「发消息或按住空格说话」）判定为 null', personalByComposer === null);

    const sidebarOnly = makeDB({
      text: '新工作任务 工作台 定时任务 资料库 创建新项目',
      placeholders: ['随便聊点什么']
    }).workspace();
    ok('只有侧栏词（无品牌/无创建任务输入框）不判组织版', sidebarOnly === null, JSON.stringify(sidebarOnly));

    // 用户 17:22 截图的真实个人版：有「视频生成」入口但同时带工作台侧栏
    const real = makeDB({
      text: PERSONAL.text,
      placeholders: PERSONAL.placeholders,
      skillEls: ['视频生成']
    }).workspace();
    ok('用户实测那个账号（用户783961）判定为个人版', real === null);
  }

  console.log('3) main.js 的 WORKSPACE_CHECK_SCRIPT 判据与探针一致');
  {
    const org = workspaceCheck(ORG);
    ok('组织版：主进程检测 on=true', !!(org && org.on), JSON.stringify(org));
    const personal = workspaceCheck(PERSONAL);
    ok('个人版：主进程检测 on=false（明确反证）', !!(personal && !personal.on && personal.why), JSON.stringify(personal));
    const bare = workspaceCheck({ text: '新工作任务 工作台 资料库', placeholders: ['随便聊'] });
    ok('只有侧栏词：主进程也不误报', !!(bare && !bare.on), JSON.stringify(bare));
  }

  console.log('4) videoRefusal()：豆包明确拒绝文本必须命中，正常提示词不命中');
  {
    const r1 = makeDB({ text: '', messages: ['我当前这个对话界面不能直接触发视频生成并输出成片，视频生成需要在豆包的视频生成功能入口里提交任务。'] }).videoRefusal();
    ok('截图1 拒绝语「不能直接触发视频生成并输出成片」命中', !!r1, JSON.stringify(r1));
    const r2 = makeDB({ text: '', messages: ['很抱歉，我目前没办法直接生成并输出视频成片，也不能直接调用视频生成能力完成这条 15 秒竖屏 ASMR 洗碗带货视频。'] }).videoRefusal();
    ok('截图2 拒绝语「没办法直接生成并输出视频成片」命中', !!r2, JSON.stringify(r2));
    const normal = makeDB({ text: '', messages: ['我将为你生成一条可爱小猫短视频，请先确认以下参数：模型 Seedance 2.0 Mini 时长 15 秒。'] }).videoRefusal();
    ok('正常「参数确认」回复不误判为拒绝', normal === null, JSON.stringify(normal));
    const prompt = makeDB({ text: '', messages: ['【直接执行】立刻开始生成视频：不要输出分镜表格，直接调用视频生成能力并输出成片。'] }).videoRefusal();
    ok('我们自己的提示词不误判为拒绝', prompt === null, JSON.stringify(prompt));
  }

  console.log('5) needsConfirm / confirmButton：拒绝文本不再被当追问、参数确认卡能点按钮');
  {
    const dbRefuse = makeDB({ text: '', messages: ['请确认以下参数，确认后我再开始生成视频。我当前这个对话界面不能直接触发视频生成并输出成片。'] });
    ok('拒绝文本出现时 needsConfirm=false（不再无限自动回文字）', dbRefuse.needsConfirm() === false);

    const dbCard = makeDB({
      text: '', messages: [],
      cards: [{ text: '视频生成参数确认 模型：Seedance 2.0 Mini 时长：15 秒 比例：9:16 竖屏 确认后我再开始生成视频。', buttons: ['确认生成'] }]
    });
    const btn = dbCard.confirmButton();
    ok('「视频生成参数确认」卡能定位到「确认生成」按钮', !!(btn && btn.x > 0 && btn.y > 0), JSON.stringify(btn));
  }

  console.log('6) 驱动层：openNewChat 组织版拦截 + waitResult 拒绝文本秒退');
  {
    const origLoad = Module._load;
    Module._load = function (req) {
      if (req === 'electron') return { clipboard: { readText: () => '', writeText: () => {} } };
      return origLoad.apply(this, arguments);
    };
    const { Driver } = require('../lib/driver.js');
    Module._load = origLoad;
    const sleep = ms => new Promise(r => setTimeout(r, ms));

    function makeView(opts = {}) {
      const calls = { load: [], log: [] };
      const wc = {
        isDestroyed: () => false,
        loadURL: async (url, o) => { calls.load.push({ url, o }); },
        sendInputEvent: () => {},
        executeJavaScript: async (code) => {
          const s = String(code);
          if (/__DB\.workspace\(\)/.test(s)) return opts.workspace ? { kind: 'workspace', sig: ['slogan', 'composer'] } : null;
          if (/__DB\.(personalSwitch|workspaceSwitch)\(\)/.test(s)) return null;
          if (/composer\(\)/.test(s)) return { x: 1, y: 2 };
          if (/popupClose/.test(s)) return null;
          if (/location\.pathname/.test(s)) return '/chat/';
          if (/videoRefusal\(\)/.test(s)) return opts.refusal ? { pattern: '/不能直接触发视频生成/', excerpt: '我当前这个对话界面不能直接触发视频生成并输出成片' } : null;
          if (/modelPrompt\(\)/.test(s)) return null;
          if (/__DB\.probe\(\)/.test(s)) return { images: [], videos: [], covers: [], busy: [], download: null };
          if (/needsConfirm\(\)/.test(s)) return false;
          if (/quotaExhausted|lastIsMine/.test(s)) return { q: false, mine: false };
          if (/textLen\(\)/.test(s)) return 0;
          if (/verifyBlock\(\)/.test(s)) return { on: false };
          return null;
        }
      };
      return { view: { webContents: wc }, calls };
    }

    {
      const { view, calls } = makeView({ workspace: false });
      const drv = new Driver(view, { log: m => calls.log.push(m) });
      const ret = await drv.openNewChat('https://www.doubao.com/chat/');
      ok('个人版 openNewChat 正常返回 true', ret === true);
    }
    {
      const { view, calls } = makeView({ workspace: true });
      const drv = new Driver(view, { log: m => calls.log.push(m) });
      let err = null;
      try { await drv.openNewChat('https://www.doubao.com/chat/'); } catch (e) { err = e; }
      ok('组织版 openNewChat 抛 workspace=true 错误', !!(err && err.workspace), err && err.message);
      ok('组织版会先尝试切回个人空间（日志有记录）', calls.log.some(m => /尝试切回个人空间/.test(m)));
      ok('组织版不会误报「输入框已出现」成功', calls.log.every(m => !/已进入/.test(m)));
    }
    {
      const { view, calls } = makeView({ refusal: true });
      const drv = new Driver(view, { log: m => calls.log.push(m) });
      const t0 = Date.now();
      const res = await drv.waitResult('video', { timeout: 60000, idleAbortMs: 90000, confirmReply: '确认，直接生成。' });
      const ms = Date.now() - t0;
      ok('拒绝文本 → waitResult 返回 noVideo=true', !!(res && res.noVideo), JSON.stringify(res));
      ok('拒绝文本 → 秒退不空等（<8s）', ms < 8000, ms + 'ms');
      ok('拒绝文本 → 有明确错误说明', /不能生成视频|没被识别/.test(res.err || ''), res.err);
    }
  }

  console.log('7) 流水线层：真·新对话 + 首条带画面要求 + 短确认语、调度跳过坏号、换号续跑');
  {
    const PIPE = fs.readFileSync(path.join(__dirname, '../lib/pipeline.js'), 'utf-8');
    const DRV = fs.readFileSync(path.join(__dirname, '../lib/driver.js'), 'utf-8');
    const has = (s) => PIPE.indexOf(s) !== -1;
    const hasD = (s) => DRV.indexOf(s) !== -1;
    const no = (s) => PIPE.indexOf(s) === -1;
    const noD = (s) => DRV.indexOf(s) === -1;
    // Look 的取址写成 `(this._chatUrl || this.host.config.chatUrl)`（优先用任务跑时的地址），
    // 语义与旧项目的 `this.host.config.chatUrl` 等价，断言按前缀匹配。
    ok('generateVideo 开头强制真·新对话 forceNewChat', /const fresh = await drv\.forceNewChat\(/.test(PIPE));
    ok('forceNewChat 用消息列表长度验证上下文干净', hasD('__DB.msgList().length'));
    ok('首条请求由 buildVideoRequest 生成', has('const request = this.buildVideoRequest(t, leadName, leadRatio)'));
    ok('提交的是 buildVideoRequest 的结果（走 sendTextChecked：发完要验证真的到了豆包）',
      has('drv.sendTextChecked(request') && has("label: '视频请求'"));
    ok('buildVideoRequest 首句是明确视频生成请求', has('请生成一个 ${dur} 秒 ${ratio} 竖屏的「${name}」带货 ai 视频'));
    ok('buildVideoRequest 用 extractShots 把脚本里的镜头逐条送进去（第 37 条）',
      // 口径变更（第 73 条）：extractShots 增加第 4 参 opts.noHook（贴纸首条不叠加视觉钩子），
      // 断言改为前缀匹配，仍要求逐条送镜头这件事本身存在。
      has('this.extractShots(t && t.prompt, 8, sellFirst') && has('直接按下面这 ${shots.length} 个镜头拍'));
    ok('extractShots 支持「镜头 1：」「镜头 1（0-2s）…」两种写法',
      has('(?:镜头|第)') && has('{0,15}）|'));
    ok('extractShots 支持本地模板的百分比分镜（0%-11%（钩子）：景别｜运镜）',
      has('split(/落点') && has('(?:（[^）]{0,12}）)?'));
    ok('发请求前后会记录「首条带了几条分镜」（真机可核对）', has('条分镜（逐条发给豆包）') && has('首条退回通用 8 条要求'));
    ok('日志按「有没有逐镜引导句」判断，不会被通用编号行骗过去',
      has("request.includes('直接按下面这')"));
    ok('没有分镜时才退回通用 8 条（前 4 展示后 4 使用）',
      has('前 4 个镜头只做产品展示') && has('后 4 个镜头才出现人物实际使用'));
    ok('有分镜时人物纪律不与镜头打架（人物从第 5 镜才出现）',
      has('前 4 个镜头只拍产品本身，人物从第 5 个镜头才出现'));
    ok('buildVideoRequest 带字幕 / 人声 / 定格约束',
      has('画面里不要出现任何字幕、花字和文字') && has('最后一个镜头定格收尾'));
    ok('buildVideoRequest 不带【固定参数】【时间轴分镜】这类结构化标题', no("'【固定参数】") && no("'【时间轴分镜】"));
    ok('首条请求不带【按下面分镜拍】等元指令',
      no("+ '【按下面分镜拍】") && no("+ '【不要询问】") && no("+ '【时长】"));
    ok('分镜脚本存档写盘仍保留（回溯用）', has('分镜脚本_') && has('fs.writeFileSync(scriptPath'));

    // 11-27 12:00 真机否掉「参数卡后补脚本」：补长文会让豆包把对话当新话题，
    // 回一整页产品分析 + 同款电商推荐（衣架任务），参数卡消失、出片流程断掉。
    ok('不再调用 sendVideoScriptSupplement（补长文会被当新话题）', no('drv.sendVideoScriptSupplement('));
    ok('驱动层已删除 sendVideoScriptSupplement 方法', noD('async sendVideoScriptSupplement(script)'));
    ok('不再有「探针未识别就强制补发」的危险兜底', no('const force = !shown && i >= 12'));
    ok('不再有 scriptSent 补发状态', no('scriptSent = true'));
    ok('参数卡只做检测 + 确认，不补任何长文本', has('drv.videoParamCardShown()') && has('drv.confirmVideoParams()'));
    ok('驱动层 videoParamCardShown 增加去空白与三字段兜底',
      hasD('const flat = txt.replace(') && hasD('/模型/.test(flat) && /时长/.test(flat) && /比例/.test(flat)'));
    ok('驱动层新增 videoRefused 快速止损', hasD('async videoRefused()'));
    ok('确认循环里先检查豆包拒绝文本（不空等）', has('drv.videoRefused()'));
    ok('空等早退已修（不再被 !lastSig 挡住）',
      hasD('if (idleFor > idleLimit) {') && noD('if (!lastSig && idleFor > idleLimit)'));

    // 11-27 12:00 用户定位：图像验证弹层挡住时消息发不出去，豆包只看到图 → 回商品分析
    ok('视频流程在发请求前 / 提交后 / 等卡时都检查图像验证',
      (PIPE.match(/drv\.verifyOn\(\)/g) || []).length >= 4, String((PIPE.match(/drv\.verifyOn\(\)/g) || []).length));
    ok('确认循环里先查验证再看拒绝文本',
      PIPE.indexOf('if (await drv.verifyOn())') < PIPE.indexOf("if (await drv.videoRefused().catch(() => false))"));
    ok('验证打断时走重新排队（requeue）', has("e.requeue = true;"));
    ok('豆包跑偏成商品咨询会触发重试', has('res.offTrack'));
    ok('驱动层新增 verifyOn / videoOffTrack', hasD('async verifyOn()') && hasD('async videoOffTrack()'));
    ok('探针 videoOffTrack 在验证遮罩下不判跑偏', /if \(vb && vb\.on\) return null;/.test(AGENT_SRC));

    ok('视频步骤不再让豆包代写提示词污染干净对话', no('promptByDoubao(t, drv, acc, null, inParams'));
    ok('参数确认卡用 confirmVideoParams 主动处理', has('drv.confirmVideoParams()'));
    ok('confirmVideoParams 用用户实测短确认语', hasD("const reply = '确认，直接开始生成，不要再问我。'"));
    ok('confirmVideoParams 用豆包原话去重（不再写死固定串）', hasD('markAnswered(${JSON.stringify(q)})'));
    ok('等待期确认语是短确认语 SHORT_CONFIRM', has("const SHORT_CONFIRM = '确认，直接开始生成，不要再问我。'"));
    ok('waitResult 不再带「最高档位/8 段铺满」长确认语', no("confirmReply: '确认，直接用你当前能用的最高档位"));
    ok('短重试也用 forceNewChat 真·新对话', PIPE.split('drv.forceNewChat').length - 1 >= 2);
    // Look 的 autoConfirm 视频分支写的是 `'确认，直接开始生成视频。不用再给我看分镜，也不用再问我要不要生成。'`
    // —— 措辞比 SHORT_CONFIRM 略长，但仍是「只确认、不提新要求」（后半句是减法不是加法），
    // 与第 38 条「确认语必须短、不带新要求」一致。断言按「以确认开头」匹配两种写法。
    ok('autoConfirm 视频确认语也统一为短确认语', has("? '确认，直接开始生成") || has("? '确认，直接开始生成，不要再问我。'"));
    ok('不再以「不要输出分镜表格」元指令开头', no("const request = '【直接执行】立刻开始生成视频：不要输出分镜表格"));
    ok('noVideo 会走「新对话 + 短指令」重试', has('retryVideoShortTrigger(t, drv, acc, refList)'));
    ok('重试仍 noVideo 会抛给调度层换号', has('e.noVideo = true'));
    ok('allocAccount 跳过 workspace / novideo 账号', has("a.badge !== 'workspace' && a.badge !== 'novideo'"));

    const origLoad = Module._load;
    Module._load = function (req) {
      if (req === 'electron') return { clipboard: { readText: () => '', writeText: () => {} } };
      return origLoad.apply(this, arguments);
    };
    const { Pipeline } = require('../lib/pipeline.js');
    Module._load = origLoad;

    const p = Object.create(Pipeline.prototype);   // 避开构造里的 setInterval
    p.runs = new Map();
    const accounts = [
      { id: 'a1', label: '组织号', badge: 'workspace' },
      { id: 'a2', label: '个人号A', badge: 'online' },
      { id: 'a3', label: '个人号B', badge: 'online' }
    ];
    p.host = { accounts: () => accounts, getRotation: () => 0, setRotation: () => {} };
    const picked = [];
    for (let i = 0; i < 12; i++) { const a = p.allocAccount({}); if (a) picked.push(a.id); }
    ok('连续 12 次分配都没把任务分给组织版账号', picked.length > 0 && picked.every(id => id !== 'a1'), picked.join(','));

    const marked = [];
    const updates = [];
    p.host = {
      accounts: () => accounts,
      markBadAccount: (id, b) => marked.push([id, b]),
      log: () => {}
    };
    p.quotaOk = () => true;
    p.log = () => {};
    p.update = (t, patch) => { Object.assign(t, patch); updates.push(patch); };
    const t = { id: 't1', accountId: 'a1' };
    await p.switchForBadAccount(t, { id: 'a1', label: '组织号' }, 'workspace', '组织版工作台');
    ok('坏号会被打标', marked.some(([id, b]) => id === 'a1' && b === 'workspace'));
    ok('打标后换号续跑（queued + forceSwitchAccount）', t.status === 'queued' && t.forceSwitchAccount === true);
  }

  console.log('8) 运行态假 DOM：forceNewChat + buildVideoRequest 首条请求 + confirmVideoParams 短确认');
  {
    const origLoad = Module._load;
    Module._load = function (req) {
      if (req === 'electron') return { clipboard: { readText: () => '', writeText: () => {} } };
      return origLoad.apply(this, arguments);
    };
    const { Driver } = require('../lib/driver.js');
    Module._load = origLoad;

    function makeView2(opts = {}) {
      const calls = { log: [], load: [], entered: [], submitted: [] };
      const wc = {
        isDestroyed: () => false,
        loadURL: async (url) => { calls.load.push(url); },
        sendInputEvent: () => {},
        executeJavaScript: async (code) => {
          const s = String(code);
          if (/msgList\(\)\.length/.test(s)) return opts.msgCount != null ? opts.msgCount : 0;
          if (/confirmButton\(\)/.test(s)) return opts.confirmCard ? { x: 10, y: 10 } : null;
          // videoParamCardShown() 的 js：返回 'button' / 'card' / ''，仅检测不确认
          if (/videoConfirmCard\(\)/.test(s)) return opts.paramCard || '';
          // videoRefused() 的 js：命中拒绝文本返回对象，否则 null
          if (/videoRefusal\(\)/.test(s)) return opts.refused ? { pattern: '不能直接触发视频生成', excerpt: '我当前这个对话界面不能直接触发视频生成' } : null;
          if (/lastMsg\(\)/.test(s)) return { t: opts.lastMsg || '' };
          if (/__DB\.workspace\(\)/.test(s)) return opts.workspace ? { kind: 'workspace', sig: ['slogan', 'composer'] } : null;
          if (/__DB\.(personalSwitch|workspaceSwitch)\(\)/.test(s)) return null;
          if (/composer\(\)/.test(s)) return { x: 1, y: 2 };
          if (/popupClose/.test(s)) return null;
          if (/location\.pathname/.test(s)) return '/chat/';
          if (/needsConfirm\(\)/.test(s)) return !!opts.asking;
          if (/markAnswered|markSaid/.test(s)) return 0;
          return null;
        }
      };
      return { view: { webContents: wc }, calls };
    }

    {
      const { view, calls } = makeView2({ msgCount: 0 });
      const drv = new Driver(view, { log: m => calls.log.push(m) });
      const ret = await drv.forceNewChat('https://www.doubao.com/chat/');
      ok('forceNewChat 在干净对话返回 true', ret === true);
      ok('forceNewChat 用消息数确认上下文干净', calls.log.some(m => /干净的新对话/.test(m)), calls.log.join(' | '));
    }
    {
      const { view, calls } = makeView2({ workspace: true, msgCount: 0 });
      const drv = new Driver(view, { log: m => calls.log.push(m) });
      let err = null;
      try { await drv.forceNewChat('https://www.doubao.com/chat/'); } catch (e) { err = e; }
      ok('forceNewChat 组织版抛 workspace=true（不误当可用 composer）', !!(err && err.workspace));
      ok('forceNewChat 组织版会先尝试切回个人空间', calls.log.some(m => /尝试切回个人空间/.test(m)));
    }
    {
      const { view, calls } = makeView2({ asking: false });
      const drv = new Driver(view, { log: m => calls.log.push(m) });
      drv.enterText = async (t) => { calls.entered.push(t); return { ok: true }; };
      drv.submit = async (t) => { calls.submitted.push(t); return { ok: true }; };
      const r = await drv.confirmVideoParams();
      ok('无参数确认卡 → confirmVideoParams 返回 none', r === 'none', String(r));
      ok('无参数确认卡 → 不会误发短确认语', calls.entered.length === 0 && calls.submitted.length === 0);
    }
    {
      const { view, calls } = makeView2({ confirmCard: true, asking: true, lastMsg: '请确认以下参数，确认后我再开始生成视频' });
      const drv = new Driver(view, { log: m => calls.log.push(m) });
      let clicked = 0;
      drv.clickAt = async () => { clicked++; };
      drv.enterText = async (t) => { calls.entered.push(t); return { ok: true }; };
      drv.submit = async (t) => { calls.submitted.push(t); return { ok: true }; };
      const r = await drv.confirmVideoParams();
      ok('有「确认生成」按钮 → 优先点按钮返回 button', r === 'button' && clicked === 1, String(r) + ' clicked=' + clicked);
      ok('点按钮路径不会额外发文字确认', calls.entered.length === 0 && calls.submitted.length === 0);
    }

    // 11-27 12:00：「参数卡后补脚本」被真机否掉（会把对话带成产品分析），
    // 现在脚本改为拼进首条请求（buildVideoRequest），这里验证两件事都真的落地了。
    {
      const { view, calls } = makeView2({ paramCard: 'card' });
      const drv = new Driver(view, { log: m => calls.log.push(m) });
      ok('videoParamCardShown 在参数卡出现时返回 card', await drv.videoParamCardShown() === 'card');
      ok('驱动层已彻底移除 sendVideoScriptSupplement', typeof drv.sendVideoScriptSupplement !== 'function');
    }
    {
      const origLoad2 = Module._load;
      Module._load = function (req) {
        if (req === 'electron') return { clipboard: { readText: () => '', writeText: () => {} } };
        return origLoad2.apply(this, arguments);
      };
      const { Pipeline } = require('../lib/pipeline.js');
      const PromptLib = require('../lib/prompt.js');
      Module._load = origLoad2;
      const p3 = Object.create(Pipeline.prototype);   // 避开构造里的 setInterval

      // ① 没有分镜（跳过提示词环节）→ 通用 8 条兜底
      const req = p3.buildVideoRequest(
        { params: { duration: 15, ratio: '9:16', sellingPoints: '耐磨 可折叠', noVoice: true, noText: true } },
        '可折叠盆', '9:16');
      ok('无分镜时 buildVideoRequest 首句是视频生成请求',
        /^请生成一个 15 秒 9:16 竖屏的「可折叠盆」带货 ai 视频/.test(req), req.slice(0, 50));
      ok('无分镜时退回通用 8 条（8 镜 / 前 4 后 4）',
        /8 个镜头/.test(req) && /前 4 个镜头只做产品展示/.test(req) && /后 4 个镜头才出现人物实际使用/.test(req));
      ok('无分镜时带卖点', req.includes('耐磨 可折叠'));
      ok('无分镜时带无人声 / 无字幕 / 定格约束',
        /不要对白/.test(req) && /不要出现任何字幕/.test(req) && /最后一个镜头定格收尾/.test(req));
      ok('无分镜时不带【】标题（否则会被当文档）', !/【/.test(req));

      // ② 有分镜（豆包代写「镜头 N：」）→ 8 条镜头逐条进首条
      const aiPrompt = [
        '【形态】手持实测 —— 家用清洁场景最贴',
        '镜头 1：近景，手持怼近盆沿按压折叠，窗边自然光，硬切，时长 2 秒',
        '镜头 2：中景，接满水后单手提起，跟拍运镜，窗边自然光，硬切，时长 1.8 秒',
        '镜头 3：极致特写，推近拍折叠处的硅胶纹理，侧顺光，硬切，时长 1.6 秒',
        '镜头 4：中景，把盆塞进橱柜夹层，固定机位，窗边自然光，硬切，时长 1.8 秒',
        '镜头 5：中近景，双手把盆摊平放回台面，轻微跟拍，时长 2 秒',
        '镜头 6：极致特写，推近拍盆底防滑纹路不位移，侧顺光，时长 1.6 秒',
        '镜头 7：中景，手拿折叠后的盆递向镜头，轻微跟拍，时长 2 秒',
        '镜头 8：中近景，定格在折叠好的盆上，画面稳定，时长 2.2 秒'
      ].join('\n');
      const req2 = p3.buildVideoRequest(
        { params: { duration: 15, ratio: '9:16', sellingPoints: '耐磨 可折叠', noVoice: true, noText: true }, prompt: aiPrompt },
        '可折叠盆', '9:16');
      const shotLines2 = req2.split('\n').filter(l => /^\d+\. /.test(l));
      ok('有分镜时逐条发 8 条镜头（第 37 条：没有镜头就出没镜头的片子）', shotLines2.length === 8, shotLines2.length + ' 条');
      ok('有分镜时镜头正文真的进去了', /1\. 近景，手持怼近盆沿按压折叠/.test(req2) && /8\. 中近景，定格在折叠好的盆上/.test(req2));
      ok('有分镜时带「按下面这 8 个镜头拍」的引导', /直接按下面这 8 个镜头拍/.test(req2));
      ok('有分镜时仍带一致性 / 无人声 / 无字幕 / 定格约束',
        /和参考图严格一致/.test(req2) && /不要对白/.test(req2) && /不要出现任何字幕/.test(req2) && /最后一个镜头定格收尾/.test(req2));
      ok('有分镜时不含任何【】标题', !/【/.test(req2));

      // ---------- 第 42 条：首条不许只有「请生成…」+ 8 条镜头 ----------
      // 11-28 用户投诉「发给 ai 的提示词过于简单了，和这一块儿的有点不符」：
      // 界面/写盘那份提示词有相机身份、画风、视频形态、品类与形态、用途、场景，
      // 首条却只剩商品名 + 镜头，出片直接退回「拿在手里转一圈」的产品展示片。
      ok('首条带「拍法」段：形态 + 相机身份 + 画风', /拍法：这条按「.+（.+）」拍/.test(req2)
        && /相机是\S/.test(req2) && /画风是真实拍摄/.test(req2) && /不做塑料感 3D/.test(req2),
        (req2.split('\n')[2] || '').slice(0, 40));
      ok('首条带「商品」段：商品名 + 品类 + 用途，不是只写名字',
        /商品：画面里这件就是「可折叠盆」/.test(req2) && /属于/.test(req2) && /一眼就要看出它是做什么用的/.test(req2));
      ok('首条带场景 / 人物段', /场景：/.test(req2) && /人物：\d+-\d+ 岁/.test(req2) && /不看镜头/.test(req2));
      ok('首条带节奏段（片长 / 镜头数 / 每镜秒数）',
        /节奏：全片 15 秒，拆成 8 个镜头，每镜约 1\.9 秒/.test(req2));
      ok('首条明令不许拍成「转一圈」的产品展示片', /不要拍成"拿在手里转一圈"的产品展示片/.test(req2));
      ok('镜头不会截断在半个引号里', req2.split('\n').filter(l => /^\d+\. /.test(l))
        .every(l => (l.split('"').length - 1) % 2 === 0 && (l.split('“').length - 1) === (l.split('”').length - 1)));
      {
        const camLine = (PromptLib.buildPrompt({ name: '可折叠盆', sellingPoints: '耐磨 可折叠', duration: 15, ratio: '9:16' })
          .full.match(/相机身份（放在提示词最前，权重最高）：([^\n]+)/) || [])[1] || '';
        ok('首条的相机身份与本地提示词逐字一致（同一个形态决策，不许各写一套）',
          !!camLine && req2.includes(camLine), camLine.slice(0, 24));
      }
      {
        // 认不出品类时不许硬编一个品类（会误导豆包），但仍要给用途/场景
        const reqU = p3.buildVideoRequest({ params: { duration: 15, ratio: '9:16' } }, '某品牌神秘小物件', '9:16');
        ok('认不出品类时首条不硬编品类名', !/属于通用商品 · 通用商品/.test(reqU) && !/属于通用商品，/.test(reqU), reqU.slice(0, 80));
        ok('认不出品类时仍带拍法 + 商品名', /拍法：/.test(reqU) && /某品牌神秘小物件/.test(reqU));
      }
      // 第 42 条把拍法/商品/场景三段并进首条，长度从 ~670 涨到 ~1000；
      // 上限压到 1200，超过就该拆（再长豆包容易当文档处理，真机上要重点看有没有弹参数卡）。
      ok('有分镜时长度 < 1200 字（单条消息还能被当生成请求）', req2.length < 1200, req2.length + ' 字');

      // ③ 本地模板脚本（S1 标题行 + 缩进描述行）
      const tplPrompt = [
        'S1　0.0-1.6s　极端特写｜0.3 秒快推到位',
        '　　开场钩子：盆沿被手指按下，折叠痕一道压平',
        'S2　1.6-3.2s　中景｜快速拉出',
        '　　交代场景：厨房水槽边，{sell1} 在注水时被看见',
        'S3　3.2-5.2s　微距｜跟焦快切',
        '　　卖点一：硅胶折叠处的织纹与厚度',
        'S4　5.2-7.2s　近景｜固定机位',
        '　　卖点二：双手把盆压扁塞进夹层',
        'S5　7.2-9.4s　中景｜低角度跟随',
        '　　卖点三：摊平放回台面，稳稳站住',
        'S6　9.4-11.4s　中景｜跟拍硬切',
        '　　情节推进：端去阳台浇花再折回来',
        'S7　11.4-13.6s　近景｜轻微推近',
        '　　结果兑现：折叠后只剩一本书厚',
        'S8　13.6-15.0s　中景｜稳定定格 0.8 秒',
        '　　定格收尾：盆立在台面上，画面自然收住'
      ].join('\n');
      const shots3 = p3.extractShots(tplPrompt, 8, '可折叠');
      ok('extractShots 解析 S 式脚本抽出 8 条', shots3.length === 8, shots3.length + ' 条');
      ok('S 式脚本的镜头带上景别与运镜', /极端特写/.test(shots3[0]) && /快推/.test(shots3[0]), shots3[0]);
      ok('S 式脚本的小标题（开场钩子/卖点一）被剥掉', !/开场钩子|卖点一/.test(shots3[0] + shots3[2]));
      ok('模板里的 {sell1} 占位符被真卖点替换', !/\{sell/.test(shots3[1]) && /可折叠/.test(shots3[1]), shots3[1]);

      // ④ 豆包偶尔用「1. 中景，…」序号列表写镜头 —— 也要认，不能让镜头悄悄丢
      const numPrompt = [
        '1. 中景，盆在洗碗槽里被按压折叠，固定机位，自然光',
        '2. 近景，接满水单手提起，跟拍，自然光',
        '3. 特写，推近拍折叠处硅胶厚度，侧顺光',
        '4. 中景，把盆塞进橱柜夹层，固定机位'
      ].join('\n');
      const shots4 = p3.extractShots(numPrompt, 8, '可折叠');
      ok('extractShots 也认「1. 中景…」序号写法', shots4.length === 4, shots4.length + ' 条');

      // ⑤ 本地模板 t.prompt 的真实写法（这是 14:30 真机漏镜头的原因：只认 S1/镜头 N 抽不到）
      const pctPrompt = [
        '【时间轴分镜】8 个镜头、每镜约 1.9 秒，硬切衔接',
        '0%-11%（开场钩子）：近景｜手持怼近，画面轻微晃。城市人行道上，镜头从低角度跟着一双走过的脚推进到耳环的局部；第一帧就有抓拍感。落点：第一帧就有让人停下来的看点。',
        '11%-21%（交代场景）：中景｜手持拉出，露出环境。手持跟拍主角走进画面（25-35 岁，穿浅灰针织开衫）。落点：一眼看懂这是什么地方。',
        '21%-35%（卖点一）：微距｜手动凑近。贴近抓拍：金属抛光面与拉丝面的交界、镶嵌爪的弯折。落点：第一条卖点被细节证明。',
        '35%-48%（卖点二）：近景｜手持跟手。指尖捏住戒指、对准无名指缓缓套进去。落点：卖点落在真实操作上。',
        '48%-63%（卖点三）：中景｜边走边拍。走到街角停下，侧身回头，{sell1} 通过一个具体姿态被看见。落点：卖点成立。',
        '63%-76%（情节推进）：中景｜跟拍硬切。过马路 / 推开咖啡店门，镜头跟在后面，路人真实入镜。落点：情节往前走一步。',
        '76%-91%（结果兑现）：近景｜手持停住。在橱窗玻璃的反射里看到 耳环 的样子。落点：结果清楚可见。',
        '91%-100%（定格收尾）：中景｜手持定格 0.8 秒。镜头停在 耳环 的清晰近景上 0.8 秒。落点：最后半秒画面稳定。'
      ].join('\n');
      const shots5 = p3.extractShots(pctPrompt, 8, '18K镀金');
      ok('extractShots 认本地模板的「0%-11%（钩子）：景别｜运镜」写法', shots5.length === 8, shots5.length + ' 条');
      ok('百分比格式的镜头不带「落点」元信息、竖线换成逗号',
        !/落点/.test(shots5.join('|')) && !/[|｜]/.test(shots5[0]), shots5[0]);
      ok('百分比格式也把 {sell1} 换成真卖点', /18K镀金/.test(shots5[4]), shots5[4]);

      const req5 = p3.buildVideoRequest(
        { params: { duration: 15, ratio: '9:16', sellingPoints: '18K镀金 不易过敏', noVoice: true, noText: true }, prompt: pctPrompt },
        '耳环', '9:16');
      ok('真实 t.prompt 走逐镜模式（不再退回通用要求）',
        req5.includes('直接按下面这 8 个镜头拍') && (req5.match(/^\d+\. /gm) || []).length === 8, req5.length + ' 字');
      // 第 50 条：耳环是穿戴类 → 首条必须要求「真的戴在耳部」，不能再说「前 4 镜只拍产品」
      ok('穿戴类（耳环）首条要求「真的戴在耳部 + 第 1 镜就有人体部位」，不再写前 4 镜只拍产品',
        /要真的穿在耳部/.test(req5) && /从第 1 个镜头起就有人体部位入画/.test(req5)
        && !/前 4 个镜头只拍产品本身/.test(req5));
      const req5b = p3.buildVideoRequest(
        { params: { duration: 15, ratio: '9:16', sellingPoints: '24 小时保温', noVoice: true, noText: true }, prompt: pctPrompt },
        '保温杯', '9:16');
      ok('非穿戴类的前几镜有人物时，人物纪律仍走不冲突的软规则',
        /不要出现正脸特写，人物只拍侧身、背影和手部/.test(req5b) && !/前 4 个镜头只拍产品本身/.test(req5b));

      // ⑥ 豆包代写的另一种排版：镜头 1（0-2s）POV 俯拍极致特写：…
      const parenPrompt = [
        '【分镜】',
        '镜头 1（0-2s）POV 俯拍极致特写：右手两指捏着三折的信纸，对准信封开口平稳推入，午后窗边柔光',
        '镜头 2（2-4s）微距固定机位：信封三角纸舌的纸纤维纹理铺满画面，拇指缓缓摩挲过纸舌表面',
        '镜头 3（4-6s）POV 中近景俯拍：双手把信纸完全推入信封内部，桌面右侧玻璃茶杯浮着热气',
        '镜头 4（6-8s）俯拍手部动作：纸舌被翻折下压，拇指沿封口折痕匀速捋压到底，封口紧贴无翘起',
        '镜头 5（8-10s）低角度侧拍固定：封好的信封平放桌面，钢笔斜靠在信封旁，窗外树影斑驳',
        '镜头 6（10-12s）手持跟拍：双手捧起信封离开书桌，走向玄关，走廊自然光从门口照进来',
        '镜头 7（12-13.5s）中近景：左手托住信封底部，右手食指从封口折痕处滑向画面下方',
        '镜头 8（13.5-15s）稳定中近景：双手将封口完好的信封递向镜头，画面定格稳定，不淡出黑场'
      ].join('\n');
      const shots6 = p3.extractShots(parenPrompt, 8, '');
      ok('extractShots 认「镜头 1（0-2s）POV …：」括号时长写法', shots6.length === 8, shots6.length + ' 条');
      ok('景别/机位标签（POV 俯拍极致特写）不被当小标题剥掉',
        /POV|俯拍|特写/.test(shots6[0]), shots6[0]);
    }
    {
      const { view, calls } = makeView2({ paramCard: '' });
      const drv = new Driver(view, { log: m => calls.log.push(m) });
      ok('videoParamCardShown 无卡时返回空串', await drv.videoParamCardShown() === '');
    }
    {
      const { view, calls } = makeView2({ refused: true });
      const drv = new Driver(view, { log: m => calls.log.push(m) });
      ok('videoRefused 命中拒绝文本返回 true', await drv.videoRefused() === true);
    }
    {
      const { view, calls } = makeView2({});
      const drv = new Driver(view, { log: m => calls.log.push(m) });
      ok('正常页面 videoRefused 返回 false', await drv.videoRefused() === false);
    }
  }

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试异常:', e); process.exit(1); });
