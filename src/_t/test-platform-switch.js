// 平台开关回归（11-30）
// 需求原文：「账号界面总加入各平台的开关，打开就是使用对应的 AI 平台，不使用其他平台，
//           避免冲突，以后添加其他 AI 平台时自动适配」
//
// 这里钉死四件事：
//   ① ProviderStore 的开关真的落盘、重启后还在、指向已删平台会自动回落「全部平台」
//   ② filterByActive 的过滤语义（独占 + 正在跑的号放行）
//   ③ 调度层真的按开关过滤（accountsForPipeline 不再无条件返回全部账号）
//   ④ 界面开关是「按平台列表生成」的，不是写死豆包/WorkBuddy —— 新加平台自动出现
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const RENDER_SRC = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf-8').replace(/\r\n/g, '\n');
const MAIN_SRC = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf-8').replace(/\r\n/g, '\n');
const EXT_SRC = fs.readFileSync(path.join(ROOT, 'lib/ext.js'), 'utf-8').replace(/\r\n/g, '\n');
const PIPE_SRC = fs.readFileSync(path.join(ROOT, 'lib/pipeline.js'), 'utf-8').replace(/\r\n/g, '\n');
const PRELOAD_SRC = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf-8').replace(/\r\n/g, '\n');
const PROV = require('../lib/providers');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}
function sec(t) { console.log('\n' + t); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'look-psw-'));

// ---------- 1) ProviderStore：落盘 / 重启保留 / 失效回落 ----------
sec('1) 平台开关的持久化');
{
  const file = path.join(tmp, 'providers.json');
  const a = new PROV.ProviderStore(file);
  ok('默认是「全部平台」（老用户不改变行为）', a.getActive() === '', JSON.stringify(a.getActive()));

  const r1 = a.setActive('doubao');
  ok('能打开豆包的开关', r1.ok && r1.active === 'doubao', JSON.stringify(r1));

  const b = new PROV.ProviderStore(file);   // 模拟重启
  ok('重启后开关状态还在（不是只存内存）', b.getActive() === 'doubao', JSON.stringify(b.getActive()));

  const bad = b.setActive('not-exist');
  ok('打开不存在的平台会被拒绝', !bad.ok && b.getActive() === 'doubao', JSON.stringify(bad));

  const off = b.setActive('');
  ok('传空串 = 恢复全部平台', off.ok && b.getActive() === '', JSON.stringify(off));

  // 自建平台（开关要跟着平台一起落盘）
  const add = b.add({ id: 'deepseek', name: 'DeepSeek', chatUrl: 'https://chat.deepseek.com/' });
  ok('能加一个自建平台', add.ok, JSON.stringify(add));
  b.setActive('deepseek');
  const c = new PROV.ProviderStore(file);
  ok('自建平台也能开关，且重启保留', c.getActive() === 'deepseek', c.getActive());

  c.remove('deepseek');
  ok('删掉正在开关的平台 → 自动回到全部平台（否则任务永远等不到号）', c.getActive() === '', c.getActive());
}

// ---------- 2) filterByActive 语义 ----------
sec('2) 过滤语义：独占 + 在跑的号放行');
{
  const list = [
    { id: 'd1', providerId: 'doubao' },
    { id: 'd2', providerId: 'doubao', pending: true },
    { id: 'w1', providerId: 'workbuddy' },
    { id: 'x1' }                                  // 没写 providerId 的老数据 = 豆包
  ];
  ok('没开开关 → 一个都不少', PROV.filterByActive(list, '', []).length === 4);
  const onlyD = PROV.filterByActive(list, 'doubao', []);
  ok('开豆包 → 只剩豆包号（含老数据）', onlyD.map(a => a.id).join(',') === 'd1,d2,x1', onlyD.map(a => a.id).join(','));
  const onlyW = PROV.filterByActive(list, 'workbuddy', []);
  ok('开 WorkBuddy → 只剩 WorkBuddy 号', onlyW.map(a => a.id).join(',') === 'w1');
  const keepBusy = PROV.filterByActive(list, 'workbuddy', ['d1']);
  ok('正在跑的豆包号即使开关切到别家也放行（不打断任务）', keepBusy.map(a => a.id).sort().join(',') === 'd1,w1', keepBusy.map(a => a.id).join(','));
  ok('传 Set 也认', PROV.filterByActive(list, 'workbuddy', new Set(['d1'])).length === 2);
  ok('不存在的平台 → 只剩在跑的号', PROV.filterByActive(list, 'ghost', []).length === 0);
}

// ---------- 3) 调度层真的接了 ----------
sec('3) 调度层接线');
ok('accountsForPipeline 用 filterByActive 过滤', /filterByActive\(loadAccounts\(\)/.test(EXT_SRC));
ok('过滤时放行正在跑的号', /pipeline\.busyIds/.test(EXT_SRC) && /busy\.add/.test(EXT_SRC));
ok('pipeline 提供 busyIds', /busyIds\(\)\s*\{/.test(PIPE_SRC) && /this\.runs\.values\(\)/.test(PIPE_SRC));
ok('等不到号时能说清是「平台开关只开了 X」', /平台开关只开了/.test(PIPE_SRC));
ok('宿主把当前平台报给调度层', /activeProvider:\s*activePlatform/.test(EXT_SRC));

// ---------- 4) IPC / preload 契约 ----------
sec('4) IPC 契约');
ok('主进程有 providers:active', /ipcMain\.handle\('providers:active'/.test(MAIN_SRC));
ok('主进程有 providers:setActive', /ipcMain\.handle\('providers:setActive'/.test(MAIN_SRC));
ok('切换后落盘并通知界面', /providers:setActive[\s\S]{0,400}pushToRenderer\('providers:changed'/.test(MAIN_SRC));
ok('preload 暴露 providerActive / providerSetActive', /providerActive:/.test(PRELOAD_SRC) && /providerSetActive:/.test(PRELOAD_SRC));
ok('preload 有 providers:changed 订阅', /onProvidersChanged:/.test(PRELOAD_SRC));
ok('调度层可被查询（排障能看到开关后的真实派单范围）', /accounts:forPipeline/.test(EXT_SRC) && /accountsForPipeline:/.test(PRELOAD_SRC));

// ---------- 5) 界面：按平台列表生成，不写死 ----------
sec('5) 账号页开关（自动适配新平台）');
ok('账号页渲染了平台开关块', /providerSwitchBlock\(\)/.test(RENDER_SRC));
ok('开关行是遍历 state.providers 生成的（新平台自动出现）', /state\.providers\.forEach\(\(p\) => \{[\s\S]{0,600}psw/.test(RENDER_SRC));
ok('开关是独占语义（打开一个 = 传它的 id，关掉 = 传空）',
  /input\.checked \? p\.id : ''/.test(RENDER_SRC) && /providerSetActive\(next\)/.test(RENDER_SRC));
ok('列表按开关过滤（看到的和会派单的一致）', /state\.accounts\.filter\(\(a\) => \(a\.providerId \|\| 'doubao'\) === only\)/.test(RENDER_SRC));
ok('平台列表变了会刷新开关', /onProvidersChanged[\s\S]{0,220}refreshProviders\(\)/.test(RENDER_SRC));
ok('平台开关开着时「添加账号」默认加该平台', /p\.id === state\.activeProvider/.test(RENDER_SRC));
ok('有开关样式', /\.psw\.on/.test(fs.readFileSync(path.join(ROOT, 'style.css'), 'utf-8')));

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
process.exit(fail ? 1 : 0);
