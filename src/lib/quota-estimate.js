// ============================================================
//  本地记账估算（不联网、不跳页面）
//  数据现成：任务记录里有 accountId + finishedAt + 成片路径，
//  按「账号 × 平台 × 自然日」数当天成功出片数，再用平台每日上限减出估算剩余。
//  铁律：
//    · 估算只用于**调度排序**和「偏低」预警，**永远不能**作为标记耗尽的依据；
//    · 真实读数一到立刻校准，并把偏差记进账本；偏差连续偏大时提示「口径可能已变」。
// ============================================================
const CFG = require('./quota-config');

const SUCCESS_STATUS = ['review', 'done'];

function dayKey(ts) {
  const d = new Date(Number(ts) || Date.now());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 这条任务算不算「当天成功出片一次」 */
function isSuccess(t) {
  if (!t) return false;
  if (SUCCESS_STATUS.indexOf(String(t.status || '')) < 0) return false;
  if (t.video) return true;
  if (Array.isArray(t.videos) && t.videos.length) return true;
  return false;
}

function taskAt(t) {
  return Number(t.finishedAt || t.approvedAt || t.startedAt || t.createdAt || t.created || 0);
}

/** 某账号某天成功出片数（估算的唯一口径） */
function usedToday(tasks, accountId, now = Date.now()) {
  const day = dayKey(now);
  let n = 0;
  for (const t of (Array.isArray(tasks) ? tasks : [])) {
    if (String(t.accountId || '') !== String(accountId || '')) continue;
    if (!isSuccess(t)) continue;
    if (dayKey(taskAt(t)) !== day) continue;
    n += 1;
  }
  return n;
}

/**
 * 算估算剩余。
 * @returns {null | {account, platform, used, limit, remaining, at, basis}}
 *   平台没配上限 / 上限非法 → 返回 null（不猜，状态回落「未知」）。
 */
function estimate({ tasks, account, platform, now = Date.now(), overrides } = {}) {
  const id = String((account && account.id) || account || '');
  const pf = platform || CFG.platformOf(account);
  const limit = CFG.limitFor(pf, overrides);
  if (!limit) return null;
  const used = usedToday(tasks, id, now);
  return {
    account: id,
    platform: pf,
    used,
    limit,
    remaining: Math.max(0, limit - used),
    at: now,
    basis: `今日成功出片 ${used} 条 / 上限 ${limit} 条`
  };
}

/**
 * 单个样本的校准偏差：真实 - 估算。
 * 负值 = 估多了（真实更少）；正值 = 估少了。
 */
function calibrate(pair) {
  if (!pair || typeof pair.reading !== 'number' || typeof pair.estimate !== 'number') return null;
  const delta = pair.reading - pair.estimate;
  const limit = Number(pair.limit) || 0;
  const pct = limit ? delta / limit : 0;
  return { at: pair.at, reading: pair.reading, estimate: pair.estimate, delta, pct };
}

/**
 * 偏差是否「持续偏大」：最近连续 >=3 次 |delta| >= 阈值 → 怀疑平台上限配置过期。
 * 阈值取 2 次（一天内差 2 条已经不是采样噪声）或上限的 30%（取大者）。
 */
function driftOf(pairs, { minStreak = 3, limit = 0 } = {}) {
  const rows = (Array.isArray(pairs) ? pairs : [])
    .map(calibrate)
    .filter(Boolean);
  if (!rows.length) return { drift: false, streak: 0, rows: [], msg: '' };
  const th = Math.max(2, Math.round((Number(limit) || 0) * 0.3));
  let streak = 0;
  for (const r of rows) {           // rows 已按时间从新到旧
    if (Math.abs(r.delta) >= th) streak++;
    else break;
  }
  return {
    drift: streak >= minStreak,
    streak,
    threshold: th,
    rows,
    msg: streak >= minStreak
      ? `连续 ${streak} 次真实读数与本地估算相差 ≥${th} 次，该平台额度口径可能已变，请核对每日上限配置`
      : ''
  };
}

/** 估算是否偏低（只用于预警/排序，不判耗尽） */
function isLow(est) {
  if (!est) return false;
  if (est.remaining <= CFG.LOW_BELOW) return true;
  if (est.limit > 0 && est.remaining / est.limit <= CFG.LOW_RATIO) return true;
  return false;
}

module.exports = { dayKey, isSuccess, usedToday, estimate, calibrate, driftOf, isLow };
