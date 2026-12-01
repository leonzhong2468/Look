// 回归：豆包页面加载超时（ERR_TIMED_OUT / ERR_CONNECTION_CLOSED）不能让任务直接失败
// 运行：node _t/test-nav-retry.js
const fs = require('fs');
const path = require('path');
const Module = require('module');

const origLoad = Module._load;
Module._load = function (req) {
  if (req === 'electron') return { clipboard: { readText: () => '', writeText: () => {} } };
  return origLoad.apply(this, arguments);
};
const { Driver } = require('../lib/driver.js');
Module._load = origLoad;

const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}

function makeView(opts = {}) {
  const calls = { load: [], js: [], log: [] };
  const wc = {
    isDestroyed: () => false,
    loadURL: async (url, options) => {
      calls.load.push({ url, options });
      if (opts.rejectFirst && calls.load.length === 1) {
        throw new Error("ERR_TIMED_OUT (-7) loading 'https://www.doubao.com/chat/'");
      }
      if (opts.rejectAll) throw new Error('ERR_CONNECTION_CLOSED (-100) loading ' + url);
      if (opts.rejectSecond && calls.load.length === 2) throw new Error('ERR_TIMED_OUT (-7) loading ' + url);
    },
    executeJavaScript: async (code) => {
      const s = String(code);
      calls.js.push(s.slice(0, 80));
      if (/composer\(\)/.test(s)) {
        if (opts.throwOnce && !calls.threw) { calls.threw = true; throw new Error('Execution context was destroyed'); }
        if (opts.composerOnlyUrl) return calls.load.at(-1) && calls.load.at(-1).url === opts.composerOnlyUrl ? { x: 1, y: 2 } : null;
        return opts.composer === false ? null : { x: 1, y: 2 };
      }
      if (/popupClose/.test(s)) return null;
      if (/location\.pathname/.test(s)) return '/chat/';
      return null;
    }
  };
  return { view: { webContents: wc }, calls };
}

(async () => {
  console.log('1) waitComposer 探针在导航中抛错不能冒泡');
  {
    const { view } = makeView({ throwOnce: true });
    const drv = new Driver(view, {});
    const c = await drv.waitComposer(500);
    ok('执行上下文销毁后继续探测并返回输入框', !!c);
  }

  console.log('2) loadURL 抛 ERR_TIMED_OUT 但输入框可用 → 算成功');
  {
    const { view, calls } = makeView({ rejectFirst: true });
    let retried = false;
    view.__retryTimer = setTimeout(() => { retried = true; }, 5);
    view.__retries = 1;
    const drv = new Driver(view, { log: m => calls.log.push(m) });
    let err = null, ret = null;
    try { ret = await drv.openNewChat('https://www.doubao.com/chat/'); } catch (e) { err = e; }
    ok('没有把超时异常抛给任务层', !err, err && err.message);
    ok('返回 true（以输入框为准）', ret === true);
    ok('只导航一次（主地址已可用）', calls.load.length === 1, '实际 ' + calls.load.length);
    ok("使用 waitUntil:'domcontentloaded'", calls.load[0].options && calls.load[0].options.waitUntil === 'domcontentloaded');
    ok('日志记录了超时但不判失败', calls.log.some(m => /load 事件未完成/.test(m)));
    await sleep(30);
    ok('取消了主进程排队中的自动重载', !retried && view.__retryTimer === null);
    ok('重置重试计数', view.__retries === 0);
  }

  console.log('3) 主地址没有输入框 → 自动换首页重试');
  {
    const { view, calls } = makeView({ composerOnlyUrl: 'https://www.doubao.com/' });
    const drv = new Driver(view, { log: m => calls.log.push(m) });
    const origWait = Driver.prototype.waitComposer;
    Driver.prototype.waitComposer = async function () {
      // 缩短等待，专门验证 openNewChat 的换地址循环
      for (let i = 0; i < 2; i++) {
        let c = null; try { c = await this.js('(window.__DB ? __DB.composer() : null)'); } catch (e) {}
        if (c) return c;
        await sleep(10);
      }
      return null;
    };
    let ret;
    try { ret = await drv.openNewChat('https://www.doubao.com/chat/'); }
    finally { Driver.prototype.waitComposer = origWait; }
    ok('备用地址成功', ret === true);
    ok('依次尝试了两个地址', calls.load.length === 2 && calls.load[1].url === 'https://www.doubao.com/', JSON.stringify(calls.load.map(x => x.url)));
  }

  console.log('4) 两个地址都没有输入框 → 返回 false 交给上层续跑');
  {
    const { view, calls } = makeView({ composer: false, rejectAll: true });
    const drv = new Driver(view, { log: m => calls.log.push(m) });
    const origWait = Driver.prototype.waitComposer;
    Driver.prototype.waitComposer = async function () { return null; };
    let ret;
    try { ret = await drv.openNewChat('https://www.doubao.com/chat/'); }
    finally { Driver.prototype.waitComposer = origWait; }
    ok('返回 false', ret === false);
    ok('两次导航都尝试过', calls.load.length === 2);
  }

  console.log('5) 流水线把网络错误归入"自动续跑"而不是直接失败');
  {
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'pipeline.js'), 'utf8');
    ok('续跑正则覆盖 ERR_TIMED_OUT', /ERR_TIMED_OUT/.test(src));
    // Look 把这条写成了更宽的 `ERR_CONNECTION_`（不带分组），任何 ERR_CONNECTION_* 都算，
    // 行为上比旧项目的 `ERR_CONNECTION_(CLOSED|RESET|REFUSED|ABORTED)` 更全 —— 断言按本条口径放宽。
    const coversClosed = /ERR_CONNECTION_\(CLOSED\|RESET\|REFUSED\|ABORTED\)/.test(src)
      || /ERR_CONNECTION_CLOSED/.test(src)
      || /ERR_CONNECTION_(?!\()/.test(src);
    ok('续跑正则覆盖 ERR_CONNECTION_CLOSED', coversClosed);
    const start = src.indexOf('} else if (!run.cancel &&');
    const end = src.indexOf('} else if (!run.cancel) {', start);
    ok('网络错误判定仍在 autoRetry<2 分支内', /autoRetry \|\| 0\) < 2/.test(src.slice(start, end)));
  }

  console.log('6) 并发挤压/加载慢：输入框没出现先等 5 秒再试一次（不立刻判失败）');
  {
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'pipeline.js'), 'utf8');
    const drv = fs.readFileSync(path.join(__dirname, '..', 'lib', 'driver.js'), 'utf8');
    const start = src.indexOf('async runTask');
    const end = src.indexOf('async processOneImage', start);
    const head = src.slice(start, end);
    ok('单图/主流程：失败先等 5s 再开一次', /并发挤压\/加载慢），等 5s 再试一次/.test(head) && /第二次打开新对话成功/.test(head));
    ok('批量：同样等 5s 再试一次',
      /批量：新对话没打开（多半是并发挤压\/加载慢），等 5s 再试一次/.test(src));
    ok('输入框等待加长（首次 55s / 备用地址 25s）',
      /waitComposer\(i === 0 \? 55000 : 25000\)/.test(drv));
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
