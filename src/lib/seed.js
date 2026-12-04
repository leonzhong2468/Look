// ============================================================
//  轮换种子（第 73 条，2026-12-04）
//  ------------------------------------------------------------
//  08 §四的要求是「一批内不撞组合」。只按 variant 轮换做不到这件事：
//  同一批 5 个保温杯都用 variant 0，五条片子会拿到同一个场合、同一个场景、
//  同一个钩子——正是审计里说的「写盘提示词一半是写死的」。
//
//  所以种子 = 商品身份（名称 + 品类）的稳定哈希 + variant：
//    · 同一件商品重跑 → 结果完全一样（可复现，golden 才有意义）
//    · 同品类不同商品 → 起点错开（一批出片不撞）
//    · 用户点重抽 → variant+1，整套换一档
//
//  这里只做加法：不参与任何判定，只决定「从候选池的哪一格开始取」。
// ============================================================

const FNV = 2166136261;

function hash(str) {
  let h = FNV >>> 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** 稳定种子：同一件商品永远同一个数 */
function seedOf(input = {}) {
  return hash(`${input.name || ''}|${input.category || ''}`);
}

/**
 * 从长度为 len 的候选池里取一格。
 * @param {object} input 任务参数
 * @param {number} variant 重抽次数
 * @param {number} len 池长
 * @param {number} step 步长（各槽错开，避免五槽同步锁成固定组合）
 */
function at(input, variant, len, step = 1) {
  const n = Number(len) || 0;
  if (n <= 0) return 0;
  const v = Math.abs(parseInt(variant, 10) || 0);
  const s = seedOf(input) + v * (Number(step) || 1);
  return ((s % n) + n) % n;
}

module.exports = { hash, seedOf, at };
