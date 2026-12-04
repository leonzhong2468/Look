// 额度机制回归（第 69 条，12-03）
// 改造要点：额度数据以「被动采集」为主、「专门查」为辅；真实读数 / 本地估算 / 标记事件分三本账；
//          四级状态（未知/充足/偏低/耗尽）+ 结论自带有效期；耗尽只认「平台明确拒绝」。
// 本回归覆盖指令点名要求的 9 类：
//   ① 被动采集成功落记录  ② 采集失败不标记耗尽  ③ 估算不触发耗尽
//   ④ 额度拒绝回填并转移任务  ⑤ 非额度拒绝不误标  ⑥ 耗尽标记到重置点自动过期且历史可查
//   ⑦ 人工解封与自动过期可区分  ⑧ 四级状态调度顺序  ⑨ 定向核对节流
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const Module = require('module');

// 纯 Node 环境跑：driver 里 require('electron') 只用到 clipboard，给个最小替身
const _load = Module._load;
Module._load = function (r, p, i) {
  if (r === 'electron') return { clipboard: { readText: () => '', writeText: () => {} } };
  return _load.call(this, r, p, i);
};

const ROOT = path.join(__dirname, '..');
const QCFG = require(path.join(ROOT, 'lib/quota-config'));
const QSTORE = require(path.join(ROOT, 'lib/quota-store'));
const QEST = require(path.join(ROOT, 'lib/quota-estimate'));
const QSTATUS = require(path.join(ROOT, 'lib/quota-status'));
const { Pipeline } = require(path.join(ROOT, 'lib/pipeline'));

const EXT_SRC = fs.readFileSync(path.join(ROOT, 'lib/ext.js'), 'utf-8');
const PIPE_SRC = fs.readFileSync(path.join(ROOT, 'lib/pipeline.js'), 'utf-8');
const AGENT_SRC = fs.readFileSync(path.join(ROOT, 'lib/page-agent.js'), 'utf-8');
const DRV_SRC = fs.readFileSync(path.join(ROOT, 'lib/driver.js'), 'utf-8');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'df-quota-'));
const now = Date.now();

function makeHost(accounts) {
  const marked = [], readings = [], estimates = [], logs = [];
  return {
    accounts: () => accounts,
    markQuota(id, note, opts = {}) {
      marked.push({ id, note, ...opts });
      const a = accounts.find(x => x.id === id);
      if (a) {
        a.quotaAt = Date.now();
        a.quotaExpiresAt = QCFG.nextResetAt(QCFG.platformOf(a), Date.now());
        a.quotaSource = opts.source || 'fail-signal';
      }
      return true;
    },
    recordReading: (id, meter, opts = {}) => readings.push({ id, meter, ...opts }),
    recordEstimate: (id, est) => estimates.push({ id, est }),
    store: { all: () => [], save() {}, get: () => null, taskDir: () => TMP },
    log: (m) => logs.push(m),
    emit() {},
    config: { anchors: {} },
    getRotation: () => 0,
    setRotation() {},
    marked, readings, estimates, logs
  };
}

function makePipeline(host) {
  const pl = Object.create(Pipeline.prototype);
  pl.host = host;
  pl.runs = new Map();
  return pl;
}

(async () => {

console.log('1) 被动采集：成功落记录，读不到记「本次未采集」（不记 0）');
{
  const d = fs.mkdtempSync(path.join(TMP, 'r1-'));
  QSTORE.recordReading(d, { account: 'a1', platform: 'doubao', reading: 3, source: 'passive', at: now, note: '剩余 3 次' });
  const rows = QSTORE.all(d, 'readings');
  ok('真实读数落进 readings 账本', rows.length === 1 && rows[0].reading === 3, JSON.stringify(rows));
  ok('记录带齐 账号/平台/读数/来源/时间', rows[0].account === 'a1' && rows[0].platform === 'doubao'
    && rows[0].source === 'passive' && typeof rows[0].at === 'number');
  ok('collected=true 表示真读到了', rows[0].collected === true);

  QSTORE.recordReading(d, { account: 'a1', platform: 'doubao', reading: null, source: 'passive', at: now + 1 });
  const rows2 = QSTORE.all(d, 'readings');
  ok('采集失败落一条 reading=null 的记录', rows2.length === 2 && rows2[1].reading === null);
  ok('未采集不写成 0（三态）', rows2[1].reading !== 0 && rows2[1].collected === false);

  let threw = false;
  try { QSTORE.recordReading(d, { account: 'a1', reading: 2, source: 'estimate' }); } catch (e) { threw = true; }
  ok('估算值禁止写进真实读数账本', threw);

  QSTORE.recordEstimate(d, { account: 'a1', platform: 'doubao', used: 2, limit: 5, at: now });
  ok('估算单独进 estimates 账本', QSTORE.all(d, 'estimates').length === 1 && QSTORE.all(d, 'readings').length === 2);
  ok('两本账互不混写（readings 里没有 estimate 来源）',
    QSTORE.all(d, 'readings').every(r => r.source !== 'estimate'));
}

console.log('2) 采集失败 / 估算都不许标耗尽');
{
  const d = fs.mkdtempSync(path.join(TMP, 'r2-'));
  const acc = { id: 'a2', label: 'A2' };
  QSTORE.recordReading(d, { account: 'a2', reading: null, source: 'passive', at: now });
  const latest = QSTORE.latestReading(d, 'a2', 'doubao');
  const st = QSTATUS.statusOf({ account: acc, now, latest });
  ok('只有「未采集」记录 → 状态未知', st.level === 'unknown', st.level);
  ok('未采集不会被判成耗尽', st.level !== 'exhausted' && QSTATUS.validExhausted(acc, now) === false);

  // 估算到 0 也只是「偏低」，不能当耗尽
  const est = { account: 'a2', platform: 'doubao', used: 5, limit: 5, remaining: 0, at: now };
  const st2 = QSTATUS.statusOf({ account: acc, now, estimate: est });
  ok('估算剩 0 → 只给「偏低（估算）」预警', st2.level === 'low' && /估算/.test(st2.label), JSON.stringify(st2));
  ok('估算剩 0 不产生耗尽标记', QSTATUS.validExhausted(acc, now) === false && st2.level !== 'exhausted');
  ok('估算来源标成 estimate（可追溯）', st2.source === 'estimate' && st2.provisional === true);
}

console.log('3) 四级状态的来源与时间');
{
  const acc = { id: 'a3', label: 'A3' };
  const r4 = { at: now, reading: 4, source: 'passive', platform: 'doubao' };
  const s4 = QSTATUS.statusOf({ account: acc, now, latest: r4, estimate: { limit: 5, remaining: 4, at: now } });
  ok('读到 4/5 → 充足', s4.level === 'sufficient' && s4.remaining === 4, JSON.stringify(s4));
  ok('充足也带最后确认时间与来源', s4.at === now && s4.source === 'passive');

  const s1 = QSTATUS.statusOf({ account: acc, now, latest: { at: now, reading: 1, source: 'passive' }, estimate: { limit: 5 } });
  ok('读到 1/5 → 偏低', s1.level === 'low');

  const ex = { id: 'a3', quotaAt: now, quotaExpiresAt: QCFG.nextResetAt('doubao', now), quotaSource: 'fail-signal' };
  const sx = QSTATUS.statusOf({ account: ex, now });
  ok('有效期内耗尽 → 耗尽', sx.level === 'exhausted' && sx.source === 'fail-signal');
  ok('耗尽状态带到期时间', typeof sx.expiresAt === 'number' && sx.expiresAt > now);

  const su = QSTATUS.statusOf({ account: { id: 'a3' }, now });
  ok('没有任何数据 → 未知，来源 none', su.level === 'unknown' && su.source === 'none');

  // 昨天的读数不算今天（过了一次重置点）
  const yesterday = QCFG.lastResetAt('doubao', now) - 3600 * 1000;
  const sOld = QSTATUS.statusOf({ account: acc, now, latest: { at: yesterday, reading: 4, source: 'passive' } });
  ok('过重置点的旧读数作废 → 未知', sOld.level === 'unknown', sOld.level);
}

console.log('4) 耗尽标记到重置点自动过期，历史标记可查');
{
  const d = fs.mkdtempSync(path.join(TMP, 'r4-'));
  const markAt = now - 25 * 3600 * 1000;
  const acc = { id: 'a4', quotaAt: markAt, quotaExpiresAt: QCFG.nextResetAt('doubao', markAt), quotaSource: 'fail-signal' };
  ok('25 小时前的标记已过重置点', QSTATUS.expiredMark(acc, now) === true);
  ok('过期后不再判为耗尽（可调度）', QSTATUS.validExhausted(acc, now) === false);
  ok('过期后状态不再是 exhausted', QSTATUS.statusOf({ account: acc, now }).level !== 'exhausted');

  QSTORE.recordMark(d, { account: 'a4', platform: 'doubao', type: 'mark', source: 'fail-signal', at: markAt, expiresAt: acc.quotaExpiresAt, note: '额度用完' });
  QSTORE.recordMark(d, { account: 'a4', platform: 'doubao', type: 'clear', source: 'auto-expire', at: now, expiresAt: acc.quotaExpiresAt, note: '到达重置点' });
  QSTORE.recordMark(d, { account: 'a4', platform: 'doubao', type: 'clear', source: 'manual', at: now + 1, note: '人工确认' });
  const marks = QSTORE.marksOf(d, 'a4');
  ok('账本里 mark 与两条 clear 都在（历史保留）', marks.length === 3
    && marks[0].type === 'mark' && marks[1].type === 'clear' && marks[2].type === 'clear');
  const sum = QSTORE.summary(d, 'a4');
  ok('自动过期与人工解封分开统计', sum.autoExpired === 1 && sum.manualCleared === 1, JSON.stringify(sum));

  ok('ext 日志能区分「到期自动过期」与「人工解除」',
    /到期自动过期/.test(EXT_SRC) && /已人工解除/.test(EXT_SRC));
  ok('ext 自动过期写 source=auto-expire（与人工可区分）',
    /opts\.source === 'auto-expire' \? 'auto-expire' : 'manual'/.test(EXT_SRC)
    && /clearQuota\(a\.id,[\s\S]{0,80}source: 'auto-expire'/.test(EXT_SRC));
  ok('有效期内只增不清：没有任何「读到读数就清标记」的路径',
    !/recordQuotaReading[\s\S]{0,400}clearQuota\(/.test(EXT_SRC));
}

console.log('5) 额度拒绝：回填 fail-signal 并无缝转下一个号');
{
  const accounts = [
    { id: 'a1', label: 'A1', quotaLevel: 'sufficient' },
    { id: 'a2', label: 'A2', quotaLevel: 'sufficient' }
  ];
  const host = makeHost(accounts);
  const pl = makePipeline(host);
  const t = { id: 't1', title: '测试', params: {}, status: 'running' };
  let err = null;
  try { await pl.switchForQuota(t, accounts[0]); } catch (e) { err = e; }
  ok('标记来源是失败信号（最可靠的耗尽证据）', host.marked.length === 1 && host.marked[0].source === 'fail-signal',
    JSON.stringify(host.marked));
  ok('同时记一条 0 的真实读数', host.readings.length === 1
    && host.readings[0].meter.remaining === 0 && host.readings[0].source === 'fail-signal');
  ok('抛 requeue（任务自动转号，不需要用户点重试）', !!(err && err.requeue === true));
  ok('排队目标换成另一个号', !!(err && /A2/.test(err.message)), err && err.message);
  ok('任务带上换号计数与强制换号标记', t.quotaRetry === 1 && t.forceSwitchAccount === true);

  // 全部号都耗尽 → 明确失败，提示何时自动恢复
  const alone = makeHost([{ id: 'solo', label: 'SOLO', quotaLevel: 'sufficient' }]);
  const pl2 = makePipeline(alone);
  let e2 = null;
  try { await pl2.switchForQuota({ id: 't2', params: {} }, { id: 'solo', label: 'SOLO' }); } catch (e) { e2 = e; }
  ok('没有别的号时不假装成功（明确报错）', !!(e2 && /额度已用完/.test(e2.message)), e2 && e2.message);
  ok('报错里给出重置周期（不是硬编码「明天」）', !!(e2 && /重置后自动恢复/.test(e2.message)));
}

console.log('6) 非额度拒绝不许误标耗尽');
{
  const accounts = [{ id: 'b1', label: 'B1', quotaLevel: 'sufficient' }];
  const host = makeHost(accounts);
  const pl = makePipeline(host);
  pl.runTask = async () => { throw new Error('net::ERR_NETWORK 页面加载失败'); };
  const t = { id: 't9', title: 'x', params: {}, status: 'queued' };
  pl.startRun(t, accounts[0]);
  await new Promise(r => setTimeout(r, 30));
  ok('网络/页面异常不调用 markQuota', host.marked.length === 0, JSON.stringify(host.marked));
  ok('这类失败按原路径自动续跑（不是额度问题）', t.status === 'queued' && Number(t.autoRetry) === 1,
    JSON.stringify({ status: t.status, autoRetry: t.autoRetry }));
  ok('pipeline 里只有 switchForQuota 一处标耗尽',
    (PIPE_SRC.match(/this\.host\.markQuota\(/g) || []).length === 1,
    String((PIPE_SRC.match(/this\.host\.markQuota\(/g) || []).length));
}

console.log('7) 四级状态调度顺序 + 乐观派单');
{
  const list = [
    { id: 'x1', label: 'X1', quotaLevel: 'unknown' },
    { id: 'x2', label: 'X2', quotaLevel: 'low' },
    { id: 'x3', label: 'X3', quotaLevel: 'sufficient' },
    { id: 'x4', label: 'X4', quotaLevel: 'exhausted', quotaAt: now, quotaExpiresAt: now + 3600e3 }
  ];
  const statusById = {};
  list.forEach(a => { statusById[a.id] = { level: a.quotaLevel }; });
  const sorted = QSTATUS.sortForDispatch(list, { now, statusById });
  ok('排序：充足 → 偏低 → 未知 → 耗尽', sorted.map(a => a.id).join(',') === 'x3,x2,x1,x4', sorted.map(a => a.id).join(','));
  ok('有效期内耗尽的号不可派单', QSTATUS.usable(list[3], now) === false);
  ok('未知号可以派单（乐观派单，不因没查过拒派）', QSTATUS.usable(list[0], now) === true);

  const accounts = list.slice(0, 3);
  const host = makeHost(accounts);
  const pl = makePipeline(host);
  const chosen = pl.allocAccount({ id: 't3', params: {} });
  ok('派单优先给「充足」的号', chosen && chosen.id === 'x3', chosen && chosen.id);

  const plNoSuff = makePipeline(makeHost([...list.slice(0, 2), list[3]]));
  const c2 = plNoSuff.allocAccount({ id: 't4', params: {} });
  ok('没有充足号时先给「偏低」，不跳去未知', c2 && c2.id === 'x2', c2 && c2.id);

  const plOnlyUnknown = makePipeline(makeHost([list[0]]));
  ok('只剩未知号也照派（探活）', !!plOnlyUnknown.allocAccount({ id: 't5', params: {} }));

  const plAllOut = makePipeline(makeHost([list[3]]));
  ok('全部有效期内耗尽 → 不派单（任务排队等恢复）', plAllOut.allocAccount({ id: 't6', params: {} }) === null);

  // 12-03 回归（真实踩到的）：ext 富化后的账号会带 quotaAt = 「最后确认时间」，
  // 充足/偏低/未知都填。旧逻辑拿「quotaAt 有值」当耗尽证据，导致 17 个号全被判耗尽、
  // 任务永远停在「排队中」且日志一行不报。判据必须是显式的 quotaExhausted 布尔。
  const enriched = [
    { id: 'e1', label: 'E1', quotaLevel: 'unknown', quotaExhausted: false, quotaAt: now, quotaExpiresAt: null, quotaSource: 'estimate' },
    { id: 'e2', label: 'E2', quotaLevel: 'exhausted', quotaExhausted: true, quotaAt: now, quotaExpiresAt: now + 3600e3, quotaSource: 'fail-signal' }
  ];
  ok('富化账号：未知档即使带 quotaAt 也必须可派', QSTATUS.usable(enriched[0], now) === true);
  ok('富化账号：quotaExhausted=true 才不可派', QSTATUS.usable(enriched[1], now) === false);
  ok('富化账号：quotaExhausted=false 时状态不判耗尽',
    QSTATUS.statusOf({ account: enriched[0], now }).level === QCFG.LEVELS.UNKNOWN);
  const plEnriched = makePipeline(makeHost(enriched));
  const ce = plEnriched.allocAccount({ id: 't7', params: {} });
  ok('全是「未知」档时也必须能派出一个（不能卡在排队）', !!ce && ce.id === 'e1', ce && ce.id);
  ok('ext 富化输出必须带显式的 quotaExhausted 布尔（不能只给 quotaAt）',
    /quotaExhausted: exhausted/.test(EXT_SRC));
}

console.log('8) 定向核对节流（同一账号 30 分钟内不重复）');
{
  const g1 = QSTATUS.directedAllowed(now - 60 * 1000, now);
  ok('刚核对过 1 分钟 → 拒绝', g1.allowed === false && g1.waitMs > 0, JSON.stringify(g1));
  const g2 = QSTATUS.directedAllowed(now - 31 * 60 * 1000, now);
  ok('过了 31 分钟 → 允许', g2.allowed === true);
  ok('默认间隔就是 30 分钟（集中在配置里）', QCFG.DIRECTED_GAP_MS === 30 * 60 * 1000);
  ok('ext 的定向核对走这道闸门', /QSTATUS\.directedAllowed\(quotaAuditAt\.get\(id\)/.test(EXT_SRC));
  ok('默认不再有启动/5 分钟全量巡检', !/reason: '启动核对'/.test(EXT_SRC)
    && !/5 \* 60 \* 1000/.test(EXT_SRC) && /reason: '手动核对'/.test(EXT_SRC));
  ok('单号定向核对入口存在且带节流', /async function checkQuotaOne\(/.test(EXT_SRC)
    && /DIRECTED_GAP_MS/.test(EXT_SRC));
}

console.log('9) 探针 v23 顺手读数（不跳页）');
{
  function makeDB({ texts = [], composerRect = null, innerWidth = 1400 } = {}) {
    const mkEl = (rect, txt, cls) => ({
      tagName: 'DIV', className: cls || 'notice', innerText: txt || '',
      getAttribute: () => null, querySelectorAll: () => [], contains: () => false,
      getBoundingClientRect: () => rect || { x: 0, y: 0, width: 0, height: 0, top: 0, bottom: 0, left: 0, right: 0 }
    });
    const nodes = texts.map(t => ({ nodeValue: t.s, parentElement: mkEl(t.rect, t.s, t.cls) }));
    const comp = composerRect ? mkEl(composerRect, '') : null;
    const sb = {
      console, innerWidth, innerHeight: 900,
      location: { href: 'https://www.doubao.com/chat/' },
      NodeFilter: { SHOW_TEXT: 4 },
      getComputedStyle: () => ({ visibility: 'visible', display: 'block', opacity: '1', pointerEvents: 'auto' }),
      getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
      document: {
        body: { innerText: '', querySelectorAll: () => [] }, title: '豆包', activeElement: null,
        createTreeWalker: () => { let i = -1; return { nextNode: () => (++i < nodes.length ? nodes[i] : null) }; },
        querySelectorAll: (sel) => {
          if (sel === '[data-placeholder],[placeholder]') return comp ? [comp] : [];
          if (/contenteditable|textarea/.test(sel)) return comp ? [comp] : [];
          if (sel === 'div,span,p,section') return texts.map(t => mkEl(t.rect, t.s));
          return [];
        },
        querySelector: () => null,
        createRange: () => ({ selectNodeContents() {}, collapse() {} })
      }
    };
    sb.window = sb;
    vm.runInNewContext(AGENT_SRC, sb, { timeout: 2000 });
    return sb.window.__DB;
  }
  const CP = { x: 340, y: 790, width: 520, height: 60, top: 790, bottom: 850, left: 340, right: 860 };
  const IV = { x: 390, y: 388, width: 420, height: 26, top: 388, bottom: 414, left: 390, right: 810 };
  ok('探针版本到 v23', /v: 23,/.test(AGENT_SRC));
  ok('注入守卫同步到 >= 23', /window\.__DB\.v >= 23/.test(AGENT_SRC));
  ok('driver 有 quotaMeter 包装', /async quotaMeter\(\)/.test(DRV_SRC) && /__DB\.quotaMeter/.test(DRV_SRC));

  const m1 = makeDB({ texts: [{ s: '今日视频剩余 3 次', rect: IV }], composerRect: CP }).quotaMeter();
  ok('读到「剩余 3 次」', m1.found === true && m1.remaining === 3, JSON.stringify(m1));
  const m2 = makeDB({ texts: [{ s: '额度 2/5 次', rect: IV }], composerRect: CP }).quotaMeter();
  ok('读到「2/5 次」并带上限', m2.found === true && m2.remaining === 2 && m2.limit === 5);
  const m3 = makeDB({ texts: [{ s: '今日视频生成免费额度已用完。开通订阅畅享更多额度。', rect: IV }], composerRect: CP }).quotaMeter();
  ok('横幅没有数字 → found=false（不能瞎猜成 0）', m3.found === false && m3.remaining === null);
  const m4 = makeDB({ texts: [{ s: '剩余 3 次', rect: IV, cls: 'conversation-list' }], composerRect: CP }).quotaMeter();
  ok('侧栏/会话标题里的数字不算', m4.found === false);
}

console.log('10) 配置集中：周期与阈值不在业务代码里写死');
{
  ok('重置周期来自配置（每天 00:00）', /每天 00:00/.test(QCFG.resetLabel('doubao')));
  const next = QCFG.nextResetAt('doubao', now);
  const d = new Date(next);
  ok('nextResetAt 落在下一个 0 点', d.getHours() === 0 && d.getMinutes() === 0 && next > now);
  ok('偏低阈值集中在配置里', typeof QCFG.LOW_BELOW === 'number' && typeof QCFG.LOW_RATIO === 'number');
  ok('pipeline 不再写死「明天自动恢复」', !/明天自动恢复/.test(PIPE_SRC));
  ok('三本账路径集中在配置里', /readings'?:/.test(JSON.stringify(QCFG.FILES)) || !!QCFG.FILES.readings);
  ok('估算用任务记录算（数据现成）', /success/.test(String(QEST.usedToday)) || typeof QEST.usedToday === 'function');
}

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {}
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);

})().catch(e => {
  console.error('测试脚本异常：', e && e.stack || e);
  process.exit(1);
});
