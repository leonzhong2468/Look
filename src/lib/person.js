// ============================================================
//  人物五要素（第 73 条，2026-12-04）
//  ------------------------------------------------------------
//  原来 person 只有 age + dress 两个字段（全库 120 条形态几乎都是这样），
//  「谁在出镜」这件事全靠模型猜：剃须刀可能配女性、礼服可能配运动鞋。
//  这里做向后兼容扩展：gender / makeup / vibe 三个字段**可选**，
//  有则写进句子，无则整段跳过——不许出现「性别：」空占位。
//
//  唯一出口：prompt.js / prompt-builders.js 的人物句都走这里的两个函数，
//  不许各处再手拼一套（以前五处各写一遍，改一处漏四处）。
// ============================================================

const CLEAN = (s) => String(s || '').trim().replace(/^[，,、；;。\s]+|[，,、；;。\s]+$/g, '');

// 「不限」这类占位值不是信息，写出来只会变成「人物：不限，24-35 岁」。
// 一律当空处理：不写性别，默认留给模型按品类自己判断。
// 妆容同理：数据里写「无」的意思是「这条不强调妆」，写成「，无，」是病句。
const NO_INFO = /^(不限|通用|皆可|不限性别|男女不限|无|无妆|不化妆|不需要|--|-)$/;

/** 归一化：只保留有值的字段，按固定顺序拼「前置定语」 */
function bits(person = {}, dress = '') {
  const p = person || {};
  const out = [];
  const gender = CLEAN(p.gender);
  const age = CLEAN(p.age);
  const makeup = CLEAN(p.makeup);
  const vibe = CLEAN(p.vibe);
  const wear = CLEAN(dress || p.dress);
  if (gender && !NO_INFO.test(gender)) out.push(gender);
  if (age) out.push(age);
  if (makeup && !NO_INFO.test(makeup)) out.push(makeup);
  return { out, wear, vibe };
}

/**
 * 写盘提示词/首条里的完整人物句。
 * 只有 age+dress 时输出与改造前**逐字一致**（回归基线不许漂）。
 */
function personLine(person = {}, dress = '') {
  const p = person || {};
  const age = CLEAN(p.age);
  if (!age) return '';
  const { out, wear, vibe } = bits(p, dress);
  const head = out.join('，');
  const dressTxt = wear || '日常衣服';
  // 老路径：无 gender/makeup/vibe → 原句一字不改
  if (out.length === 1 && !vibe) {
    return `人物：${age}，穿${dressTxt}，动作自然、不看镜头。`;
  }
  const tail = vibe ? `，气质${vibe}` : '';
  return `人物：${head}，穿${dressTxt}${tail}，动作自然、不看镜头。`;
}

/** 「人物设定：」那一行（带表演要求的那句） */
function personSetting(person = {}, dress = '') {
  const p = person || {};
  const age = CLEAN(p.age);
  if (!age) return '';
  const { out, wear, vibe } = bits(p, dress);
  if (out.length === 1 && !vibe) {
    return `人物设定：${age}，穿${wear || '日常衣服'}；表情和动作自然真实，不演、不看镜头（除非形态本身是口播采访类）。`;
  }
  const tail = vibe ? `，气质${vibe}` : '';
  return `人物设定：${out.join('，')}，穿${wear || '日常衣服'}${tail}；表情和动作自然真实，不演、不看镜头（除非形态本身是口播采访类）。`;
}

/** 任务书/模板里当 cast 用的短句：`22-32 岁，穿晚礼服` */
function castLine(person = {}, dress = '') {
  const p = person || {};
  const age = CLEAN(p.age);
  if (!age) return '真实日常穿着的主角';
  const { out, wear } = bits(p, dress);
  return `${out.join('，')}，穿${wear || '日常衣服'}`;
}

/**
 * 人物变体（08 §四 第 ④ 槽）：同一套场合人物模板，按 variant 给 2–3 种写法。
 *
 * 做法很克制：只在「年龄区间」和「服装色系 / 发型」上错开，不动性别与气质——
 * 换个性别等于换了另一条片子的主角，那不是变体，那是换人。
 *   n % 3 === 0 → 原样（回归基线不动）
 *   n % 3 === 1 → 年龄整体上移 4 岁 + 服装补一个色系（原文已带颜色就不补，避免「浅灰浅色针织衫」）
 *   n % 3 === 2 → 年龄下移 3 岁 + 补一句头发状态（跟性别走）
 */
const COLOR_WORD = /浅|深|黑|白|灰|红|蓝|绿|黄|粉|紫|棕|卡其|米色|驼|咖|藏|杏|藕/;
const TONES = ['浅灰', '米白', '藏青', '燕麦', '墨绿'];
const AGE_RE = /(\d{2})\s*[-~－至]\s*(\d{2})\s*岁/;

function shiftAge(age, d) {
  const m = AGE_RE.exec(age || '');
  if (!m) return age;
  const a = Math.max(18, Math.min(52, Number(m[1]) + d));
  const b = Math.max(a + 4, Math.min(58, Number(m[2]) + d));
  return String(age).replace(AGE_RE, `${a}-${b} 岁`);
}

function vary(person = {}, dress = '', variant = 0) {
  const p = person || {};
  const n = Math.abs(parseInt(variant, 10) || 0) % 3;
  const wear = CLEAN(dress || p.dress);
  if (!n) return { person: p, dress: wear };

  let age = CLEAN(p.age);
  let nextDress = wear;
  if (n === 1) {
    if (age) age = shiftAge(age, 4);
    // 只在「确实是件衣服」时才补色系：「商品本体 + 运动鞋」前面加「浅灰」就成了病句。
    const isGarment = /衣|衫|裤|裙|外套|卫衣|西装|T恤|马甲|大衣|旗袍|礼服|围裙|制服|穿搭/.test(nextDress);
    if (nextDress && isGarment && !COLOR_WORD.test(nextDress)) {
      const tone = TONES[(Math.abs(parseInt(variant, 10) || 0) / 3 | 0) % TONES.length];
      nextDress = tone + nextDress;
    }
  } else {
    if (age) age = shiftAge(age, -3);
    const female = /女/.test(CLEAN(p.gender));
    const hair = female ? '头发随手扎起来' : '头发剪得短而利索';
    // 人物句里已经提过头发（例如「素颜或运动淡妆，头发扎起」）就别再说一遍
    const said = /头发/.test([nextDress, p.makeup, p.vibe].map(CLEAN).join(''));
    if (nextDress && !said) nextDress = `${nextDress}，${hair}`;
  }
  return { person: Object.assign({}, p, age ? { age } : {}), dress: nextDress };
}

module.exports = { personLine, personSetting, castLine, bits, vary };

