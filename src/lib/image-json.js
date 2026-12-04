// ============================================================
//  产品图结构化前置（第 73 条 · 09 阶段三试点，2026-12-04）
//  ------------------------------------------------------------
//  08 §三：先用视觉模型把产品图读成 7 字段 JSON，本地模板吃 JSON 而不只是吃商品名。
//  本次**只做试点**，只在 AI 代写路径启用（那条路本来就要发图，顺手让它回一段结构）：
//
//     item_type / color / material / style / audience_guess / occasion_guess / structure_notes
//
//  字段风险分级（照抄调研结论，不许一把抓）：
//    · 可采信：color、structure_notes —— 能进场景/人物搭配与保持项
//    · 只作候选：material、style —— 与商品名冲突时以商品名 + 词库为准
//    · 只作建议：item_type、audience_guess、occasion_guess —— 与 L1–L4 判定冲突时听本地
//
//  试点期不做的事：不改本地模板路径、不改品类判定、不改形态打分。
//  准确率与翻车案例写进接手说明，再由用户决定是否进本地路径。
// ============================================================

const FIELDS = ['item_type', 'color', 'material', 'style', 'audience_guess', 'occasion_guess', 'structure_notes'];

// 冲突时谁说了算：local = 本地判定优先（JSON 只当证据）
const AUTHORITY = {
  item_type: 'local',
  color: 'json',
  material: 'local',
  style: 'local',
  audience_guess: 'local',
  occasion_guess: 'local',
  structure_notes: 'json'
};

const FIELD_LABEL = {
  item_type: '品类',
  color: '主色',
  material: '材质',
  style: '风格',
  audience_guess: '人群',
  occasion_guess: '场合',
  structure_notes: '关键结构'
};

/** 追加到 AI 代写任务书末尾的契约（只在有图时加） */
function contract() {
  return [
    '',
    '【另外一件事：先给这张图做结构化】在写提示词之前，先按图回一段 JSON（只回 JSON，不要解释），字段固定这七个：',
    '{"item_type":"","color":"","material":"","style":"","audience_guess":"","occasion_guess":"","structure_notes":""}',
    '要求：item_type 用中文写「这是什么」（如：保温杯 / 汽车贴纸 / 针织连衣裙），不要写品牌；',
    'color 写主色 + 次要色（如「雾霾蓝，白色 logo」）；material 只写看得出来的（看不出就留空）；',
    'style 写整体调性（如「极简 / 复古 / 童趣」）；occasion_guess 写这件东西最常被用在什么场合；',
    'structure_notes 写「一眼能认出来的形状与结构」（如「直筒、带盖、杯口有螺纹」「方形、四角圆、图案在正中」）。',
    '看不清的字段一律留空字符串，不要猜。JSON 回完再写提示词正文。'
  ].join('\n');
}

/** 从豆包回复里把 JSON 挖出来（容忍 ```json 围栏、前后有其它文字） */
function parse(text) {
  const raw = String(text || '');
  if (!raw) return null;
  const cands = [];
  const fence = /```(?:json)?\s*([\s\S]*?)```/gi;
  let m;
  while ((m = fence.exec(raw))) cands.push(m[1]);
  // 没有围栏就找第一个成对的 {...}
  const i = raw.indexOf('{');
  if (i >= 0) {
    let depth = 0;
    for (let k = i; k < raw.length; k++) {
      if (raw[k] === '{') depth++;
      else if (raw[k] === '}') { depth--; if (!depth) { cands.push(raw.slice(i, k + 1)); break; } }
    }
  }
  for (const c of cands) {
    try {
      const o = JSON.parse(c);
      if (!o || typeof o !== 'object') continue;
      const hit = FIELDS.filter(f => typeof o[f] === 'string' && o[f].trim());
      if (!hit.length) continue;
      const out = {};
      for (const f of FIELDS) out[f] = typeof o[f] === 'string' ? o[f].trim().slice(0, 60) : '';
      out._filled = hit;
      return out;
    } catch (e) { /* 试下一个候选 */ }
  }
  return null;
}

/** 把 JSON 从正文里剥掉（避免结构化段混进出片提示词） */
function strip(text) {
  return String(text || '')
    .replace(/```(?:json)?\s*[\s\S]*?```/gi, '')
    .replace(/\{[^{}]*"item_type"[\s\S]*?\}/g, '')
    .trim();
}

/** 一致性句的保持项：点名主色 / 结构 / 可读文字，替代泛泛的「与参考图一致」 */
function keepLine(json, opts = {}) {
  if (!json) return '';
  // 首条字数金贵：这句要和它替代的通用一致性句（44 字）长度相当，
  // 所以只点名「主色 + 结构」，其余保持原句的「不换款/不换色/不穿模」。
  const color = String(json.color || '').replace(/^主[色调][:：]?/, '').replace(/[，,].*$/, '').trim();
  const shape = String(json.structure_notes || '').replace(/[；;。].*$/, '').trim();
  const bits = [];
  if (color) bits.push(`主色${color}`);
  if (shape && shape.length <= 18) bits.push(shape);
  if (!bits.length) return '';
  return `${bits.join('、')}要和 @图片1 一致，不换款、不换色、不穿模。`;
}

/** 与本地判定比对，产出一条试点记录（用于算准确率） */
function compare(json, local = {}) {
  if (!json) return null;
  const row = {
    at: new Date().toISOString(),
    name: local.name || '',
    cat: local.cat || '',
    form: local.form || '',
    occasion: local.occasion || '',
    filled: (json._filled || []).length,
    fields: FIELDS.reduce((o, f) => (json[f] ? (o[f] = json[f], o) : o), {}),
    // 只有能自动判的才打勾：主色/结构人工抽检，品类/场合跟本地对一下就够
    typeHit: json.item_type && local.catLabel && json.item_type.indexOf(local.catLabel.replace(/^(家居|数码|服饰)$/, '')) >= 0 ? 1 : 0,
    occasionHit: json.occasion_guess && local.occasionLabel && json.occasion_guess.indexOf(local.occasionLabel) >= 0 ? 1 : 0
  };
  return row;
}

module.exports = { FIELDS, FIELD_LABEL, AUTHORITY, contract, parse, strip, keepLine, compare };
