// 产出推送路径回归（2026-11-30 面具任务：视频已落盘但产出区 0 FILES）
// 上一轮 test-outputs 只测 collectMedia 纯函数，没测「pipeline.pub → emit task:update
// → renderer 覆盖 state.tasks」这条真实链路，结果 pipeline 的浅拷贝把带 media 的对象
// 覆盖掉。这里 mock electron 后真跑 Pipeline，验证推给界面的对象确实带产出清单。
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf-8').replace(/\r\n/g, '\n');

const origLoad = Module._load;
Module._load = function (req) {
  if (req === 'electron') return { clipboard: { readText: () => '', writeText: () => {} } };
  return origLoad.apply(this, arguments);
};
const { Pipeline } = require('../lib/pipeline');
Module._load = origLoad;

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}
function sec(t) { console.log('\n' + t); }

// 真任务数据（存在就用，不存在用等价假数据，保证测试在任何机器都能跑）
let realTask = null;
try {
  const j = JSON.parse(fs.readFileSync('D:/Look/userdata/tasks/tasks.json', 'utf8'));
  const arr = Array.isArray(j) ? j : (j.tasks || Object.values(j));
  realTask = arr.find(t => t && t.id === 'tmx30mh7rdzd');
} catch (e) {}
const fakeTask = realTask || {
  id: 't-pub-route', status: 'review',
  video: 'D:/Look/userdata/tasks/files/x/fake.mp4',
  promptFile: 'D:/Look/userdata/tasks/files/x/p.txt'
};

sec('1) pipeline.pub() 委托宿主注入的完整投影');
{
  const hostPub = (t) => ({
    ...t,
    media: [{ kind: 'video', path: t.video, url: 'file:///fake' }],
    mediaHint: '来自宿主', fromHost: true
  });
  const p = new Pipeline({ pub: hostPub, store: { save() {} }, emit() {}, log() {} });
  const out = p.pub(fakeTask);
  ok('pub() 走宿主注入的投影', out.fromHost === true);
  ok('pub() 结果带 media', Array.isArray(out.media) && out.media.length > 0);
  ok('pub() 结果带 mediaHint', out.mediaHint === '来自宿主');
}

sec('2) log()/update()/enqueue() 推 task:update 时都带 media');
{
  const pushes = [];
  const hostPub = (t) => ({ ...t, media: ['M'], mediaHint: 'H' });
  const host = {
    pub: hostPub,
    emit: (ch, payload) => pushes.push({ ch, payload }),
    log: () => {},
    store: { save() {}, get: (id) => ({ id, status: 'paused' }) }
  };
  const p = new Pipeline(host);
  p.tick = () => {}; // 不触发真实调度
  const t = { id: 't-route-2', status: 'running', logs: [] };
  p.update(t, { stepText: '视频完成' });
  p.log(t, '一条日志');
  ok('update + log 推了 2 次 task:update', pushes.filter(x => x.ch === 'task:update').length === 2);
  ok('推的对象全部带 media', pushes.every(x => x.payload && Array.isArray(x.payload.media)));
  ok('推的对象全部带 mediaHint', pushes.every(x => x.payload && x.payload.mediaHint === 'H'));
  p.enqueue('t-route-3');
  const last = pushes[pushes.length - 1];
  ok('enqueue 推的对象也带 media', !!(last && last.ch === 'task:update' && Array.isArray(last.payload.media)));
}

sec('3) 无宿主时回退浅拷贝（自检 / 单独跑流水线兼容）');
{
  const p = new Pipeline({ emit() {}, store: { save() {} } });
  const out = p.pub({ id: 'x', _drv: 'secret', status: 'review' });
  ok('回退：保留普通字段', out.id === 'x' && out.status === 'review');
  ok('回退：剥掉 _drv', !('_drv' in out));
}

sec('4) 接线断言：ext.js 注入 + pipeline 委托 + renderer 覆盖');
{
  const EXT = read('lib/ext.js');
  const PIPE = read('lib/pipeline.js');
  const RENDER = read('renderer.js');
  ok('ext.js 构造 Pipeline 传 pub: pubTask', /new\s+Pipeline\(\{[\s\S]{0,300}?pub:\s*\(t\)\s*=>\s*pubTask\(t\)/.test(EXT));
  ok('pipeline.pub 委托 this.host.pub', /pub\(t\)\s*\{[\s\S]{0,400}?this\.host\.pub\(t\)/.test(PIPE));
  ok('renderer 收到 update 直接替换（所以必须带投影）', /state\.tasks\[i\]\s*=\s*t/.test(RENDER));
}

sec('5) 真任务数据：面具任务投影后确实含视频');
{
  const { collectMedia } = require('../lib/media');
  if (realTask) {
    const m = collectMedia(realTask);
    ok('面具任务产出含视频', m.some(x => x.kind === 'video'), m.map(x => x.kind).join(','));
    ok('面具任务产出 5 项', m.length === 5, String(m.length));
    ok('主展示是视频（最后一项）', m[m.length - 1].kind === 'video');
  } else {
    ok('找到面具任务真数据', false, 'tasks.json 里没有 tmx30mh7rdzd');
  }
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
