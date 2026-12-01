// ============================================================
//  平台能力 + 调度过滤自检
//
//  为什么要有这个自检：WorkBuddy 是纯文字工作台，收不了参考图。
//  以前调度只按「账号空闲」挑号，电商任务会被塞给它 → 跑到上传那一步
//  才失败，日志里看起来像「假运行」。这里把「谁该接什么任务」钉成契约。
// ============================================================
const fs = require('fs');
const path = require('path');
const Module = require('module');

// pipeline.js 会连带 require 豆包驱动，而驱动要 electron 的 clipboard。
// 本自检只跑纯逻辑，用一个最小 stub 顶掉（不改任何产品代码）。
const origLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') {
    return { clipboard: { writeText() {}, readText: () => '' }, app: {}, ipcMain: {}, session: {} };
  }
  return origLoad.apply(this, arguments);
};

const root = path.join(__dirname, '..');
const errors = [];
const ok = (cond, msg) => { if (!cond) errors.push(msg); };

// ---------- 1. 内置平台的能力声明 ----------
const { BUILTIN, normCaps } = require(path.join(root, 'lib', 'providers'));
const d = BUILTIN.find(p => p.id === 'doubao');
const w = BUILTIN.find(p => p.id === 'workbuddy');

ok(!!d, 'BUILTIN 缺少豆包');
ok(!!w, 'BUILTIN 缺少 WorkBuddy');
ok(d && d.caps && d.caps.refImages === true && d.caps.ecom, '豆包应声明「直接可传参考图 + 可跑电商」');
ok(w && w.caps && w.caps.refImages === 'foreground', 'WorkBuddy 必须声明 refImages:"foreground"（后台收不了图，只能临时挂主窗口传）');
ok(w && w.caps && w.caps.ecom === false, 'WorkBuddy 必须声明 ecom:false（电商第一步就要产品图 + 白底图文件）');
ok(w && w.caps && w.caps.text2image && w.caps.text2video, 'WorkBuddy 应支持纯文字出图 / 出片');

// 未声明 = 支持：用户自己加的通用平台不能被误拦
const c0 = normCaps(undefined);
ok(c0.refImages === true && c0.ecom && c0.text2image && c0.text2video, '未声明能力的平台应默认全支持');
ok(normCaps({ refImages: false }).refImages === false, 'normCaps 没保留显式 false');
ok(normCaps({ refImages: 'foreground' }).refImages === 'foreground', 'normCaps 把 foreground 降级成了 true（会误以为后台能传）');
ok(normCaps({}).ecom === true, 'normCaps 把未声明的 ecom 误判成不支持');

// ---------- 2. 调度判定（真跑 Pipeline 的方法） ----------
const { Pipeline } = require(path.join(root, 'lib', 'pipeline'));

const baseHost = {
  store: { all: () => [], get: () => null, save() {}, taskDir: () => '.' },
  log() {}, emit() {}, accounts: () => [], markQuota() {},
  providerOf: (a) => (a && a.p) || {},
  setActive() {}, ensureView: async () => null, view: () => null, releaseAccount() {},
  getRotation: () => 0, setRotation() {}, config: {}
};

const pl = new Pipeline(baseHost);
const accD = { id: 'a1', label: '豆包号', p: d };
const accW = { id: 'a2', label: 'WB号', p: w };
const accOld = { id: 'a3', label: '老数据号', p: { id: 'x', kind: 'generic' } };  // 无 caps

const needEcom = pl.taskNeeds({ params: { mode: 'ecom' } });
const needT2v = pl.taskNeeds({ params: { mode: 'other', videoKind: 't2v' } });
const needT2i = pl.taskNeeds({ params: { mode: 'other', videoKind: 't2i' } });
const needI2v = pl.taskNeeds({ params: { mode: 'other', videoKind: 'i2v' } });
const needI2i = pl.taskNeeds({ params: { mode: 'other', videoKind: 'i2i' } });

ok(needEcom.refImages && needEcom.ecom, '电商任务应要求参考图 + 电商能力');
ok(!needT2v.refImages, '文生视频不应要求参考图');
ok(!needT2i.refImages && needT2i.out === 'image', '文生图不应要求参考图且应出图');
ok(needI2v.refImages && needI2v.out === 'video', '参考生视频应要求参考图且出视频');
ok(needI2i.refImages && needI2i.out === 'image', '参考生图应要求参考图且出图');

ok(pl.suitable(accD, needEcom) === true, '豆包应能跑电商任务');
ok(pl.suitable(accW, needEcom) === false, 'WorkBuddy 不应被分到电商任务');
ok(pl.suitable(accW, needI2v) === true, 'WorkBuddy 声明了 foreground，参考生视频应可分配（走临时前台上传）');
ok(pl.suitable(accW, needT2v) === true, 'WorkBuddy 应能跑文生视频');
ok(pl.suitable(accW, needT2i) === true, 'WorkBuddy 应能跑文生图');
ok(pl.suitable(accOld, needEcom) === true, '没声明 caps 的老平台应默认可跑电商（不能误拦）');
// refImages:false 的平台（真正纯文字）不该被分到参考图任务
const accPure = { id: 'a4', label: '纯文字号', p: { id: 'p4', kind: 'generic', caps: { refImages: false } } };
ok(pl.suitable(accPure, needI2v) === false, 'refImages:false 的平台不应被分到参考图任务');

// allocAccount：只有 WorkBuddy 时，电商任务分不到号；参考图任务能分到（走前台）
const plOnlyW = new Pipeline(Object.assign({}, baseHost, { accounts: () => [accW] }));
ok(plOnlyW.allocAccount({ id: 't1', params: { mode: 'ecom' } }) === null,
  '只有 WorkBuddy 账号时，电商任务不该被分配到账号');
ok(plOnlyW.allocAccount({ id: 't2', params: { mode: 'other', videoKind: 't2v' } }) !== null,
  '只有 WorkBuddy 账号时，文生视频应该能分到号');
ok(plOnlyW.allocAccount({ id: 't3', params: { mode: 'other', videoKind: 'i2v' } }) !== null,
  '只有 WorkBuddy 账号时，参考生视频应能分到号（临时前台上传）');

// 混合账号：要参考图时优先「直接可传」的豆包号，别抢用户屏幕
const plMix = new Pipeline(Object.assign({}, baseHost, { accounts: () => [accW, accD] }));
const picked = plMix.allocAccount({ id: 't4', params: { mode: 'other', videoKind: 'i2v' } });
ok(picked && picked.id === 'a1', '混合账号下参考图任务应优先分给直接可传的豆包，实际=' + (picked && picked.id));

// ---------- 3. 源码要点：能力过滤贯穿调度 / 驱动 / 界面 ----------
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

const pipe = read('lib/pipeline.js');
['taskNeeds(', 'capsOf(', 'suitable(', 'hintNoAccount(', 'host: this.host']
  .forEach(k => ok(pipe.includes(k), 'pipeline.js 缺少 ' + k));
ok(/const caps = this\.capsOf\(acc\)/.test(pipe), 'runOtherTask 没有按账号能力调整参考图流程');
ok(pipe.includes("pIn.videoKind = pIn.videoKind === 'i2i' ? 't2i' : 't2v'"),
  'runOtherTask 未把参考类任务降级成纯文字版本');
ok(pipe.includes('caps.refImages\n      ?'), 'runOtherTask 未在平台收不了图时跳过上传');

const ui = read('task-ui.js');
['providerCapsList(', 'capsGate(', 'capsSummary(', 'applyCapsGate(', 'blockedMsg(']
  .forEach(k => ok(ui.includes(k), 'task-ui.js 缺少 ' + k));
ok(ui.includes('providerCaps'), '建任务面板没读账号的平台能力');

const ext = read('lib/ext.js');
['showForUpload', 'hideAfterUpload'].forEach(k => ok(ext.includes(k), 'ext.js 缺少 ' + k));

const drv = read('lib/workbuddy-driver.js');
['_uploadForeground(', '_nativeClick(', '_watchChooser(', '_verifyAttachments(', 'host.showForUpload', 'host.hideAfterUpload']
  .forEach(k => ok(drv.includes(k), 'workbuddy-driver.js 缺少 ' + k));
ok(drv.includes("type: 'mouseDown'") && drv.includes('sendInputEvent'),
  '临时前台上传没有用原生鼠标事件（离屏视图里 CDP 点击打空）');

const gen = read('lib/generic-agent.js');
ok(gen.includes('this.host = opts.host'), '通用驱动没有保存宿主引用，驱动拿不到临时前台能力');

const mainSrc = read('main.js');
ok(mainSrc.includes('providerCaps'), 'accounts:list 没把平台能力带给前端');

if (errors.length) {
  console.error('平台能力 / 调度过滤自检失败:');
  errors.forEach(e => console.error('  - ' + e));
  process.exit(1);
}
console.log('平台能力 / 调度过滤自检通过：三态能力（直接传 / 仅前台传 / 不可传）、电商任务不会落到 WorkBuddy、参考图任务优先给直接可传的号、临时前台上传链路齐全');
process.exit(0);
