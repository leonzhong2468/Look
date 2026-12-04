// ============================================================
//  任务界面：新建任务（电商 / 其他）/ 任务详情看板
//  依赖 renderer.js 暴露的全局：$ esc state toast dialog api
// ============================================================

let _createMode = 'ecom';
let _createKind = 't2v';
let _ecomImages = [];
let _otherImages = [];

// ---------- 新建任务 ----------
function openCreate() {
  resetCreate();
  $('maskCreate').classList.remove('hidden');
  setTimeout(() => { try { $('fName').focus(); } catch (e) {} }, 60);
}
function closeCreate() { $('maskCreate').classList.add('hidden'); }

function resetCreate() {
  _createMode = 'ecom';
  _createKind = 't2v';
  _ecomImages = [];
  _otherImages = [];
  ['fName', 'fCategory', 'fAudience', 'fSelling', 'fScene', 'fLogo', 'fExtra', 'fPrompt', 'fOtherExtra'].forEach((id) => {
    const el = $(id); if (el) el.value = '';
  });
  $('fDuration').value = '15';
  $('fRatio').value = '9:16';
  $('fOtherDuration').value = '10';
  $('fFormat').value = '';
  if ($('fOccasion')) $('fOccasion').value = '';
  if ($('fLocalStrict')) $('fLocalStrict').checked = false;
  $('fPromptMode').value = 'local';
  $('fNoText').checked = true;
  $('fNoVoice').checked = true;
  $('fNoAmbient').checked = false;
  if ($('fSfxOnly')) $('fSfxOnly').checked = false;
  if ($('fBgmOnly')) $('fBgmOnly').checked = false;
  $('fExpand').checked = true;
  // 环节开关默认全开（老任务行为不变）：① 图片处理 ② 提示词 ③ 视频生成
  ['fDoImage', 'fDoPrompt', 'fDoVideo'].forEach((id) => { const el = $(id); if (el) el.checked = true; });
  $('thumbs').innerHTML = '';
  $('thumbsOther').innerHTML = '';
  $('createHint').textContent = '创建后会立即开始；中途可随时取消，页面留在你手上。';
  document.querySelectorAll('#modeSwitch .ms-item').forEach((b) => b.classList.toggle('active', b.dataset.mode === 'ecom'));
  document.querySelectorAll('#kindGrid .kind').forEach((b) => b.classList.toggle('active', b.dataset.kind === 't2v'));
  $('paneEcom').classList.remove('hidden');
  $('paneOther').classList.add('hidden');
  $('createSub').textContent = 'NEW TASK';
  applyCapsGate();
}

// ---------- 环节开关：勾选 + 「补充要求」自然语言识别（双保险） ----------
// 正则必须和 lib/ext.js 里那份完全一致：前端只是让用户看见「自动取消了哪一步」，
// 后端那份才是真正生效的（防绕过界面直接调 IPC）。
function detectSkippedSteps(text) {
  const x = String(text || '');
  return {
    image: /(不用|不需要|无需|不必|别)\s*(处理|做|修|生成)?\s*(图片|照片|白底图|白底|修图)|(不处理|跳过|省略)\s*(图片|照片|修图|白底)|直接用原图|原图(直接|就行|即可)|用原图(直接|就行|即可)/.test(x),
    prompt: /(不用|不需要|无需|不必|别)\s*(写|生成|做)?\s*(提示词|脚本)|(跳过|省略)\s*(提示词|分镜)/.test(x),
    video: /(不用|不需要|无需|不必|别)\s*(生成|做|出)?\s*(视频|成片)|(跳过|省略)\s*(视频|出片)|不出片|只要(提示词|脚本|图片)/.test(x)
  };
}

// 「补充要求」里写了跳过 → 自动把对应勾选取消（用户看得见，也能再勾回来）
let _skipToastAt = 0;
function syncSkippedFromExtra() {
  const hits = detectSkippedSteps(($('fExtra') && $('fExtra').value) || '');
  const map = [['fDoImage', hits.image, '① 图片处理'], ['fDoPrompt', hits.prompt, '② 提示词'], ['fDoVideo', hits.video, '③ 视频生成']];
  const turned = [];
  for (const [id, hit, label] of map) {
    const el = $(id);
    if (!el || !hit || !el.checked) continue;
    el.checked = false;
    turned.push(label);
  }
  if (turned.length && Date.now() - _skipToastAt > 1500) {
    _skipToastAt = Date.now();
    toast('按「补充要求」自动跳过：' + turned.join('、') + '（想保留就再勾回来）', 'ok');
  }
}

// ---------- 形态 / 调性实时预览（第 40 条：界面显示的和实际生成的必须一致） ----------
const AUTO_LABEL = 'AI 自动构思 · 按商品和卖点挑最合适的拍法';
let _lookSeq = 0;
let _lookTimer = 0;
function lookParams() {
  return {
    name: ($('fName') && $('fName').value.trim()) || '',
    category: ($('fCategory') && $('fCategory').value.trim()) || '',
    sellingPoints: ($('fSelling') && $('fSelling').value.trim()) || '',
    audience: ($('fAudience') && $('fAudience').value.trim()) || '',
    extra: ($('fExtra') && $('fExtra').value.trim()) || '',
    duration: Number(($('fDuration') && $('fDuration').value) || 15),
    formatKey: ($('fFormat') && $('fFormat').value) || '',
    // 第 73 条：场合（空 = 自动判定，见 lib/occasion.js）
    occasion: ($('fOccasion') && $('fOccasion').value) || ''
  };
}
function renderLookHint() {
  const el = $('formatHint');
  if (!el) return;
  const sel = $('fFormat');
  const autoOpt = sel && sel.options && sel.options[0];
  // 第 49 条：下拉首项固定文案，不再跟着商品名变（用户明确要求）。
  // 匹配到的形态与理由只写在下面的 #formatHint 提示行里，下拉框本身永远是中性说法。
  if (autoOpt && autoOpt.textContent !== AUTO_LABEL) autoOpt.textContent = AUTO_LABEL;
  if (!api || !api.lookPreview) { el.textContent = ''; return; }
  const q = lookParams();
  if (!q.name && !q.sellingPoints) {
    el.textContent = '填上商品名和卖点，下面会即时给出「自动构思」匹配到的形态与调性；也可以手动指定形态，调性会跟着形态自动适配。';
    return;
  }
  const seq = ++_lookSeq;
  api.lookPreview(q).then((r) => {
    if (seq !== _lookSeq || !r || !r.ok) return;
    const f = `${r.format.name}（${r.format.tag}）`;
    const st = `${r.style.emotionLabel} × ${r.style.trendLabel}`;
    if (r.mode === 'auto') {
      const alts = (r.candidates || []).slice(1, 3).map((c) => c.name).filter(Boolean);
      el.innerHTML = `自动匹配：<b>${esc(f)}</b> · 调性 <b>${esc(st)}</b> · 开场钩子 ${esc(r.style.vhookLabel)}`
        + `<br><span class="mini${r.unknownCat ? ' warn' : ''}">${esc(r.reason)}${alts.length ? `；备选：${esc(alts.join(' / '))}` : ''}</span>`;
    } else if (r.mode === 'manual') {
      el.innerHTML = `已指定形态：<b>${esc(f)}</b> · 调性自动适配为 <b>${esc(st)}</b> · 开场钩子 ${esc(r.style.vhookLabel)}`
        + '<br><span class="mini">本地模板和 AI 代写都按这一套执行，AI 不会擅自换形态。</span>';
    } else {
      el.innerHTML = `自由构想：<b>${esc(f)}</b> · 调性 <b>${esc(st)}</b> · 开场钩子 ${esc(r.style.vhookLabel)}`
        + `<br><span class="mini">${esc(r.reason)}</span>`;
    }
  }).catch(() => {});
}
function scheduleLook() { clearTimeout(_lookTimer); _lookTimer = setTimeout(renderLookHint, 160); }
function bindLookHint() {
  ['fName', 'fCategory', 'fSelling', 'fAudience', 'fExtra'].forEach((id) => {
    const el = $(id); if (el) el.addEventListener('input', scheduleLook);
  });
  // 「补充要求」里写了「不用处理图片 / 不用写提示词 / 不用出视频」→ 自动取消对应勾选
  const ex = $('fExtra');
  if (ex) ex.addEventListener('input', syncSkippedFromExtra);
  ['fFormat', 'fDuration', 'fOccasion'].forEach((id) => {
    const el = $(id); if (el) el.addEventListener('change', scheduleLook);
  });
}

// 「只要音效 / 只要背景音乐」互斥：勾一个自动取消另一个（都不勾＝原来的音乐 + 真实音效）
function bindAudioOnly() {
  const sfx = $('fSfxOnly'); const bgm = $('fBgmOnly');
  if (!sfx || !bgm) return;
  sfx.addEventListener('change', () => { if (sfx.checked) bgm.checked = false; });
  bgm.addEventListener('change', () => { if (bgm.checked) sfx.checked = false; });
}

function setCreateMode(mode) {
  const m = mode === 'other' ? 'other' : 'ecom';
  if (m === 'ecom' && !capsGate().ecom) { toast(blockedMsg('上传产品图（电商流水线）'), 'err'); return; }
  _createMode = m;
  document.querySelectorAll('#modeSwitch .ms-item').forEach((b) => b.classList.toggle('active', b.dataset.mode === _createMode));
  $('paneEcom').classList.toggle('hidden', _createMode !== 'ecom');
  $('paneOther').classList.toggle('hidden', _createMode !== 'other');
  $('createSub').textContent = _createMode === 'ecom' ? 'ECOM · 电商视频' : 'CUSTOM · 其他视频';
  $('createHint').textContent = (_createMode === 'ecom'
    ? '图片会先过一遍白底主图，再按形态和片长做分镜片子。'
    : '把你的描述原样交给 AI；参考类记得传图。') + ' ' + capsSummary();
  updateRefDrop();
}

function setCreateKind(kind) {
  const g = capsGate();
  if ((kind === 'i2i' || kind === 'i2v') && !g.refImages) { toast(blockedMsg('上传参考图'), 'err'); return; }
  if (kind === 't2i' && !g.text2image) { toast(blockedMsg('文生图'), 'err'); return; }
  if (kind === 't2v' && !g.text2video) { toast(blockedMsg('文生视频'), 'err'); return; }
  _createKind = kind;
  document.querySelectorAll('#kindGrid .kind').forEach((b) => b.classList.toggle('active', b.dataset.kind === _createKind));
  updateRefDrop();
}

function needRef() { return _createKind === 'i2i' || _createKind === 'i2v'; }

// ---------- 平台能力门槛 ----------
// 账号池里只要有「收不了参考图 / 跑不了电商流水线」的平台（WorkBuddy 这类
// 纯文字工作台），就不能让人建那种任务——那样只是排到队里再失败。
// 注意判据是「全部账号都不支持」才置灰：混合登录时调度会自己挑合适的号。
function providerCapsList() {
  const accs = (state.accounts || []).filter((a) => a.badge !== 'pending');
  const seen = new Set();
  const out = [];
  for (const a of accs) {
    const key = a.providerId || 'doubao';
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(Object.assign({
      providerId: key,
      providerName: a.providerName || '豆包',
      refImages: true, ecom: true, text2image: true, text2video: true
    }, a.providerCaps || {}));
  }
  return out;
}

function capsGate() {
  const list = providerCapsList();
  // 还没有账号 ≠ 平台不支持：这种情况不置灰，只在提示行里说「还没有账号」
  if (!list.length) {
    return { list, empty: true, refImages: true, ecom: true, text2image: true, text2video: true };
  }
  const any = (k) => list.some((p) => p[k] !== false);
  // refImages 是三态：true 直接可传 / 'foreground' 只能临时前台传 / false 不能
  const refVals = list.map((p) => p.refImages);
  return {
    list,
    empty: false,
    refImages: refVals.indexOf(true) >= 0 ? true : (refVals.indexOf('foreground') >= 0 ? 'foreground' : false),
    ecom: any('ecom'),
    text2image: any('text2image'),
    text2video: any('text2video')
  };
}

function capsSummary() {
  const g = capsGate();
  if (g.empty) return '还没有登录账号，创建后会一直排队。';
  return '可用平台：' + g.list.map((p) => {
    const ref = p.refImages === false ? '（纯文字）'
      : p.refImages === 'foreground' ? '（参考图需前台传）' : '（可传参考图）';
    return p.providerName + ref;
  }).join(' · ') + '。';
}

function blockedMsg(what) {
  const names = capsGate().list.map((p) => p.providerName).join(' / ') || '当前账号';
  return `${names} 不支持${what}，请改用「其他视频」里的文生图 / 文生视频，或登录一个能传图的平台`;
}

/** 让面板始终停在「当前账号真能做」的选项上 */
function applyCapsGate() {
  const g = capsGate();
  const msEcom = document.querySelector('#modeSwitch .ms-item[data-mode="ecom"]');
  if (msEcom) {
    msEcom.classList.toggle('blocked', !g.ecom);
    msEcom.title = g.ecom ? '' : '当前账号都是纯文字平台，跑不了电商流水线（必须先传产品图）';
  }
  [['i2v', g.refImages !== false], ['i2i', g.refImages !== false], ['t2i', g.text2image], ['t2v', g.text2video]].forEach(([k, ok]) => {
    const b = document.querySelector('#kindGrid .kind[data-kind="' + k + '"]');
    if (!b) return;
    b.classList.toggle('blocked', !ok);
    b.title = ok
      ? ((k === 'i2v' || k === 'i2i') && g.refImages === 'foreground'
        ? '参考图会临时把页面挂到主窗口几秒（后台点不动上传入口）' : '')
      : (k === 'i2v' || k === 'i2i'
        ? '当前账号不收参考图，用文生图 / 文生视频'
        : '当前账号做不了这个类型');
  });

  if (_createMode === 'ecom' && !g.ecom) {
    _createMode = 'other';
    document.querySelectorAll('#modeSwitch .ms-item').forEach((b) => b.classList.toggle('active', b.dataset.mode === 'other'));
    $('paneEcom').classList.add('hidden');
    $('paneOther').classList.remove('hidden');
    $('createSub').textContent = 'CUSTOM · 其他视频';
  }
  if (needRef() && !g.refImages) _createKind = 't2v';
  if (_createKind === 't2i' && !g.text2image) _createKind = 't2v';
  if (_createKind === 't2v' && !g.text2video) _createKind = 't2i';
  document.querySelectorAll('#kindGrid .kind').forEach((b) => b.classList.toggle('active', b.dataset.kind === _createKind));

  $('createHint').textContent = (_createMode === 'ecom'
    ? '图片会先过一遍白底主图，再按形态和片长做分镜片子。'
    : '把你的描述原样交给 AI；参考类记得传图。') + ' ' + capsSummary();
  updateRefDrop();
}

function updateRefDrop() {
  const need = needRef();
  const isVideo = _createKind === 't2v' || _createKind === 'i2v';
  const g = capsGate();
  const drop = $('dropOther');
  if (drop) drop.classList.toggle('blocked', !g.refImages);
  if (!g.refImages) {
    // 纯文字平台：说清楚「传了也不会用」，避免用户白传图再等一轮
    $('refDropTitle').textContent = '当前账号不收参考图';
    $('refDropSub').textContent = '用文字把画面写清楚，AI 直接出片 / 出图';
  } else if (g.refImages === 'foreground' && need) {
    // 只有「临时前台可传」的号：提前说清会短暂占用主窗口
    $('refDropTitle').textContent = '拖入参考图（必须 · 会临时挂主窗口上传）';
    $('refDropSub').textContent = '该平台后台点不动上传入口，上传时页面会跳到前台几秒，传完自动回后台';
  } else {
    $('refDropTitle').textContent = need ? '拖入参考图（必须）' : '拖入参考图（可选）';
    $('refDropSub').textContent = need
      ? '用这张图当主体 / 首帧，AI 按你的描述重新生成'
      : '不传也能做：纯文字出片';
  }
  $('fOtherDuration').parentElement.style.opacity = isVideo ? '1' : '.45';
  $('fOtherDuration').disabled = !isVideo;
}

// 图片选择与预览
async function pickFor(target) {
  const files = await api.pickImages();
  if (!files || !files.length) return;
  addImages(target, files);
}
function addImages(target, files) {
  const arr = target === 'ecom' ? _ecomImages : _otherImages;
  files.forEach((f) => {
    if (arr.length >= 8) return;
    if (!/\.(png|jpe?g|webp|bmp)$/i.test(f)) return;
    arr.push(f);
  });
  renderThumbs(target);
}
function renderThumbs(target) {
  const arr = target === 'ecom' ? _ecomImages : _otherImages;
  const box = $(target === 'ecom' ? 'thumbs' : 'thumbsOther');
  box.innerHTML = '';
  arr.forEach((p, i) => {
    const d = document.createElement('div');
    d.className = 'thumb';
    d.innerHTML = '<img src="' + api.toFileUrl(p) + '" alt="">';
    const b = document.createElement('button');
    b.textContent = '×';
    b.title = '移除';
    b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      arr.splice(i, 1);
      renderThumbs(target);
    });
    d.appendChild(b);
    box.appendChild(d);
  });
}

// 拖放
function bindDrop(elId, target) {
  const el = $(elId);
  if (!el) return;
  el.addEventListener('click', (e) => {
    if (e.target.closest('.thumb')) return;
    pickFor(target);
  });
  ['dragenter', 'dragover'].forEach((ev) => el.addEventListener(ev, (e) => {
    e.preventDefault(); e.stopPropagation(); el.classList.add('over');
  }));
  ['dragleave', 'drop'].forEach((ev) => el.addEventListener(ev, (e) => {
    e.preventDefault(); e.stopPropagation();
    if (ev === 'dragleave' && el.contains(e.relatedTarget)) return;
    el.classList.remove('over');
  }));
  el.addEventListener('drop', (e) => {
    const files = [];
    const list = (e.dataTransfer && e.dataTransfer.files) || [];
    for (const f of list) {
      const p = api.getFilePath(f);
      if (p) files.push(p);
    }
    if (files.length) addImages(target, files);
  });
}

// 创建
async function doCreate() {
  const btn = $('btnCreate');
  const noText = $('fNoText').checked;
  const noVoice = $('fNoVoice').checked;
  const noAmbient = $('fNoAmbient').checked;
  // 声音取向：互斥二选一，都不勾＝默认（音乐 + 真实音效）
  const audio = ($('fSfxOnly') && $('fSfxOnly').checked) ? 'sfx'
    : (($('fBgmOnly') && $('fBgmOnly').checked) ? 'bgm' : '');

  let payload;
  if (_createMode === 'ecom') {
    if (!capsGate().ecom) { toast(blockedMsg('上传产品图（电商流水线）'), 'err'); return; }
    if (!_ecomImages.length) { toast('先拖一张产品图进来', 'err'); return; }
    const name = $('fName').value.trim();
    if (!name) { toast('商品名要填一下', 'err'); $('fName').focus(); return; }
    const doImage = $('fDoImage').checked, doPrompt = $('fDoPrompt').checked, doVideo = $('fDoVideo').checked;
    if (!doImage && !doPrompt && !doVideo) { toast('三个环节全取消了：至少留一个（只出提示词也行）', 'err'); return; }
    if (!doImage || !doPrompt || !doVideo) {
      const skipped = [!doImage ? '① 图片处理' : '', !doPrompt ? '② 提示词' : '', !doVideo ? '③ 视频生成' : ''].filter(Boolean);
      toast('本次跳过：' + skipped.join('、'), 'ok');
    }
    payload = {
      images: _ecomImages.slice(),
      params: {
        mode: 'ecom',
        name,
        category: $('fCategory').value.trim(),
        sellingPoints: $('fSelling').value.trim(),
        audience: $('fAudience').value.trim(),
        scene: $('fScene').value.trim(),
        logoText: $('fLogo').value.trim(),
        extra: $('fExtra').value.trim(),
        duration: Number($('fDuration').value) || 15,
        ratio: '9:16',
        formatKey: $('fFormat').value,
        promptMode: $('fPromptMode').value === 'doubao' ? 'doubao' : 'local',
        // 第 73 条：场合强制指定 + 认不出品类时是否坚持本地模板
        occasion: ($('fOccasion') && $('fOccasion').value) || '',
        localStrict: !!($('fLocalStrict') && $('fLocalStrict').checked),
        // 环节开关（见 index.html #ckSteps）：三个全勾＝完整流水线
        doImage: $('fDoImage').checked,
        doPrompt: $('fDoPrompt').checked,
        doVideo: $('fDoVideo').checked,
        noText, noVoice, noAmbient, audio
      }
    };
  } else {
    const prompt = $('fPrompt').value.trim();
    if (!prompt) { toast('写一句画面描述吧', 'err'); $('fPrompt').focus(); return; }
    if (needRef() && !_otherImages.length) { toast('这个模式需要一张参考图', 'err'); return; }
    const g = capsGate();
    if (_otherImages.length && !g.refImages) {
      // 纯文字平台：图传上去也用不了，明确告诉用户，别让他等一轮才发现
      toast('当前账号不收参考图，这几张图不会被使用（按纯文字生成）', 'err');
    }
    payload = {
      images: g.refImages ? _otherImages.slice() : [],
      params: {
        mode: 'other',
        videoKind: _createKind,
        prompt,
        extra: $('fOtherExtra').value.trim(),
        ratio: $('fRatio').value,
        duration: Number($('fOtherDuration').value) || 10,
        expand: $('fExpand').checked,
        noText, noVoice, noAmbient, audio
      }
    };
  }

  btn.disabled = true;
  btn.textContent = '创建中…';
  try {
    const r = await api.taskCreate(payload);
    if (!r || !r.ok) { toast((r && r.err) || '创建失败', 'err'); return; }
    toast('任务已创建，开始执行', 'ok');
    closeCreate();
    state.taskId = r.task.id;
    setView('board');
    renderPanel();
    renderStage();
    await api.taskStart(r.task.id);
    await refreshTasks();
  } catch (e) {
    toast('创建失败：' + e.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = '创建并开始';
  }
}

// ---------- 任务详情 ----------
const ECOM_STEPS = [
  { key: 'image', name: '① 白底主图' },
  { key: 'prompt', name: '② 提示词' },
  { key: 'video', name: '③ 视频生成' },
  { key: 'review', name: '④ 验收' }
];
const OTHER_STEPS = [
  { key: 'open', name: '① 打开对话' },
  { key: 'upload', name: '② 参考图' },
  { key: 'send', name: '③ 发请求' },
  { key: 'wait', name: '④ 生成' },
  { key: 'done', name: '⑤ 回收' }
];

const STATUS_TEXT = {
  draft: ['待开始', ''], queued: ['排队中', 'amber'], running: ['执行中', 'accent'],
  review: ['待验收', 'violet'], done: ['已完成', 'green'], failed: ['失败', 'rose'], paused: ['已暂停', '']
};

function renderTaskDetail(id) {
  const t = state.tasks.find((x) => x.id === id);
  const box = $('viewTask');
  if (!t) {
    box.innerHTML = '<div class="empty"><svg><use href="#i-layers"/></svg><b>任务不存在</b><p>它可能已经被删掉了。</p></div>';
    return;
  }
  box.classList.remove('hidden');
  $('viewBoardEmpty').classList.add('hidden');

  const st = t.status || 'draft';
  const [stText, stCls] = STATUS_TEXT[st] || [st, ''];
  const isOther = t.mode === 'other' || (t.params && t.params.mode === 'other');
  const steps = isOther ? OTHER_STEPS : ECOM_STEPS;
  const curIdx = Math.max(0, steps.findIndex((s) => s.key === t.step));
  const doneAll = st === 'review' || st === 'done';

  // 环节开关：本次被跳过的阶段直接标「跳过」，别让用户以为是卡住了
  const sp0 = t.params || {};
  const skipOf = (k) => (k === 'image' ? sp0.doImage === false
    : k === 'prompt' ? sp0.doPrompt === false
    : k === 'video' ? sp0.doVideo === false : false);
  const stepHtml = steps.map((s, i) => {
    if (skipOf(s.key)) return '<div class="step skip"><b>' + s.name + ' · 跳过</b></div>';
    const cls = doneAll ? 'done' : (i < curIdx ? 'done' : (i === curIdx && st === 'running' ? 'now' : ''));
    return '<div class="step ' + cls + '"><b>' + s.name + '</b></div>';
  }).join('');

  const kindLabel = isOther ? kindName(t.params && t.params.videoKind) : '电商视频';
  const fmtName = (() => {
    if (isOther) return kindLabel;
    const k = t.params && t.params.formatKey;
    const pm = t.promptMeta && t.promptMeta.format;
    const sty = t.promptMeta && t.promptMeta.style;
    const manual = ({ street: '街拍漫游', pov: '第一人称', ugc: '手持实测', skit: '情景段子', interview: '街头采访', ootd: '穿搭型录', food: '美食 ASMR', test: '硬核实测', beforeafter: '前后对比', roomtour: '居家漫游', cinematic: '电影感', pet: '萌宠主角', travel: '旅拍', tutorial: '教程三步', abstract: '抽象发疯', meme: '热梗复刻', twist: '剧情反转', festival: '节日仪式', stack: '堆量开箱', myth: '答疑打假' })[k];
    const base = (pm && pm.name) ? pm.name : (k === 'free' ? 'AI 自由构想' : (manual || (k ? k : '自动匹配')));
    const tag = (pm && pm.name) ? (pm.auto ? '（自动）' : (pm.mode === 'manual' ? '（指定）' : '（自由）')) : '';
    const st = (sty && sty.emotionLabel) ? ' · 调性 ' + sty.emotionLabel + ' × ' + sty.trendLabel : '';
    return base + tag + st;
  })();

  const media = mediaHtml(t);
  const mediaItems = Array.isArray(t.media) ? t.media : [];
  // 第 73 条：场合层决策摘要（自动词判 / 用户手动指定）
  const occChip = (() => {
    if (isOther) return '';
    const o = t.promptMeta && t.promptMeta.occasion;
    if (!o || !o.label) return '';
    const tag = o.source === 'manual' ? '（手动指定）' : (o.source === 'word' ? '（商品词判定）' : '');
    return '<span class="chip">场合：' + esc(o.label) + tag + '</span>';
  })();

  box.innerHTML =
    '<div class="task-hero">' +
      '<div class="th-top">' +
        '<div>' +
          '<div class="th-title">' + esc(t.params && t.params.name || t.title) + '</div>' +
          '<div class="th-meta">' +
            '<span class="chip ' + stCls + '">' + stText + '</span>' +
            '<span class="chip accent">' + esc(kindLabel) + '</span>' +
            (isOther ? '' : '<span class="chip">' + esc(fmtName) + '</span>') +
            occChip +
            '<span class="chip mono">' + esc(t.accountLabel || '未分配账号') + '</span>' +
            '<span class="chip">' + esc(fmtTime(t.createdAt)) + '</span>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="steps">' + stepHtml + '</div>' +
      (t.stepText ? '<div class="hint" style="margin-top:10px">' + esc(t.stepText) + (t.error ? ' · <span style="color:var(--rose)">' + esc(t.error) + '</span>' : '') + '</div>' : '') +
      '<div class="btn-row" style="margin-top:14px" id="taskActions"></div>' +
    '</div>' +

    '<div class="card">' +
      '<div class="card-head"><h3><svg><use href="#i-' + (isOther ? 'sparkle' : 'image') + '"/></svg>产出</h3>' +
        '<span class="ch-sub">' + mediaItems.length + ' FILES</span></div>' +
      '<div class="card-body">' + media + '</div>' +
    '</div>' +

    (isOther ? otherInfoCard(t) : ecomInfoCard(t)) +

    '<div class="card">' +
      '<div class="card-head"><h3><svg><use href="#i-clock"/></svg>运行日志</h3>' +
        '<button class="btn sm" id="btnCopyLog">复制</button></div>' +
      '<div class="card-body"><div class="log-box" id="logBox">' +
        ((t.logs || []).slice(-120).map((l) => '<div>' + esc(l) + '</div>').join('') || '<div class="hint">还没有日志</div>') +
      '</div></div>' +
    '</div>';

  buildActions(t, isOther);

  bindMediaVideoFallback(box, t);

  const cp = $('btnCopyLog');
  if (cp) cp.addEventListener('click', () => {
    navigator.clipboard.writeText((t.logs || []).join('\n')).then(() => toast('日志已复制', 'ok')).catch(() => {});
  });
  const lb = $('logBox');
  if (lb) lb.scrollTop = lb.scrollHeight;
}

// #t=0.08 让 <video> 直接解码第 0.08 秒那一帧当封面——Electron 24 下 preload="metadata"
// 只载元数据不出画面，卡片黑框看着像「缩略图没加载」，其实跟网络/VPN 无关（本地 file://）。
// 0.08s 足够拿到首帧又不会慢；已有 fragment 的 URL 不重复加。
function videoPosterUrl(u) {
  const s = String(u || '');
  return esc(s.indexOf('#') >= 0 ? s : (s + '#t=0.08'));
}

// 视频解码失败（文件损坏 / 不支持编码）时别留黑框：换成带文件名的卡片，用户能看到
// 文件确实在、能去文件夹打开。用 addEventListener，不用内联 onerror（CSP script-src 'self' 会拦）。
function bindMediaVideoFallback(box, t) {
  if (!box) return;
  box.querySelectorAll('.media-box video, .ocard-media video').forEach((v) => {
    v.addEventListener('error', () => {
      const wrap = v.parentElement;
      if (!wrap) return;
      const name = String(v.src || '').split('/').pop().split('#')[0] || '视频文件';
      let d = name;
      try { d = decodeURIComponent(name); } catch (e) {}
      wrap.innerHTML = '<div class="media-doc-main"><svg><use href="#i-folder"/></svg>' +
        '<b>视频无法在此预览</b><span>' + esc(d) + '</span></div>';
    });
  });
}

// 产出区只吃后端 pubTask 投影出来的 t.media（统一清单）。
// 旧实现只认 t.video/t.image/t.outputs，导致「跳过视频」任务明明有白底图和
// 分镜脚本却显示「还没有产出 · 点上面的开始执行」，与三步全绿自相矛盾。
/**
 * 文本文档卡片：标题行 + 可滚动明文框 + 复制/展开/文件夹按钮。
 * 对齐「让用户直观看见，而不是点进文件夹」——参考提示词面板样式。
 */
function docCardHtml(o, idx) {
  const docIcon = '<svg><use href="#i-copy"/></svg>';
  const id = 'docTxt' + idx;
  const text = (typeof o.text === 'string') ? o.text : '';
  const body = text
    ? '<pre class="doc-plain" id="' + id + '">' + esc(text) + '</pre>'
    : '<div class="doc-plain doc-plain-missing">内容未能读取，点「文件夹」到目录里查看</div>';
  return '<div class="doc-card">' +
      '<div class="doc-card-head">' +
        '<b>' + docIcon + esc(o.label || '文本文件') + '</b>' +
        '<span class="doc-card-actions">' +
          (text ? '<button class="btn sm" data-copy-doc="#' + id + '">复制</button>' +
                  '<button class="btn sm" data-expand-doc="#' + id + '">展开</button>' : '') +
          '<button class="btn sm" data-open="' + esc(o.path) + '"><svg><use href="#i-folder"/></svg>文件夹</button>' +
        '</span>' +
      '</div>' + body +
    '</div>';
}

function mediaHtml(t) {
  const items = Array.isArray(t.media) ? t.media.slice() : [];
  if (!items.length) {
    // 空态文案由后端按状态算好（review/done/failed/paused 不再出现「开始执行」）
    return '<div class="media-box"><div class="media-empty">' +
      (t.mediaHint || '还没有产出') + '</div></div>';
  }
  const latest = items[items.length - 1];
  // 没有视频/图片的纯文本任务：全部文档明文铺满，不做 300px + 1fr 两列
  if (latest.kind === 'doc') {
    return '<div class="doc-stack">' + items.map((o, i) => docCardHtml(o, i)).join('') + '</div>';
  }
  const baseName = String(latest.path || '').split(/[\\/]/).pop();
  const docIcon = '<svg><use href="#i-copy"/></svg>';
  const main = latest.kind === 'video'
    ? '<video src="' + videoPosterUrl(latest.url) + '" controls preload="auto" playsinline></video>'
    : latest.kind === 'image'
      ? '<img src="' + esc(latest.url) + '" alt="">'
      : docCardHtml(latest, 0);

  const others = items.slice(0, -1).reverse().slice(0, 6).map((o, i) =>
    o.kind === 'doc'
      ? docCardHtml(o, i + 1)
      : '<div class="ocard" data-open="' + esc(o.path) + '" style="cursor:pointer">' +
        '<div class="ocard-media pic">' +
          (o.kind === 'video'
            ? '<video src="' + videoPosterUrl(o.url) + '" muted preload="auto" playsinline></video>'
            : '<img src="' + esc(o.url) + '" alt="">') +
        '</div>' +
        '<div class="ocard-info"><b>' + esc(o.label || (o.kind === 'video' ? '视频' : '图片')) + '</b><span>点开文件夹</span></div>' +
      '</div>').join('');

  return '<div class="media-wrap">' +
      '<div class="media-box">' + main + '</div>' +
      '<div class="media-side">' +
        '<dl class="kv">' +
          '<dt>文件</dt><dd style="user-select:text">' + esc(baseName) + '</dd>' +
          '<dt>类型</dt><dd>' + (latest.kind === 'video' ? '视频 mp4' : latest.kind === 'image' ? '图片' : '文本文件') + '</dd>' +
          (t.effectiveDuration ? '<dt>实际时长</dt><dd>' + t.effectiveDuration + ' 秒</dd>' : '') +
          (t.effectiveSize ? '<dt>分辨率</dt><dd>' + esc(t.effectiveSize) + '</dd>' : '') +
        '</dl>' +
        '<div class="btn-row" style="margin-top:12px">' +
          '<button class="btn sm" data-open="' + esc(latest.path) + '"><svg><use href="#i-folder"/></svg>所在文件夹</button>' +
          (latest.kind === 'video' ? '<button class="btn sm" id="btnPlay">播放</button>' : '') +
        '</div>' +
        (others ? '<div class="pgrid media-others" style="margin-top:14px">' + others + '</div>' : '') +
      '</div>' +
    '</div>';
}

function audioLabel(p) {
  const a = String((p && p.audio) || '').toLowerCase();
  return a === 'sfx' ? '只要音效' : (a === 'bgm' ? '只要背景音乐' : '音乐 + 真实音效');
}

function ecomInfoCard(t) {
  const p = t.params || {};
  const skippedSteps = [p.doImage === false ? '图片处理' : '', p.doPrompt === false ? '提示词' : '', p.doVideo === false ? '视频生成' : ''].filter(Boolean);
  const rows = [
    ['本次环节', skippedSteps.length ? ('跳过 ' + skippedSteps.join(' / ')) : '三步全做'],
    ['品类', p.category || '-'],
    ['人群', p.audience || '-'],
    ['卖点', p.sellingPoints || '-'],
    ['场景', p.scene || '-'],
    ['补充', p.extra || '-'],
    ['提示词', p.promptMode === 'doubao' ? 'AI 代写' : '本地模板'],
    ['字幕 / 台词', (p.noText !== false ? '不出字幕' : '允许字幕') + ' / ' + (p.noVoice !== false ? '不出台词' : '允许台词')],
    ['声音', audioLabel(p)]
  ];
  return '<div class="card">' +
    '<div class="card-head"><h3><svg><use href="#i-image"/></svg>任务参数</h3>' +
      '<span class="ch-sub">' + esc(p.duration || 15) + 'S · ' + esc(p.ratio || '9:16') + '</span></div>' +
    '<div class="card-body">' +
      '<dl class="kv">' + rows.map(([k, v]) => '<dt>' + k + '</dt><dd>' + esc(v) + '</dd>').join('') + '</dl>' +
      (t.prompt ? '<div class="card-head" style="border:0;background:none;padding:14px 0 8px"><h3><svg><use href="#i-copy"/></svg>提示词</h3>' +
        '<button class="btn sm" id="btnCopyPrompt">复制</button></div><div class="prompt-box">' + esc(t.prompt) + '</div>' : '') +
    '</div>' +
  '</div>';
}

function otherInfoCard(t) {
  const p = t.params || {};
  const rows = [
    ['类型', kindName(p.videoKind)],
    ['画幅', p.ratio || '9:16'],
    ['时长', (Number(p.duration) || 10) + ' 秒'],
    ['字幕 / 台词', (p.noText !== false ? '不出字幕' : '允许字幕') + ' / ' + (p.noVoice !== false ? '不出台词' : '允许台词')],
    ['声音', audioLabel(p)],
    ['补充', p.extra || '-']
  ];
  return '<div class="card">' +
    '<div class="card-head"><h3><svg><use href="#i-sparkle"/></svg>创作要求</h3><span class="ch-sub">PROMPT</span></div>' +
    '<div class="card-body">' +
      '<dl class="kv">' + rows.map(([k, v]) => '<dt>' + k + '</dt><dd>' + esc(v) + '</dd>').join('') + '</dl>' +
      '<div class="prompt-box" style="margin-top:12px">' + esc(p.prompt || '（未填写）') + '</div>' +
      (t.prompt ? '<div class="card-head" style="border:0;background:none;padding:14px 0 8px"><h3><svg><use href="#i-copy"/></svg>发给 AI 的完整请求</h3>' +
        '<button class="btn sm" id="btnCopyPrompt">复制</button></div><div class="prompt-box">' + esc(t.prompt) + '</div>' : '') +
    '</div>' +
  '</div>';
}

function buildActions(t, isOther) {
  const box = $('taskActions');
  if (!box) return;
  box.innerHTML = '';
  const st = t.status || 'draft';

  const add = (label, icon, cls, fn) => {
    const b = document.createElement('button');
    b.className = 'btn ' + (cls || '');
    b.innerHTML = '<svg><use href="#' + icon + '"/></svg>' + label;
    b.addEventListener('click', fn);
    box.appendChild(b);
    return b;
  };

  if (st === 'running' || st === 'queued') {
    add('取消任务', 'i-stop', 'danger', async () => {
      await api.taskCancel(t.id);
      toast('已请求取消');
    });
  } else if (st !== 'done' && st !== 'review') {
    add(st === 'draft' ? '开始执行' : '继续执行', 'i-play', 'primary', async () => {
      await api.taskStart(t.id);
      toast('已加入队列', 'ok');
    });
  }

  // 任务目录总是存在，打开文件夹始终可用；
  // 「看页面」只要任务分配过账号就显示（按 t.accountId 定位，不再依赖有没有成片）。
  if (t.accountId) {
    add('看页面', 'i-eye', '', async () => {
      enterLivePage();
      const r = await api.taskShowPage(t.id);
      if (!r || !r.ok) { toast((r && r.err) || '页面打不开', 'err'); leaveLivePage(); }
    });
  }
  add('打开文件夹', 'i-folder', '', () => api.taskOpenFolder(t.id));

  if (!isOther && (st === 'review' || st === 'done')) {
    add('重抽一版', 'i-refresh', '', () => rerunDialog(t));
    if (st === 'review') {
      add('通过验收', 'i-check', 'primary', async () => {
        await api.taskApprove(t.id);
        toast('已通过验收', 'ok');
      });
    }
  }

  add('删除', 'i-trash', 'danger', async () => {
    const ok = await confirmBox('删除任务', '确定删除这个任务和它的文件吗？<br><span style="color:var(--rose)">文件会一起删掉，不可恢复。</span>');
    if (!ok) return;
    const r = await api.taskDelete(t.id);
    if (r && !r.ok) toast(r.err || '删除失败', 'err');
  });
}

function rerunDialog(t) {
  dialog({
    title: '重抽一版',
    sub: 'RERUN',
    body:
      '<label class="field">上一版哪里不满意？（会作为最高优先级要求）' +
      '<textarea id="rerunFix" rows="3" placeholder="例：镜头太快；产品没看清；场景太像广告片；想要更生活化一点"></textarea></label>' +
      '<div class="hint">重抽会自动换一种视频形态，图片沿用不重复烧额度。</div>',
    buttons: [
      { label: '取消' },
      {
        label: '开始重抽', primary: true, onClick: async () => {
          const fix = ($('rerunFix') && $('rerunFix').value.trim()) || '';
          const r = await api.taskRerunVideo(t.id, fix);
          if (r && r.ok) toast('已提交重抽', 'ok');
          else toast((r && r.err) || '重抽失败', 'err');
        }
      }
    ]
  });
}

// ---------- 事件绑定 ----------
document.addEventListener('DOMContentLoaded', () => {
  bindDrop('dropEcom', 'ecom');
  bindDrop('dropOther', 'other');
  bindLookHint();
  bindAudioOnly();

  document.querySelectorAll('#modeSwitch .ms-item').forEach((b) => {
    b.addEventListener('click', () => setCreateMode(b.dataset.mode));
  });
  document.querySelectorAll('#kindGrid .kind').forEach((b) => {
    b.addEventListener('click', () => setCreateKind(b.dataset.kind));
  });

  $('btnCloseCreate').addEventListener('click', closeCreate);
  $('btnCancelCreate').addEventListener('click', closeCreate);
  $('btnCreate').addEventListener('click', doCreate);
  $('maskCreate').addEventListener('click', (e) => { if (e.target === $('maskCreate')) closeCreate(); });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('maskCreate').classList.contains('hidden')) closeCreate();
      else if (!$('maskDialog').classList.contains('hidden')) closeDialog();
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'n') {
      e.preventDefault();
      openCreate();
    }
  });

  // 任务详情里的动态按钮（复制 / 打开文件夹）
  document.addEventListener('click', (e) => {
    const openEl = e.target.closest('[data-open]');
    if (openEl) { api.taskReveal(openEl.dataset.open); return; }
    if (e.target.closest('#btnCopyPrompt')) {
      const t = state.tasks.find((x) => x.id === state.taskId);
      if (t && t.prompt) navigator.clipboard.writeText(t.prompt).then(() => toast('提示词已复制', 'ok')).catch(() => {});
    }
    const cpEl = e.target.closest('[data-copy-doc]');
    if (cpEl) {
      const el = document.querySelector(cpEl.dataset.copyDoc);
      const txt = el ? el.textContent : '';
      if (txt) navigator.clipboard.writeText(txt).then(() => toast('已复制', 'ok')).catch(() => toast('复制失败', 'err'));
      return;
    }
    const exEl = e.target.closest('[data-expand-doc]');
    if (exEl) {
      const el = document.querySelector(exEl.dataset.expandDoc);
      if (el) {
        const on = el.classList.toggle('expanded');
        exEl.textContent = on ? '收起' : '展开';
      }
      return;
    }
    if (e.target.closest('#btnPlay')) {
      const t = state.tasks.find((x) => x.id === state.taskId);
      if (t && t.video) api.taskReveal(t.video);
    }
  });
});
