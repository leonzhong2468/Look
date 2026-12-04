// ============================================================
//  识别分级层（第 67 条，2026-12-02）
//  ------------------------------------------------------------
//  严格四级、逐级降级、禁止跳级硬猜：
//   L1 词库精确命中      → confidence high，依据「词库「X」」
//   L2 词根 / 组合词推断  → confidence mid，依据「词根 X+Y」
//   L3 看图定品（可选）   → confidence mid，日志注明依据是图不是名
//   L4 仍定不了           → confidence low / unknown，保守通用提示词
//                            （不写死品类专属动作、不写死使用场景）
//                            记 needHuman=true 待人工确认
//
//  单一口径：L1 只调 catalog.match，L2 只调 lexicon.guess，
//  绝不在这里另写一套品类正则。L3 由调用方注入 identifyByImage，
//  避免在识别模块里驱动页面（保持纯函数、可静态测试）。
// ============================================================
const catalog = require('./catalog');
const lexicon = require('./lexicon');
const CW = require('./center-words');
const CFG = require('./quality-config');

const LEVELS = { L1: 'L1', L2: 'L2', L3: 'L3', L4: 'L4' };

/**
 * 四级识别分级。
 * @param {object} input {name, category, sellingPoints}
 * @param {object} opts  {
 *   identifyByImage: async ({name, images}) => {cat, catLabel, why}|null,
 *   images: string[]  产品图路径（L3 才用）
 * }
 * @returns {object} {level, confidence, cat, catLabel, basis, why, needHuman, source}
 *   source 固定 'name' | 'image' | 'none'，日志据此注明「依据图而非名」
 */
async function classify(input = {}, opts = {}) {
  const name = String(input.name || '').trim();
  const given = String(input.category || '').trim();
  const ident = [name, given].filter(Boolean).join(' ');
  const base = { level: LEVELS.L4, confidence: 'low', cat: 'default', catLabel: '通用商品',
    basis: 'none', why: '', needHuman: true, source: 'none', name };

  // L1 词库精确命中（复用 catalog 唯一口径；≥2 字，与 product.js 一致）
  try {
    const hit = catalog.match(ident);
    if (hit && hit.len >= CFG.L1_MIN_LEN) {
      return { ...base, level: LEVELS.L1, confidence: 'high', cat: hit.cat,
        catLabel: labelOf(hit.cat), basis: `词库「${hit.word}」`, why: `词库「${hit.word}」精确命中`,
        needHuman: false, source: 'name' };
    }
  } catch (e) { /* 词库不可用 → 继续降级，不报错 */ }

  // L2 组合拆解（第 73 条 / 08 §一）：剥 IP/品牌 → 剥功能属性 → 中心词定品类。
  // 词库收的是说法，生造组合名永远收不完；构词法却是有限的，这一级就是为它加的。
  // 命中不了不硬猜，继续往下走词根与看图。
  try {
    const d = CW.decompose(name || given);
    if (d && d.cat) {
      const f = d.funcs.length ? ` + 功能「${d.funcs.slice(0, 2).join('、')}」` : '';
      const ip = d.ip ? `；IP「${d.ip}」不定品类` : '';
      return { ...base, level: LEVELS.L2, confidence: 'mid', cat: d.cat,
        catLabel: labelOf(d.cat), basis: `词根·组合拆解：中心词「${d.center}」${f}${ip}`,
        why: `组合拆解：中心词「${d.center}」定品类${f}${ip}`, needHuman: false, source: 'name' };
    }
  } catch (e) { /* 拆解不可用 → 继续降级 */ }

  // L2 词根 / 组合词推断（复用 lexicon 唯一口径）
  try {
    const g = lexicon.guess(ident);
    if (g && g.cat && g.score >= CFG.L2_MIN_SCORE) {
      return { ...base, level: LEVELS.L2, confidence: 'mid', cat: g.cat,
        catLabel: labelOf(g.cat), basis: `词根 ${(g.hits || []).join('+') || g.cat}`,
        why: `词根/组合词推断（${g.score} 分：${(g.hits || []).join(' + ') || g.cat}）`,
        needHuman: false, source: 'name' };
    }
  } catch (e) { /* 词根不可用 → 继续降级 */ }

  // L3 看图定品：必须调用方注入识别函数 + 有图；缺一就跳到 L4，绝不硬猜。
  if (typeof opts.identifyByImage === 'function' && Array.isArray(opts.images) && opts.images.length) {
    try {
      const seen = await opts.identifyByImage({ name, images: opts.images });
      if (seen && seen.cat && seen.cat !== 'default') {
        return { ...base, level: LEVELS.L3, confidence: 'mid', cat: seen.cat,
          catLabel: seen.catLabel || labelOf(seen.cat),
          basis: `看图：${seen.why || seen.catLabel || seen.cat}`,
          why: `看图定品（${seen.why || '依据产品图上的形态与用途'}）——识别依据是图，不是商品名`,
          needHuman: false, source: 'image' };
      }
    } catch (e) { /* 看图失败 → 降级 L4，不阻塞主流程 */ }
  }

  // L4 未知：保守通用，不写死品类专属动作 / 场景，待人工确认。
  return { ...base, why: '词库与词根都没认出，也没有可用的看图结果 → 按通用商品保守处理，待人工确认', source: 'none' };
}

function labelOf(cat) {
  try { return require('./formats').CAT_LABEL[cat] || cat; } catch (e) { return cat; }
}

/** 日志行（字段固定：产品名 / 命中级别 / 最终品类 / confidence） */
function logLine(r) {
  return `识别分级：产品名「${r.name}」| 命中级别 ${r.level} | 最终品类 ${r.cat}${r.catLabel && r.catLabel !== r.cat ? `(${r.catLabel})` : ''}`
    + ` | confidence=${r.confidence} | 依据=${r.source === 'image' ? '图（不是商品名）' : r.source === 'name' ? '商品名' : '无'}`
    + ` | ${r.why}`;
}

module.exports = { classify, logLine, LEVELS, labelOf };
