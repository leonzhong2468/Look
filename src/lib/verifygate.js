// 图像验证「挂起」名单：纯逻辑，不依赖 electron，便于 _t 下直接自检。
//
// 背景（旧项目第 36 条 / 11-27 真机）：豆包弹图像验证时是一层遮罩，
// 写进输入框的字发不出去、submit 还会「假成功」，于是消息里只剩参考图，
// 豆包按「商品咨询」答一整页卖点 —— 表现就是「看着在跑，其实一步没动」。
// 所以判定标准不是「等多久」，而是「有没有人过验证」：
//   · 等够 10 分钟还没人过 → 这个号先挂起（默认 6 分钟），任务换号续跑；
//   · 挂起期内调度不再把这个号派给任务（否则就是「排队→撞验证→重排→再撞」的死循环）；
//   · 用户在页面把验证过掉 → 看门狗探测到立刻 clear，任务马上能回来。
const DEFAULT_HOLD_MS = 6 * 60 * 1000;

/** 是否还在挂起期（顺手把过期的条目清掉） */
function isHeld(map, id, now) {
  if (!map || !id) return false;
  const until = map.get(id) || 0;
  if (!until) return false;
  const t = now === undefined ? Date.now() : Number(now);
  if (t >= until) { map.delete(id); return false; }
  return true;
}

/** 挂起 id 一段时间（默认 6 分钟）。返回 false 表示没 id 可挂。 */
function hold(map, id, ms, now) {
  if (!map || !id) return false;
  map.set(id, (now === undefined ? Date.now() : Number(now)) + (Number(ms) > 0 ? Number(ms) : DEFAULT_HOLD_MS));
  return true;
}

function clear(map, id) {
  if (!map || !id) return false;
  return map.delete(id);
}

/** 当前仍在挂起期的 id 列表（顺带清理过期条目） */
function heldIds(map, now) {
  const out = [];
  if (!map) return out;
  const t = now === undefined ? Date.now() : Number(now);
  for (const [id, until] of [...map]) {
    if (t >= until) map.delete(id);
    else out.push(id);
  }
  return out;
}

/**
 * 撞上图像验证后该怎么办（纯决策，便于自检）：
 *   · 还有别的可用号、且没换超过 3 次 → 'switch'：挂起当前号，任务换号续跑；
 *   · 没别的号、还是第一次 → 'hold'：挂起这个号几分钟，任务保持排队（不空转、不重复弹窗）；
 *   · 已经连续撞了几次 → 'pause'：停下等人工，别装成在跑。
 * @param {{otherAccounts?:number, tries?:number, maxSwitch?:number, maxHold?:number}} o
 * @returns {'switch'|'hold'|'pause'}
 */
function decide(o) {
  const otherAccounts = Number(o && o.otherAccounts) || 0;
  const tries = Number(o && o.tries) || 0;
  const maxSwitch = Number(o && o.maxSwitch) > 0 ? Number(o.maxSwitch) : 3;
  const maxHold = Number(o && o.maxHold) > 0 ? Number(o.maxHold) : 1;
  if (otherAccounts > 0 && tries < maxSwitch) return 'switch';
  if (tries < maxHold) return 'hold';
  return 'pause';
}

module.exports = { isHeld, hold, clear, heldIds, decide, DEFAULT_HOLD_MS };
