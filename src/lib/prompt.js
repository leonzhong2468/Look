// ============================================================
//  提示词引擎：按 Seedance 公式生成 9:16 竖屏分阶段带货提示词
//  三层骨架（固定参数 / 时间轴分镜 / 约束与规格）+ 一致性锁
//  商品理解交给 lib/product.js：不同形态用不同的真实动作链，
//  不再拿一套模板套所有商品。
// ============================================================
const productLib = require('./product');
const FMT = require('./formats');
const CRAFT = require('./craft');
const VIRAL = require('./viral');
const WEAR = require('./wear');
const SCENE = require('./scene');
// 第 70 条：贴纸只有图案本体，白底/纸边不属于商品。判定与措辞统一问 lib/sticker.js。
const STK = require('./sticker');
// 第 72 条：面具 / 脸谱的「氛围 + 魅惑」八拍与真实感清单（整条替掉电影感那套通用动作）
const MASK = require('./mask');
// 第 64 条：卖点 → 可拍证据（「保温 12 小时」要变成「温度计读数不动」）
const EVID = require('./evidence');
const D = require('./prompt-data');
const { PRESETS, VARIANTS, SIZES, PRESET_ALIAS, BEATS, CLIPS, HOOK_FORM_RULES, HOOKS, HOOK_CATS, OTHER_KINDS } = D;
const S = require('./prompt-support');
const PERSON = require('./person');
const SEED = require('./seed');
const { audioOf, pickVariant, pickHook, presetOf, pickPreset, scaleBeats, fmtRange, shapeFlow, FLOW_PLAN, STAGE_SHORT, STAGE_NAMES, buildPlan, decideLook, previewLook, filmStyleText, cleanDoubaoPrompt, isUsableDoubaoPrompt } = S;
const B = require('./prompt-builders');
const { buildScript, buildClips, buildImagePrompt, buildOtherRequest } = B;

// ===== Look 独有：输入清洗（重建版没有，合并时必须保留） =====
// 用户写「{sku} 三个颜色」时，花括号会被当成没替换的占位符发给模型；全角空格 /
// 零宽字符也会把一段话拆成两行。所有入口统一过一遍 sanitizeInput。
const deBrace = (s) => String(s == null ? '' : s).replace(/\{([a-zA-Z0-9_]{1,24})\}/g, '｛$1｝');
const TEXT_KEYS = ['name', 'category', 'sellingPoints', 'audience', 'scene', 'logoText', 'extra', 'rerunFix', 'prompt'];
function sanitizeInput(input = {}) {
  const out = Object.assign({}, input);
  for (const k of TEXT_KEYS) {
    if (typeof out[k] !== 'string') continue;
    out[k] = deBrace(out[k])
      .replace(/[\u200b-\u200f\ufeff]/g, '')
      .replace(/[\u00a0\u3000]/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\s*\n\s*/g, '\n')
      .trim();
  }
  return out;
}


/**
 * 首条视频请求里的「拍法 / 商品 / 场景」三小段（第 42 条）。
 *
 * 为什么要有：首条原来只有「请生成一个…」+ 8 条镜头，而界面和写盘的那份提示词里
 * 还有相机身份、画风、视频形态、品类与形态、用途、场景、人物、节奏 —— 两边差得太远，
 * 出片就容易退化成「拿在手里转一圈」的产品展示片（用户 11-28 投诉「发给 ai 的
 * 提示词过于简单了，和这一块儿的有点不符」）。
 *
 * 三条纪律，改的时候别破：
 * - **不许出现【】标题**：一旦结构化，豆包会当成「写方案」的文本任务直接回绝；
 * - 只搬「本地提示词里权重最高的那几项」，别把整份提示词塞进来（首条之后补长文
 *   会被当新话题，参数卡消失）；
 * - 品类认不出时不许硬编，老老实实只写商品名和用途。
 */
function buildVideoBrief(input = {}) {
  const duration = Number(input.duration) || 15;
  const V = pickVariant(input.variant);
  const { p, sceneFull, person, dress, steps, wear, sceneInfo, occasion, petPair } = buildPlan(input, V);
  const AUDIO = audioOf(input);
  const look = decideLook(input, p);
  const f = look.format || {};
  const sceneIn = String(input.scene || '').trim();
  // 第 61 条：穿戴类首条的「场景」用现实位置，而不是品类预设的泛场景。
  // 以前凉拖/棉拖都按 apparel 预设发「真实户外路面 + 室内玄关」，棉拖就被穿到街上。
  // 只在 where 是「地点」时替换（首饰的 where 是「耳垂 / 颈部」，那是部位不是场景）。
  const placeOnly = (sceneInfo && sceneInfo.where && !/身上|部位/.test(sceneInfo.where)) ? sceneInfo.where : '';
  // 第 66 条：卖点已经通过 sceneBySell 选了真实场景（围裙写防尘→客厅、写防水→水槽），
  // 就不能再被 scene.js 的品类 where 拽回厨房；用户自己填的场景仍然最高优先。
  // 第 73 条：场合层已经给出更具体的场景（通勤车厢 / 约会餐厅 / 居家客厅）时以它为准 ——
  // 否则五件不同的衣服在首条里全是「玄关」这一句，正是审计说的同质化。
  // where 仍然是同类地点、不会把衣服挪到街上，所以第 61 条的防护没有被削弱。
  const occScene = (occasion && occasion.key !== 'daily' && occasion.scene) ? occasion.scene : '';
  const scene = sceneIn || ((wear && placeOnly && !p.sceneFromSell && !occScene) ? placeOnly : (sceneFull || occScene || placeOnly || ''));
  let purpose = '';
  try { purpose = p.purpose || FMT.purposeOf(input, p) || ''; } catch (e) { purpose = ''; }
  purpose = String(purpose).replace(/[。；;，,、\s]+$/, '');
  // 穿戴类的用途后半段（「用之前先穿上 / 展开 / 挂好，看的是穿戴后的整体效果」）与下面的
  // 「穿戴」段逐字重复，首条会因此涨到 1220 字。这里只取第一个逗号前的核心用途
  // （"节日穿的装扮"、"厨房灶台做饭用"），既不丢场景信息也不啰嗦。
  const purposeBrief = wear ? String(purpose).split(/[，,；;]/)[0] : purpose;
  const catTxt = (p.catLabel && p.formLabel && p.catLabel !== p.formLabel)
    ? `${p.catLabel} · ${p.formLabel}`
    : (p.formLabel || p.catLabel || '');
  const generic = !catTxt || /^通用商品/.test(catTxt);
  const goodsName = p.name || input.name || '这件商品';
  // 第 73 条（06c §pet）：宠物的动作必须是它自己做的，不能写「配合镜头看过来」。
  const personTxt = PERSON.personLine(person, dress).replace(/。$/, '')
    + ((petPair && petPair.petState) ? `；宠物这边${petPair.petState}，是它自己动的` : '') + '。';
  return {
    format: `${f.name || ''}（${f.tag || ''}）`,
    mood: `${look.style && look.style.emotion ? look.style.emotion.label : ''}`,
    // 拍法：视频形态 + 相机身份 + 画风（对应本地提示词的【固定参数】头三行）
    shoot: `拍法：这条按「${f.name || '第一人称实拍'}（${f.tag || '实拍版'}）」拍，不是产品展示片，是有人、有场景、有情节的短视频。相机是${FMT.lookOf(f, input)}；画风是真实拍摄，${filmStyleText(f)}，不做塑料感 3D、不做过度磨皮。`,
    // 商品认知：对应【商品识别】那段，防止豆包按名字里的修饰词瞎猜
    // 穿戴类有单独的「穿戴」段说明它是什么、怎么用，这里不再重复元指令（首条控字数）
    goods: generic
      ? `商品：画面里这件就是「${goodsName}」${purposeBrief ? `，${purposeBrief}` : ''}；一眼就要看出它是做什么用的。`
      : (wear
        ? `商品：画面里这件就是「${goodsName}」，属于${catTxt}${purposeBrief ? `，${purposeBrief}` : ''}。`
        // 第 71 条：贴纸只取用途的核心半句。完整的「擦干净 → 对准 → 压平」分镜里已经逐条写了，
        // 首条字数要留给「零厚度 / 不出现纸」和自查段（RL-013）。
        : (input._stk
          ? `商品：画面里这件就是「${goodsName}」${purposeBrief ? `，${purposeBrief}` : ''}；一眼就要看出它是做什么用的。`
          : `商品：画面里这件就是「${goodsName}」，属于${catTxt}${purpose ? `，${purpose}` : ''}；一眼就要看出它是做什么用的，别按名字里的修饰词瞎猜。`)),
    // 场景 / 人物：对应【创作要求】里的场景和人物设定
    scene: scene ? `场景：${scene}。${personTxt}` : personTxt,
    // 使用顺序：动作链错了整条片子就不可信。
    // 穿戴类不出这段 —— wear.wear 本身就是「撑开袜口 → 套上脚尖 → 推到小腿」的动作链，
    // 两段都发等于同一件事说两遍（首条会涨到 1450 字，豆包容易只记一半）。
    steps: (steps && steps.length && !wear) ? `使用顺序：${steps.join(' → ')}，不能跳步、不能颠倒。` : '',
    // 穿戴：鞋 / 袜 / 面具 / 手套 / 帽子 / 眼镜 / 首饰 / 围裙 必须拍到「穿上之后」
    // 「至少两个镜头压到该部位」已由首条约束区统一强调，这里不重复（省 30 字）
    wear: wear
      ? `穿戴：这件东西要真的穿在${wear.label}（${wear.zone}）上——${wear.wear}；穿上后${wear.seat}。${wear.scale ? `${wear.scale}。` : ''}${wear.frame}。`
      : '',
    // 音频：只要音效 / 只要背景音乐（界面勾选项）
    // 注意：首条里由 buildVideoRequest 的约束区统一发这一段，这里只给另外两处（写盘脚本 / 豆包任务书）用
    audio: AUDIO.line ? `${AUDIO.line}。` : '',
    // 第 60 条：现实逻辑短句（只在专属规则命中时出现，控制首条 ≤1250 字）；
    // 完整协同版在写盘提示词 / AI 任务书里。措辞是「自然配合」，不是「只在哪拍」。
    reality: SCENE.shortReality(sceneInfo),
    pace: `节奏：全片 ${duration} 秒，拆成 8 个镜头，每镜约 ${(duration / 8).toFixed(1)} 秒。`
  };
}


/**
 * 生成完整提示词（发给豆包的那一份）
 * @param {object} input {name, category, sellingPoints, audience, scene, duration, ratio, logoText, extra, variant}
 */
function buildPrompt(input = {}) {
  // 第 71 条：「（贴纸）」只是内置贴纸流程的触发标记，不是商品名的一部分。
  // 先按**原名**判定是否走贴纸流程，再把标记摘掉——后面所有文案都用干净名，
  // 否则提示词里会冒出「商品：老虎汽车贴纸（贴纸）」这种奇怪的东西。
  const isStk = STK.isSticker(input);
  // 摘掉标记后必须把 isStk 作为 _stk 传下去：refineProduct / rankFormats / sceneOf
  // 都靠它认贴纸流程，否则「形态选到硬核实测扔进水里」「用途写成撕背纸」会立刻回潮。
  if (STK.marked(input.name)) {
    input = Object.assign({}, input, { name: STK.stripMark(input.name), _stk: isStk });
  }
  const V = pickVariant(input.variant);
  const duration = Number(input.duration) || 15;
  const ratio = input.ratio || '9:16';
  const selling = (input.sellingPoints || '').trim();
  const audience = (input.audience || '').trim();
  const sceneIn = (input.scene || '').trim();
  const keepText = (input.logoText || '').trim();
  const extra = (input.extra || '').trim();
  // 用户的勾选项（不再写死）：不出现字幕 / 不出现台词
  const noText = input.noText !== false;      // 默认不出字幕
  const noVoice = input.noVoice !== false;    // 默认不出台词（界面勾选项可放开）
  // 音频勾选：只要音效 / 只要背景音乐（第 51 条）。勾了就不写人声，也不写环境人声。
  const AUD = audioOf(input);
  const audioMode = AUD.mode;
  const { p, preset, sceneFull, light, size, pose, detail, hand, use, end, steps, usage, person, dress, wear, sceneInfo, occasion } = buildPlan(input, V);
  // 第 70 条：贴纸判定在函数入口就算好了（第 71 条：只看名字里的「（贴纸）」标记），
  // 卖点证据、形态禁令、约束条件三处都要用它。

  const goods = p.core || p.name || '商品';
  const sellsLines = (p.sells || []).map(s => s.v);
  const sellParts = selling ? selling.split(/[，,；;、\n]+/).map(s => s.trim()).filter(Boolean) : [];
  const sell1 = sellParts[0] || sellsLines[0] || '';
  const sell2 = sellParts[1] || sellsLines[1] || sell1;
  const sell3 = sellParts[2] || sellsLines[2] || sell2;

  // 形态（导演层）+ 内容调性：一次决策，两个环节共用
  // （以前 buildPrompt / buildScript / AI 代写任务书各算一遍，重抽或手动指定时经常对不上）
  const look = decideLook(input, p);
  const format = look.format;
  const style = look.style;
  // 第 73 条（08 §四 · 五槽变体）：开场运镜按种子轮换。
  // 种子 = 商品身份 + variant：同一件商品重跑恒定（golden 才有意义），
  // 同品类不同商品起点错开（一批出片不撞），点重抽 variant+1 换一档。
  // 只换第 1 镜：08 那一行写的是「开场运镜」，旋转整条会把末镜的定格转到中间、
  // 把景别递进打散（特写→中景→全景 变成乱序），那是拿叙事结构换花样。
  const camsRaw = FMT.cameraOf(format);
  const camOpen = FMT.openCamOf(format, input, input.variant);
  const cams = (camOpen && camsRaw.length) ? [camOpen].concat(camsRaw.slice(1)) : camsRaw;
  const acts = format.acts || [];
  const ctx = {
    goods, name: p.name || goods, sell1, sell2, sell3,
    detail, hand, use, end, scene: sceneIn || sceneFull, light,
    cast: PERSON.castLine(person, dress),
    size, prop: p.prop || preset.prop || '',
    endbit: (() => { try { return FMT.endbitOf(p.cat); } catch (e) { return '光影移动'; } })(),
    // 第 61 条：模板按衣服写，这里把穿戴部位传下去，让 fill() 换掉「衣架/衣摆/上身」这类措辞
    // 第 66 条：拖鞋分居家 / 外穿两套文案，key 都是 foot，
    // 但模板措辞要按 styleKey 取，否则棉拖仍会写成「全身镜前的穿搭街拍」。
    wearPart: wear && (wear.styleKey || wear.key)
  };
  const tidyCn = (s) => String(s || '')
    .replace(/([\u4e00-\u9fa5])\s+([\u4e00-\u9fa5])/g, '$1$2')
    .replace(/\s+([，。；、：！？])/g, '$1');
  // 第 71 条：贴纸的第一镜不能是「手刚拿起商品」——拿起来就是一张纸/一片膜，
  // 模型立刻画出白纸边；末镜也不能「放回原位」（贴纸没有原位）。
  // 只覆盖这两拍，其余镜头仍按形态模板走。
  // 第 72 条：面具整条替掉分镜 —— 电影感形态那八拍里有「极简空间 / 沙丘 / 风掀帘子 /
  // 水面起波」，和「昏暗镜前、只留半张脸」是两套画面，留着就会各拍一半。
  const actsUsed = MASK.isMask(input) && MASK.ACTS.length
    ? MASK.ACTS.slice()
    : isStk && acts.length
    ? Object.assign([], acts, {
      0: '手掌把图案按在要贴的那个表面上，指腹从中间向两边压过去，图案边缘和表面严丝合缝、看不出贴痕',
      [acts.length - 1]: '镜头从图案上慢慢拉远，整体入画，贴好的图案留在表面上，就地停住 0.8 秒'
    })
    : acts;
  const fillAct = (i) => tidyCn(FMT.fill(actsUsed[i] || '', ctx)).replace(/[。；;\s]+$/, '');
  // 内容调性已经由 decideLook 一并算好：形态决定「怎么拍」，调性决定「凭什么让人看完」。
  const allowVoice = !!format.voice && !noVoice;
  const stageNames = STAGE_NAMES.slice();
  const lands = [
    '第一帧就有让人停下来的看点',
    '一眼看懂：这是什么地方、谁在用、用的是什么',
    '第一条卖点被一个可见的细节证明',
    '第二条卖点落在一次真实的操作上',
    '第三条卖点/核心体验在动作里成立',
    '情节往前走一步（有人加入、场景变化、出现反转）',
    '结果清楚可见，不用解释',
    '最后半秒画面稳定、主体清晰'
  ];
  // 第 64 条：三个「卖点镜」原来只写「被一个细节证明」，豆包收到的是抽象词。
  // 能翻成具体动作的，就在落点里写死「能看到什么」；翻不出来的保持原样，不硬编。
  // 防护实测（shield）的 8 拍是「外观 → 系上 → 干活 → 验证」的技能序列，
  // 卖点镜不在这个位置上，不能被证据句顶掉（noProofLands）。
  if (format.noProofLands !== true) {
    [sell1, sell2, sell3].forEach((sp, i) => {
      const line = EVID.landFor(sp, { sticker: isStk });
      if (line) lands[i + 2] = line;
    });
  }
  // 第 73 条（08 §四 第 ③ 槽）：叙事角度落在「情节推进」这一拍。
  // 这里**替换**原来的通用落点、不另加一句 —— 通用落点本来就是「情节往前走一步」这类空话，
  // 换成角度专属的动作指示，内容变了、字数没涨，首条 1250 的红线不受影响。
  if (style.angle && style.angle.land) lands[5] = style.angle.land;

  // ===== Look 独有：4/6/8 镜压缩（重建版固定 8 拍，合并时保留 Look 口径） =====
  // 用 actsUsed（含面具整条替换 / 贴纸首末镜覆盖）喂给 shapeFlow，15s 时逐镜与重建版一致。
  const flow = shapeFlow(duration, actsUsed.map((_, i) => fillAct(i)), cams, lands);
  const hook = (() => { try { return pickHook(p); } catch (e) { return { key: '', text: '' }; } })();
  if (hook.key === 'form' && hook.text) flow[0].act = hook.text;
  const perShot = (duration / flow.length).toFixed(1);
  const storyline = [
    `${format.name}`,
    sell1 ? `用一个可见的动作证明「${sell1}」` : '把商品真实用起来',
    `最后让 ${p.name} 和使用后的结果同时留在画面里`
  ].join('，');

  const lines = [];

  // 结构：固定参数 → 创作要求 → 商品识别 → 参考素材 → 形态 → 8 镜时间轴 → 真实感 → 声音 → 约束 → 画质
  lines.push('【固定参数】');
  lines.push(`时长：${duration} 秒 / ${flow.length} 个镜头（平台若只支持固定档位，就用最接近且不短于它的档位，百分比段按整条片长等比铺满，不砍段落、不截断）`);
  lines.push(`比例：${ratio}（${/9:16|3:4|4:5/.test(ratio) ? '竖屏' : '横屏'}）`);
  lines.push('画面大小：1080p');
  lines.push(`相机身份（放在提示词最前，权重最高）：${FMT.lookOf(format, input)}`);
  lines.push(`画风：真实拍摄，${filmStyleText(format)}，不做塑料感 3D、不做过度磨皮`);
  lines.push(`视频形态：${format.name}（${format.tag}）—— 不是产品展示片，是带场景、有人物、有情节的短视频`);
  lines.push('');
  // Look 独有：一句话主线锚住整条片子，防止分镜堆成素材展示。
  lines.push(`【本条主线】${storyline}。所有分镜都为这条主线服务，跟主线无关的镜头一律删掉。`);
  lines.push('');

  const audFinal = audience || p.audience;
  const reqLines = [];
  reqLines.push(`· 商品：${p.name}（画面里必须一眼看出是这一件，不能按名字里的修饰词乱猜）`);
  if (audFinal) reqLines.push(`· 目标人群：${audFinal}。人物的年龄、气质、服装、所处环境都要贴合这群人。`);
  if (sceneIn) reqLines.push(`· 指定场景：${sceneIn}。全片就在这个场景（或它的内外两个机位）里，不额外加无关地点。`);
  else reqLines.push(`· 场景：${sceneFull}（未指定时按商品类型自动匹配，并补足真实生活痕迹；这件东西现实里常出现在${sceneInfo && sceneInfo.where ? sceneInfo.where : '它真实会被使用的地方'}，可以一起融进这个场景）`);
  // 第 60 条：现实逻辑与形态场景协同 —— 一起满足、不是覆盖、不是换掉场景。
  if (sceneInfo && sceneInfo.logic) reqLines.push(SCENE.realityLine(sceneInfo));
  reqLines.push(`· 时长与节奏：${duration} 秒，拆成 ${flow.length} 个镜头，每镜约 ${perShot} 秒；开场要有抓人的爆点，先抛效果、先演冲突、还是先给氛围由形态决定；人物什么时候入画跟着叙事走。`);
  if (selling) reqLines.push(`· 必须让人看到的卖点：${selling}。每一条都要落到具体动作、场景或材质细节上，不能靠文字表达。`);
  const keepClean = keepText.replace(/[「」“”"']/g, '').trim();
  if (keepText) reqLines.push(`· 必须保留的本体文字：「${keepClean}」——位置、大小、字体、颜色与 @图片1 完全一致，一个字都不改、不模糊、不被手或道具遮住。`);
  if (extra) reqLines.push(`· 补充要求：${extra}。这条是硬性约束，优先级高于下面的默认风格；与默认风格冲突时以这条为准。`);
  lines.push('【创作要求】（来自需求表，必须逐条体现在画面里）');
  lines.push(...reqLines);
  lines.push('');

  // 用途识别：冷门商品（车贴/纹身贴/被子/地毯…）最容易按名字乱猜，这里直接写清楚它怎么用
  // REFINE 里能直接给 purpose（例如婴儿睡袋不能被写成露营装备），优先用它
  const purpose = p.purpose || (() => { try { return FMT.purposeOf(input, p); } catch (e) { return ''; } })();
  lines.push('【商品识别】（按这条理解画面里到底是什么、是做什么用的，不要按名字里的修饰词乱猜）');
  lines.push(`· 商品：${p.name}`);
  lines.push(`· 品类与形态：${p.catLabel} · ${p.formLabel}`);
  if (occasion && occasion.key !== 'daily') lines.push(`· 使用场合：${occasion.label}${occasion.person && occasion.person.vibe ? `（${occasion.person.vibe}）` : ''}`);
  if (purpose) lines.push(`· 它是做什么的：${purpose}`);
  lines.push(`· 真实尺寸：${size}`);
  if (steps.length) lines.push(`· 真实使用顺序：${steps.join(' → ')}`);
  lines.push('');

  if (wear) {
    // 穿戴类（鞋 / 袜 / 面具 / 手套 / 帽子 / 眼镜 / 首饰 / 围裙…）的卖点在「穿上之后对不对」，
    // 只拿在手里转一圈等于没拍（用户实测反馈）。这里给方向和一个可执行机位，不下逐帧死命令。
    lines.push(`【穿戴引导：这件商品要真的穿在${wear.label}上】`);
    for (const l of WEAR.guideLines(wear, { goods, cast: person ? `${person.age} 的真人模特` : '真人模特' })) lines.push(l);
    lines.push('');
  }

  lines.push('【参考素材】');
  // 身份锁：必须继承 / 不得继承 / 跨镜保持（提炼自 LearnPrompt 的 reference identity lock）
  for (const l of CRAFT.refLockLines({ sticker: isStk })) lines.push(l);
  // Look 独有：多图/单图/无图三种写法。重建版没有这段，合并时保留。
  if ((Number(input.imageCount) || 1) > 1) {
    lines.push('@图片2 起：同一件商品的其他角度 / 细节实拍。多图之间只是角度差别，不是多件商品——不要把不同图里的包装、配件、颜色拼成图里没有的东西。');
  }
  lines.push('注意：成片构图不必和这张图一样，但画面里拍到的必须真的是这件商品。');
  lines.push('');

  lines.push(`【本条片子的形态：${format.name}】`);
  const pickWhy = look.auto
    ? `自动匹配理由：${look.reason}`
    : (look.mode === 'manual' ? '用户在界面上指定了这个形态，按它执行' : '按这件商品现编的真实生活场景');
  lines.push(`为什么用这个形态：${FMT.whyOf(format, ctx)}。${pickWhy}。`);
  // 第 72 条：商品自带世界（面具＝昏暗镜前）时优先用它，别再用形态的通用世界。
  lines.push(`世界与光线：${p.world || format.world}。`);
  if (person) lines.push(PERSON.personSetting(person, dress));
  lines.push(`镜头语言：${format.energy === 'slow' ? '稳定、缓慢、敢留白，一个镜头只做一件事' : format.energy === 'handheld' ? '手持跟拍为主，允许一次失焦再对上，像朋友随手拍的' : '机位跟着动作走，硬切衔接，拒绝匀速平铺'}。`);
  lines.push('');

  // ---- 内容调性：同一种形态可以拍成治愈的、发疯的、优越感的、仪式感的 ----
  lines.push(`【内容调性：${style.emotion.label} × ${style.trend.label}】`);
  lines.push(`为什么是这一套：${style.reason}。`);
  lines.push(`观众要的情绪：${style.emotion.want}——这不是文案，是画面要给出的感受。`);
  lines.push(`情绪怎么演出来：${style.emotion.act}。`);
  lines.push(`梗型怎么用：${style.trend.how}；落到画面：${style.trend.act}。`);
  // 第 73 条（08 §四 第 ③ 槽）：叙事角度。钩子决定「第一眼」，角度决定「整片怎么讲」；
  // 只换场景不换讲法，重抽出来还是同一条片子。
  if (style.angle) lines.push(`叙事角度：${style.angle.label}——${style.angle.how}。`);
  lines.push(`节奏模型：${style.rhythm.label}——${style.rhythm.how}。`);
  lines.push(`这一条的忌讳：${style.emotion.risk}；${style.trend.ban}。`);
  lines.push('');

  lines.push(`【时间轴分镜】${flow.length} 个镜头、每镜约 ${perShot} 秒，硬切衔接；全片不许出现「静止摆拍的空镜」，也不许变成产品目录式的逐个展示`);
  // 第 60 条：分镜地点按形态走（灵活），只提醒别把现实逻辑拍丢；不再说「以…为准」。
  if (sceneInfo && sceneInfo.short) lines.push(`下面每一镜都带着上面的现实逻辑：${sceneInfo.short}；镜头地点按形态走，把动作和状态拍对就行。`);
  for (let i = 0; i < flow.length; i++) {
    const f = flow[i];
    const cam = cams[f.camIdx] || cams[cams.length - 1];
    // 第一镜把视觉钩子写死在镜头描述里：只写在上面「分镜纪律」里，模型经常会漏
    // 新形态的 acts[0] 本身就是完整钩子；商品级专属钩子（hook.key==='form'）也不再叠加。
    const actTxt = (i === 0 && format.hookInActs !== true && hook.key !== 'form')
      ? `${f.act}；这一镜必须就是这个视觉钩子：${style.vhook.text}`
      : f.act;
    // 穿戴类：前半段每镜带一句部位引导（不是硬指令，让模型自己补细节）
    const wearHint = (wear && i <= 4) ? `（${WEAR.shotHint(wear, i)}）` : '';
    lines.push(`${f.pct}（${f.name}）：${cam.shot}｜${cam.move}。${actTxt}。${wearHint}落点：${f.land}。`);
  }
  lines.push('');
  lines.push('【节奏参考】以上百分比是参考节奏，可以按这条片子的叙事微调；硬要求只有两条：每一镜都有动作或变化，观众随时知道自己在看什么。');
  lines.push('');
  lines.push('【分镜纪律】（不满足就会出废镜，逐条自检）');
  lines.push('· 商品或它的使用结果必须在前 3 秒内出现（可以是局部特写），不要等到中段才亮货。');
  // 新形态的第 1 镜动作本身就是钩子，这里要和镜头描述说同一件事，不能各说一套
  lines.push(`· 第 1 个镜头必须就是这个视觉钩子，一帧都不能省：${flow[0].act}。`);
  lines.push('· 每镜只承担一个主动作；相邻两镜至少在景别 / 机位角度 / 人物关系里变一项，不许连续两镜同景别同机位。');
  lines.push('· 一个动作链只在一镜里完整发生：前一镜不得提前出现动作完成后的状态（前一镜已拆开包装、后一镜又拍拆包装＝穿帮）。');
  lines.push('· 禁四类拍不出来的写法：①两个主体精确配合的交互（对抛、击掌、碰杯特写）②心理描写（"犹豫""意识到""想起了"）③否定式动作（"没接住""不理他"）④一镜内三步以上的手部动作链。遇到就换成"实际发生的画面"，或拆成两镜。');
  if (allowVoice) lines.push('· 有人声的镜头：情绪按「触发 → 身体先反应 → 面部克制」三拍写，不写"他很惊讶""很满意"这类终态词。');
  lines.push('· 最后两镜里给一次自然的行动引导动作（手指向画面下方、把商品递向镜头），不做口播喊话、不出现"点击下方"字样。');
  if (!allowVoice && !(input.noAmbient === true) && !audioMode) {
    lines.push('· 街道、店内、菜市场、地铁这类公共场景必须有真实人声底噪（别人在说话、远处有人喊），但听不清内容，不许发展成能听懂的对话。');
  }
  lines.push('');

  lines.push('【真实感清单】（这一条片子像不像真的，主要看这些）');
  // 第 72 条：面具的真实感清单由 mask.js 给（暗部不死黑 / 只有一盏主光 / 背景没节日装饰）
  for (const r of (p.reality && p.reality.length ? p.reality : (format.reality || []))) lines.push(`· ${r}`);
  // 第三方技法则按形态能量/key 注入，不堆到每条片子（见 lib/craft.js）
  for (const c of CRAFT.craftLines(input, format, allowVoice)) lines.push(c);
  lines.push('· 场景里允许出现与商品无关的生活细节（杂物、植物、路过的影子），但不得遮挡主体。');
  lines.push('· 光线不追求完美均匀：窗边亮、角落暗、逆光时主体边缘过曝一点，都是允许的。');
  lines.push('');

  lines.push('【声音设计】');
  const soundBase = (() => {
    let s = String(format.sound || '').replace(/[，,；;]?\s*(全片)?无对白[。]?$/, '').replace(/[，,；;。]$/, '');
    if (!allowVoice) {
      // 用户勾了「不出现台词」：把形态自带的「同期人声对白」从声音方案里摘掉，
      // 否则会出现「同期人声对白 + 全片无人声台词」这种自相矛盾的写法。
      s = s.replace(/^同期人声对白（[^）]*）\s*[+＋]\s*/, '')
           .replace(/[+＋]\s*同期人声对白（[^）]*）/g, '')
           .replace(/同期人声对白（[^）]*）/g, '')
           .replace(/^[+＋、，,\s]+/, '')
           .replace(/[+＋、，,\s]+$/, '');
    }
    return s;
  })();
  // 环境人声单独一层：街道、店内、邻居家本来就有人说话。用户可以不要"台词"，
  // 但真实场景里没有一点点人声反而假。只有显式勾了「连背景人声也不要」才全禁。
  const noAmbient = input.noAmbient === true;
  const ambientSrc = (() => { try { return FMT.ambientOf(format); } catch (e) { return ''; } })();
  if (audioMode === 'sfx') {
    // 只要音效：没有音乐、没有人声，声音全部来自画面里的动作与材质
    lines.push(`${soundBase}。只要音效：全片不放背景音乐，没有对白、没有口播、没有人声，只留现场真实音效——动作声、材质摩擦声、环境声，声音跟着画面里的每一下动作走。`);
  } else if (audioMode === 'bgm') {
    // 只要背景音乐：一条干净的音乐铺满，关掉现场声与人声
    lines.push(`${soundBase}。只要背景音乐：铺一条干净、节奏稳的音乐，关掉现场环境声、音效点缀与人声；音乐的情绪和剪辑点对齐，不要在镜头里突然断。`);
  } else if (allowVoice) {
    lines.push(`${soundBase}。人声要求：口语、短句、像随口说的，一镜不超过一句；不念参数、不念价格、不喊口号、不出现"最"字类绝对化用语。`);
    // 允许口播时，给一句能直接用的开场钩子（占位符先填成真实信息，填不满就不给）
    const hookLine = String(style.hook.line || '')
      .replace(/\{goods\}/g, goods)
      .replace(/\{pain\}/g, sell1 || '这件小事')
      .replace(/\{crowd\}/g, audience || p.audience || '家里有娃的人')
      .replace(/\{num\}/g, sell1 || '一个月');
    if (!/[{}]/.test(hookLine)) lines.push(`· 开场第一句可以直接用这个钩子（${style.hook.kind}）：${hookLine}——只念这一句，不要接着念卖点。`);
    if (!noAmbient && ambientSrc) lines.push(`· 背景人声：${ambientSrc}——可以有人在小声说话、远处有人喊，真实、断断续续，但不抢主体。`);
  } else if (noAmbient) {
    lines.push(`${soundBase}。全片无人声：没有台词、没有口播、没有旁白，连背景人声也不要，只保留环境音与音效。`);
  } else {
    lines.push(`${soundBase}。全片没有清晰可懂的台词：无口播、无旁白、无对白台词。`);
    if (ambientSrc) lines.push(`· 背景人声要保留：${ambientSrc}——真实存在、断断续续、听不清具体内容，只当环境音用，不许变成能听懂的对话。`);
  }
  lines.push('');

  lines.push('【约束条件】');
  lines.push(`· 真实比例优先：${size}。商品在画面里的大小必须符合现实——与手同框时不超过手掌/小臂应有的比例，与人同框时不能比人的头、上半身还大；桌面、椅子、餐具等参照物尺寸正常。商品单独出镜时可以特写占满画面，但那只是镜头贴近，不代表实物被放大。`);
  // 第 70 条：贴纸不能沿用「和参考图严格一致」—— 那句话会把参考图的白底和方形纸边
  // 一起锁成商品，模型就把整块白底贴到车上。改成只锁图案，并补 6 条白边约束。
  lines.push(isStk
    ? `· ${STK.lockLine()}`
    : '· 商品与 @图片1 严格一致：形态、比例、颜色、Logo、材质、包装文字、配件数量都不变，不换款、不换色、不增减图案。');
  if (isStk) for (const l of STK.briefLines(input, p)) lines.push(l);
  if (keepClean) lines.push(`· 本体文字必须保留：「${keepClean}」逐字原样出现，不得改写、不得简写、不得模糊、不得被手或道具挡住。`);
  lines.push('· 人体结构正常：五指完整、不与商品穿插，面部稳定不变形，同一人物全片发型与服装不变，动作自然流畅、不僵硬。');
  if (usage) lines.push(`· 使用逻辑成立：${usage}。`);
  if (p.ban) lines.push(`· 本形态专属禁忌：${p.ban}。`);
  const fmtBan = noText ? format.ban : String(format.ban || '').replace(/画面内不出现任何可读文字|画面内无可读文字|不出现可读文字/g, '允许出现简洁字幕，但不得遮挡商品与人物动作');
  lines.push(`· 本条形态的禁忌：${fmtBan}。`);
  // 合规红线：广告法 + 平台规则。写在提示词里，模型才不会自己加"最好/第一/根治"这类词。
  lines.push(`· 合规红线（逐条自查，违反任何一条整条片子作废）：${VIRAL.complianceLines().join('；')}。`);
  if (extra) lines.push(`· 额外硬性要求（优先级最高）：${extra}。`);
  lines.push('· 同一场景内的连续性：背景、道具数量、光源方向、色温保持稳定；快切只换机位，不改变空间关系，拆下的部件留在原位。');
  lines.push('· 画面无卡顿、无闪烁、无跳帧；商品不悬空、不变形、不出现第二个同款。');
  lines.push(noText
    // 第 70 条：贴纸商品本身就是贴纸，这里再写「无贴纸」会自相矛盾（模型可能把图案删掉）。
    ? (isStk
      ? '· 画面内不出现任何可读文字：无字幕、无标题、无卖点字、无价格、无水印、无额外贴片装饰（商品本身就是贴纸，图案里的文字按原样保留；街景招牌、屏幕内容用景深虚化或角度避开）。'
      : '· 画面内不出现任何可读文字：无字幕、无标题、无卖点字、无价格、无水印、无贴纸（商品自带的 Logo 与包装印字除外；街景招牌、屏幕内容用景深虚化或角度避开）。')
    : '· 允许出现简洁字幕：只在需要强调的位置出现 1-2 行短句，字体干净、位置避开商品主体与人物面部；不出现价格、促销角标、平台水印。');
  lines.push('');
  lines.push(`【画质风格】${format.energy === 'slow' ? '电影级实拍质感，层次丰富，光影有方向感，色彩克制' : '真实拍摄质感，细节清晰，色彩通透，允许硬切、遮挡转场、轻微手持感'}；不加花哨特效、不加转场光效${noText ? '、不加任何字幕贴片' : '；字幕只做干净的短句，不做花字与贴片包装'}。`);

  if (sellsLines.length) {
    lines.push('');
    lines.push('【卖点的画面化写法（画面里不出现这些文字，只出现这些画面）】');
    for (const s of sellsLines.slice(0, 3)) lines.push(`· ${s}`);
  }

  return {
    full: lines.join('\n'),
    meta: {
      preset: p.cat, duration, ratio, name: p.name, beats: flow,
      wear: wear ? wear.key : '', audio: audioMode || 'default',
      variant: V.key, variantTag: V.tag,
      format: {
        key: format.key, name: format.name, tag: format.tag, voice: !!format.voice,
        auto: !!look.auto, mode: look.mode, why: look.reason,
        candidates: (look.candidates || []).map(c => ({ key: c.key, name: c.name, score: c.score }))
      },
      style: {
        emotion: style.emotion.key, emotionLabel: style.emotion.label,
        trend: style.trend.key, trendLabel: style.trend.label,
        vhook: style.vhook.key, vhookLabel: style.vhook.label,
        rhythm: style.rhythm.label, reason: style.reason
      },
      product: { cat: p.catLabel, form: p.formLabel, core: p.core, confidence: p.confidence, worn: !!p.worn, steps },
      occasion: occasion && occasion.key !== 'daily'
        ? { key: occasion.key, label: occasion.label, source: occasion.source, sceneIndex: occasion.sceneIndex }
        : null
    }
  };
}


/**
 * 「AI 代写提示词」用的任务书。
 * 约束和本地模板完全一致（8 镜快节奏 / 开头是钩子 / 别穿帮 / 卖点落到动作上 / 人群场景贴合），
 * 区别只是：分镜正文由豆包自己写，本地不预设动作链。
 */
function buildDoubaoBrief(input = {}) {
  const duration = Number(input.duration) || 15;
  const ratio = input.ratio || '9:16';
  const selling = (input.sellingPoints || '').trim();
  const audience = (input.audience || '').trim();
  const sceneIn = (input.scene || '').trim();
  const keepText = (input.logoText || '').replace(/[「」“”"']/g, '').trim();
  const extra = (input.extra || '').trim();
  const rerunFix = (input.rerunFix || '').trim();
  const noText = input.noText !== false;
  const noVoice = input.noVoice !== false;

  let plan = null;
  try { plan = buildPlan(input, pickVariant(input.variant)); } catch (e) { plan = null; }
  const p = (plan && plan.p) || {};
  const audFinal = audience || p.audience || '';
  // AI 代写不再自己从 20 个形态里盲选：和本地模板共用同一次决策（形态 + 调性），
  // 否则「本地写 A、AI 写 B」，重抽或换来源时用户看到的是两套东西（第 40 条）。
  const look = decideLook(input, p);
  const styleB = look.style;
  const pickedFmt = look.format;
  const ranked = (() => { try { return FMT.rankFormats(input).slice(0, 3); } catch (e) { return FMT.FORMATS.slice(0, 3); } })();
  // Look 独有：AI 代写的镜头数与本地模板严格一致（15s→8、10s→6、5s→4）。
  const shotCount = duration >= 12 ? 8 : (duration >= 8 ? 6 : 4);
  const shots = `${shotCount} 个`;
  const per = duration / shotCount;
  const perRangeB = `${(per * 0.85).toFixed(1)}-${(per * 1.1).toFixed(1)}`;
  const imgCount = Math.max(0, Number(input.imageCount) || 0);
  const allNames = FMT.FORMATS.map(f => f.name).join(' / ');

  const lines = [];
  lines.push('你是资深短视频导演，也是 Seedance 视频提示词工程师。请为下面这件商品设计一条真正适合它的短视频，并写出可直接用于视频生成的提示词。');
  lines.push('只输出提示词正文，不要解释、不要问我问题；这一轮只写文字，不要生成视频、不要调用视频生成。');
  lines.push('');
  lines.push('【最重要的一条】不要写成"产品展示片"。观众刷到一条白底/桌面摆拍、逐个展示细节的片子，3 秒就划走了。你要先判断这件商品适合用什么「视频形态」，再按这个形态写分镜。');
  lines.push('');
  lines.push('【可用形态】' + allNames + '。');
  lines.push('形态说明（择一，也可自创更合适的，但必须在第一行写清楚）：');
  lines.push('· 街拍漫游：把商品放进真实城市生活，路人视角、自然光、随手拍；适合穿搭、配饰、通勤随身物。');
  lines.push('· 第一人称实拍：POV 视角，从拿起、使用到放回，全程"我正在用"；适合数码、家电、工具、车载。');
  lines.push('· 手持实测：在家随手架着手机讲真实体验，允许抖、允许生活痕迹；适合家居、清洁、美妆、健康。');
  lines.push('· 情景段子：先演一个小麻烦，再用商品解决，带反转或笑点；适合清洁、厨房、母婴、宠物。');
  lines.push('· 街头采访：话筒伸向路人，真实反应+试用+改口；适合美妆、食品、新奇小物。');
  lines.push('· 穿搭型录：上身之后走两步、转个身，版型和垂坠自己说话；适合服饰、鞋包、珠宝、眼镜。');
  lines.push('· 美食 ASMR：下锅、切开、倒出、入口，靠声音和质感成交；适合食品、饮品、厨具。');
  lines.push('· 硬核实测：落水、承重、摔打、连续工作，用一次看得见的极限测试证明品质；适合工具、户外、耐用类。');
  lines.push('· 前后对比：一半脏一半干净同框，不用讲原理；适合清洁、收纳、改造。');
  lines.push('· 居家漫游：镜头走过一个真实的家，商品自然出现在它该在的位置；适合家居、家电、香氛。');
  lines.push('· 电影感广告：当商品卖的是感觉而不是功能，用光影和留白；适合香水、珠宝、高端数码。');
  lines.push('· 萌宠主角：让宠物当主角，它的真实反应就是使用证明；适合宠物用品、家居、玩具。');
  lines.push('· 旅拍场景：海边、山野、公路，商品是旅伴；适合泳装、防晒、户外、运动。');
  lines.push('· 教程三步：三步演示完，购买阻力就没了；适合美妆、厨具、工具、数码。');
  lines.push('· 抽象发疯：反逻辑的动作配一张一本正经的脸，观众先笑再看商品；适合解压玩具、搞怪小物、平价新奇品。');
  lines.push('· 热梗复刻：借一个大家都熟的"结构"（正经质感讲小事、身份反差、循环鬼畜），不是复刻某条视频；适合快消、食品、饮品。');
  lines.push('· 剧情反转：前 3 秒像在看别的事，中段反转，看完才发现是广告；完播率高，适合清洁、家居、救场类商品。');
  lines.push('· 节日仪式：先把氛围做起来（布置、点亮、挂好），商品在情绪最高点出现；适合节庆服饰、礼盒、装饰。');
  lines.push('· 堆量开箱：一整箱、一整排、一把抓起来，"量"本身就是说服力；适合文具、饰品、多件套、囤货型商品。');
  lines.push('· 答疑打假：直接回答"这是不是智商税"，用同条件对比把阻力拆掉；适合清洁、个护、家电、工具。');
  // 形态：和本地模板共用同一次决策。自动模式给「结论 + 两个备选」，避免 AI 从 20 个里盲选；
  // 手动模式锁死，不许换——用户已经选了，AI 再改就是和用户对着干。
  if (look.mode === 'manual') {
    lines.push(`【本次指定形态】${pickedFmt.name}（${pickedFmt.tag}）——用户在界面上已经选定，**不要换别的形态**，但要把它的逻辑用到位（${pickedFmt.why || ''}）。`);
  } else if (look.mode === 'auto') {
    const alts = (look.candidates || []).slice(1, 3).map(c => `${c.name}（${c.tag}）`);
    lines.push(`【本次形态已由引擎判定】${pickedFmt.name}（${pickedFmt.tag}）——${pickedFmt.why || ''}`);
    lines.push(`判定依据：${look.reason}。就按这个形态写，不要退回产品展示片。`);
    if (alts.length) lines.push(`如果（且只有）你确信换一种明显更适合这件商品和这群人，只能从这三个里选：${pickedFmt.name} / ${alts.join(' / ')}；换了必须在第一行写清换成哪个、为什么。`);
  } else if (look.mode === 'free') {
    const c = FMT.conceive(input, input.variant);
    lines.push('【本次构想方向 · 参考骨架，可以改得更好】用户要的是"按这件商品现编一段真实生活"，不是套模板。引擎已经构想了一版：');
    lines.push(`· 生活场景：${c.motif.name}——${c.motif.where}`);
    lines.push(`· 人物：${c.motif.who}`);
    lines.push(`· 要被解决的小状况：${c.trouble.name}——${c.trouble.setup}`);
    lines.push(`· 商品出场：${c.motif.use}`);
    lines.push(`· 收尾：${c.motif.close}`);
    lines.push('如果你能想到更贴这件商品、更让人愿意看完的生活场景（数码博主日常、办公室、通勤、带娃、朋友聚会……都能用），就按你的写；但必须是"真实生活里真会发生的一段"，不要退回产品展示片。');
  }
  lines.push('');
  // Look 独有：AI 任务书里的参考素材段（多图/单图/无图三种写法）
  lines.push('【参考素材】');
  if (imgCount > 0) {
    lines.push(imgCount > 1
      ? `我上传了 ${imgCount} 张图：@图片1 是商品一致性基准，@图片2 起是同一件商品的其他角度 / 细节。多图之间只有角度差别，不是多件商品。`
      : '我上传了 1 张图：@图片1 就是这件商品，形态、比例、颜色、Logo、材质、包装文字、配件数量全片以它为准。');
    lines.push('成片构图不必和参考图一样，但画面里拍到的必须真的是这件商品——不能换款、换色、改结构、加减配件。');
  } else {
    lines.push('（这次没有参考图）商品外观按上面的商品名与品类理解，全程保持同一件东西，不许中途换款换色。');
  }
  lines.push('');
  lines.push('【商品】');
  lines.push(`· 商品名：${p.name || input.name || '（未填）'}`);
  // 第 49 条：词库没认出品类时，别把「通用商品」当结论喂给豆包，
  // 而是让它先当导演做第一步判断 ——「这是什么、靠什么用」。
  const unknownCat = !p.cat || p.cat === 'default';
  if (unknownCat) {
    // 第 73 条（08 §二 L4 契约）：只做选择题，不做开放题。
    // 给候选品类 top2-3 + 「以上都不是」，要求先回结构化判断段，再写提示词。
    const cands = (() => {
      const ident = [input.name, input.category].filter(Boolean).join(' ');
      const out = [];
      const add = (c) => { if (c && c !== 'default' && out.indexOf(c) < 0) out.push(c); };
      // ① 词根/组合词
      try {
        const g = require('./lexicon').guess(ident);
        if (g && g.cat) add(g.cat);
      } catch (e) { /* 词根不可用就继续找 */ }
      // ② L2 组合拆解的中心词（生造组合名主要靠这条）
      try {
        const d = require('./center-words').decompose(ident);
        if (d && d.cat) add(d.cat);
      } catch (e) { /* 拆解不可用就继续 */ }
      // ③ 品类提示词
      for (const h of FMT.CAT_HINTS) {
        try { if (h.re.test(ident)) add(h.cat); } catch (e) { /* 跳过坏正则 */ }
      }
      return out.slice(0, 3).map(c => FMT.CAT_LABEL[c] || c);
    })();
    // 四个信号全空（纯生造名）：给三个「按外形最可能」的宽口径方向。
    // 空的候选清单等于把选择题变回开放题，豆包反而不给判断段；
    // 三个方向 + 「以上都不是」既守住选择题，也不替豆包下结论。
    const fallback = ['家居', '装饰摆件', '数码'];
    const list = cands.length ? cands : fallback;
    const opts = list.map((c, i) => `${String.fromCharCode(65 + i)}) ${c}`).join('  ');
    lines.push('· 品类：**词库没认出这件商品**。先看参考图和商品名里的中心词做判断，不要按名字里随便一个修饰词乱猜。');
    lines.push(`· 候选品类（只做选择题，不要开放发挥）：${opts}  ${String.fromCharCode(65 + list.length)}) 以上都不是`);
    lines.push('· 请先在正文最前面回这五行结构化判断（每行一项，写完再写提示词）：品类：…／用途：…／目标人群：…／使用场合：…／建议氛围：…');
  } else if (p.catLabel) lines.push(`· 品类：${p.catLabel}${p.formLabel ? ' · ' + p.formLabel : ''}（画面里必须一眼看出是这一件，不要按名字里的修饰词乱猜）`);
  else if (input.category) lines.push(`· 品类：${input.category}`);
  // 第 73 条：场合层的结论要进任务书，否则 AI 会自己另编一个场合，
  // 和本地判定的场景/人物对不上（本地与 AI 代写必须共用同一次决策）。
  if (plan && plan.occasion && plan.occasion.key !== 'daily') {
    lines.push(`· 使用场合：${plan.occasion.label}${plan.occasion.why ? `（${plan.occasion.why}）` : ''}；场景、人物与氛围都按这个场合走，不要退回通用布景。`);
  }
  const purposeB = (() => { try { return FMT.purposeOf(input, p); } catch (e) { return ''; } })();
  if (purposeB) lines.push(`· 它是做什么的：${purposeB}（画面必须按这个用法出现，别按名字瞎猜）`);
  // 第 70 条：贴纸是唯一一个「参考图里有一部分不是商品」的品类（底纸 / 白边）。
  // 不在这里说清，AI 代写会把整张方图当商品写进分镜，出片必带白底。
  const stkBrief = STK.isSticker(input, p);
  if (stkBrief) {
    lines.push(`· 它是贴纸：商品只有图案本体，参考图里的白底、方形纸边、虚线框、整版底纸都不是商品；贴在${STK.surfaceOf(p.name || input.name).label}上，图案边缘按外轮廓不规则裁切，不许带白边、白底块、方形底纸。`);
  }
  if (plan && plan.size) lines.push(`· 真实尺寸感：${plan.size}`);
  if (plan && plan.steps && plan.steps.length) lines.push(`· 真实使用顺序：${plan.steps.join(' → ')}`);
  lines.push('');
  if (plan && plan.wear) {
    // 穿戴类：这几条是「方向 + 一个机位」，具体怎么演交给豆包（略微偏引导，不写死）
    const w = plan.wear;
    lines.push(`【穿戴引导：这件商品要穿在${w.label}上】`);
    lines.push(`· 谁穿在哪：真人模特，商品要真的穿在${w.label}（${w.zone}）上，不是拿在手里展示。`);
    lines.push(`· 怎么穿：${w.wear}——这个「对上位置」的动作至少给一个完整镜头。`);
    lines.push(`· 位置要对：${w.seat}。`);
    if (w.scale) lines.push(`· 尺寸比例：${w.scale}。`);
    lines.push(`· 怎么拍这个部位：${w.closeup}；${w.frame}。`);
    lines.push(`· 不能错：${w.ban}。`);
    lines.push('');
  }
  // 第 60 条：现实逻辑与形态场景协同 —— 不设「最高优先级」、不要求换场景、不禁止地点。
  if (plan && plan.sceneInfo && plan.sceneInfo.logic) {
    lines.push(`【现实逻辑 · 和形态场景一起满足】${SCENE.realityFull(plan.sceneInfo, { world: (pickedFmt && pickedFmt.world) || '' })}`);
    lines.push('');
  }
  lines.push('【需求表】');
  if (audFinal) lines.push(`· 目标人群：${audFinal}（人物的年龄、气质、穿着、所处环境都要贴合这群人）`);
  if (selling) lines.push(`· 必须让人看到的卖点：${selling}（每条都要落到动作、场景或材质上，不能靠字幕或口播硬说）`);
  if (sceneIn) lines.push(`· 指定场景：${sceneIn}（全片就在这个场景或其内外机位，不额外加无关地点）`);
  if (keepText) lines.push(`· 必须保留的本体文字：${keepText}（位置、大小、字体、颜色与参考图完全一致，一个字都不改）`);
  if (extra) lines.push(`· 补充要求：${extra}（硬性约束，优先级高于下面的默认风格）`);
  if (rerunFix) lines.push(`· 本次重抽修正要求：${rerunFix}（**最高优先级**，这是上一版没拍好需要改的地方，所有镜头设计都要先满足它${look.mode !== 'manual' ? '；同时换一种与前几版不同的形态/场景' : ''}）`);
  lines.push(`· 时长与画幅：${duration} 秒 / ${ratio} 竖屏 / 1080p`);
  lines.push(`· 字幕：${noText ? '不出现任何字幕与画面文字' : '允许简洁字幕（1-2 行短句，不遮挡商品与人物面部）'}`);
  const noAmbB = input.noAmbient === true;
  const AUDB = audioOf(input);
  if (AUDB.mode) lines.push(`· 声音：${AUDB.line}（这是硬要求，写【声音】那段时必须按它来，不要自己加人声或音乐）`);
  lines.push(`· 台词：${noVoice
    ? (noAmbB ? '全片无台词、无口播，连背景人声也不要，只保留环境音与音效'
              : '不要清晰可懂的台词、口播、旁白；但街道/店内/邻居这类场景要保留听不清内容的背景人声，别把环境做成真空')
    : '按形态决定：口播/街采/段子/教程类可以说口语短句，其他形态不写台词'}`);
  lines.push('');
  // 内容调性：形态决定"怎么拍"，调性决定"凭什么让人看完"。写脚本时先定调性，再排镜头。
  // 这里的调性就是 decideLook 的结果，和本地模板完全同一套；AI 不许换。
  if (styleB) {
    lines.push(`【内容调性】本片调性已定：${styleB.emotion.label} × ${styleB.trend.label}（${styleB.vhook.label}开场）——不要换成别的调性，也不要把片子写成中性的产品展示。`);
    for (const l of VIRAL.briefLines(styleB)) lines.push('· ' + l);
    lines.push('');
  }

  lines.push(look.mode === 'auto'
    ? '【本地判断的三个候选形态】（按商品 + 卖点 + 人群打分；已替你选定第一个，另两个只在你有更强理由时替换，并要在第一行说明）'
    : (look.mode === 'free'
      ? '【形态参考】（这次要现编生活场景，不要把下面的形态当模板套，只用来理解常见的拍法边界）'
      : '【形态参考】（本地按商品 + 卖点打的分；只能用来理解「为什么这么拍」，不要换掉上面已经定好的形态）'));
  ranked.forEach((f, i) => lines.push(`${i + 1}. ${f.name} —— ${f.why}`));
  lines.push('');
  // 第三方技法注入 AI 代写任务书：只给技法与避坑，不规定开场与结构（见 lib/craft.js）
  for (const c of CRAFT.briefLines(input, ranked, !noVoice)) lines.push(c);
  lines.push('');
  lines.push('【硬性要求】');
  lines.push(look.mode === 'auto'
    ? `1. 第一行必须是「【形态】${pickedFmt.name} —— 一句话说明为什么它最适合这件商品和这群人」；只有按上面的规则换了备选形态，才写你实际用的那个名字和理由。`
    : (look.mode === 'free'
      ? '1. 第一行必须是「【形态】自由构想 —— 一句话说明你编的这段生活场景为什么适合这件商品」。'
      : `1. 第一行必须是「【形态】${pickedFmt.name} —— 一句话说明为什么它最适合这件商品和这群人」，形态名必须一字不差，不许换。`));
  lines.push(`2. 镜头数：${shots}，按「镜头 1 … 镜头 N」逐条写，每条一句话，写清「画面主体 + 具体动作 + 机位/运镜 + 光线 + 声音」，不要写"高级感""电影感"这类形容词充数。`);
  lines.push('3. 必须有真实世界：真实场景、真实人物、真实环境音。不要白底、不要影棚、不要产品原地转圈、不要逐个展示配件。');
  lines.push('4. 开场 3 秒必须有钩子：冲突、反差、悬念、结果先行、利益点，任选其一，由形态决定；不要用"大家好今天给大家介绍"这种开头。');
  lines.push('5. 卖点只能靠画面表达：每条卖点都要落到一个具体动作或材质细节（例：「24 小时保温」→ 拧开杯盖冒热气；「防滑」→ 手推杯身纹丝不动），不许用字幕、贴片代替。');
  lines.push(`6. 节奏跟着形态走：快节奏形态每镜 ${perRangeB} 秒、硬切；真实手持形态允许一次停顿和一次失焦；电影感形态可以慢，但必须每一镜都有信息。`);
  lines.push(noVoice
    ? '7. 全片不写台词、不写口播、不写人声，只写环境音与音效（用户已勾选"不出现台词"）。'
    : '7. 允许有台词：街采、段子、手持实测、教程这几类写 1-4 句口语短句（像真人随口说的，不念参数、不喊口号、不用"最"字）；其他形态写环境音与音效，不写人声。');
  lines.push('8. 严禁穿帮穿模：商品的结构、比例、颜色、logo、包装文字、配件数量必须与参考图一致；不许多出手指、不许出现第二件产品、不许道具或肢体穿透商品、握持方式要符合真实用法。');
  lines.push(noText
    ? '9. 画面里不出现任何可读文字（无字幕、无标题、无价格、无水印）；街景招牌、屏幕内容用景深或角度避开。'
    : '9. 允许简洁字幕：1-2 行短句，位置避开商品主体与人物面部；不出现价格、促销角标与水印。');
  lines.push(`10. 收尾：最后 0.8-1 秒落在商品或使用结果上，画面稳定，不淡出到黑场；收尾方式由这条片子的内容决定，不必与开场呼应。`);
  lines.push('11. 商品或它的使用结果必须在前 3 秒内出现（可以是局部）；中段不要靠空镜拖延。');
  lines.push('12. 分镜纪律：每镜只承担一个主动作；相邻两镜至少在景别/机位/人物关系里变一项；一个动作链只在一镜里完整发生，前后镜不得提前出现完成态。');
  lines.push('13. 禁四类拍不出来的写法：两个主体精确配合的交互、心理描写（"犹豫/意识到"）、否定式动作（"没接住"）、一镜内三步以上的手部动作链；遇到就换成实际发生的画面或拆成两镜。');
  lines.push('14. 最后两镜里给一次自然的行动引导动作（手指向画面下方或把商品递向镜头），不要写"点击下方"这类字样。');
  lines.push('');
  // Look 独有：AI 代写任务书也要有真实感清单，和本地模板同构。
  lines.push('【真实感清单】（这条片子像不像真的，主要看这些，逐条自检）');
  lines.push('· 光不完美：窗边亮、角落暗、逆光时主体边缘过曝一点，都正常；不要每一镜都打得均匀漂亮。');
  lines.push('· 场景有生活痕迹：允许与商品无关的杂物、植物、路过的影子，但不能遮挡主体。');
  lines.push('· 人有反应过程：先愣一下、再确认、再动手，不写"他很满意""她很惊讶"这种终态。');
  lines.push('· 动作有重量：拿起来有惯性、放下有反馈、液体有流动、布料有褶皱；不许漂浮。');
  lines.push('');
  lines.push('【一句话总要求】把它当成一条要投流的真人短视频来拍：有场景、有人、有事发生，看完记住这件东西解决了什么问题。除了上面列的底线，镜头设计、开场方式、人物出镜时机、结构安排都由你灵活决定。');
  lines.push('');
  lines.push('【输出格式】');
  lines.push('第 1 行：【形态】形态名 —— 为什么适合；');
  lines.push('第 2 行：【固定参数】时长 / 比例 / 画幅 / 画风；');
  lines.push('之后写【分镜】，逐条列出镜头 1..N；');
  lines.push('最后写【声音】与【约束条件】各一段。');
  lines.push('全文纯文本，不要用 markdown 代码块，不要加任何解释性开场白。');
  return lines.join('\n');
}


/**
 * 第 73 条：把豆包回的「结构化判断段」从提示词正文里拆出来单独存档。
 * 判断段是回流素材（商品名 → 判定品类/用途/场合），不能混在出片提示词里。
 */
function splitJudgment(txt) {
  const lines = String(txt || '').split('\n');
  const keyRe = /^\s*(品类|用途|目标人群|使用场合|建议氛围|人群|场合)\s*[：:]/;
  const picked = [];
  const rest = [];
  let head = true;
  for (const line of lines) {
    if (head && keyRe.test(line) && picked.length < 8) picked.push(line.trim());
    else {
      if (line.trim()) head = false;
      rest.push(line);
    }
  }
  return { prompt: rest.join('\n').trim(), judgment: picked.join('\n') };
}

const withClean = (fn) => (input = {}) => fn(sanitizeInput(input));
module.exports = {
  splitJudgment,
  buildPrompt: withClean(buildPrompt),
  buildScript: withClean(buildScript),
  buildClips: withClean(buildClips),
  buildImagePrompt: withClean(buildImagePrompt),
  buildDoubaoBrief: withClean(buildDoubaoBrief),
  cleanDoubaoPrompt, isUsableDoubaoPrompt,
  decideLook: withClean(decideLook),
  previewLook: withClean(previewLook),
  buildVideoBrief: withClean(buildVideoBrief),
  filmStyleText,
  pickPreset, pickVariant, PRESETS, BEATS, CLIPS, VARIANTS, SIZES,
  FORMATS: FMT.FORMATS, rankFormats: FMT.rankFormats, pickFormat: FMT.pickFormat,
  buildOtherRequest: withClean(buildOtherRequest), OTHER_KINDS
};
