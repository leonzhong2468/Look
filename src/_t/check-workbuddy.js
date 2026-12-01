// WorkBuddy 深度适配契约自检：确保它和豆包一样是「内置深度适配」
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const errors = [];
const ok = (cond, msg) => { if (!cond) errors.push(msg); };

// 1. 平台注册
const { BUILTIN } = require('../lib/providers');
const wb = BUILTIN.find(p => p.id === 'workbuddy');
ok(!!wb, 'BUILTIN 缺少 workbuddy');
if (wb) {
  ok(wb.kind === 'workbuddy', 'workbuddy 的 kind 不是深度适配');
  ok(wb.builtin === true, 'workbuddy 不是内置平台');
  ok(/workbuddy\.cn/.test(wb.chatUrl), 'workbuddy 对话页地址不对');
}

// 2. 页面探针接口（与豆包 __DB 对齐，并保留 __GEN 别名给驱动复用）
const probe = fs.readFileSync(path.join(root, 'lib', 'workbuddy-agent.js'), 'utf8');
const PROBE_API = [
  'loggedIn', 'needsLogin', 'userInfo', 'composer', 'composerValue',
  'sendBtn', 'newChatBtn', 'fileInputs', 'uploadEntry', 'uploadEntryDebug', 'plusDebug', 'uploadMenu', 'media',
  'composerDebug', 'bodyText', 'textAfter', 'tail', 'verifyBlock', 'confirmBtn',
  'needsConfirm', 'closeButtons', 'busyHints', 'downloadEntries', 'clickables'
];
PROBE_API.forEach(k => ok(new RegExp('\\b' + k + ':\\s*' + k + '\\b').test(probe), '探针缺少接口 ' + k));
ok(/window\.__GEN\s*=\s*WB/.test(probe), '探针没有 __GEN 别名，通用驱动会失效');

// 3. 驱动方法面：必须覆盖 GenericDriver 的全部方法（含等待结果 / 下载回收）
const { GenericDriver } = require('../lib/generic-agent');
const { WorkBuddyDriver } = require('../lib/workbuddy-driver');
const inst = Object.create(WorkBuddyDriver.prototype);
const methods = Object.getOwnPropertyNames(GenericDriver.prototype)
  .filter(n => n !== 'constructor' && typeof GenericDriver.prototype[n] === 'function');
methods.forEach(n => ok(typeof inst[n] === 'function', 'WorkBuddyDriver 缺少方法 ' + n));
ok(typeof inst.userInfo === 'function', 'WorkBuddyDriver 缺少账号识别方法 userInfo');

// 4. 登录链路（这是「页面已登录仍待登录」的根因修复）
const mainSrc = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
['AUTH_RE_GENERIC', 'PAGE_LOGIN_SCRIPT', 'async function hasLogin', 'recoverPendingLogin']
  .forEach(k => ok(mainSrc.includes(k), 'main.js 缺少登录修复点 ' + k));

// 5. 分派与界面
const pipe = fs.readFileSync(path.join(root, 'lib', 'pipeline.js'), 'utf8');
ok(pipe.includes("prov.kind === 'workbuddy'") && pipe.includes('workbuddy-driver'), 'pipeline 没接入 WorkBuddy 驱动');
const renderer = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');
ok(renderer.includes("p.kind === 'workbuddy'") || renderer.includes("'workbuddy'"), 'renderer 没识别 WorkBuddy 平台类型');

if (errors.length) {
  console.error('WorkBuddy 深度适配自检失败:');
  errors.forEach(e => console.error('  - ' + e));
  process.exit(1);
}
console.log(`WorkBuddy 深度适配自检通过：${PROBE_API.length} 个探针接口 / ${methods.length} 个驱动方法 / 登录、分派、界面全链路`);
