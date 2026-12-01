// 回归：发送时序 / 发送失败自愈（2026-11-28 第 43 条）
// 真机事故：参数确认卡还在流式输出时就发「确认，直接开始生成」，豆包把这条丢掉
// （气泡旁红感叹号），编辑器却被清空 → 旧逻辑判「已提交」，白等到 20 分钟超时。
// 这里锁住四件事：① 发之前等这一轮说完 ② 发完验证真的到了豆包那边
//                ③ 没到就退避重发（长文本请求不靠「静默」重发，避免重复下单）
//                ④ 确认语没到就不能 markAnswered（否则 3 分钟去重把重试机会堵死）
// 运行：node _t/test-send-retry.js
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

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}

function makeDriver(state) {
  const view = { webContents: { isDestroyed: () => false, executeJavaScript: async () => null } };
  const drv = new Driver(view, { log: () => {} });
  drv.logs = [];
  drv.log = m => drv.logs.push(String(m));
  drv.enterCalls = 0;
  drv.enterText = async txt => {
    drv.enterCalls++;
    return { ok: true, len: String(txt).length };
  };
  drv.submit = async () => ({ ok: true, by: 'cleared' });
  drv.probe = async () => ({ busy: (state.busyFn ? state.busyFn(drv.enterCalls) : state.busy) || [] });
  // 页面探针：按表达式内容返回不同数据
  drv.js = async expr => {
    const s = String(expr);
    if (/sendFailed/.test(s)) return state.fail ? state.fail() : null;
    if (/mine: __DB\.lastIsMine/.test(s)) {
      state.nowCalls = (state.nowCalls || 0) + 1;
      return state.now ? state.now(state.nowCalls) : { len: 10, n: 1, mine: true };
    }
    if (/__DB\.aiLen\(\), n: __DB\.msgList/.test(s)) return state.base || { len: 10, n: 1 };
    if (/lastMsg/.test(s)) return state.lastMsg || '确认后我再开始生成视频。';
    if (/needsConfirm/.test(s)) return state.asking !== false;
    if (/markAnswered/.test(s)) { state.answered = (state.answered || 0) + 1; state.answeredWith = s; return 1; }
    if (/aiLen\(\), busy: __DB\.busy/.test(s)) return state.stream ? state.stream() : { len: 0, busy: [] };
    return null;
  };
  return drv;
}

(async () => {
  console.log('1) 发完豆包马上有动静 → 一次就成功');
  {
    const drv = makeDriver({ busy: ['生成中'] });
    drv.waitStreamEnd = async () => ({ ok: true, waited: 80, len: 20 });
    const r = await drv.sendTextChecked('确认，直接开始生成，不要再问我。', { tries: 3, verifyMs: 1500, label: '确认语' });
    ok('ok=true', r.ok);
    ok('第 1 次就到达', r.tries === 1, JSON.stringify(r));
    ok('只输入一次', drv.enterCalls === 1, String(drv.enterCalls));
  }

  console.log('2) 第一次被判发送失败（红感叹号）→ 自动重发并成功');
  {
    let n = 0;
    // sendTextChecked 发之前会先探一次（fail0），那次必须返回 null，才算「新出现的失败」
    const drv = makeDriver({
      fail: () => (drv.enterCalls >= 1 && n++ === 0 ? { why: 'icon', x: 10, y: 10 } : null),
      busyFn: c => (c > 1 ? ['生成中'] : []),
      now: () => ({ len: 10, n: 1, mine: true })
    });
    drv.waitStreamEnd = async () => ({ ok: true, waited: 50, len: 2 });
    const r = await drv.sendTextChecked('确认，直接开始生成，不要再问我。', { tries: 3, verifyMs: 1500, backoffMs: 5 });
    ok('ok=true', r.ok, JSON.stringify(r));
    ok('第 2 次到达', r.tries === 2, JSON.stringify(r));
    ok('日志写了「没到豆包」', drv.logs.some(l => /没到豆包/.test(l)), drv.logs.join(' | '));
    ok('日志写了重发', drv.logs.some(l => /重发/.test(l)), drv.logs.join(' | '));
  }

  console.log('3) 三次都毫无反应 → 判定没发出去，不装成功');
  {
    const drv = makeDriver({ busy: [], now: () => ({ len: 10, n: 1, mine: true }) });
    drv.waitStreamEnd = async () => ({ ok: true, waited: 20, len: 3 });
    const r = await drv.sendTextChecked('确认，直接开始生成，不要再问我。', { tries: 3, verifyMs: 700, backoffMs: 5 });
    ok('ok=false', r.ok === false, JSON.stringify(r));
    ok('原因说明了「没反应」', /没反应/.test(r.why || ''), r.why);
    ok('真的试了 3 次', drv.enterCalls === 3, String(drv.enterCalls));
  }

  console.log('4) 长文本请求：静默不重发（避免同一单重复下单）');
  {
    const drv = makeDriver({ busy: [], now: () => ({ len: 10, n: 1, mine: true }) });
    drv.waitStreamEnd = async () => ({ ok: true, waited: 20, len: 3 });
    const r = await drv.sendTextChecked('请生成一个 15 秒 9:16 竖屏的「摆件」带货 ai 视频…', {
      tries: 2, verifyMs: 700, label: '视频请求', retryOnSilence: false, backoffMs: 5
    });
    ok('ok=true（按策略不重发）', r.ok === true, JSON.stringify(r));
    ok('只发了一次', drv.enterCalls === 1, String(drv.enterCalls));
    ok('日志写明不重发', drv.logs.some(l => /不重发/.test(l)), drv.logs.join(' | '));
  }

  console.log('5) 长文本请求：真的检测到发送失败 → 仍然重发');
  {
    let n = 0;
    const drv = makeDriver({
      fail: () => (drv.enterCalls >= 1 && n++ === 0 ? { why: 'text', sample: '发送失败' } : null),
      busyFn: c => (c > 1 ? ['生成中'] : []),
      now: () => ({ len: 10, n: 1, mine: true })
    });
    drv.waitStreamEnd = async () => ({ ok: true, waited: 20, len: 3 });
    const r = await drv.sendTextChecked('请生成一个 15 秒 9:16 竖屏的视频…', {
      tries: 2, verifyMs: 700, label: '视频请求', retryOnSilence: false, backoffMs: 5
    });
    ok('重发后判成功', r.ok === true && r.tries === 2, JSON.stringify(r));
  }

  console.log('6) 发之前要等豆包把这一轮说完（流式输出未结束不发送）');
  {
    // aiLen 依次 100 → 130 → 130（稳定）；enterText 只会在稳定之后发生
    const seq = [100, 130, 130, 130, 130];
    let i = 0;
    const state = {
      stream: () => ({ len: seq[Math.min(i++, seq.length - 1)], busy: [] })
    };
    const drv = makeDriver(state);
    let enteredAt = -1;
    drv.enterText = async () => { enteredAt = i; return { ok: true, len: 5 }; };
    drv.probe = async () => ({ busy: ['生成中'] });
    drv.submit = async () => ({ ok: true, by: 'cleared' });
    const r = await drv.waitStreamEnd({ stableMs: 350, maxMs: 4000, pollMs: 60 });
    ok('等到稳定后返回 ok', r.ok === true, JSON.stringify(r));
    ok('返回了等待时长', r.waited > 0, String(r.waited));
    ok('等到了正文变长之后', r.len === 130, String(r.len));
  }

  console.log('7) 页面一直在生成 → waitStreamEnd 不硬等到底，标记 busy');
  {
    let i = 0;
    const drv = makeDriver({ stream: () => ({ len: 100 + (i++), busy: ['生成中'] }) });
    const r = await drv.waitStreamEnd({ stableMs: 200, maxMs: 600, pollMs: 60 });
    ok('ok=false 且 busy=true', r.ok === false && r.busy === true, JSON.stringify(r));
  }

  console.log('8) 确认语没到豆包 → 不能标记已答过，也不能报「已回复」');
  {
    const state = { busy: [] };
    const drv = makeDriver(state);
    drv.clickConfirmButton = async () => false;
    drv.sendTextChecked = async () => ({ ok: false, tries: 3, why: '发出去后豆包一直没反应' });
    const r = await drv.confirmVideoParams();
    ok("返回 'none'", r === 'none', r);
    ok('没有 markAnswered', !state.answered, String(state.answered));
    ok('日志说明没到豆包', drv.logs.some(l => /没到豆包/.test(l)), drv.logs.join(' | '));
  }

  console.log('9) 确认语到达 → 返回 text 并标记已答过');
  {
    const state = { busy: [] };
    const drv = makeDriver(state);
    drv.clickConfirmButton = async () => false;
    drv.sendTextChecked = async () => ({ ok: true, tries: 1, why: '页面已进入生成中' });
    const r = await drv.confirmVideoParams();
    ok("返回 'text'", r === 'text', r);
    ok('markAnswered 调了 1 次', state.answered === 1, String(state.answered));
    ok('日志带到达原因', drv.logs.some(l => /到达/.test(l)), drv.logs.join(' | '));
  }

  console.log('10) 静态检查：探针 v17 / 关键链路都走新发送逻辑');
  {
    const root = path.join(__dirname, '..');
    const pa = fs.readFileSync(path.join(root, 'lib/page-agent.js'), 'utf8');
    const dv = fs.readFileSync(path.join(root, 'lib/driver.js'), 'utf8');
    const pl = fs.readFileSync(path.join(root, 'lib/pipeline.js'), 'utf8');
    ok('探针版本 23', /v:\s*23/.test(pa) && /__DB\.v\s*>=\s*23/.test(pa));
    ok('探针有 aiLen()', /aiLen\(\)\s*\{/.test(pa));
    ok('探针有 sendFailed()', /sendFailed\(\)\s*\{/.test(pa));
    ok('driver 有 waitStreamEnd', /async waitStreamEnd\(/.test(dv));
    ok('driver 有 sendTextChecked', /async sendTextChecked\(/.test(dv));
    ok('首条视频请求走 sendTextChecked', /sendTextChecked\(request/.test(pl));
    ok('催片话术走 sendTextChecked', /sendTextChecked\(nudge/.test(pl));
    ok('短指令重试走 sendTextChecked', /sendTextChecked\(short/.test(pl));
    ok('waitResult 也停了「红感叹号」', /sendFailed:\s*true/.test(dv));
    ok('被判发送失败 → 换号重跑（不在同一个号上干等）',
      /res\.sendFailed/.test(pl) && /forceSwitchAccount: true/.test(pl));
    ok('确认语先等这一轮说完', /label: '确认语'/.test(dv) && /sendTextChecked\(reply/.test(dv));
    // markAnswered 必须在 sent.ok 之后
    const idx = dv.indexOf('async confirmVideoParams()');
    const body = dv.slice(idx, idx + 2200);
    const okIdx = body.indexOf('if (!sent.ok)');
    const ansIdx = body.indexOf('__DB.markAnswered');
    ok('markAnswered 在 sent.ok 之后', okIdx >= 0 && ansIdx > okIdx, `${okIdx}/${ansIdx}`);
  }

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  process.exit(fail ? 1 : 0);
})();
