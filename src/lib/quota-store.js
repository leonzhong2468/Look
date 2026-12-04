// ============================================================
//  额度账本（三本，分开存，绝不混写）
//    readings.jsonl  真实读数：passive / fail-signal / manual
//                    —— 采集失败也记一条，但 reading=null（「本次未采集」），不记 0
//    estimates.jsonl 本地估算：source 恒为 estimate
//    marks.jsonl     标记事件流：mark / clear，自动过期与人工解封都留痕
//  为什么分开：估算值一旦和真实读数混在同一列，调度就会把「猜的」当「查到的」，
//  进而出现「估算到 0 → 标记耗尽 → 用户明明还有额度却被跳过」。
// ============================================================
const fs = require('fs');
const path = require('path');
const CFG = require('./quota-config');

function dirOf(userdata) {
  return path.join(String(userdata || '.'), 'quota');
}

function fileOf(userdata, kind) {
  const rel = CFG.FILES[kind];
  if (!rel) throw new Error('未知账本: ' + kind);
  return path.join(String(userdata || '.'), rel);
}

function ensureDirOf(file) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch (e) {}
}

function append(userdata, kind, rec) {
  const file = fileOf(userdata, kind);
  try {
    ensureDirOf(file);
    fs.appendFileSync(file, JSON.stringify(rec) + '\n', 'utf-8');
    return rec;
  } catch (e) {
    return null;
  }
}

/** 读某本账（可选只取末尾 limit 条，按写入顺序） */
function all(userdata, kind, limit) {
  const file = fileOf(userdata, kind);
  let txt = '';
  try { txt = fs.readFileSync(file, 'utf-8'); } catch (e) { return []; }
  const lines = txt.split('\n');
  const out = [];
  for (const line of lines) {
    const s = String(line || '').trim();
    if (!s) continue;
    try {
      const o = JSON.parse(s);
      if (o && typeof o === 'object') out.push(o);
    } catch (e) { /* 半行/坏行直接跳过，不让账本坏掉把调度带崩 */ }
  }
  return limit && limit > 0 ? out.slice(-limit) : out;
}

const isNum = v => typeof v === 'number' && Number.isFinite(v);

/**
 * 记一条真实读数。
 * @param {object} rec {account, platform, reading, source, at, note}
 *   reading === null 表示「本次未采集」——这是合法记录，不是 0。
 * 估算值禁止走这里（source=estimate 直接拒收，必须写 estimates 账本）。
 */
function recordReading(userdata, rec = {}) {
  const source = String(rec.source || CFG.SOURCES.PASSIVE);
  if (source === CFG.SOURCES.ESTIMATE) {
    throw new Error('估算值不能写进真实读数账本（必须走 recordEstimate）');
  }
  if ([CFG.SOURCES.PASSIVE, CFG.SOURCES.FAIL_SIGNAL, CFG.SOURCES.MANUAL].indexOf(source) < 0) {
    throw new Error('未知读数来源: ' + source);
  }
  const reading = rec.reading == null ? null : Number(rec.reading);
  const row = {
    at: Number(rec.at) || Date.now(),
    account: String(rec.account || ''),
    platform: String(rec.platform || CFG.DEFAULT_PLATFORM),
    source,
    reading: reading == null || !Number.isFinite(reading) ? null : reading,
    // collected=false 明确标「本次未采集」，下游据此**不得**推断耗尽
    collected: reading != null && Number.isFinite(reading),
    note: String(rec.note || '').slice(0, 200)
  };
  return append(userdata, 'readings', row);
}

/** 记一条本地估算（永远带 source=estimate，永远进 estimates 账本） */
function recordEstimate(userdata, rec = {}) {
  const used = Number(rec.used) || 0;
  const limit = Number(rec.limit) || 0;
  const remaining = rec.remaining == null
    ? (limit ? Math.max(0, limit - used) : null)
    : Number(rec.remaining);
  const row = {
    at: Number(rec.at) || Date.now(),
    account: String(rec.account || ''),
    platform: String(rec.platform || CFG.DEFAULT_PLATFORM),
    source: CFG.SOURCES.ESTIMATE,
    used, limit,
    remaining: isNum(remaining) ? remaining : null,
    basis: String(rec.basis || '任务记录统计').slice(0, 120)
  };
  return append(userdata, 'estimates', row);
}

/** 记一条标记事件：type = 'mark'（标耗尽）| 'clear'（解除） */
function recordMark(userdata, rec = {}) {
  const row = {
    at: Number(rec.at) || Date.now(),
    account: String(rec.account || ''),
    platform: String(rec.platform || CFG.DEFAULT_PLATFORM),
    type: rec.type === 'clear' ? 'clear' : 'mark',
    source: String(rec.source || ''),
    expiresAt: rec.expiresAt == null ? null : Number(rec.expiresAt),
    note: String(rec.note || '').slice(0, 200)
  };
  return append(userdata, 'marks', row);
}

function forAccount(rows, account) {
  const id = String(account || '');
  return rows.filter(r => String(r.account || '') === id);
}

/** 该账号最近一条**真实读数**（含未采集记录）。没有返回 null。 */
function latestReading(userdata, account, platform) {
  const rows = all(userdata, 'readings');
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (String(r.account || '') !== String(account || '')) continue;
    if (platform && r.platform && r.platform !== platform) continue;
    return r;
  }
  return null;
}

/** 该账号最近一条**成功采集**的真实读数（reading 为数字）。没有返回 null。 */
function latestCollected(userdata, account, platform) {
  const rows = all(userdata, 'readings');
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (String(r.account || '') !== String(account || '')) continue;
    if (platform && r.platform && r.platform !== platform) continue;
    if (isNum(r.reading)) return r;
  }
  return null;
}

function latestEstimate(userdata, account, platform) {
  const rows = all(userdata, 'estimates');
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (String(r.account || '') !== String(account || '')) continue;
    if (platform && r.platform && r.platform !== platform) continue;
    return r;
  }
  return null;
}

/** 该账号的标记事件（按时间正序），用于「历史标记保留可查」 */
function marksOf(userdata, account, limit) {
  return forAccount(all(userdata, 'marks'), account).slice(limit ? -limit : 0);
}

/** 该账号最近一次标记事件（mark/clear），用于判断当前是否还处在耗尽态 */
function lastMarkOf(userdata, account) {
  const rows = marksOf(userdata, account);
  return rows.length ? rows[rows.length - 1] : null;
}

/**
 * 把「真实读数」和「同账号最近一条估算」配对，供校准用。
 * 只配 at 相邻的（估算时间 <= 读数时间 的最近一条），避免拿十天前的估算对比今天的读数。
 */
function pairsForCalibration(userdata, account, limit = 5) {
  const reads = forAccount(all(userdata, 'readings'), account).filter(r => isNum(r.reading));
  const ests = forAccount(all(userdata, 'estimates'), account);
  const out = [];
  for (let i = reads.length - 1; i >= 0 && out.length < limit; i--) {
    const rd = reads[i];
    let best = null;
    for (const e of ests) {
      if (Number(e.at) <= Number(rd.at) && (!best || Number(e.at) > Number(best.at))) best = e;
    }
    if (best && isNum(best.remaining)) {
      out.push({ at: rd.at, reading: rd.reading, estimate: best.remaining, used: best.used, limit: best.limit });
    }
  }
  return out;
}

function summary(userdata, account) {
  const reads = account ? forAccount(all(userdata, 'readings'), account) : all(userdata, 'readings');
  const ests = account ? forAccount(all(userdata, 'estimates'), account) : all(userdata, 'estimates');
  const marks = account ? forAccount(all(userdata, 'marks'), account) : all(userdata, 'marks');
  const collected = reads.filter(r => isNum(r.reading)).length;
  return {
    readings: reads.length,
    collected,
    missed: reads.length - collected,
    estimates: ests.length,
    marks: marks.length,
    autoExpired: marks.filter(m => m.type === 'clear' && m.source === 'auto-expire').length,
    manualCleared: marks.filter(m => m.type === 'clear' && m.source === 'manual').length
  };
}

module.exports = {
  dirOf, fileOf,
  recordReading, recordEstimate, recordMark,
  all, latestReading, latestCollected, latestEstimate,
  marksOf, lastMarkOf, pairsForCalibration, summary
};
