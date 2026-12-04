// ============================================================
//  额度机制的**唯一配置源**
//  —— 平台每日上限、重置周期、四级阈值、定向核对节流、账本文件位置都只在这里。
//  —— 任何地方都不许再写死「5 次」「0 点恢复」「30 分钟」这类数字。
//  改造背景（12-03）：原来靠主动巡检逐个开账号页读额度，慢且频繁跳页容易触发风控。
//  现在改为「被动采集 + 本地记账 + 失败信号回填」，配置集中在这里，方便按平台调整。
// ============================================================

// 平台表。新增平台只加一条，不要改调用方。
//   dailyLimit：该平台每账号每日视频生成条数上限，只用于本地估算（不是真实读数）。
//               null / 0 表示「不知道上限」→ 估算直接放弃，状态回落到「未知」，绝不猜。
//   reset：重置周期。cycle = 'daily' | 'weekly'。
//          —— 「耗尽」标记的到期时间由它算，到点自动转「已过期」，历史仍留档。
const PLATFORMS = {
  doubao: {
    key: 'doubao',
    label: '豆包',
    match: /doubao\.com/i,
    // 豆包个人版每日免费视频额度不许写死成确定值：官方会调，不同号也可能不同。
    // 这里给一个**保守默认**，只用于估算排序；真实读数一到就以真实值为准。
    dailyLimit: 5,
    reset: { cycle: 'daily', hour: 0, minute: 0 }
  }
};

const DEFAULT_PLATFORM = 'doubao';

// 四级状态（顺序即调度优先级，数值小的先派）
const LEVELS = {
  SUFFICIENT: 'sufficient',   // 充足：有新鲜真实读数且还剩得比较多
  LOW: 'low',                 // 偏低：真实读数偏少，或估算已偏低（估算只预警，不判耗尽）
  UNKNOWN: 'unknown',         // 未知：今天还没有任何真实读数
  EXHAUSTED: 'exhausted'      // 耗尽：有确凿拒绝证据，且仍在有效期内
};

const LEVEL_LABEL = {
  sufficient: '充足',
  low: '偏低',
  unknown: '未知',
  exhausted: '耗尽'
};

// 调度顺序：充足 → 偏低 → 未知（未知乐观派一单探活）；耗尽不参与排序（直接跳过）
const DISPATCH_RANK = { sufficient: 0, low: 1, unknown: 2, exhausted: 9 };

// 偏低阈值：剩余 <= LOW_BELOW 次，或剩余比例 <= LOW_RATIO
const LOW_BELOW = 2;
const LOW_RATIO = 0.4;

// 定向核对（单号）节流：同一账号两次之间不得低于这个间隔
const DIRECTED_GAP_MS = 30 * 60 * 1000;
// 超过这么久没有任何**真实读数**，且马上要派重要任务 → 允许对该号做一次定向核对
const STALE_READING_MS = 24 * 60 * 60 * 1000;

// 账本文件（相对 userdata）。三本账分开：
//   readings  只有真实读数（passive / fail-signal / manual），采集失败存 reading=null
//   estimates 只有本地估算（source 恒为 estimate）
//   marks     标记事件流（mark / clear），自动过期与人工解封都在这里留痕
const FILES = {
  readings: 'quota/readings.jsonl',
  estimates: 'quota/estimates.jsonl',
  marks: 'quota/marks.jsonl'
};

// 读数来源（写进每条记录的 source）
const SOURCES = {
  PASSIVE: 'passive',        // 任务执行中顺手读到
  FAIL_SIGNAL: 'fail-signal',// 平台明确以额度不足拒绝
  MANUAL: 'manual',          // 人工录入 / 手动核对
  ESTIMATE: 'estimate'       // 本地估算（只进 estimates 账本）
};

const SOURCE_LABEL = {
  passive: '被动采集',
  'fail-signal': '失败信号',
  manual: '人工录入',
  estimate: '本地估算',
  'auto-expire': '到期自动过期'
};

function platformOf(acc) {
  const p = acc && acc.platform;
  if (p && PLATFORMS[p]) return p;
  return DEFAULT_PLATFORM;
}

/** 取平台配置；overrides 来自 config.json 的 quota.platforms，用于现场调上限/周期 */
function cfgOf(platform, overrides) {
  const base = PLATFORMS[platform] || PLATFORMS[DEFAULT_PLATFORM];
  const ov = overrides && (overrides[platform] || overrides[base.key]);
  if (!ov) return base;
  return {
    ...base,
    ...ov,
    reset: { ...(base.reset || {}), ...((ov && ov.reset) || {}) }
  };
}

function limitFor(platform, overrides) {
  const n = Number(cfgOf(platform, overrides).dailyLimit);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function _baseOfDay(ts, hour, minute) {
  const d = new Date(ts);
  d.setHours(hour || 0, minute || 0, 0, 0);
  return d.getTime();
}

/** 最近一次（<= now）的重置点 */
function lastResetAt(platform, now = Date.now(), overrides) {
  const r = cfgOf(platform, overrides).reset || {};
  const hour = Number(r.hour) || 0;
  const minute = Number(r.minute) || 0;
  if (r.cycle === 'weekly') {
    const target = Number.isFinite(Number(r.weekday)) ? Number(r.weekday) : 1; // 默认周一
    const base = _baseOfDay(now, hour, minute);
    const diff = (new Date(base).getDay() - target + 7) % 7;
    const t = base - diff * 86400000;
    return t <= now ? t : t - 7 * 86400000;
  }
  const base = _baseOfDay(now, hour, minute);
  return base <= now ? base : base - 86400000;
}

/** 下一次（> from）的重置点 —— 耗尽标记的到期时间就用它 */
function nextResetAt(platform, from = Date.now(), overrides) {
  const r = cfgOf(platform, overrides).reset || {};
  const hour = Number(r.hour) || 0;
  const minute = Number(r.minute) || 0;
  if (r.cycle === 'weekly') {
    const target = Number.isFinite(Number(r.weekday)) ? Number(r.weekday) : 1;
    const base = _baseOfDay(from, hour, minute);
    let diff = (target - new Date(base).getDay() + 7) % 7;
    let t = base + diff * 86400000;
    if (t <= from) t += 7 * 86400000;
    return t;
  }
  return lastResetAt(platform, from, overrides) + 86400000;
}

/** 人话描述重置周期，给日志和界面用 */
function resetLabel(platform, overrides) {
  const r = cfgOf(platform, overrides).reset || {};
  const hm = `${String(Number(r.hour) || 0).padStart(2, '0')}:${String(Number(r.minute) || 0).padStart(2, '0')}`;
  if (r.cycle === 'weekly') {
    const names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    return `每周${names[Number(r.weekday) || 0] || '周一'} ${hm}`;
  }
  return `每天 ${hm}`;
}

function levelLabel(level) { return LEVEL_LABEL[level] || '未知'; }
function sourceLabel(src) { return SOURCE_LABEL[src] || src || '未知来源'; }

module.exports = {
  PLATFORMS, DEFAULT_PLATFORM,
  LEVELS, LEVEL_LABEL, DISPATCH_RANK,
  LOW_BELOW, LOW_RATIO,
  DIRECTED_GAP_MS, STALE_READING_MS,
  FILES, SOURCES, SOURCE_LABEL,
  platformOf, cfgOf, limitFor,
  lastResetAt, nextResetAt, resetLabel,
  levelLabel, sourceLabel
};
