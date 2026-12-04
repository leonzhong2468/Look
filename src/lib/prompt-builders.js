// 提示词生成器层（第 57 条拆分）：写盘脚本 / 分镜卡 / 图像提示词 / 其他请求
const FMT = require('./formats');
const CRAFT = require('./craft');
const VIRAL = require('./viral');
const WEAR = require('./wear');
const SCENE = require('./scene');
const D = require('./prompt-data');
const { BEATS, CLIPS, HOOKS, OTHER_KINDS } = D;
const S = require('./prompt-support');
const PERSON = require('./person');
const { audioOf, pickVariant, pickHook, scaleBeats, fmtRange, shapeFlow, STAGE_NAMES, buildPlan, decideLook, filmStyleText } = S;



/** 人看的分镜脚本（和提示词同一套动作逻辑，方便验收时对照） */
function buildScript(input = {}) {
  const V = pickVariant(input.variant);
  const duration = Number(input.duration) || 15;
  const ratio = input.ratio || '9:16';
  const { p, sceneFull, light, size, detail, hand, use, end, pose, steps, person, dress, wear, sceneInfo } = buildPlan(input, V);
  const goods = p.core || p.name;
  const look = decideLook(input, p);
  const format = look.format;
  const cams = FMT.cameraOf(format);
  const selling = (input.sellingPoints || '').trim();
  const sellParts = selling ? selling.split(/[，,；;、\n]+/).map(s => s.trim()).filter(Boolean) : [];
  const sell1 = sellParts[0] || (p.sells && p.sells[0] && p.sells[0].v) || '';
  const sell2 = sellParts[1] || (p.sells && p.sells[1] && p.sells[1].v) || sell1;
  const sell3 = sellParts[2] || (p.sells && p.sells[2] && p.sells[2].v) || sell2;
  const sceneIn = (input.scene || '').trim();
  const ctx = {
    goods, name: p.name || goods, sell1, sell2, sell3,
    detail, hand, use, end, scene: sceneIn || sceneFull, light,
    cast: PERSON.castLine(person, dress),
    size, prop: p.prop || '',
    // 第 66 条：拖鞋的居家 / 外穿两套文案用 styleKey 取，key 仍统一是 foot
    wearPart: wear && (wear.styleKey || wear.key)
  };
  const stageNames = STAGE_NAMES.slice();
  // Look 独有：15s→8 镜 / 10s→6 镜 / 5s→4 镜，写盘脚本与提示词同一口径。
  const filledActs = (format.acts || []).map(t => FMT.fill(t, ctx));
  const flow = shapeFlow(duration, filledActs, cams, ['', '', '', '', '', '', '', '']);
  const hookS = (() => { try { return pickHook(p); } catch (e) { return { key: '' }; } })();
  if (hookS.key === 'form' && hookS.text) flow[0].act = hookS.text;

  const out = [];
  out.push(`【视频脚本】${p.name}`);
  out.push(`品类形态：${p.catLabel} · ${p.formLabel}　｜　${duration}s　｜　${ratio} 竖屏`);
  const noTextS = input.noText !== false;
  const noVoiceS = input.noVoice !== false;
  const voiceS = !!format.voice && !noVoiceS;
  out.push(`视频形态：${format.name}（${format.tag}）${voiceS ? ' · 有同期人声' : ' · 无台词'}`);
  // 调性一行：验收时一眼看出这条片子"想给观众什么情绪"，而不是只有画面描述
  const styleS = look.style;
  out.push(`内容调性：${styleS.emotion.label} × ${styleS.trend.label}　｜　开场钩子：${styleS.vhook.label}　｜　节奏：${styleS.rhythm.label}`);
  out.push(`之所以这么定：${styleS.reason}`);
  if (look.auto) out.push(`形态是怎么选的：自动匹配 · ${look.reason}`);
  else if (look.mode === 'manual') out.push('形态是怎么选的：界面上手动指定（调性已按这个形态自动适配）');
  out.push(`相机身份：${FMT.lookOf(format, input)}`);
  const ambS = input.noAmbient === true ? '无人声' : '保留听不清内容的背景人声';
  const AUDS = audioOf(input);
  out.push(`字幕：${noTextS ? '不出现字幕/文字' : '允许简洁字幕'}　｜　台词：${AUDS.mode ? (AUDS.mode === 'sfx' ? '只要音效（无人声、无音乐）' : '只要背景音乐（无人声）') : (voiceS ? '允许口语短句' : `无清晰台词（${ambS}）`)}`);
  if (wear) out.push(`穿戴部位：${wear.label}（${wear.zone}）——${wear.wear}；${wear.frame}${wear.scale ? `；尺寸比例：${wear.scale}` : ''}`);
  out.push(`为什么这样拍：${FMT.whyOf(format, ctx)}`);
  out.push(`真实尺寸：${size}`);
  if (steps.length) out.push(`动作逻辑：${steps.join(' → ')}`);
  if (sceneIn) out.push(`指定场景：${sceneIn}`);
  // 第 60 条：写盘脚本里给完整协同版现实逻辑（和形态世界一起满足，不是禁令）
  if (sceneInfo && sceneInfo.logic) out.push(`现实逻辑：${SCENE.realityFull(sceneInfo, { world: format.world || '' })}`);
  if (String(input.audience || '').trim()) out.push(`目标人群：${String(input.audience).trim()}`);
  if (selling) out.push(`卖点：${selling}`);
  if (String(input.logoText || '').trim()) out.push(`必须保留的本体文字：${String(input.logoText).trim()}`);
  if (String(input.extra || '').trim()) out.push(`补充要求：${String(input.extra).trim()}`);
  out.push('');
  out.push(`叙事线（${format.name}）：${flow.map(f => f.name).join(' → ')}`);
  // 第 72 条：商品自带世界（面具＝昏暗镜前）时优先用它。
  out.push(`世界：${p.world || format.world}`);
  out.push('');
  for (let i = 0; i < flow.length; i++) {
    const b = flow[i];
    const cam = cams[b.camIdx] || cams[cams.length - 1];
    out.push(`S${i + 1}　${fmtRange(b.t0, b.t1)}　${cam.shot}｜${cam.move}`);
    out.push(`　　${b.name}：${b.act}`);
  }
  out.push('');
  out.push(`声音：${AUDS.line || format.sound}`);
  out.push(`真实感：${(format.reality || []).join('；')}`);
  out.push(`禁忌：${format.ban}`);
  if (p.ban) out.push(`本形态专属禁忌：${p.ban}`);
  if (p.sells && p.sells.length) out.push('卖点画面化：' + p.sells.slice(0, 2).map(s => s.v).join('；'));
  return { text: out.join('\n'), meta: { product: p, format: { key: format.key, name: format.name } } };
}



/** 降级：8 条独立素材提示词（每条可单次生成） */
function buildClips(input = {}) {
  const V = pickVariant(input.variant);
  const ratio = input.ratio || '9:16';
  const { p, preset, sceneFull, light, size, detail, hand, use, end, person, dress, sceneInfo, wear } = buildPlan(input, V);
  const look = decideLook(input, p);
  const format = look.format;
  const cams = FMT.cameraOf(format);
  const selling = (input.sellingPoints || '').trim();
  const sellParts = selling ? selling.split(/[，,；;、\n]+/).map(s => s.trim()).filter(Boolean) : [];
  const sell1 = sellParts[0] || (p.sells && p.sells[0] && p.sells[0].v) || '';
  const sell2 = sellParts[1] || (p.sells && p.sells[1] && p.sells[1].v) || sell1;
  const sell3 = sellParts[2] || (p.sells && p.sells[2] && p.sells[2].v) || sell2;
  const ctx = {
    goods: p.core || p.name, name: p.name, sell1, sell2, sell3,
    detail, hand, use, end, scene: (input.scene || '').trim() || sceneFull, light,
    cast: PERSON.castLine(person, dress),
    size, prop: p.prop || preset.prop || '',
    // 第 66 条：拖鞋的居家 / 外穿两套文案用 styleKey 取，key 仍统一是 foot
    wearPart: wear && (wear.styleKey || wear.key)
  };
  const lock = `【一致性锁】商品必须与 @图片1 的形态、比例、颜色、Logo、材质、包装文字、配件数量 100% 严格一致，不得变形改款换色。`;
  const noTextC = input.noText !== false;
  const voiceC = !!format.voice && input.noVoice === false;
  const ban = `【禁令】禁止穿模穿帮、肢体畸变、道具闪烁；${noTextC ? '画面内不出现任何可读文字、字幕、水印；' : '允许简洁字幕，但不得遮挡商品与人物动作；'}${voiceC ? '人声只说口语短句，不念参数不喊口号。' : (input.noAmbient === true ? '无对白、无背景人声。' : '没有清晰可懂的台词；背景人声可有但听不清内容。')}`;
  return (format.acts || []).map((tpl, i) => {
    const cam = cams[i] || cams[cams.length - 1];
    const who = /人物|主角|宠物/.test(tpl) ? `人物/宠物按形态需要入画（${ctx.cast}），反应自然。` : '';
    return {
      id: 'C' + (i + 1),
      dur: i === 6 ? '3s' : '2s',
      text: [
        `形态：${format.name}（第 ${i + 1}/${format.acts.length} 段，与整条片子同世界观）。`,
        `商品：${p.name}（${p.catLabel} · ${p.formLabel}，@图片1 为一致性参考）。`,
        `场景：${ctx.scene}。${SCENE.realityHint(sceneInfo) ? SCENE.realityHint(sceneInfo) + '；' : ''}光线：${light}。`,
        `构图：${ratio} 竖屏，${cam.shot}，${cam.move}。`,
        `动作：${FMT.fill(tpl, ctx).replace(/[。；;\s]+$/, '')}。${who}`,
        `真实尺寸：${size}。`,
        `相机身份：${FMT.lookOf(format, input)}。风格：${format.energy === 'slow' ? '电影级实拍，光影克制' : '真实拍摄，允许手持质感'}；${format.sound}。`,
        lock, ban
      ].join('\n')
    };
  });
}



/** 图片处理指令（一次请求直接出图，第 65 条） */
function buildImagePrompt(input = {}) {
  const keep = (input.logoText || '').trim();
  // 第 65 条：坑 27 —— 【】结构化标题 + 「不要只给文字方案」这类否定式，
  // 会被豆包当成「写提示词方案」的文字任务，回一大段方案却不出图（12-02 真机）。
  // 改成一句正面口语请求开头 + 不带【】的画面要求，整条请求只发这一条。
  const lines = [
    '帮我把这张图直接编辑成白底商品图，把编辑好的新图片发给我：还是原来这个产品、原来的拍摄角度，只把背景换成纯白、去掉图上叠的字。',
    '',
    '尺寸和构图最重要，先满足这条：',
    '- 保持原图里产品的相对大小与位置，不要缩小产品、不要重新构图、不要在四周加大片留白；',
    '- 产品最大外形在画面中的占比要达到 78%-88%（方图按高度算），四边留白均匀，每边不超过画布的 10%；',
    '- 如果原图产品本身拍得偏小，可以适度放大补足到上述占比，但不得拉伸变形、不得裁掉产品的任何部位；',
    '- 产品水平居中、垂直略偏上，底部只保留极淡的自然接触阴影，不加硬投影。',
    '',
    '一定要保留：',
    keep
      ? `- 产品本体上的印刷字样与 Logo（${keep} 必须逐字保留，字体、大小、位置都不改）；`
      : '- 产品本体上的印刷字样、Logo、型号、刻度，一个字都不改；',
    '- 外形轮廓、长宽比例、颜色（含渐变与金属质感）、材质、透光与反光特性、配件数量；',
    '- 原有拍摄角度与透视关系，不要换成另一个角度。',
    '',
    '一定要去掉：',
    '- 画面上所有叠加信息：价格、促销语、贴纸、角标、平台水印、店铺水印、装饰边框；',
    '- 用产品周围真实的材质与光影自然填补，填补处纹理连续，不留涂抹痕迹、不留模糊块、不留重复图案。',
    '',
    '成图规格：',
    '- 纯白背景 #FFFFFF（RGB 255,255,255），无渐变、无纹理、无道具、无场景、无多余元素；',
    '- 1:1 方形，长边不小于 2000 像素，边缘干净，无白边、灰边、锯齿；',
    '- 画面内除产品本体原有印刷信息外，不出现任何新增文字。'
  ];
  return lines.join('\n');
}


/**
 * 组装「其他视频」的一条完整请求。
 * @param {object} input { videoKind, prompt, duration, ratio, noText, noVoice, extra }
 * @returns {{kindKey:string, kindName:string, out:string, request:string, needRef:boolean}}
 */
function buildOtherRequest(input = {}) {
  const kindKey = OTHER_KINDS[input.videoKind] ? input.videoKind : 't2v';
  const k = OTHER_KINDS[kindKey];

  const ratio = String(input.ratio || '9:16');
  const dur = Math.max(3, Math.min(60, Number(input.duration) || 10));
  const idea = String(input.prompt || '').trim();
  const extra = String(input.extra || '').trim();
  const noText = input.noText !== false;
  const noVoice = input.noVoice !== false;
  // Look 独有：其他视频也认「只要音效 / 只要背景音乐」勾选（重建版不认，勾了等于没勾）
  const AUD = audioOf(input);
  const audioMode = AUD.mode;
  // 按 Seedance 规范补全：用户只写一句想法时，把镜头结构 / 约束 / 画质补齐，
  // 让模型按百分比分镜铺满时长，而不是自由发挥出一条“PPT 式平移”。
  // 规范来源见 skills/seedance-prompt/（SKILL.md + OVERRIDE.md）。
  const expand = input.expand !== false;

  const lines = [];
  lines.push(`【本次任务】${k.name}——${k.brief}。`);
  lines.push('');
  lines.push('【我要的画面（以此为准，不要改主题）】');
  lines.push(idea || '（未填写具体描述：请按下面的风格自由发挥一条完整作品）');
  if (extra) {
    lines.push('');
    lines.push('【补充要求】');
    lines.push(extra);
  }
  lines.push('');
  lines.push('【规格】');
  lines.push(`· 画幅：${ratio === '16:9' ? '横屏 16:9' : ratio === '1:1' ? '方形 1:1' : '竖屏 9:16'}`);
  lines.push(k.out === 'video'
    ? `· 时长：约 ${dur} 秒；用你当前可用的档位，不要为空档位停下来问我`
    : '· 尺寸：用你当前可用的最高清档位');
  if (k.out === 'video') {
    lines.push(noText
      ? '· 画面内不放字幕、不放可读文字、不放水印'
      : '· 允许极少量字幕，但不要遮挡主体');
    lines.push(noVoice
      ? '· 不要口播、不要旁白；保留真实环境音即可'
      : '· 可以有人声，但自然、短句，不念广告词');
    if (audioMode === 'sfx' || audioMode === 'bgm') lines.push('· ' + AUD.line);
  }
  lines.push('');
  if (expand) {
    if (k.out === 'video') {
      lines.push('【镜头结构】（8 拍，按百分比铺满全片，正文不要写死秒数）');
      lines.push('0%-11%（建立空间）：先给一个能站住脚的画面 —— 景别、光线、空间关系一眼看明白');
      lines.push('11%-21%（主体入场）：主体出现或动作开始，观众知道这条片子跟着谁走');
      lines.push('21%-35%（第一个细节）：最想让人看见的那处质感、纹理或局部，靠近拍');
      lines.push('35%-48%（动作推进一）：一次真实的位移或操作，动作在这拍里做完');
      lines.push('48%-63%（动作推进二）：环境或情绪往前走一步，画面不重复上一拍');
      lines.push('63%-76%（转折）：视角、景别或场景换一次，给观众一个新的看点');
      lines.push('76%-91%（结果落定）：动作的结果清楚可见，不用旁白解释');
      lines.push('91%-100%（定格收尾）：画面稳 0.8 秒，主体清晰、构图完整');
      lines.push('硬要求：每拍只做一件事；相邻两拍至少换一项（景别 / 机位 / 场景 / 动作）；任何一拍都不许是静止摆拍。');
      lines.push('');
      lines.push('【约束条件】');
      lines.push('· 主体外观全片一致：颜色、材质、比例、配件数量不跳变，不穿模、不多肢、手指五指正常');
      lines.push('· 运动连续：不跳帧、不突然加速、不变形；镜头运动只有一种主方向（推 / 拉 / 摇 / 跟，选一个）');
      lines.push(noText ? '· 画面里不出现任何可读文字：招牌、包装、屏幕、水印、字幕全部避开或用景深虚化' : '· 文字只允许极少量，且不遮挡主体');
      lines.push(audioMode === 'sfx'
        ? '· 声音只留现场音效：无人声、无旁白、无背景音乐'
        : (audioMode === 'bgm'
          ? '· 声音只留一条干净的音乐：无人声、无旁白、无环境杂音'
          : (noVoice ? '· 不出现口播、旁白、对白；保留真实环境音' : '· 人声自然、短句，不像广告口播')));
      lines.push('· 真实物理：有重量、有惯性、落地有反馈；不做漂浮、不做塑料感 3D');
      lines.push('');
      lines.push('【画质风格】真实摄影质感，自然光为主，浅景深，轻微颗粒；不过度磨皮、不锐化过度');
    } else {
      lines.push('【构图】主体在画面里的位置与占比先定下来，视线/朝向留出空间；前景、中景、背景各放什么写清楚；边缘不切断主体关节');
      lines.push('');
      lines.push('【光线与材质】写清光源方向与色温（窗光 / 顶光 / 逆光）、高光落在哪、阴影有多硬；材质怎么反光、有没有纹理与颗粒');
      lines.push('');
      lines.push('【画面禁令】');
      lines.push('· 不出现任何可读文字、水印、logo、边框');
      lines.push('· 人体结构正常：手指五指、关节自然、不穿模、不多肢');
      lines.push('· 主体外观与描述一致：颜色、材质、比例不跑偏');
      lines.push('');
      lines.push('【画质风格】高分辨率、真实摄影质感，细节清晰；不过度磨皮、不做塑料感 3D');
    }
    lines.push('');
  }
  lines.push('【执行纪律】');
  lines.push(`· ${k.tail}`);
  lines.push('· 只输出最终成品，不要输出分镜表格、不要给多套方案让我选。');
  lines.push('· 不要问我任何问题（模型、时长、比例都已定好）。');

  return { kindKey, kindName: k.name, out: k.out, needRef: k.needRef, request: lines.join('\n') };
}

module.exports = { buildScript, buildClips, buildImagePrompt, buildOtherRequest };
