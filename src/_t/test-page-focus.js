// 「看页面 / 点账号」焦点回归（11-30，对齐旧项目第 30 条）
// 需求原文（旧项目）：「点运行中任务『看页面』，右侧却显示另一个账号；账号点了没反应」。
//
// Look 这边的等价风险有三条，任何一条成立都会表现成「点了没反应 / 点 A 显示 B」：
//   ① 「看页面」不带账号 id → 后端只能猜「流水线正在跑的号」，多任务并发时猜错；
//   ② 从账号矩阵点开某个号时没有把界面模式切成「页面」（uiMode 停在 tasks）：
//      窗口缩放时 syncBounds 直接 return，内嵌页面不会跟着变大；
//   ③ 回到看板时只把「正在跑的那一个号」送回后台窗口，其他被占用的号留在主窗口
//      摘下来的状态 → 渲染进程变 hidden → 那条任务的输入框退化成不可交互副本。
//
// 另外钉死「ELECTRON_RUN_AS_NODE 启动自愈」：这个变量存在时 exe 会被当成纯 Node，
// 不建窗口、不写日志，双击就是一闪而过。必须在加载 electron 之前拦掉并重拉 GUI。
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf-8').replace(/\r\n/g, '\n');
const MAIN = read('main.js');
const EXT = read('lib/ext.js');
const PRELOAD = read('preload.js');
const RENDER = read('renderer.js');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}
function sec(t) { console.log('\n' + t); }
const between = (src, a, b) => {
  const i = src.indexOf(a);
  if (i < 0) return '';
  const j = src.indexOf(b, i + a.length);
  return j < 0 ? src.slice(i) : src.slice(i, j);
};

// ---------- 1) setUiMode：显式 id + 焦点锁 + 优先级 ----------
sec('1) setUiMode 的焦点语义（旧项目第 30 条）');
{
  const body = between(EXT, 'function setUiMode', '\n  // ---------- 账号 ----------');
  ok('accepts object 入参（兼容 setMode({mode,accountId})）', /\{ mode: arg \}|\{ mode: arg\}/.test(body) || /typeof arg === 'object'/.test(body));
  ok('显式 accountId 优先于「正在跑的号」', /want \|\| focusAccountId \|\| getAutoId\(\) \|\| getActiveId\(\)/.test(body), body.slice(0, 80));
  ok('声明了 focusAccountId 焦点锁', /let focusAccountId = null/.test(EXT));
  ok('传了 want 就锁焦', /if \(want\) focusAccountId = want/.test(body));
  ok('回看板清焦点（下次进页面重新挑号）', /focusAccountId = null/.test(between(body, "uiMode === 'tasks'", 'return uiMode;')));
  ok('回看板把**所有**被占用的号送回后台', /for \(const id of \(leasedIds \? leasedIds\(\) : \[\]\)\)/.test(body));
  ok('送回后台用 silent（不把界面弹回看板）', /leaseView\(id, \{ mode: 'worker', silent: true \}\)/.test(body));
  ok('支持 quiet（调用方已提示过就不重复弹 toast）', /const quiet = opt\.quiet === true/.test(body) && /if \(!quiet\) \{/.test(body));
  ok('IPC 转发参数而不是只传 mode', /ipcMain\.handle\('ui:setMode', \(e, arg\) => setUiMode\(arg\)\)/.test(EXT));
}

// ---------- 2) 「看页面」链路带 id ----------
sec('2) 「看页面」/ 点账号 都带账号 id');
{
  ok('tasks:showPage 成功后锁焦到任务账号', /focusAccountId = accId;/.test(EXT), '没锁焦就会退回「正在跑的号」');
  ok('accounts:select 同步界面模式 + 显式 id',
    /ipcMain\.handle\('accounts:select'[\s\S]{0,400}setUiMode\(\{ mode: 'doubao', accountId: id, quiet: true \}\)/.test(MAIN));
  ok('accounts:select 仍然只改一次高亮（不重复 toast）', /quiet: true/.test(MAIN));
  ok('preload setMode 支持可选 accountId', /setMode: \(m, accountId\) => ipcRenderer\.invoke\('ui:setMode', accountId \? \{ mode: m, accountId \} : m\)/.test(PRELOAD));
  const toggle = between(RENDER, 'async function togglePage()', '\n// 平台编辑');
  ok('看页面失败兜底也带 id（两处）', (toggle.match(/api\.setMode\('doubao', id\)/g) || []).length >= 2, '兜底不带 id = 并发时点 A 显示 B');
  ok('兜底没有残留不带 id 的 setMode(\'doubao\')', !/api\.setMode\('doubao'\)/.test(toggle));
  ok('从账号矩阵点开 = 进页面（enterLivePage 在 accountsSelect 之前）',
    /enterLivePage\(\);[\s\S]{0,160}api\.accountsSelect\(id\)/.test(RENDER));
}

// ---------- 3) 缩放要跟着当前模式走 ----------
sec('3) 页面视图尺寸同步');
{
  ok('syncBounds 只在「看板模式」才跳过（页面模式下要跟着窗口变）',
    /if \(ext && ext\.isTasksMode\(\)\) return;/.test(MAIN));
  ok('isTasksMode 依赖 uiMode（点账号后会变成 doubao）', /isTasksMode: \(\) => uiMode === 'tasks'/.test(EXT));
}

// ---------- 4) ELECTRON_RUN_AS_NODE 启动自愈 ----------
sec('4) ELECTRON_RUN_AS_NODE 启动自愈（血泪坑）');
{
  const gi = MAIN.indexOf("if (process.env.ELECTRON_RUN_AS_NODE)");
  const ei = MAIN.indexOf("require('electron')");
  ok('有环境变量守卫', gi >= 0);
  ok('守卫在 require(\'electron\') **之前**（否则已经晚了）', gi >= 0 && gi < ei, 'guard=' + gi + ' electron=' + ei);
  ok('清掉变量再重拉（子进程不能再带它）', /delete env0\.ELECTRON_RUN_AS_NODE/.test(MAIN));
  ok('只重拉一次（LOOK_GUI_RELAUNCH 防无限套娃）',
    /env0\.LOOK_GUI_RELAUNCH = '1'/.test(MAIN) && /if \(!process\.env\.LOOK_GUI_RELAUNCH\)/.test(MAIN));
  ok('重拉用 detached + stdio ignore（不挂在终端上）', /detached: true, stdio: 'ignore'/.test(MAIN));
  ok('留一条可查记录 userdata/_run-as-node.txt', /_run-as-node\.txt/.test(MAIN));
  ok('守卫生效时立即退出，不继续按 Node 跑主进程', /process\.exit\(0\);/.test(between(MAIN, 'if (process.env.ELECTRON_RUN_AS_NODE)', "const { app,")));
}

// ---------- 5) 会话侧不该再有「只送一个号」的旧写法 ----------
sec('5) 没有残留的「只送回 getAutoId 一个号」');
{
  const body = between(EXT, 'function setUiMode', '\n  // ---------- 账号 ----------');
  ok('tasks 分支不写 const auto = getAutoId() 那套', !/const auto = getAutoId\(\);\s*if \(auto && isLeased\(auto\)\)/.test(body));
  ok('leasedIds 由 deps 注入（不是自己乱算）', /leasedIds\s*\n?\s*\} = deps;/.test(EXT) || /leasedIds/.test(EXT.slice(0, 1600)));
}

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
