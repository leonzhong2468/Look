// ============================================================
//  额度状态机（四级 + 有效期）
//  四级：未知 / 充足 / 偏低 / 耗尽；每级都带「最后确认时间 + 数据来源」。
//  与「只增不清」的关系：
//    · 有效期内：耗尽结论**只增不减**，任何采集/核对都不会把它清掉；
//    · 到重置点：标记自动转「已过期」（不是人工解封），账号恢复可调度，
//      历史标记仍留在 marks 账本里可查 —— 属于「结论自带有效期」。
//    · 人工解封通道保留，日志与账本用 source=manual 区分于 auto-expire。
// ============================================================
const CFG = require('./quota-config');
const QE = require('./quota-estimate');

const isNum = v => typeof v === 'number' && Number.isFinite(v);

/** 旧数据只有 quotaDate（'YYYY-MM-DD'）时，换算成当天 00:00 的时间戳 */
function legacyTs(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!m) return 0;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0).getTime();
}

function hasMark(acc) {
  return !!(acc && (isNum(Number(acc.quotaAt)) && Number(acc.quotaAt) > 0 || acc.quotaDate));
}

/** 耗尽标记的到期时间：有 quotaExpiresAt 用它，没有就按平台重置周期从标记时间推 */
function expiresAtOf(acc) {
  if (!acc) return 0;
  if (isNum(Number(acc.quotaExpiresAt)) && Number(acc.quotaExpiresAt) > 0) return Number(acc.quotaExpiresAt);
  const at = Number(acc.quotaAt) > 0 ? Number(acc.quotaAt) : legacyTs(acc.quotaDate);
  if (!at) return 0;
  return CFG.nextResetAt(CFG.platformOf(acc), at);
}

/** 有效期内 = 确凿耗尽，不许派单 */
function validExhausted(acc, now = Date.now()) {
  // 第 69 条回归修复：ext 富化后的账号带 quotaExhausted 布尔（唯一权威结论）。
  // 不能再靠「quotaAt 有没有值」推断耗尽 —— 富化对象里的 quotaAt 是「最后确认时间」，
  // 充足/偏低/未知都会填，靠它推断会把 17 个号全判成耗尽，任务永远卡在「排队中」。
  if (acc && acc.quotaExhausted === false) return false;
  if (!hasMark(acc)) return false;
  const exp = expiresAtOf(acc);
  if (!exp) return false;
  return now < exp;
}

/** 标记还在、但已过重置点 = 该自动转「已过期」 */
function expiredMark(acc, now = Date.now()) {
  if (!hasMark(acc)) return false;
  const exp = expiresAtOf(acc);
  return !!exp && now >= exp;
}

/** 今天这条真实读数还算不算数（过了一次重置点就作废，不能拿昨天的读数判今天） */
function readingFresh(rec, platform, now) {
  if (!rec || !isNum(rec.reading)) return false;
  const lastReset = CFG.lastResetAt(platform, now);
  return Number(rec.at) >= lastReset;
}

/**
 * 算一个账号的四级状态。
 * @param {object} o {account, now, estimate, latest}
 *   estimate  = QE.estimate(...) 的结果（可为 null）
 *   latest    = 最近一条真实读数记录（可为 null，或 reading=null 的未采集记录）
 */
function statusOf({ account, now = Date.now(), estimate = null, latest = null } = {}) {
  const platform = CFG.platformOf(account);
  const base = { platform, level: CFG.LEVELS.UNKNOWN, label: CFG.LEVEL_LABEL.unknown, at: null, source: 'none', remaining: null };

  if (validExhausted(account, now)) {
    return {
      ...base,
      level: CFG.LEVELS.EXHAUSTED,
      label: CFG.LEVEL_LABEL.exhausted,
      at: Number(account.quotaAt) > 0 ? Number(account.quotaAt) : legacyTs(account.quotaDate),
      source: account.quotaSource || CFG.SOURCES.FAIL_SIGNAL,
      expiresAt: expiresAtOf(account)
    };
  }

  // 有今天的新鲜真实读数 → 以它为准
  if (latest && readingFresh(latest, platform, now)) {
    const remain = Number(latest.reading);
    const limit = (estimate && estimate.limit) || CFG.limitFor(platform);
    const low = remain <= CFG.LOW_BELOW || (limit > 0 && remain / limit <= CFG.LOW_RATIO);
    return {
      ...base,
      level: low ? CFG.LEVELS.LOW : CFG.LEVELS.SUFFICIENT,
      label: low ? CFG.LEVEL_LABEL.low : CFG.LEVEL_LABEL.sufficient,
      at: Number(latest.at),
      source: latest.source || CFG.SOURCES.PASSIVE,
      remaining: remain,
      limit
    };
  }

  // 只有估算：仅当估算偏低时给「偏低（估算）」预警，其余一律「未知」。
  if (estimate && QE.isLow(estimate)) {
    return {
      ...base,
      level: CFG.LEVELS.LOW,
      label: CFG.LEVEL_LABEL.low + '（估算）',
      at: Number(estimate.at),
      source: CFG.SOURCES.ESTIMATE,
      remaining: estimate.remaining,
      limit: estimate.limit,
      provisional: true
    };
  }

  return { ...base, at: estimate ? Number(estimate.at) : null, source: estimate ? CFG.SOURCES.ESTIMATE : 'none', limit: estimate ? estimate.limit : null };
}

function rankOf(level) {
  return Object.prototype.hasOwnProperty.call(CFG.DISPATCH_RANK, level) ? CFG.DISPATCH_RANK[level] : 2;
}

/** 能不能派单：只有「有效期内耗尽」不能派（乐观派单：没查过也照派） */
function usable(acc, now = Date.now()) {
  if (!acc) return false;
  if (acc.pending) return false;
  if (acc.badge === 'workspace' || acc.badge === 'novideo') return false;
  return !validExhausted(acc, now);
}

/**
 * 调度排序：充足 → 偏低 → 未知；同档保持传入顺序（外部再按轮转挑），耗尽排最后且 usable=false 会被过滤。
 * @param {Array} list 账号数组
 * @param {object} ctx {now, statusById: {id: status}}
 */
function sortForDispatch(list, { now = Date.now(), statusById = {} } = {}) {
  const arr = (Array.isArray(list) ? list : []).slice();
  return arr
    .map((a, i) => ({ a, i, r: rankOf((statusById[a.id] || statusOf({ account: a, now })).level) }))
    .sort((x, y) => (x.r - y.r) || (x.i - y.i))
    .map(x => x.a);
}

/** 这个号的真实读数是否已经过期（>24h 没有任何成功采集）→ 值得做一次定向核对 */
function staleReading(latestCollected, now = Date.now()) {
  if (!latestCollected) return true;
  return now - Number(latestCollected.at || 0) > CFG.STALE_READING_MS;
}

/**
 * 定向核对节流：同一账号两次核对之间不得低于 gap（默认 30 分钟）。
 * @returns {{allowed:boolean, waitMs:number}}
 */
function directedAllowed(lastAt, now = Date.now(), gap = CFG.DIRECTED_GAP_MS) {
  const wait = (Number(lastAt) || 0) + Number(gap || 0) - now;
  return wait > 0 ? { allowed: false, waitMs: wait } : { allowed: true, waitMs: 0 };
}

/** 找出该自动过期的号（ext 用来扫一遍落账） */
function sweepExpired(list, now = Date.now()) {
  return (Array.isArray(list) ? list : []).filter(a => expiredMark(a, now));
}

module.exports = {
  legacyTs, hasMark, expiresAtOf,
  validExhausted, expiredMark, readingFresh,
  statusOf, rankOf, usable, sortForDispatch, staleReading, sweepExpired,
  directedAllowed
};
