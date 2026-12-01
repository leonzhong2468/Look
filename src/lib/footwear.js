// ============================================================
//  鞋履细分口径（第 61 条 · 唯一来源）
//
//  为什么单独一个文件：
//  「凉拖」认不出来那次，根因不只是词库漏词，而是同一套鞋类判断被抄了五遍——
//  product.js 的词表、forms/apparel.js 的形态 match、wear.js 的部位正则、
//  scene.js 的场景规则、formats.js 的用途规则，各写一套。
//  结果：词库补了「凉拖」，但形态/穿戴/场景里没有，链路照样断；
//  下次再加「夹趾拖」「穆勒拖」，又得五个地方一起改，漏一个就出「从衣架上抽出凉拖」。
//
//  这里的口径按「真实穿法」归纳，不按名字长度凑：
//   · 拖鞋（slipper）：没有后跟束带、没有鞋带，脚一踩就进去 =
//     凉拖 / 人字拖 / 一字拖 / 夹趾拖 / 穆勒 / 半拖 / 洞洞鞋 / 棉拖 / 浴室拖 / 居家拖 …
//   · 鞋（shoe）：需要穿进去系紧或包住脚跟 = 运动鞋 / 皮鞋 / 帆布鞋 / 凉鞋（有后跟带）/ 靴子 …
//   · 不是鞋：拖鞋收纳架、鞋垫、鞋拔、拖把、拖车 —— 名字里带字但根本不是穿的。
//
//  约束：任何一层要判「是不是拖鞋 / 是不是鞋」，都从这里取，不许再抄正则。
// ============================================================

// 拖鞋族：脚踩进去就走的一类（含网络叫法）
const SLIPPER = /拖鞋|凉拖|人字拖|一字拖|夹趾|夹脚|穆勒|懒人鞋|一脚蹬|半拖|洞洞鞋|居家鞋|家居鞋|浴室拖|家居拖|室内拖|棉拖|毛拖|毛绒拖|加绒拖|保暖拖|沙滩拖|酒店拖|一次性拖/i;

// 拖鞋族内部再分两类，因为「能不能穿出门」完全不同：
// · 可外穿：凉拖 / 人字拖 / 一字拖 / 穆勒 / 洞洞鞋 / 沙滩拖
// · 只在家门口：棉拖 / 毛拖 / 浴室拖 / 洗澡拖 / 居家拖 / 酒店一次性拖
const SLIPPER_OUT = /凉拖|人字拖|一字拖|夹趾|夹脚|沙滩拖|穆勒|洞洞鞋|外穿拖/i;
const SLIPPER_IN = /棉拖|毛拖|毛绒拖|加绒拖|保暖拖|浴室拖|洗澡拖|居家拖|家居拖|室内拖|酒店拖|一次性拖|澡堂拖/i;

// 排除：名字里有拖鞋字样、但不是「穿在脚上的拖鞋」
const NOT_SLIPPER = /(拖鞋?|凉拖).{0,3}(收纳|置物|架|柜|盒|挂钩|沥水|晾|除臭|清洁)|鞋垫|鞋拔|鞋撑|鞋油|鞋刷|鞋柜|鞋架|拖把|拖布|拖车|拖架|拖钩|拖箱|拖斗|拖线/i;

// 所有穿在脚上的（拖鞋之外的）：鞋 / 靴 / 有后跟带的凉鞋
const SHOE = /鞋|靴|拖(?!把|布|车|架|钩|箱|斗|地|线)|穆勒|懒人鞋|一脚蹬/i;

// 需要「系紧 / 包住脚跟」的动作描述，拖鞋不能用这套
const LACE = /鞋带|鞋舌|魔术贴|系带|鞋扣/i;

function isSlipper(text) {
  const s = String(text || '');
  return SLIPPER.test(s) && !NOT_SLIPPER.test(s);
}

/** 是不是穿在脚上的（拖鞋 + 鞋靴凉鞋），鞋垫/拖把这类返回 false */
function isFootwear(text) {
  const s = String(text || '');
  if (isSlipper(s)) return true;
  return SHOE.test(s) && !NOT_SLIPPER.test(s);
}

/** 细分：slipper-out（可外穿）/ slipper-in（居家浴室）/ shoe / '' */
function kindOf(text) {
  const s = String(text || '');
  if (isSlipper(s)) return SLIPPER_IN.test(s) ? 'slipper-in' : (SLIPPER_OUT.test(s) ? 'slipper-out' : 'slipper');
  if (SHOE.test(s) && !NOT_SLIPPER.test(s)) return 'shoe';
  return '';
}

module.exports = { SLIPPER, SLIPPER_OUT, SLIPPER_IN, SHOE, LACE, NOT_SLIPPER, isSlipper, isFootwear, kindOf };
