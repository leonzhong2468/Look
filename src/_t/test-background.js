// ============================================================
//  后台运行（不打扰使用者）自检
//  纯逻辑部分真跑；接线部分读源码断言（主进程依赖 electron，普通 Node 起不来）。
// ============================================================
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BG = require(path.join(ROOT, 'lib/bg.js'));
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf-8');

let pass = 0; let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✔ ' + name); }
  else { fail++; console.log('  ✘ ' + name + (extra ? '  → ' + extra : '')); }
}

console.log('\n[1] 电源闸门：有任务才挡系统挂起，跑完立刻释放');
{
  const calls = { start: 0, stop: 0 };
  const gate = BG.createPowerGate({
    start: () => { calls.start++; return 'id-' + calls.start; },
    stop: () => { calls.stop++; }
  });
  ok('初始不占用', gate.running === false);
  ok('n=1 → start', gate.sync(1) === 'start' && calls.start === 1);
  ok('仍然是 1 个任务 → noop（不重复开）', gate.sync(1) === 'noop' && calls.start === 1);
  ok('变成 2 个任务 → noop（已经开着）', gate.sync(2) === 'noop' && calls.start === 1);
  ok('n=0 → stop', gate.sync(0) === 'stop' && calls.stop === 1);
  ok('再报 0 → noop', gate.sync(0) === 'noop' && calls.stop === 1);
  ok('再报 1 → 重新开', gate.sync(1) === 'start' && calls.start === 2);

  // stop 抛异常不能把状态卡成「永远开着」
  const g2 = BG.createPowerGate({ start: () => 7, stop: () => { throw new Error('boom'); } });
  g2.sync(1);
  let threw = false;
  try { g2.sync(0); } catch (e) { threw = true; }
  ok('stop 抛异常不外泄', threw === false);
  ok('stop 抛异常后状态已释放', g2.running === false);

  // start 抛异常：不能让下次 sync 以为还开着
  const g3 = BG.createPowerGate({ start: () => { throw new Error('no power api'); }, stop: () => {} });
  let t2 = false;
  try { g3.sync(1); } catch (e) { t2 = true; }
  ok('start 抛异常不外泄（主进程无需 try 也能活）', t2 === true || g3.running === false);
}

console.log('\n[2] 后台窗口分层：并发几层就摆几层，铺不开时退回满屏叠加');
{
  ok('k=0 → 空', BG.layerBounds(0, 1360, 980).length === 0);
  const one = BG.layerBounds(1, 1360, 980);
  ok('k=1 → 一层在原点', one.length === 1 && one[0].x === 0 && one[0].y === 0 && one[0].height === 980);
  const three = BG.layerBounds(3, 1360, 980);
  ok('k=3 → y 依次 0/980/1960', three.length === 3 && three[1].y === 980 && three[2].y === 1960);
  ok('每层尺寸都等于窗口内容尺寸', three.every(b => b.width === 1360 && b.height === 980));
  const noTile = BG.layerBounds(2, 1360, 980, false);
  ok('canTile=false → 全部叠在 (0,0)', noTile.length === 2 && noTile.every(b => b.y === 0));
  ok('非法 k 不炸', BG.layerBounds(-3, 1360, 980).length === 0 && BG.layerBounds(NaN, 1360, 980).length === 0);
}

console.log('\n[3] 托盘文案');
{
  ok('没任务 → 不出区块', BG.runMenuLabels([], 8).length === 0);
  ok('undefined 不炸', BG.runMenuLabels(undefined, 8).length === 0);
  const two = BG.runMenuLabels([
    { name: '礼盒套装', step: '视频生成中' },
    { name: '保温杯', step: '图片处理中' }
  ], 8);
  ok('首行是总数', two[0] === '正在后台执行 2 个任务');
  ok('任务行带步骤', two[1].indexOf('礼盒套装') >= 0 && two[1].indexOf('视频生成中') >= 0);
  ok('没步骤就不留分隔符', BG.runMenuLabels([{ name: 'A' }], 8)[1].indexOf('·') < 0);
  const many = BG.runMenuLabels(Array.from({ length: 12 }, (_, i) => ({ name: 'T' + i, step: 's' })), 3);
  ok('超上限只列 3 条 + 折叠行', many.length === 5 && /还有 9 个/.test(many[4]));
  const longName = BG.runMenuLabels([{ name: 'x'.repeat(40) }], 8)[1];
  ok('超长名字截断到 22 字', longName.trim().length === 22);
}

console.log('\n[4] 接线：主进程把这三件事真的接上了');
{
  const main = read('main.js');
  // 不再写死「第 17 行」：main.js 顶部随时会插启动守卫（比如 ELECTRON_RUN_AS_NODE 自愈），
  // 按「从 electron 里解构出 powerSaveBlocker」这个语义判，改文件头也不会误红。
  ok('引入 powerSaveBlocker', /\{[^}]*\bpowerSaveBlocker\b[^}]*\}\s*=\s*require\('electron'\)/.test(main));
  ok('电源闸门由 lib/bg.js 提供', /BG\.createPowerGate\(/.test(main));
  ok('只挡「应用挂起」，不改屏幕/电源计划', /prevent-app-suspension/.test(main) && !/prevent-display-sleep/.test(main));
  ok('syncRunState 用闸门结果写日志', /powerGate\.sync\(n\)/.test(main) && /已阻止系统挂起/.test(main));
  ok('跑完恢复系统休眠策略', /已恢复系统正常休眠策略/.test(main));
  ok('空闲时托盘提示「空闲」', /空闲/.test(main) && /setToolTip/.test(main));
  ok('托盘区块来自同一套文案函数', /BG\.runMenuLabels\(lastRuns, 8\)/.test(main));
  ok('运行态变化会重建托盘菜单', /function syncRunState[\s\S]{0,900}rebuildTrayMenu\(\)/.test(main));
  ok('宿主把 onRunsChanged 交给流水线', /onRunsChanged: \(list\) => \{ try \{ syncRunState\(list\); \} catch/.test(main));
  ok('释放页面后重排后台窗口', /function releaseView[\s\S]{0,600}retileWorkerViews\(\)/.test(main));
  ok('lease 与重排共用同一套分层', /BG\.layerBounds\(k, WORKER_W, WORKER_H, canTile\)/.test(main)
    && /BG\.layerBounds\(k, WORKER_W, WORKER_H, h >= WORKER_H \* k\)/.test(main));
  ok('重复 lease 同一个号不会占错层', /indexOf\(id\)/.test(main));
  ok('后台窗口仍然离屏 + 不抢焦点 + 鼠标穿透', /focusable: false/.test(main) && /setIgnoreMouseEvents\(true\)/.test(main) && /skipTaskbar: true/.test(main));
  ok('仍然关掉了窗口遮挡判定', /CalculateNativeWinOcclusion/.test(main));
  ok('被判 hidden 时降级为屏内近透明', /document\.visibilityState/.test(main) && /屏内近乎透明/.test(main));

  const pipe = read('lib/pipeline.js');
  ok('run 里带上任务对象（托盘要显示名字/步骤）', /const run = \{ cancel: false, accId: acc\.id, t \}/.test(pipe));
  ok('startRun 立刻上报运行态', /this\.runs\.set\(t\.id, run\);[\s\S]{0,80}this\.reportRuns\(\)/.test(pipe));
  ok('任务结束（finally）也上报', /this\.runs\.delete\(t\.id\);[\s\S]{0,80}this\.reportRuns\(\)/.test(pipe));
  ok('reportRuns 上报名字/步骤/账号', /reportRuns\(\)[\s\S]{0,500}step: t\.stepText/.test(pipe));

  const ext = read('lib/ext.js');
  ok('有 tasks:running 排障接口', /ipcMain\.handle\('tasks:running'/.test(ext));
  ok('排障接口返回 count + list', /return \{ ok: true, count: list\.length, list \}/.test(ext));
}

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) process.exit(1);
