// WorkBuddy 页面/广告/网络坑回归
// 覆盖：reload().catch 真因、domcontentloaded、三处清弹窗、navGen 作废旧重试、
//       探针版本与 iframe/遮罩层、续跑正则。
const fs = require('fs');
const path = require('path');
const { WorkBuddyDriver } = require('../lib/workbuddy-driver');

const root = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
let pass = 0;
function ok(cond, msg) {
  if (!cond) throw new Error(msg);
  pass++;
}

const drv = read('lib', 'workbuddy-driver.js');
const probe = read('lib', 'workbuddy-agent.js');
const main = read('main.js');
const pipe = read('lib', 'pipeline.js');

// 真因：Electron reload() 返回 undefined，绝对不能 .catch()
ok(!/\.reload\([^)]*\)\s*\.catch\s*\(/.test(drv), 'reload().catch 又回来了');
ok(drv.includes('_navReload') && drv.includes('this.wc.reload();'), '缺少安全的 reload 封装');

// 导航只等 DOM，超时按输入框验收
ok(drv.includes("waitUntil: 'domcontentloaded'"), '驱动导航没用 domcontentloaded');
ok((main.match(/waitUntil: 'domcontentloaded'/g) || []).length >= 3, '主进程导航没全改 domcontentloaded');

// 三处清弹窗（打开对话 / 等输入框 / 输入前）
const dismissCalls = (drv.match(/this\.dismissPopups\(\)/g) || []).length;
ok(dismissCalls >= 4, '清弹窗接入点不足（openNewChat / waitComposer / enterText）');

// 旧重试作废机制
ok(drv.includes('__navGen') && drv.includes('__retryTimer'), '驱动没作废主进程排队重载');
ok(/async js\(expr\)[\s\S]{0,240}await this\.inject\(\)/.test(drv), 'js() 没有每次重新注入探针，导航后会丢 __WB');
const openIdx = drv.indexOf('async openNewChat');
const waitIdx = drv.indexOf('this.waitComposer(30000)', openIdx);
const loginIdx = drv.indexOf('this.needsLogin()', openIdx);
ok(waitIdx > 0 && (loginIdx < 0 || loginIdx > waitIdx), '登录判定早于等待输入框，会误判正在渲染的工作台');
ok(main.includes('__navGen') && main.includes('__retryTimer'), '主进程没有导航代号/定时器');

// 探针版本必须升级，且覆盖 iframe 与遮罩层限制（旧项目两条血泪教训）
ok(/v:\s*15\b/.test(probe), '探针版本未升到 15，页面已注入旧探针不会更新');
ok(/更多操作/.test(probe), 'WorkBuddy 附件按钮的 aria-label「更多操作」没进匹配规则');
// 真因：rectOf 只能接 Element，但排序后传进来的是裸 DOMRect
ok(/typeof el\.getBoundingClientRect === 'function'/.test(probe), 'rectOf 没兼容 DOMRect，上传/发送/新建接口会全部抛异常被吞成 null');
ok(probe.includes('uploadMenu') && drv.includes('Page.setInterceptFileChooserDialog'), '上传通道没做文件选择框拦截');
ok(drv.includes('Page.fileChooserOpened') && drv.includes('backendNodeId'), '拦截了文件框但没监听事件拿 backendNodeId');
ok(probe.includes('plusDebug') && drv.includes('plusDebug()'), '点+后没有完整页面快照诊断，又要靠猜菜单结构');
ok(drv.includes('pointerdown') && drv.includes('MouseEvent(type'), '点击 + 没派发完整 Pointer/Mouse 事件序列，React 可能不响应');
ok(drv.includes("debugger.on('message', onMessage)") && !drv.includes("on('Page.fileChooserOpened'"), 'CDP 文件框事件仍监听了不存在的事件名，拦截后拿不到 backendNodeId');
ok(drv.includes("off('message', onMessage)") && !drv.includes('onChooser'), '事件解绑还引用着旧变量名，finally 会抛 ReferenceError');
ok(probe.includes('知识库') && probe.includes('模式|专家|技能|连接器'), 'uploadMenu 没排除「资料库/知识库」和「模式/专家/技能/连接器」这些非上传项');
// 17:47 实机：点「+」弹出的菜单文本是「添加文件 / 模式 / 专家 / 技能 / 连接器」，
// 旧版位置窗（输入框上方仅 120px）+ 精确词表都没有「添加文件」→ menus 永远为空
ok(probe.includes('添加文件') && probe.includes('EXACT'), 'uploadMenu 没认「添加文件」，点「+」后永远找不到真正的上传入口');
ok(/library\|space\|knowledge/.test(drv) && drv.includes('已离开工作台'), '上传前没有页面导航守卫，卡进子页会继续盲点');
ok(drv.includes('Page.bringToFront') && drv.includes('Emulation.setFocusEmulationEnabled'), '后台离屏视图没带到前台/模拟焦点，CDP 鼠标事件会打空');
ok(drv.includes('_pasteImages') && drv.includes('ClipboardEvent'), '缺少不依赖点击的粘贴兜底上传通道');
ok(drv.includes("new DragEvent('drop'"), '缺少 drop 事件通道，WorkBuddy 不会把 File 收进附件 state');
ok(drv.includes('_verifyAttachments') && drv.includes('strict'), '上传校验没有严格判据（附件卡片），会假成功 + 无限续跑');
// 17:47 实机打脸：后台「粘贴」产生的芯片只是引用标记，AI 回「只有纯文本没有图片」。
// 17:59 实测：前台「+ → 添加文件 → 本地文件」是真的文件选择（右侧打开预览面板）。
// 所以芯片只在 allowChips（前台文件框通道）时才认，后台粘贴路径必须不认。
ok(drv.includes('allowChips') && drv.includes('文件框通道已把文件交给工作台'), '附件校验没区分「前台文件框（真接收）」和「后台粘贴（只产生引用芯片）」');
ok(/allowChips && chipCount > beforeCount/.test(drv), '前台文件框通道没有把「芯片数变多」当接收成功的判据');
ok(pipe.includes('没有实际附上图片') && pipe.includes('已停止重试'), '平台谎报收到图时没有「明确失败不续跑」的兜底，又会无限重跑');
ok(drv.includes('_clearChips') && drv.includes('清残留附件芯片'), '缺少残留芯片清理，旧任务的引用标记会混进新消息');
ok(drv.includes('纯文字工作台') && drv.includes('没接住参考图'), '上传失败原因没说清：用户不知道该改用文生图 / 文生视频');
// 新通道：后台点不动 → 临时挂主窗口用原生手势（这是①的核心）
ok(drv.includes('_uploadForeground') && drv.includes('host.showForUpload'), '缺少「临时挂主窗口」上传通道（后台离屏视图点不动 +，必须有这条）');
ok(drv.includes('_nativeClick') && drv.includes("type: 'mouseDown'"), '临时前台上传没用原生 sendInputEvent 手势，CDP 在离屏视图点不中');
ok(drv.includes('host.hideAfterUpload'), '临时前台上传结束后没把页面送回后台，会一直占着主窗口');
ok(probe.includes('if (composer()) return true;'), '登录判定没以输入框为准');
ok(probe.includes('iframeEditor') && probe.includes('__wbIframeEditor'), '探针不支持 iframe 输入框');
ok(probe.includes('[role="dialog"]') && probe.includes('视口中间的按钮不算弹窗关闭键'), '弹窗关闭没限定遮罩层');

// 网络类错误自动续跑
ok(/ERR_TIMED_OUT/.test(pipe) && /ERR_CONNECTION_/.test(pipe), '流水线续跑正则没覆盖网络错误');

// ---- 真因回归：用 2026-11-26 实机日志抓到的 WorkBuddy 首页 DOM 数据跑探针 ----
// composer: left=432 top=363 w=751 h=78；「+」是 aria-label="更多操作" 的 32x32 按钮
// (428,453)。修复前 uploadEntry() 抛 getBoundingClientRect is not a function，
// 被驱动 .catch(() => null) 吞掉 → "上传入口坐标: null" / "Script failed to execute"。
function simulateProbeOnRealDom() {
  const near = [
    { tag: 'BUTTON', cls: 'quick-actions__item', aria: '', x: 415, y: 302, w: 82, h: 32 },
    { tag: 'BUTTON', cls: 'quick-actions__item', aria: '', x: 505, y: 302, w: 82, h: 32 },
    { tag: 'BUTTON', cls: 'quick-actions__item', aria: '', x: 595, y: 302, w: 82, h: 32 },
    { tag: 'SPAN', cls: '', aria: '', x: 428, y: 453, w: 32, h: 32 },
    { tag: 'BUTTON', cls: 'wb-button wb-button--ghost wb-button--me', aria: '更多操作', x: 428, y: 453, w: 32, h: 32 },
    { tag: 'SPAN', cls: 'wb-button__icon', aria: '', x: 436, y: 461, w: 16, h: 16 },
    { tag: 'svg', cls: 'wb-icon', aria: '', x: 436, y: 461, w: 16, h: 16 }
  ];
  const editors = [
    { tag: 'DIV', ce: 'true', role: 'textbox', x: 432, y: 363, w: 751, h: 78 },
    { tag: 'SPAN', ce: 'false', role: '', x: 432, y: 363, w: 736, h: 26 }
  ];
  const mk = (o, isEditor) => {
    const r = { left: o.x, top: o.y, width: o.w, height: o.h, right: o.x + o.w, bottom: o.y + o.h };
    return {
      tagName: o.tag.toUpperCase(), _r: r,
      getBoundingClientRect() { return r; },
      getAttribute(n) {
        if (n === 'aria-label') return o.aria || '';
        if (n === 'contenteditable') return isEditor ? (o.ce || '') : '';
        if (n === 'role') return isEditor ? (o.role || '') : '';
        return '';
      },
      className: o.cls || '', children: [], innerText: o.aria || '', textContent: o.aria || '',
      readOnly: false, isContentEditable: !!isEditor && o.ce === 'true'
    };
  };
  const els = near.concat(editors).map((o, i) => mk(o, i >= near.length));
  const saved = { window: global.window, document: global.document, getComputedStyle: global.getComputedStyle,
    innerHeight: global.innerHeight, innerWidth: global.innerWidth, location: global.location };
  global.getComputedStyle = () => ({ display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto', position: 'static' });
  global.innerHeight = 980; global.innerWidth = 1360;
  global.location = { href: 'https://www.workbuddy.cn/app' };
  global.document = {
    body: { innerText: 'WorkBuddy 新建任务 今天帮你做些什么？ 186****9861' },
    querySelectorAll(sel) {
      const s = String(sel);
      if (/input\[type=file\]/.test(s)) return [];
      if (/contenteditable|role="textbox"|textarea/.test(s)) return els.filter(e => e._r.width >= 140 || e._r.height >= 70);
      return els;
    },
    querySelector() { return null; }
  };
  global.window = {};
  try {
    new Function(probe)();
    ok(!!(global.window.__WB && global.window.__WB.v === 15), '探针没能在这份真实 DOM 上加载');
    const WB = global.window.__WB;
    const c = WB.composer();
    ok(c && c.w >= 700, 'composer 没识别出首页输入框');
    let entry, threw = '';
    try { entry = WB.uploadEntry(); } catch (e) { threw = 'uploadEntry: ' + e.message; }
    ok(!threw, threw || 'uploadEntry 未返回结果');
    ok(entry && Number.isFinite(entry.x) && Number.isFinite(entry.y), 'uploadEntry 没返回可点击坐标');
    // 「+」按钮中心 (444,469)，允许命中其内部的 span/svg
    ok(Math.abs(entry.x - 444) < 40 && Math.abs(entry.y - 469) < 40,
      'uploadEntry 没落在「+」按钮上，实际=' + JSON.stringify(entry));
    ['uploadEntryDebug', 'sendBtn', 'newChatBtn'].forEach(function (name) {
      let bad = '';
      try { WB[name](); } catch (e) { bad = name + ': ' + e.message; }
      ok(!bad, bad);
    });
  } finally {
    Object.assign(global, saved);
  }
}
simulateProbeOnRealDom();

(async () => {
  // 单元：模拟 reload() 返回 undefined 的 Electron 行为，openNewChat 必须不抛且成功
  const calls = [];
  const wc = {
    isDestroyed: () => false,
    getURL: () => 'https://www.workbuddy.cn/app',
    executeJavaScript: async (src) => {
      if (typeof src !== 'string') return undefined;
      if (src.includes('__WB.loggedIn')) return true;
      if (src.includes('__WB.newChatBtn')) return null;   // 强制走 reload 兜底分支
      if (src.includes('__WB.composer')) return { x: 100, y: 100, w: 400, h: 60 };
      if (src.includes('innerWidth')) return { w: 1400, h: 900 };
      return undefined;
    },
    loadURL: async (u, opt) => { calls.push(['loadURL', u, opt]); },
    reload: () => { calls.push(['reload']); return undefined; }  // 真因就在这里
  };
  const view = {
    __navGen: 0, __retries: 3,
    __retryTimer: setTimeout(() => {}, 100000),
    webContents: wc
  };
  const d = new WorkBuddyDriver(view, {
    provider: { chatUrl: 'https://www.workbuddy.cn/app' },
    accountId: 'test-wb', log: () => {}
  });
  d.clickAt = async () => true;
  d.dismissPopups = async () => 0;

  const result = await d.openNewChat();
  ok(result === true, 'openNewChat 在 reload() 返回 undefined 时失败');
  // 直接验证安全 reload 封装：Electron 返回 undefined 也不能抛
  ok((await d._navReload()) === true, '安全 reload 封装失败');
  ok(calls.some(c => c[0] === 'reload'), '没有调用到 reload');
  const navCall = calls.find(c => c[0] === 'loadURL');
  ok(navCall && navCall[2] && navCall[2].waitUntil === 'domcontentloaded', 'reload 分支外的导航没带 domcontentloaded');
  ok(view.__retryTimer === null, '排队中的自动重载定时器没有取消');
  ok(view.__navGen === 1 && view.__retries === 0, '导航代号/重试计数没有归零重置');

  console.log(`WorkBuddy 页面/广告/网络回归通过：${pass} 项`);
})().catch((e) => {
  console.error('WorkBuddy 页面/广告/网络回归失败: ' + e.message);
  process.exit(1);
});
