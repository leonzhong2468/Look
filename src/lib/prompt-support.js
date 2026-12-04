// 提示词辅助层（第 57 条拆分）：数据表查询、变体、形态决策、文本清洗
const D = require('./prompt-data');
const { PRESETS, VARIANTS, SIZES, PRESET_ALIAS, BEATS, CLIPS, HOOK_FORM_RULES, HOOKS, HOOK_CATS } = D;
const productLib = require('./product');
const FMT = require('./formats');
const CRAFT = require('./craft');
const VIRAL = require('./viral');
const WEAR = require('./wear');
const SCENE = require('./scene');
const OCC = require('./occasion');
const PERSON = require('./person');
const PETPAIR = require('./pet-pairing');


/**
 * 音频选项：界面上的「只要音效 / 只要背景音乐」（第 51 条）
 * @returns {{mode:string, line:string}} mode: '' | 'sfx' | 'bgm'
 */
function audioOf(input = {}) {
  const m = String(input.audio || '').toLowerCase();
  if (m === 'sfx') {
    return { mode: 'sfx', line: '声音只要音效：不放背景音乐，不要对白、口播、人声，只留现场真实音效（动作声、材质摩擦声、环境声）' };
  }
  if (m === 'bgm') {
    return { mode: 'bgm', line: '声音只要背景音乐：铺一条干净的音乐，不要人声、不要口播，也不要环境杂音与音效点缀' };
  }
  return { mode: '', line: '' };
}


function pickVariant(seed) {
  const n = Math.abs(parseInt(seed, 10) || 0);
  return VARIANTS[n % VARIANTS.length];
}

function pickHook(p) {
  const form = (p && p.form) || '';
  if (form) {
    for (const r of HOOK_FORM_RULES) {
      if (r.re.test(form)) return { key: 'form', text: r.text };
    }
  }
  const cat = (p && p.cat) || '';
  for (const k of Object.keys(HOOK_CATS)) {
    if (HOOK_CATS[k].indexOf(cat) >= 0) return { key: k, text: HOOKS[k] };
  }
  return { key: 'default', text: HOOKS.default };
}


function presetOf(key) {
  const k = PRESET_ALIAS[key] || key;
  return PRESETS.find(p => p.key === k) || PRESETS[PRESETS.length - 1];
}


function pickPreset(category, name) {
  return presetOf(productLib.analyze({ name, category }).cat);
}


function scaleBeats(beats, duration) {
  const base = 15;
  const k = duration / base;
  return beats.map(b => ({ ...b, t: [Number((b.t[0] * k).toFixed(1)), Number((b.t[1] * k).toFixed(1))] }));
}


function fmtRange(a, b) {
  const f = n => (Number.isInteger(n) ? n.toFixed(1) : String(n));
  return `${f(a)}-${f(b)}s`;
}

// ===== Look 独有：按片长把 8 拍压成 4/6/8 镜 =====
// 15s→8 镜、10s→6 镜、5s→4 镜；重建版是固定 8 拍，合并时不能把 Look 这条覆盖掉。
const FLOW_PLAN = {
  8: [[0], [1], [2], [3], [4], [5], [6], [7]],
  6: [[0], [1], [2, 3], [4], [5, 6], [7]],
  4: [[0], [1, 2], [3, 4, 5], [6, 7]]
};
const STAGE_SHORT = {
  '开场钩子': '钩子', '交代场景': '场景', '卖点一': '卖点一', '卖点二': '卖点二',
  '卖点三': '卖点三', '情节推进': '推进', '结果兑现': '结果', '定格收尾': '收尾'
};
const STAGE_NAMES = ['开场钩子', '交代场景', '卖点一', '卖点二', '卖点三', '情节推进', '结果兑现', '定格收尾'];

function shapeFlow(duration, filledActs, cams, lands) {
  const beats = scaleBeats(BEATS.slice(), duration);
  const n = duration >= 12 ? 8 : (duration >= 8 ? 6 : 4);
  const plan = FLOW_PLAN[n];
  return plan.map((group) => {
    const head = beats[group[0]];
    const tail = beats[group[group.length - 1]];
    const name = group.map(i => STAGE_SHORT[STAGE_NAMES[i]] || STAGE_NAMES[i]).join(' + ');
    const act = group
      .map(i => String((filledActs || [])[i] || '').replace(/[。；;\s]+$/, ''))
      .filter(Boolean)
      .join('；');
    return {
      t0: head.t[0], t1: tail.t[1],
      pct: `${Math.round((head.t[0] / duration) * 100)}%-${Math.round((tail.t[1] / duration) * 100)}%`,
      name, act, land: lands[group[group.length - 1]], camIdx: group[0]
    };
  });
}


// 把商品理解的结果整理成「拍摄时该怎么做」的四段动作
function buildPlan(input, V) {
  // 商品库分类 + 语义纠偏（泳装/清洁剂/服饰鞋包这几类容易误判）
  const p = FMT.refineProduct(productLib.analyze(input), input);
  // 品类兜底：商品库认不出来的会给 default，正文就写成「通用商品 · 通用商品」，
  // 场景/尺寸也走通用档。这里用 CAT_HINTS 再推一次，兜不住才认 default。
  // （以前漏了这一步：CAT_HINTS 只在选形态时起作用，正文却是通用商品，两处打架）
  const guess = FMT.catOf(input, p);
  if (guess && guess !== p.cat) {
    const keepPatch = !!p.refined;   // refine 过的字段是专门为这个商品写的，别动
    p.cat = guess;
    p.catLabel = FMT.CAT_LABEL[guess] || p.catLabel;
    if (!keepPatch) {
      // 旧形态属于另一个品类（睡袋被当成帐篷那种），场景/尺寸/动作全部作废，交给品类 preset
      for (const k of ['form', 'scene', 'prop', 'person', 'detail', 'hand', 'use', 'end', 'size', 'pose', 'ban', 'steps', 'light']) delete p[k];
      p.formLabel = FMT.CAT_FORM[guess] || p.catLabel;
    }
  }
  // 第 64 条：卖点决定真实场景。
  // 围裙不止厨房 —— 写「防尘」就该在打扫的客厅，写「防水」就该在水槽前，
  // 写「防油」才回灶台。以前场景写死在 form 里，卖点和画面对不上。
  // 用户自己填了场景就以用户为准，这里只做兜底。
  const sellText = [input.sellingPoints, input.audience, input.extra].filter(Boolean).join(' ');
  if (p.sceneBySell && sellText && !String(input.scene || '').trim()) {
    const hit = p.sceneBySell.find(x => x.re.test(sellText));
    if (hit) {
      for (const k of ['scene', 'prop', 'detail', 'hand', 'use', 'end', 'steps']) if (hit[k]) p[k] = hit[k];
      // 第 66 条：打标记，首条别再用 scene.js 的品类 where 把这个卖点场景覆盖掉。
      p.sceneFromSell = true;
    }
  }
  const refined = !!p.refined;
  const preset = presetOf(p.cat);
  const sceneInUser = String(input.scene || '').trim();
  let scene = sceneInUser || p.scene || preset.scene;
  // 第 73 条：场合层。只在「不是用户手填 / 不是卖点场景 / 不是按商品定制的 REFINE」时改写场景；
  // 面具是例外（mask 的 REFINE 给的是「昏暗镜前」，ball 场合要的是「舞会里的昏暗角落」，
  // 两者同一个调性，只是把「在哪儿」补全）。
  const occasion = (() => { try { return OCC.resolve(input, p); } catch (e) { return null; } })();
  const occTakes = !!(occasion && occasion.key !== 'daily' && occasion.scene)
    && !sceneInUser && !p.sceneFromSell
    && (occasion.source === 'word' || occasion.source === 'manual' || occasion.key === 'ball' || !refined);
  // 第 73 条（06a §二.3 / §三.3）：香水与面膜的「场景」就是商品本身的使用方式，
  // 场合只借人物与情绪，场景仍用形态自己的候选 —— 否则香水会被 date-makeup 的
  // 「车内副驾补妆」接走、面膜会被夜间照护的「冲奶桌」接走。
  const SCENE_LOCKED_FORM = /^(beauty-perfume|beauty-sheet-mask)$/;
  const sceneLockedByForm = !!(p.form && SCENE_LOCKED_FORM.test(String(p.form)));
  if (occTakes && !sceneLockedByForm) scene = occasion.scene;
  // 纠偏过的品类场景/光线是专门写的，不再叠加通用变体后缀，免得「海边」被加上「百叶窗光斑」
  const light = p.light || (preset.light + (refined ? '' : (V.lightSuffix || '')));
  const sceneFull = scene + (refined ? '' : (V.sceneSuffix || ''));
  const size = p.size || SIZES[p.cat] || SIZES.default;
  const pose = p.pose || preset.pose || '完整立在画面中央，真实摆放姿态';
  const detail = p.detail || preset.s3;
  const hand = p.hand || preset.s4;
  const use = p.use || preset.s6;
  const end = p.end || preset.s7;
  const steps = (p.steps && p.steps.length) ? p.steps : [];
  const usage = steps.length
    ? '动作顺序必须是：' + steps.join(' → ') + '（不能跳步、不能颠倒）'
    : (preset.usage || '');
  const personBase = p.person || preset.person;
  // 第 73 条：场合的人物模板补满五要素（gender/makeup/vibe 有则写）。
  // 场合没命中时 personBase 原样返回，行为与改造前一致。
  const person = (occTakes && occasion.person)
    ? Object.assign({}, personBase || {}, occasion.person)
    : personBase;
  const dress = (occTakes && occasion.person && occasion.person.dress
    ? occasion.person.dress
    : (refined ? ((personBase && personBase.dress) || '') : (V.dress || (personBase && personBase.dress) || ''))).trim();
  // 第 73 条（08 §四 第 ④ 槽）：人物变体。同一场合同一套模板，重抽时年龄区间与色系 /
  // 发型错开一档；variant 0 原样返回，回归基线不动。
  const personV = (() => {
    try { return PERSON.vary(person, dress, input && input.variant); }
    catch (e) { return { person, dress }; }
  })();
  const personFinal = personV.person;
  const dressFinal = personV.dress;
  // 第 73 条（06c §pet）：宠物片的「人物」要按物种与主人出镜程度搭配，
  // 不是给一个 28-38 岁穿家居服的模特。只合并 person，不动 scene / use / ban。
  let personOut = personFinal;
  let dressOut = dressFinal;
  let petPair = null;
  if (p && p.cat === 'pet') {
    try {
      petPair = PETPAIR.pair(input, personFinal, (occasion && occasion.key) || 'pet-home');
      personOut = petPair.person;
      dressOut = petPair.person.dress || dressOut;
    } catch (e) { petPair = null; }
  }
  // 穿戴部位：形态标的优先（鞋=脚、面具=面部…），没标就按商品名兜底
  const wear = (() => {
    try { return WEAR.wearOf({ name: p.name, cat: p.cat, form: p.form, formLabel: p.formLabel, wear: p.wear }); }
    catch (e) { return null; }
  })();
  // 第 60 条：现实生活逻辑（全品类通用，不参与形态打分，只在提示词层与形态协同）
  const sceneInfo = (() => {
    try { return SCENE.sceneOf(input, p); } catch (e) { return null; }
  })();
  // 第 73 条：把场合结果挂到商品理解上——decideLook 里的调性选择要读它
  try { p.occasion = occasion; } catch (e) { /* 冻结对象就跳过 */ }
  return { p, preset, sceneFull, light, size, pose, detail, hand, use, end, steps, usage, person: personOut, dress: dressOut, refined, wear, sceneInfo, occasion, petPair };
}


/**
 * 形态 + 调性的唯一决策入口（第 40 条）。
 * 本地模板 / AI 代写任务书 / 界面实时预览都调它，三处永远是同一个答案。
 * @param {object} input 任务参数
 * @param {object} [product] buildPlan 已经算好的商品理解（避免重复 analyze 得到不同结果）
 */
function decideLook(input = {}, product = null) {
  let p = product;
  if (!p) {
    try { p = FMT.refineProduct(productLib.analyze(input), input); } catch (e) { p = {}; }
  }
  const d = FMT.decide(input, input.variant);
  // 第 73 条：调性要读场合（舞会→魅惑/神秘、家宴→温暖）。没走过 buildPlan 的调用方在这里补一次。
  if (!p.occasion) { try { p.occasion = OCC.resolve(input, p); } catch (e) { /* 忽略 */ } }
  const style = VIRAL.styleOf(input, p, d.format);
  return { ...d, p, style };
}


/**
 * 界面「视频形态」下拉框旁的实时预览：填商品名/卖点就能立刻看到自动匹配到哪种形态、什么调性。
 * 只做判断、不落盘、不调模型，毫秒级返回。
 */
function previewLook(input = {}) {
  const look = decideLook(input);
  const f = look.format || {};
  const s = look.style || {};
  return {
    ok: true,
    auto: !!look.auto,
    mode: look.mode,
    format: { key: f.key || '', name: f.name || '', tag: f.tag || '', voice: !!f.voice },
    style: {
      emotionLabel: (s.emotion && s.emotion.label) || '',
      trendLabel: (s.trend && s.trend.label) || '',
      vhookLabel: (s.vhook && s.vhook.label) || '',
      rhythmLabel: (s.rhythm && s.rhythm.label) || '',
      reason: s.reason || ''
    },
    candidates: (look.candidates || []).map(c => ({
      key: c.key, name: c.name, tag: c.tag, score: c.score
    })),
    reason: look.reason || '',
    confidence: look.confidence || '',
    // 认不出品类（cat === 'default'）：界面要明确提示「这是兜底，建议手动选」
    unknownCat: !!look.unknownCat,
    cat: look.cat || '',
    // 第 73 条：场合层给界面的实时预览（新建任务时就能看到「这条会按舞会拍」）
    occasion: (() => {
      const o = look.p && look.p.occasion;
      return o && o.key && o.key !== 'daily'
        ? { key: o.key, label: o.label || o.key, source: o.source || '', scene: o.scene || '' }
        : null;
    })()
  };
}


/** 画风的一句话写法：本地提示词和首条视频请求共用，别再各写一套。 */
function filmStyleText(format = {}) {
  return format.energy === 'slow'
    ? '电影级质感，光影讲究，允许留白'
    : format.energy === 'handheld'
      ? '手机/手持实拍质感，允许轻微抖动与对焦呼吸'
      : '实拍商业质感，节奏利落';
}



/**
 * 清洗豆包写回来的提示词：去代码围栏、去开场客套、去「以下是提示词：」这类前缀。
 */
function cleanDoubaoPrompt(raw) {
  let t = String(raw || '').replace(/\r/g, '').trim();

  // 豆包很爱把正文包在 ``` 里，还常在围栏前加一句「好的，这是提示词：」——
  // 有围栏就只取围栏内的内容，否则再按首尾围栏剥。
  const fence = t.match(/```[a-zA-Z]*[ \t]*\n([\s\S]*?)\n?```/);
  if (fence && fence[1] && fence[1].trim().length > 80) t = fence[1].trim();
  else t = t.replace(/^```[a-zA-Z]*\s*\n?/, '').replace(/\n?```\s*$/, '').trim();

  // 去掉开场客套与「以下是/这是…提示词：」前缀（可能连着两三层）
  for (let i = 0; i < 4; i++) {
    const before = t;
    t = t.replace(/^(好的|好|OK|ok|当然|没问题|收到)[，,。！!、：:\s]*/, '');
    t = t.replace(/^(以下是|下面是|这是)(为你|为您)?[^\n：:]{0,30}(提示词|脚本|方案|分镜)[，,：:]?\s*/i, '');
    t = t.replace(/^【?(视频)?提示词】?[，,：:]\s*/, '');
    t = t.trim();
    if (t === before) break;
  }
  return t.trim();
}


/** 豆包写回来的东西能不能用（太短、拒答、只有一句话的客套都算失败） */
function isUsableDoubaoPrompt(txt) {
  const t = String(txt || '').trim();
  if (t.length < 150) return false;
  if (/^(抱歉|对不起|我无法|我不能|作为一个?AI)/.test(t)) return false;
  return /镜头|画面|场景|特写|近景|全景|运镜|分镜/.test(t);
}

module.exports = { audioOf, pickVariant, pickHook, presetOf, pickPreset, scaleBeats, fmtRange, shapeFlow, FLOW_PLAN, STAGE_SHORT, STAGE_NAMES, buildPlan, decideLook, previewLook, filmStyleText, cleanDoubaoPrompt, isUsableDoubaoPrompt };
