// 页面内代理：注入到豆包页面，提供查找/探测/输入能力
// v15：新增「豆包工作」组织版识别 /「当前界面不能生成视频」拒绝文本 / 视频参数确认卡识别；
//      修正注入守卫（原来写死 v===11，而实际 v 早已是 14，导致每次 js() 都重建 DB、
//      把 said/answered 去重状态清空 → 自动确认每 45s 重复发、idleAbort 永不触发）。
// v16（11-27 12:00 一轮，未对外发布过，等同于首次上线）：
//      ① videoConfirmCard() 放宽按钮文案并加「整页可见按钮」兜底 —— 真机上
//         「已点确认生成」一直是 0 次，参数卡按钮挂在卡片外节点时旧实现永远找不到，
//         只能回文字确认，豆包不认 → 反复弹卡空等十几分钟。
//      ② 新增 videoOffTrack()：豆包把「生成视频」当成「商品咨询」来答
//         （材质/价格/购买关键词/同款推荐）时识别出来，交给上层重开对话重发。
// v17（11-28 17:00，发送太快/发送失败止损）：
//      ① 新增 aiLen()：最后一条豆包回复的正文字数 —— 流式输出中会一直变大，
//         用来判断「这一轮到底说完没有」。真机上确认语顶在豆包吐字中间发，
//         会被直接丢弃（消息旁边挂红感叹号），而编辑器已被清空 → 旧逻辑误判「已提交」。
//      ② 新增 sendFailed()：只认「我自己最后一条消息」附近的失败标记
//         （失败文案 / 重试入口 / 红色小图标），不扫正文，避免误判豆包话术。
// v18（11-28 17:30，额度核对）：新增 quotaBanner() —— 「今日视频生成免费额度已用完」的
//      横幅是对话里的系统提示块，既不是 message_text_content 也不一定是最后一条消息，
//      旧 quotaExhausted() 只看 lastMsg 会漏（侧栏显示「在线」，调度继续派任务）。
// v19（11-28 17:35，图片没跟着消息发出去）：新增 lastMineHasImage() —— 我发出去的那条消息
//      里到底带没带图。真机：过完图像验证继续跑，输入区的图没了，消息只剩文字，
//      豆包把「请编辑这张图」当成商品咨询回了一整页卖点。
// v20（11-28 17:40，附件闭环）：新增 composerThumbSrcs() —— 只认「输入框容器里」的缩略图。
//      thumbSrcs() 的范围是「输入框上方 320px 内的所有小图」，页面里的商品图/资料配图
//      也会被算成上传成功（真机上报「缩略图 3 张」，其实一张都没挂上）。
// v21（11-28 17:45，版权拒单）：新增 copyrightBlock() —— 豆包回
//      「生成的视频可能涉及版权限制，请更换输入内容后重试」时认出来，
//      由上层回一句「我有此产品的版权，你生成就行了」继续（用户明确：产品版权是自己的）。
// v22（11-30 09:50，「图片明明发出去了却判定没发出去」）：
//      真机 09:45 连续 4 个图片任务全部报「图片始终没跟着消息发出去」，但失败截图里
//      图就挂在对话区右上角、豆包还回了「我会以你上传图中间的刷子产品为准」= 图确实到了。
//      两层根因：① lastMineHasImage() 取「最后一条消息」，而提交后豆包的回复也在这套
//      [data-testid=send_message] 里 → 拿到的永远是 AI 的回复，里面自然没图；
//      ② 豆包的图渲染在文字气泡**外面**（气泡上方独立块，甚至贴消息区右边缘），
//      只查气泡内部永远查不到。现在：用 needle（我们自己写的指令片段）从后往前定位
//      「我那条消息」，查它自己 + 它的消息行；另新增 chatImages() 数「整个对话区的大图」，
//      由上层用「提交前后数量差」作为第二重证据（不依赖任何气泡结构）。
(() => {
  if (window.__DB && window.__DB.v >= 23) return;

  const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
  const vis = e => {
    if (!e || !e.getBoundingClientRect) return false;
    const r = e.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    if (r.bottom < -400 || r.top > innerHeight + 800) return false;
    const st = getComputedStyle(e);
    if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) < 0.05) return false;
    return true;
  };
  const area = e => { const r = e.getBoundingClientRect(); return r.width * r.height; };
  const rectInfo = e => {
    const r = e.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), w: Math.round(r.width), h: Math.round(r.height) };
  };
  const ownText = e => {
    let s = '';
    for (const n of e.childNodes) if (n.nodeType === 3) s += n.textContent;
    return norm(s);
  };

  // 侧栏 / 历史会话列表判定：这里的同名文字（会话标题、别人聊过的话题）不算页面内容
  // 第 69 条 quotaMeter 要用；Look 原来没有这个函数，合并时必须一起带上。
  const sideLike = el => {
    let cur = el, i = 0;
    while (cur && i++ < 5) {
      const tag = String(cur.tagName || '').toUpperCase();
      if (tag === 'NAV' || tag === 'ASIDE') return true;
      const sig = String(cur.id || '') + ' ' + String(cur.className || '') + ' ' +
        String((cur.getAttribute && cur.getAttribute('data-testid')) || '');
      if (/sidebar|side-bar|side_panel|history|session-?list|chat-?list|conversation-?list|conversationList/i.test(sig)) return true;
      cur = cur.parentElement;
    }
    return false;
  };

  // 可编辑区候选：可见 + 可点 + 够大（排除侧栏搜索框、隐藏副本）
  function editors() {
    return [...document.querySelectorAll('div[contenteditable="true"], [contenteditable="plaintext-only"], textarea')]
      .filter(e => {
        if (!vis(e)) return false;
        if (getComputedStyle(e).pointerEvents === 'none') return false;
        const r = e.getBoundingClientRect();
        if (r.width < 220) return false;
        // 排除左侧栏（x 很小的）
        if (r.x + r.width / 2 < 300) return false;
        return true;
      })
      .sort((a, b) => area(b) - area(a));
  }

  const DB = {
    v: 23,
    norm,

    /**
     * 识别「豆包工作」组织版工作台。
     * 关键：个人版新版也有「新工作任务/工作台/资料库」侧栏，所以侧栏词不能当判据。
     * 真正的区分点是：
     *   组织版 —— 左上品牌「豆包工作」、slogan「豆包工作，让 AI 帮你干活」、
     *             输入框「发消息或创建任务…」、底栏「云电脑/项目/技能/插件」、无「视频生成」入口
     *   个人版 —— 左上品牌「豆包」、有「新对话」、底栏「视频生成/图像生成/PPT 生成」、
     *             输入框「发消息或按住空格说话…」
     * 只要页面出现「视频生成」技能入口，就一律判个人版（个人版绝不能误杀）。
     * @returns {{kind:string,sig:string[],url:string}|null}
     */
    workspace() {
      const txt = norm(document.body && document.body.innerText || '');
      const phs = [...document.querySelectorAll('[data-placeholder],[placeholder]')]
        .map(e => String(e.getAttribute('data-placeholder') || e.getAttribute('placeholder') || ''))
        .filter(Boolean);
      // 个人版反证：出现视频/图像生成技能入口，或「发消息…说话」输入框 → 直接判个人版
      const personalSkill = /(^|\s|·)(视频生成|图像生成|PPT\s*生成|帮我写作)(\s|$|·)/.test(txt)
        || [...document.querySelectorAll('button,[role=button],span,div')].some(e => {
          const t = norm(ownText(e) || e.getAttribute('aria-label') || '');
          return t === '视频生成' || t === '图像生成';
        });
      if (personalSkill) return null;
      if (phs.some(p => /发消息或按住空格说话|发消息\.\.\.|按住空格说话/.test(p))) return null;

      const sig = [];
      if (/豆包工作[，,]?\s*让\s*AI\s*帮你干活|让\s*AI\s*帮你干活/.test(txt)) sig.push('slogan');
      if (/豆包工作\s*[›>»]|豆包工作\s*AI/.test(txt)) sig.push('brand');
      if (phs.some(p => /发消息或创建任务|创建任务/.test(p))) sig.push('composer');
      if (/新工作任务/.test(txt) && /工作台/.test(txt) && /自动任务|定时任务/.test(txt)) sig.push('sidebar');
      if (/云电脑/.test(txt) && /使用技能|@添加资料/.test(txt)) sig.push('workbar');
      if (sig.length < 2) return null;
      return { kind: 'workspace', sig, url: String(location.href || '').slice(0, 160) };
    },

    /** 组织版左上角「豆包工作 ⌄」切换入口（点了才能选个人空间），找不到返回 null */
    workspaceSwitch() {
      const pool = [...document.querySelectorAll('button,[role=button],a,div,span')];
      for (const e of pool) {
        if (!vis(e)) continue;
        const t = norm(ownText(e) || e.innerText || '');
        if (/^豆包工作/.test(t) && t.length <= 12) return { ...rectInfo(e), text: t };
      }
      return null;
    },

    /** 切换菜单里的「个人空间 / 个人版 / 退出工作台」入口 */
    personalSwitch() {
      const pool = [...document.querySelectorAll('button,[role=button],a,div,span,li')];
      for (const e of pool) {
        if (!vis(e)) continue;
        const t = norm(ownText(e) || e.innerText || e.getAttribute('aria-label') || '');
        if (/^(个人空间|个人版|切回个人|回到个人|退出工作台|退出组织|个人账号)$/.test(t)) {
          return { ...rectInfo(e), text: t };
        }
      }
      return null;
    },

    /** 豆包明确拒绝「当前界面不能生成视频」的原文（用于立即止损，别再空等 20 分钟） */
    videoRefusal() {
      const t = String((this.lastMsg() || {}).t || '');
      const tail = norm(document.body && document.body.innerText || '').slice(-700);
      const src = (t + ' ' + tail).replace(/\s+/g, ' ');
      if (!src) return null;
      const pats = [
        /不能直接触发视频生成/, /没办法直接生成并输出视频成片/, /无法直接调用视频生成能力/,
        /视频生成需要在豆包的视频生成功能入口/, /需要(进入|到).{0,12}视频生成(功能|入口)/,
        /复制到支持文生视频的生成工具/, /(当前|这个)对话界面不能/,
        /我(目前)?(没办法|无法|不能).{0,12}(直接)?(生成|输出).{0,8}(视频成片|成片)/
      ];
      const hit = pats.find(p => p.test(src));
      return hit ? { pattern: String(hit), excerpt: src.slice(-260) } : null;
    },

    /** 视频生成参数确认卡（模型/时长/比例…确认后我再开始生成视频）上的确认按钮 */
    /**
     * 豆包把「生成视频」的请求当成「商品咨询」来答了。
     * 11-27 真机：奶蛙抽象勺子、衣架两个任务，豆包回的是
     * 「材质：大多是陶瓷款…要不要我帮你找这个勺子的购买关键词？价格一般是多少？」
     * 「同款高匹配电商推荐 销量 9142…」—— 全是商品分析 + 购物建议，没有参数卡、
     * 没有出片。这种跑偏在同一个对话里很难纠正，只能重开新对话重发。
     * 只在「页面确实没有参数卡 / 没有生成中」时才判跑偏，避免误伤正常回复。
     */
    videoOffTrack() {
      // 图像验证弹层挡着时不能判跑偏：那时消息根本没发出去，页面上的旧文字不是
      // 这一轮的回答。先由上层处理验证，别把「没发出去」误判成「豆包跑偏」。
      let vb = null;
      try { vb = this.verifyBlock ? this.verifyBlock() : null; } catch (e) {}
      if (vb && vb.on) return null;
      const body = norm(document.body && document.body.innerText || '');
      if (/视频生成参数确认|确认后.{0,6}再开始生成|生成中|预计等待|生成好后/.test(body)) return null;
      const m = this.lastMsg();
      const t = norm((m && m.t) || '');
      if (!t) return null;
      const pats = [
        /要不要我帮你(找|推荐|搜)/,
        /购买关键词/,
        /我帮(你|您)(搜|找)一下/,
        /同款.{0,6}(推荐|链接|商品|店铺)/,
        /价格一般是多少/,
        /有哪(些|几个)品牌/,
        /(容易|怎么)(清洗|保养|清洁|打理)吗/
      ];
      for (const re of pats) if (re.test(t)) return { excerpt: t.slice(-160) };
      return null;
    },

    videoConfirmCard() {
      // 参数确认卡上的「确认生成」类按钮。
      // 11-27 真机：旧实现只在 `[data-testid=receive_message]` 最后一条里找、还要求按钮
      // 文字完全等于固定词表且长度 ≤12，结果一次都没点中过（日志「已点确认生成」= 0），
      // 每次都退化成回文字确认，豆包不认 → 反复弹同一条参数卡直到空等十几分钟。
      // 现在：① 先按原逻辑找卡片内按钮；② 找不到就在整页可见按钮里按文案兜底
      // （参数卡的按钮有时挂在卡片外的底部操作条上，不属于那条消息节点）。
      const RE = /^(确认生成|确认生成视频|确认并生成|同意并生成|同意并继续|确认，生成|开始生成|立即生成|继续生成|确认|确定|同意|继续)$/;
      const hit = (root, strict) => {
        if (!root || typeof root.querySelectorAll !== 'function') return null;
        const btns = [...root.querySelectorAll('button,[role=button],span[class*=button],div[class*=button],a,[tabindex]')];
        for (const b of btns) {
          const label = norm(b.innerText || (b.getAttribute && (b.getAttribute('aria-label') || b.getAttribute('title'))) || '');
          if (!label || label.length > 16 || !RE.test(label)) continue;
          const r = b.getBoundingClientRect();
          if (!r || r.width < 30 || r.height < 16) continue;
          if (typeof vis === 'function' && !vis(b)) continue;
          // 只有「整页兜底」时才排除侧栏/顶栏的同名按钮（卡片内是明确节点，不过滤）
          if (strict && (r.top < 40 || r.left < 60)) continue;
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), label };
        }
        return null;
      };
      const cards = [...document.querySelectorAll('[data-testid=receive_message]')];
      const last = cards[cards.length - 1];
      if (last) {
        const t = norm(last.innerText || '');
        if (/视频生成参数确认|确认后.{0,6}再开始生成|确认以下参数|请确认/.test(t)) {
          const r = hit(last, false);
          if (r) return r;
        }
      }
      // 兜底：页面上确实有参数确认卡，才在整页里找确认按钮
      const bodyTxt = norm(document.body && document.body.innerText || '');
      if (!/视频生成参数确认|确认后.{0,6}再开始生成|确认以下参数/.test(bodyTxt)) return null;
      return hit(document.body, true);
    },

    rects(text, opts) {
      opts = opts || {};
      const want = norm(text);
      if (!want) return [];
      const exact = opts.exact !== false;
      const max = opts.max || 10;
      const pool = document.querySelectorAll(opts.sel || 'button,[role=button],div,span,a,li,label,p');
      const found = [];
      for (const e of pool) {
        if (!vis(e)) continue;
        const own = ownText(e);
        const full = norm(e.innerText);
        const aria = norm(e.getAttribute('aria-label') || e.getAttribute('title') || '');
        const ok = exact
          ? (own === want || full === want || aria === want)
          : (own.includes(want) || full.includes(want) || aria.includes(want));
        if (!ok) continue;
        found.push({ el: e, ...rectInfo(e), a: area(e), tag: e.tagName, cls: String(e.className || '').slice(0, 60) });
      }
      found.sort((a, b) => a.a - b.a);
      return found.slice(0, max).map(({ el, ...rest }) => rest);
    },

    clickables() {
      const out = [];
      const seen = new Set();
      document.querySelectorAll('button,[role=button],a,li,[class*=item],[class*=chip]').forEach(e => {
        if (!vis(e)) return;
        const t = norm(e.innerText);
        if (!t || t.length > 24 || seen.has(t)) return;
        seen.add(t);
        out.push({ t, ...rectInfo(e) });
      });
      return out.slice(0, 120);
    },

    composer() {
      const c = editors();
      if (!c.length) return null;
      const e = c[0];
      return { ...rectInfo(e), tag: e.tagName, cls: String(e.className || '').slice(0, 80) };
    },

    // 输入区是否真的拿到了焦点
    isEditorFocused() {
      const c = editors();
      if (!c.length) return false;
      const e = c[0];
      const a = document.activeElement;
      return a === e || (e.contains && e.contains(a));
    },

    focusComposer() {
      const c = editors();
      if (!c.length) return false;
      const e = c[0];
      e.focus();
      try {
        const sel = window.getSelection();
        const r = document.createRange();
        r.selectNodeContents(e); r.collapse(false);
        sel.removeAllRanges(); sel.addRange(r);
      } catch (err) {}
      return true;
    },

    editorText() {
      const c = editors();
      if (!c.length) return '';
      const e = c[0];
      return e.tagName === 'TEXTAREA' ? (e.value || '') : (e.innerText || '');
    },

    // 兜底写入：execCommand 走浏览器原生输入链路，ProseMirror 能收到
    execInsert(text) {
      const c = editors();
      if (!c.length) return false;
      const e = c[0];
      e.focus();
      try {
        if (e.tagName === 'TEXTAREA') { e.value = text; e.dispatchEvent(new Event('input', { bubbles: true })); return true; }
        return document.execCommand('insertText', false, text);
      } catch (err) { return false; }
    },

    // 按 aria-label / 文本找按钮的真实中心点
    clickableByAria(names) {
      const want = names || [];
      const pool = [...document.querySelectorAll('button,[role=button],div[role=button],[aria-label]')];
      for (const w of want) {
        for (const e of pool) {
          if (!vis(e)) continue;
          const aria = norm(e.getAttribute('aria-label') || '');
          const txt = norm(e.innerText);
          if (aria === w || txt === w) return { ...rectInfo(e), tag: e.tagName, aria, disabled: !!e.disabled };
        }
      }
      return null;
    },

    // 输入区里已挂上的图片缩略图（上传成功的证据）
    thumbSrcs() {
      const c = editors();
      const cy = c.length ? c[0].getBoundingClientRect().y : innerHeight - 60;
      const out = [];
      document.querySelectorAll('img').forEach(e => {
        const src = e.currentSrc || e.src || '';
        if (!/^(blob:|data:image\/|https?:)/.test(src)) return;
        const r = e.getBoundingClientRect();
        if (r.width < 24 || r.height < 24) return;
        if (r.width > 120) return; // 结果大图不算
        if (r.y < cy - 320 || r.y > cy + 80) return;
        out.push(src.slice(0, 80));
      });
      return out;
    },

    /**
     * 只认「输入框容器里」的缩略图（v20，严格版）。
     * 从输入框元素往上爬到「还算是输入区」的那一层（高度不超过半屏），只数它里面的图。
     * @returns {null|string[]} 找不到输入框时返回 null（上层退回宽松判据）
     */
    composerThumbSrcs() {
      const c = editors();
      const e0 = c.length ? c[0] : null;
      if (!e0) return null;
      let box = e0;
      for (let i = 0; i < 6; i++) {
        const p = box.parentElement;
        if (!p) break;
        const r = p.getBoundingClientRect();
        if (r.height > innerHeight * 0.5) break;   // 再往上就是整页/对话区了
        box = p;
      }
      const out = [];
      [...box.querySelectorAll('img')].forEach(e => {
        const s = String(e.currentSrc || e.src || '');
        if (!/^(blob:|data:image\/|https?:)/.test(s)) return;
        const r = e.getBoundingClientRect();
        if (r.width < 16 || r.height < 16) return;
        if (r.width > 220) return;
        out.push(s.slice(0, 80));
      });
      return out;
    },

    // 输入区里的缩略图（上传成功的证据）
    inputThumbs() {
      const c = editors();
      const cy = c.length ? c[0].getBoundingClientRect().y : innerHeight - 60;
      const out = [];
      document.querySelectorAll('img').forEach(e => {
        const src = e.currentSrc || e.src || '';
        if (!/^(blob:|data:image\/|https?:)/.test(src)) return;
        const r = e.getBoundingClientRect();
        if (r.width < 24 || r.height < 24) return;
        if (r.width > 120) return; // 结果大图不算缩略图
        if (r.y < cy - 320 || r.y > cy + 80) return;
        out.push({ src: src.slice(0, 40), w: Math.round(r.width), y: Math.round(r.y) });
      });
      return out;
    },

    // 当前是否处于「图像生成 / 视频生成」技能模式
    // 只认输入框占位符和模型芯片，不能用「页面出现图像生成四个字」来判断（工具栏里永远有）
    modeInfo() {
      const ph = [...document.querySelectorAll('[data-placeholder]')]
        .map(e => e.getAttribute('data-placeholder') || '')
        .filter(Boolean);
      const txt = norm(document.body.innerText);
      const hasImgModel = /Seedream\s*[\d.]/i.test(txt);
      const hasVidModel = /Seedance\s*[\d.]/i.test(txt);
      return {
        placeholders: ph,
        image: ph.some(p => /描述你想要的图片/.test(p)) || hasImgModel,
        video: ph.some(p => /描述你想要的视频/.test(p)) || hasVidModel,
        models: { seedream: hasImgModel, seedance: hasVidModel },
        busy: this.busy()
      };
    },

    fileInputs() {
      return [...document.querySelectorAll('input[type=file]')].map((e, i) => {
        const r = e.getBoundingClientRect();
        return { i, accept: e.accept, multiple: e.multiple, hidden: r.width < 2 || r.height < 2, x: Math.round(r.x), y: Math.round(r.y) };
      });
    },

    // 广告/推广弹窗：找到弹层本体，再在其中定位「× / 下次再说 / 暂不」等关闭入口，返回坐标。
    // 豆包常弹「下载电脑版 使用完整功能」这类推广框，会把输入框盖住导致任务失败。
    popupClose() {
      const PROMO_RE = /(下载电脑版|使用完整功能|下载桌面版|桌面客户端|电脑版|立即下载|去下载|体验完整功能|每日签到|签到.{0,8}(免费|额度)|免费.{0,8}(用|领)|领取额度)/;
      // 只有「浮在页面上的遮罩层」才算弹窗（fixed/absolute + 高 z-index，或 dialog 语义），
      // 避免把正文里恰好提到「下载」的普通消息当成弹窗乱点。
      const isOverlay = (d) => {
        let cur = d;
        for (let i = 0; i < 6 && cur; i++) {
          if (cur.getAttribute && (cur.getAttribute('role') === 'dialog' || cur.getAttribute('aria-modal') === 'true')) return true;
          const cs = getComputedStyle(cur);
          if ((cs.position === 'fixed' || cs.position === 'absolute') && Number(cs.zIndex || 0) > 50) return true;
          if (/modal|dialog|mask|popup|overlay/i.test(String(cur.className || ''))) return true;
          cur = cur.parentElement;
        }
        return false;
      };
      const CLOSE_RE = /^(×|✕|⨯|x|X|关闭|下次再说|下次提醒我|暂不|暂不需要|以后再说|我知道了|不再提示|跳过)$/;
      // 1) 找含推广文案的最小弹层容器
      let host = null, hostArea = Infinity;
      document.querySelectorAll('[role=dialog], [aria-modal=true], div, section').forEach(d => {
        const st = getComputedStyle(d);
        if (st.display === 'none' || st.visibility === 'hidden' || +st.opacity === 0) return;
        const r = d.getBoundingClientRect();
        if (r.width < 260 || r.height < 140) return;
        if (!PROMO_RE.test((d.innerText || '').slice(0, 500))) return;
        if (!isOverlay(d)) return;
        const area = r.width * r.height;
        if (area < hostArea) { host = d; hostArea = area; }
      });
      if (!host) return null;
      const cands = [...host.querySelectorAll('button, [role=button], [aria-label], [title], span, div, svg, img')];
      // 2) 容器内找带关闭语义的元素（认文字/aria-label/title）
      for (const e of cands) {
        const label = (e.getAttribute && (e.getAttribute('aria-label') || e.getAttribute('title'))) || e.textContent || '';
        if (!label || label.length > 10 || !CLOSE_RE.test(label.trim())) continue;
        const r = e.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) continue;
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }
      // 3) 兜底：弹层右上角 60px 范围内点一个可见元素（× 常是无文字的图标）
      const hr = host.getBoundingClientRect();
      for (const e of cands) {
        const r = e.getBoundingClientRect();
        if (r.width < 8 || r.height < 8) continue;
        if (r.right > hr.right - 70 && r.top < hr.top + 70 && r.bottom > hr.top) {
          return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
        }
      }
      return null;
    },

    // 输入框锚点：给「挑离输入框最近的文件 input」用，避免把文件塞进头像上传之类的无关 input
    composerPoint() {
      const c = editors();
      if (c.length) {
        const r = c[0].getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height) };
      }
      return { x: Math.round(innerWidth / 2), y: Math.round(innerHeight - 60) };
    },

    // 新版豆包首页：input[type=file] 平时不存在，要点输入框旁的「+ / 上传图片」才临时创建。
    // 这里找出输入框附近所有可点击的上传入口（图标按钮没有文字，所以连 aria-label/title 一起认）。
    uploadEntries() {
      const out = [];
      const c = editors();
      const cy = c.length ? c[0].getBoundingClientRect().y : innerHeight - 120;
      const seen = new Set();
      document.querySelectorAll('button, [role=button], [aria-label], [title], span, div').forEach(e => {
        if (out.length >= 10) return;
        const r = e.getBoundingClientRect();
        if (r.width < 10 || r.height < 10 || r.width > 140 || r.height > 140) return;
        if (r.y < cy - 300 || r.y > cy + 140) return;
        const txt = String(e.innerText || e.textContent || '').trim();
        const aria = String(e.getAttribute && (e.getAttribute('aria-label') || e.getAttribute('title')) || '').trim();
        const hit = /^(上传图片|上传文件|上传|添加图片|添加附件|\+|＋)$/.test(txt)
          || /上传图片|上传文件|添加图片|添加附件|上传/.test(aria);
        if (!hit) return;
        const key = Math.round(r.x) + ':' + Math.round(r.y);
        if (seen.has(key)) return;
        seen.add(key);
        out.push({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), t: (txt || aria).slice(0, 16) });
      });
      return out;
    },

    uploadViaDataTransfer(b64, name, mime) {
      const inputs = [...document.querySelectorAll('input[type=file]')];
      if (!inputs.length) return { ok: false, err: 'no-file-input' };
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const file = new File([bytes], name, { type: mime || 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = inputs.find(e => (e.accept || '').includes('image')) || inputs[0];
      input.files = dt.files;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, count: input.files.length, accept: input.accept };
    },

    bodyText(n) { return norm(document.body.innerText).slice(0, n || 400); },
    bodyRaw(n) { return document.body.innerText.slice(0, n || 4000); },
    hasText(t) { return norm(document.body.innerText).includes(norm(t)); },

    busy() {
      const words = ['生成中', '正在生成', '正在生成图片', '正在生成视频', '停止生成', '停止回答',
        '正在思考', '上传中', '正在上传', '排队中', '生成图片中'];
      const txt = norm(document.body.innerText);
      const out = words.filter(w => txt.includes(w));
      // 更稳的信号：页面上出现「停止生成」按钮
      const stop = [...document.querySelectorAll('[aria-label],button')]
        .some(e => vis(e) && /停止/.test(e.getAttribute('aria-label') || e.innerText || ''));
      if (stop) out.push('停止按钮');
      return out;
    },

    // 探测生成结果（按自然尺寸判断，避免缩放后的卡片被漏掉）
    probe() {
      const comp = this.composer();
      const compBottom = comp ? comp.y : innerHeight;
      const images = [];
      const covers = [];
      // 只认「豆包发来的消息」里的图：这样既排除输入区缩略图，也排除我们自己发出去的原图
      const recvCount = document.querySelectorAll('[data-testid="receive_message"]').length;
      document.querySelectorAll('img').forEach((e, i) => {
        const nw = e.naturalWidth || 0, nh = e.naturalHeight || 0;
        if (nw < 400 || nh < 400) return;
        const r = e.getBoundingClientRect();
        if (r.width < 40) return;
        if (!vis(e)) return;
        const src = e.currentSrc || e.src || '';
        if (/^data:image\/svg/i.test(src)) return; // 占位 SVG 不算
        if (recvCount > 0) {
          if (!e.closest('[data-testid="receive_message"]')) return;
        } else if (r.y < compBottom - 80 && r.y + r.height > compBottom - 80) {
          return; // 老页面没有收发标记时，退回按位置过滤输入区
        }
        // 视频结果的封面图（class 带 cover-）：chat 里成片就是这样呈现的，不是 <video>
        const cls = typeof e.className === 'string' ? e.className : '';
        const item = { i, src, nw, nh, w: Math.round(r.width), h: Math.round(r.height), ...rectInfo(e) };
        if (/cover-/i.test(cls)) { covers.push(item); return; }
        images.push(item);
      });
      const videos = [];
      document.querySelectorAll('video').forEach((e, i) => {
        if (!vis(e)) return;
        const vw = e.videoWidth || 0;
        videos.push({ i, src: e.currentSrc || e.src || '', dur: e.duration || 0, vw, w: Math.round(e.getBoundingClientRect().width), ready: e.readyState, ...rectInfo(e) });
      });
      // 下载入口只在结果卡片里找，别被顶部「下载豆包客户端」条幅骗走
      const dl = this.downloadInMessage();
      return { images, covers, videos, download: dl, busy: this.busy(), compBottom, editorLen: this.editorText().length };
    },

    /**
     * 只在「豆包发来的消息卡片」里找下载入口，并且必须通过客户端条幅过滤。
     * 全页搜「下载」会命中顶部的「下载豆包客户端」条幅——点下去会下一个 7MB 的 exe。
     * v9：找不到就返回空数组（让上层改走直连抓取），绝不退回全页乱点。
     */
    downloadInMessage() {
      const out = [];
      const seen = new Set();
      // 这些词说明是「下载豆包客户端 / App / 安装包」，不是内容下载
      const bad = /豆包|客户端|电脑版|桌面版|安装|下载安装|app|windows|mac|安卓|ios|手机|exe|电脑/i;
      // 顶部/侧栏区域（条幅常驻在这里），不在这些范围内点
      const headerLimit = Math.max(110, innerHeight * 0.12);
      const ok = (e) => {
        if (!e || seen.has(e)) return false;
        if (!vis(e)) return false;
        const r = e.getBoundingClientRect();
        if (r.width < 8 || r.height < 8) return false;
        if (r.width > 420 || r.height > 160) return false;      // 大块容器不要
        if (r.y + r.height / 2 < headerLimit) return false;      // 顶部条幅区
        if (r.x < 310) return false;                            // 左侧栏
        const t = norm(ownText(e) + ' ' + (e.getAttribute('aria-label') || '') + ' ' + (e.getAttribute('title') || ''));
        if (bad.test(t)) return false;
        return true;
      };
      const push = (e) => {
        if (!ok(e)) return;
        seen.add(e);
        out.push({
          ...rectInfo(e), a: area(e),
          aria: norm(e.getAttribute('aria-label') || e.getAttribute('title') || ''),
          cls: String(e.className || '').slice(0, 50)
        });
      };
      const scan = (root) => {
        if (!root) return;
        root.querySelectorAll('button,[role=button],a,div,span,i,svg').forEach(e => {
          const own = ownText(e);
          const aria = norm(e.getAttribute('aria-label') || e.getAttribute('title') || '');
          if (!/下载|保存|download/i.test(own + ' ' + aria)) return;
          // 自身或任一祖先带客户端文案，一律排除
          let p = e, guard = 0;
          while (p && guard++ < 6) {
            const own2 = norm(ownText(p) + ' ' + (p.getAttribute && p.getAttribute('aria-label') || ''));
            if (bad.test(own2)) return;
            p = p.parentElement;
          }
          push(e);
        });
      };
      const msgs = [...document.querySelectorAll('[data-testid="receive_message"]')];
      if (msgs.length) {
        scan(msgs[msgs.length - 1]);       // 优先最后一条消息（最新结果）
        if (!out.length) msgs.forEach(scan);
      }
      // 播放器工具栏里的下载（点开成片后出现）：限制在页面下半部
      if (!out.length) {
        document.querySelectorAll('video').forEach(v => {
          const box = v.closest('div');
          if (box) scan(box.parentElement || box);
        });
      }
      out.sort((a, b) => a.a - b.a);
      return out.slice(0, 6);
    },

    /** 最新一个视频封面卡片的坐标（点它才会加载真实 mp4） */
    videoCover() {
      const p = this.probe();
      return (p.covers || []).slice(-1)[0] || null;
    },

    /**
     * 把最新的视频封面滚进视口再返回它的坐标。
     * 成片卡片是懒渲染的：不滚进视口里，坐标要么在屏幕外、要么根本没渲染，
     * 点下去自然什么都不会发生（以前就卡在「点开视频卡片后播放器还没加载出来」）。
     */
    focusCover() {
      const pick = () => [...document.querySelectorAll('img')]
        .filter(e => /cover-/i.test(String(e.className || '')) && e.closest('[data-testid="receive_message"]'))
        .slice(-1)[0] || null;
      let el = pick();
      if (!el) { this.scrollBottom(true); el = pick(); }
      if (!el) return null;
      try { el.scrollIntoView({ block: 'center', inline: 'center' }); } catch (e) {}
      const r = el.getBoundingClientRect();
      return {
        ...rectInfo(el), w: Math.round(r.width), h: Math.round(r.height),
        src: el.currentSrc || el.src || '',
        inView: r.top >= 0 && r.bottom <= innerHeight && r.width > 40
      };
    },

    // 播放器里的视频（点开封面后右侧出现）
    playerVideo() {
      const out = [];
      document.querySelectorAll('video').forEach(e => {
        const vw = e.videoWidth || 0;
        const w = Math.round(e.getBoundingClientRect().width);
        if (vw > 0 && w >= 180) out.push({ src: e.currentSrc || e.src || '', dur: e.duration || 0, vw, w });
      });
      return out;
    },

    lastImages() {
      const p = this.probe();
      return p.images.slice(-3);
    },

    // 结果图是懒加载的：不在视口里就一直是占位 SVG。只滚它，不滚整页
    pendingResults() {
      const out = [];
      document.querySelectorAll('img').forEach(e => {
        const src = e.currentSrc || e.src || '';
        if (!/^data:image\/svg/i.test(src)) return;
        const r = e.getBoundingClientRect();
        if (r.width < 120 || r.height < 120) return;
        out.push({ y: Math.round(r.y), w: Math.round(r.width) });
      });
      return out;
    },

    revealPending() {
      const els = [...document.querySelectorAll('img')].filter(e => {
        const src = e.currentSrc || e.src || '';
        if (!/^data:image\/svg/i.test(src)) return false;
        const r = e.getBoundingClientRect();
        return r.width >= 120 && r.height >= 120;
      });
      if (!els.length) return 0;
      // 只把最后一个（最新结果）滚进视口，触发真实加载
      const el = els[els.length - 1];
      try { el.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (e) { el.scrollIntoView(); }
      return els.length;
    },

    textLen() { return norm(document.body.innerText).length; },

    // 视频面板上的档位芯片，例如「自动 · 10s」「9:16」「1080p」
    videoChips() {
      const out = [];
      const seen = new Set();
      [...document.querySelectorAll('div,span,button')].forEach(e => {
        const t = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').replace(/\s+/g, ' ').trim();
        if (!t || t.length > 26) return;
        const hit = /^自动/.test(t) || /\d+\s*s$/i.test(t) || /^(9:16|16:9|1:1|3:4|4:3)$/.test(t) || /^\d{3,4}p$/i.test(t);
        if (!hit) return;
        const r = e.getBoundingClientRect();
        if (r.width < 20 || r.height < 10) return;
        const key = t + '@' + Math.round(r.x);
        if (seen.has(key)) return;
        seen.add(key);
        out.push({ t, ...rectInfo(e) });
      });
      return out;
    },

    // 豆包会先出分镜再问「确认后我再开始生成视频」，这里识别这种追问
    lastReply() { return norm(document.body.innerText).slice(-900); },

    /**
     * 豆包最后一条回复的**原文**（保留换行）。
     * 「AI 代写提示词」要把这段文本原样拿回来再发给它生成视频，
     * 压成一行会毁掉分镜结构，所以这里不能走 norm。
     */
    lastAiText() {
      const els = [...document.querySelectorAll('[data-testid="receive_message"]')];
      const el = els[els.length - 1];
      if (!el) return '';
      const JUNK = /^(复制|重新生成|点赞|点踩|分享|引用|编辑|朗读|收起|展开|更多)$/;
      const pick = (root) => {
        const blocks = [...root.querySelectorAll('[data-testid="message_text_content"]')];
        const arr = blocks.length ? blocks : [root];
        const parts = [];
        arr.forEach(b => {
          let s = String(b.innerText || '').replace(/\r/g, '');
          s = s.split('\n').filter(line => !JUNK.test(line.trim())).join('\n').trim();
          if (s) parts.push(s);
        });
        return parts.join('\n\n').trim();
      };
      let txt = pick(el);
      // 正文块还没渲染出来（流式输出中）就退回整条消息，但会带按钮文字，交给上层清洗
      if (!txt) txt = String(el.innerText || '').replace(/\r/g, '').trim();
      return txt.slice(0, 8000);
    },

    // 对话里的消息块（用户/助手都算），按 DOM 顺序排列
    msgList() {
      const els = [...document.querySelectorAll('[data-testid="message_text_content"]')];
      const out = [];
      els.forEach((e, i) => {
        const t = norm(e.innerText || '').replace(/\s+/g, ' ').trim();
        if (t) out.push({ i, t });
      });
      return out;
    },

    // 最后一条真实消息（避开整页 innerText 会把输入框草稿也算进去的问题）
    lastMsg() {
      const l = this.msgList();
      return l.length ? l[l.length - 1] : { i: -1, t: this.lastReply().replace(/\s+/g, ' ').trim() };
    },

    // 记录「我们自己代答过的话」，避免把自己的回复当成豆包在追问，导致无限自动应答
    said: [],
    markSaid(text) {
      const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (!t) return this.said.length;
      if (!this.said.includes(t)) this.said.push(t);
      if (this.said.length > 12) this.said.shift();
      return this.said.length;
    },

    // 豆包已明确「接单」：「我将为你生成…，预计等待 10 分钟，生成好后我会发给你」
    // 这种状态下页面没有「生成中」标志，但确实在排队出片，不能当成卡住
    promised() {
      const t = (this.lastMsg() || {}).t || '';
      if (!t) return false;
      if ((this.said || []).some(s => s && (t === s || t.startsWith(s.slice(0, 14))))) return false;
      return /将为你生成|为你生成一条|预计等待|生成好后|正在生成|马上为你生成|正在排队|排队中|正在制作/.test(t);
    },

    // 已经答过的追问：同一句话 3 分钟内不再重复答（我们的回复可能因为页面忙而没发出去）
    answered: { t: '', at: 0 },
    markAnswered(q) {
      this.answered = { t: String(q || '').replace(/\s+/g, ' ').trim().slice(0, 80), at: Date.now() };
    },

    // 豆包已经说了「生成好了」：卡片就在这条消息下面，可能还没进视口而没渲染
    hasDoneClaim() {
      const t = (this.lastMsg() || {}).t || '';
      return /生成好了|已生成|已经生成|成片已|做好了/.test(t);
    },

    /** 把最后一条豆包消息滚进视口（只在它不在视口里时滚，不打扰用户翻看） */
    revealLastMsg() {
      const els = [...document.querySelectorAll('[data-testid="receive_message"]')];
      const el = els[els.length - 1];
      if (!el) return 0;
      const r = el.getBoundingClientRect();
      if (r.top >= 0 && r.bottom <= innerHeight - 4) return 0;
      try { el.scrollIntoView({ block: 'end', behavior: 'instant' }); } catch (e) { try { el.scrollIntoView(); } catch (e2) {} }
      return 1;
    },

    // 最后一条消息是不是我们自己发的（豆包还没回）
    lastIsMine() {
      const t = (this.lastMsg() || {}).t || '';
      if (!t) return false;
      return (this.said || []).some(s => s && t.startsWith(s.slice(0, 14)));
    },

    // 今日免费额度用完：豆包会给「今日视频生成免费额度已用完，开通订阅」这类提示
    // v18：这个提示是**对话里的系统提示块**（下面挂「开通豆包订阅」按钮），
    // 既不是 message_text_content，也不一定是最后一条消息 —— 只看 lastMsg 会漏
    // （11-28 真机：13 号页面明晃晃挂着横幅，侧栏却显示「在线」）。
    quotaBanner() {
      const pats = /额度已用完|免费额度已用完|次数已用完|今日.{0,10}额度.{0,8}(用完|不足)|已达.{0,6}上限|开通订阅畅享/;
      // 侧栏 / 历史会话列表里的同名文字不算（那只是别人聊过的话题标题）
      const inSidebar = el => {
        let cur = el, i = 0;
        while (cur && i++ < 4) {
          const tag = String(cur.tagName || '').toUpperCase();
          if (tag === 'NAV' || tag === 'ASIDE') return true;
          const sig = String(cur.id || '') + ' ' + String(cur.className || '') + ' ' + String(cur.getAttribute && cur.getAttribute('data-testid') || '');
          if (/sidebar|side-bar|side_panel|history|session-?list|chat-?list|conversation-?list|conversationList/i.test(sig)) return true;
          cur = cur.parentElement;
        }
        return false;
      };
      // 视图被摘到后台时可能没有布局（宽高 0），此时 getBoundingClientRect 全是 0 ——
      // 完全按坐标判会「永远看不到横幅」。所以按两种情况分别判：
      //   有布局：可见 + 在视口里 + 在输入框左边界的右侧（最严，避免旧提示/侧栏误判）
      //   没布局：只看元素真的渲染出了文字（innerText 非空）+ 不在侧栏容器里
      let laidOut = false, leftLimit = 0;
      try {
        laidOut = Number(innerWidth) > 200 && Number(innerHeight) > 200;
        const c = this.composer();   // 返回坐标摘要 {x,y,w,h}，x 是中心点
        if (c && c.w) leftLimit = (c.x - c.w / 2) - 60;
        if (!leftLimit) laidOut = false;
      } catch (e) { laidOut = false; }
      const hits = [];
      const take = (el, txt) => {
        if (!el) return;
        const t = norm(txt);
        if (!t || t.length > 80) return;
        if (inSidebar(el)) return;
        let r = null;
        try { r = el.getBoundingClientRect(); } catch (e) { r = null; }
        const boxed = !!(r && r.width > 2 && r.height > 2);
        if (laidOut && boxed) {
          if (r.bottom < 0 || r.top > innerHeight) return;        // 在视口外 = 翻过去的旧提示
          if (leftLimit && r.left < leftLimit) return;
        } else if (laidOut && !boxed) {
          return;                                                  // 有布局但这块没渲染出来
        } else {
          // 没布局的后台视图：要求文字真的渲染了（display:none 的 innerText 是空）
          try {
            const st = getComputedStyle(el);
            if (st.display === 'none' || st.visibility === 'hidden') return;
          } catch (e) {}
          if (!String(el.innerText || '').trim()) return;
        }
        if (!hits.includes(t)) hits.push(t);
      };
      try {
        if (document.createTreeWalker && typeof NodeFilter !== 'undefined') {
          const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          let n;
          while ((n = w.nextNode())) {
            const raw = String(n.nodeValue || '');
            if (!raw || raw.length > 80 || !pats.test(norm(raw))) continue;
            take(n.parentElement, raw);
          }
        } else if (document.querySelectorAll) {
          // 假 DOM / 老环境没有 TreeWalker：退回按元素扫
          const els = [...document.querySelectorAll('div,span,p,section')];
          els.forEach(e => {
            const t = String((e && e.innerText) || '');
            if (!t || t.length > 80 || !pats.test(norm(t))) return;
            take(e, t);
          });
        }
      } catch (e) {}
      return { hit: hits.length > 0, sample: (hits[0] || '').slice(0, 60), laidOut };
    },

    quotaExhausted() {
      const t = (this.lastMsg() || {}).t || '';
      if (t && /额度已用完|免费额度已用完|次数已用完|今日.{0,10}额度.{0,8}(用完|不足)|已达.{0,6}上限|开通订阅畅享/.test(t)) return true;
      // v18：横幅可能是系统提示块而不是「最后一条消息」，再整页看一眼
      try { if (this.quotaBanner().hit) return true; } catch (e) {}
      return false;
    },
    quotaMeter() {
      const ctx = /额度|次数|剩余|还能|还可|可用/;
      const out = { found: false, remaining: null, limit: null, sample: '', laidOut: false };
      let laidOut = false, leftLimit = 0;
      try {
        laidOut = Number(innerWidth) > 200 && Number(innerHeight) > 200;
        const c = this.composer();
        if (c && c.w) leftLimit = (c.x - c.w / 2) - 60;
        if (!leftLimit) laidOut = false;
      } catch (e) { laidOut = false; }
      out.laidOut = laidOut;

      const inMsg = el => {
        let cur = el, i = 0;
        while (cur && i++ < 5) {
          const tid = String((cur.getAttribute && cur.getAttribute('data-testid')) || '');
          if (tid === 'send_message') return true;
          cur = cur.parentElement;
        }
        return false;
      };

      const parseNum = raw => {
        const t = norm(raw);
        if (!t || t.length > 100) return null;
        let m = /(\d{1,3})\s*\/\s*(\d{1,3})\s*(?:次|条)/.exec(t);
        if (m) return { remaining: Number(m[1]), limit: Number(m[2]) };
        m = /剩余[^0-9]{0,8}(\d{1,3})\s*(?:次|条|个|张)/.exec(t);
        if (m) return { remaining: Number(m[1]), limit: null };
        m = /(?:还[能可]|可再|今日还可|还可)[^0-9]{0,8}(\d{1,3})\s*(?:次|条|个|张)/.exec(t);
        if (m) return { remaining: Number(m[1]), limit: null };
        m = /(?:额度|次数)[^0-9]{0,10}(\d{1,3})\s*(?:次|条|个|张)/.exec(t);
        if (m) return { remaining: Number(m[1]), limit: null };
        return null;
      };

      const take = (el, raw) => {
        if (!el || out.found) return;
        const t = norm(raw);
        if (!t || !ctx.test(t)) return;
        if (sideLike(el) || inMsg(el)) return;   // 侧栏标题 / 对话正文（可能是我们自己写的字）都不算
        let r = null;
        try { r = el.getBoundingClientRect(); } catch (e) { r = null; }
        const boxed = !!(r && r.width > 2 && r.height > 2);
        if (laidOut && boxed) {
          if (r.bottom < 0 || r.top > innerHeight) return;
          if (leftLimit && r.left < leftLimit) return;
        } else if (laidOut && !boxed) {
          return;
        } else {
          try {
            const st = getComputedStyle(el);
            if (st.display === 'none' || st.visibility === 'hidden') return;
          } catch (e) {}
          if (!String(el.innerText || '').trim()) return;
        }
        const got = parseNum(t);
        if (!got) return;
        if (!Number.isFinite(got.remaining) || got.remaining < 0 || got.remaining > 999) return;
        out.found = true;
        out.remaining = got.remaining;
        out.limit = Number.isFinite(got.limit) && got.limit > 0 ? got.limit : null;
        out.sample = t.slice(0, 60);
      };

      try {
        if (document.createTreeWalker && typeof NodeFilter !== 'undefined') {
          const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          let n;
          while ((n = w.nextNode()) && !out.found) {
            const raw = String(n.nodeValue || '');
            if (!raw || raw.length > 100) continue;
            take(n.parentElement, raw);
          }
        } else if (document.querySelectorAll) {
          [...document.querySelectorAll('div,span,p,section')].forEach(e => {
            if (out.found) return;
            take(e, String((e && e.innerText) || ''));
          });
        }
      } catch (e) {}
      if (!out.found) { out.remaining = null; out.limit = null; out.sample = ''; }
      return out;
    },

    /**
     * 首次登录 / 风控会弹图像验证（滑块、点选图块）。遮罩一挡，输入框点不进去、
     * 发送也发不出去，表现就是「已提交但页面毫无反应」。
     * 这里只认「弹层形态」的验证，避免把登录页的「获取验证码」误判。
     */
    verifyBlock() {
      const pats = /图像验证|图片验证|安全验证|人机验证|请完成验证|完成验证|拖动滑块|滑动验证|点击(符合|图中)|按顺序点击|请依次点击|验证码/;
      const overlayOf = e => {
        let cur = e;
        for (let i = 0; i < 6 && cur; i++) {
          if (cur.getAttribute && (cur.getAttribute('role') === 'dialog' || cur.getAttribute('aria-modal') === 'true')) return true;
          const cs = getComputedStyle(cur);
          if ((cs.position === 'fixed' || cs.position === 'absolute') && Number(cs.zIndex || 0) > 50) return true;
          if (/modal|dialog|mask|popup|overlay|verify|captcha/i.test(String(cur.className || ''))) return true;
          cur = cur.parentElement;
        }
        return false;
      };

      const hits = [];
      // 1) 明确的验证容器（iframe / class / id 命中）
      document.querySelectorAll(
        'iframe[src*="captcha"], iframe[src*="verify"], [class*="captcha"], [id*="captcha"], [class*="slide-verify"], [class*="slideVerify"], [class*="verify-box"], [class*="verifyBox"]'
      ).forEach(e => {
        if (!vis(e) || area(e) < 4000) return;
        hits.push(e);
      });

      // 2) 带验证文案的弹层
      if (!hits.length) {
        const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = w.nextNode())) {
          const t = norm(n.nodeValue);
          if (!t || t.length > 30 || !pats.test(t)) continue;
          let box = n.parentElement;
          for (let i = 0; i < 5 && box; i++) {
            const r = box.getBoundingClientRect();
            if (r.width > 240 && r.height > 100 && vis(box) && overlayOf(box)) { hits.push(box); break; }
            box = box.parentElement;
          }
          if (hits.length) break;
        }
      }

      const on = hits.length > 0;
      return {
        on,
        n: hits.length,
        sample: on ? norm(hits[0].innerText || hits[0].className || '').slice(0, 50) : ''
      };
    },

    // 版权/授权确认卡上的「确认生成」按钮：这种追问必须点按钮，只回文字豆包不认。
    // 只认最后一条豆包消息里的按钮，避免误点页面其他地方的「确认」。
    confirmButton() {
      // 「视频生成参数确认」卡（模型/时长/比例/创作方向）：优先走这张卡的确认按钮
      const vc = this.videoConfirmCard();
      if (vc) return vc;
      const cards = [...document.querySelectorAll('[data-testid=receive_message]')];
      if (!cards.length) return null;
      const card = cards[cards.length - 1];
      const t = norm(card.innerText || '');
      if (!/(确认生成|确认后.{0,8}(开始)?生成|请确认|确认以下参数|授权|是否.{0,12}(生成|使用))/.test(t)) return null;
      const RE = /^(确认生成|同意并生成|同意并继续|确认，生成|开始生成|同意|确认|我已阅读并同意)$/;
      const btns = [...card.querySelectorAll('button, [role=button], span[class*=button], div[class*=button], a')];
      for (const b of btns) {
        const label = norm(b.innerText || (b.getAttribute && (b.getAttribute('aria-label') || b.getAttribute('title'))) || '');
        if (!label || label.length > 12 || !RE.test(label)) continue;
        const r = b.getBoundingClientRect();
        if (r.width < 30 || r.height < 16) continue;
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }
      return null;
    },

    needsConfirm() {
      const m = this.lastMsg();
      const t = m.t || '';
      if (!t) return false;
      // 豆包已明确说「当前界面不能生成视频」时，再自动回「确认直接生成」只会没完没了
      // 地把页面文字顶新、让 idleAbort 永远不触发。这时候必须停下来换路子。
      if (this.videoRefusal()) return false;
      if (this.answered && this.answered.t && t.slice(0, 80) === this.answered.t
        && Date.now() - this.answered.at < 180000) return false;
      // 最后一条如果是我们自己刚说的，那不算豆包在追问
      if ((this.said || []).some(s => s && (t === s || t.startsWith(s.slice(0, 14))))) return false;
      if (/不用确认|不要再.{0,4}确认|无需确认/.test(t)) return false;
      const pats = [
        /确认后.{0,6}(再)?(开始)?生成/,
        /(要|需要)我(现在|就)?(开始)?生成/,
        /是否(要|需要|现在).{0,14}(生成|改用|切换|更换)/,
        /是否(改用|切换|更换)/,
        /(改用|切换为|换成).{0,16}模型/,
        /请(先)?确认/,
        /确认(一下|后).{0,12}(开始|生成)/
      ];
      return pats.some(p => p.test(t));
    },

    /**
     * 豆包遇到「seedance_2.5 不可用」时会列一排可执行模型，让用户回数字：
     *   「当前无法使用 seedance_2.5，请选择一个可执行模型继续：
     *     1. seedance_2.0_mini：支持 4-15 秒…
     *     2. seedance_2.0_fast：支持 4-15 秒…
     *     请直接回复 1 或 2」
     * 以前没人回，流程就干等到超时（用户还得手动打「1」）。
     */
    modelPrompt() {
      const m = this.lastMsg();
      const raw = norm(m && m.t || '');
      if (!raw) return { on: false, options: [] };
      if (!/无法使用|不可用|暂不支持|不支持.{0,10}模型|可执行模型|选择.{0,6}模型|换.{0,4}模型/i.test(raw)) {
        return { on: false, options: [] };
      }
      const options = [];
      const re = /(?:^|[\n\s])\s*([1-9])\s*[.、)．:：]\s*([A-Za-z][\w.\-]{2,40})/g;
      let mm;
      while ((mm = re.exec(raw))) {
        const n = Number(mm[1]);
        const id = mm[2].replace(/\s+/g, '');
        if (options.some(o => o.n === n)) continue;
        // 抓同一行里「支持 4-15 秒」这类时长信息
        const line = raw.slice(mm.index, mm.index + 120);
        const dm = line.match(/(\d+)\s*[-~到]\s*(\d+)\s*秒/);
        options.push({ n, id, maxSec: dm ? Number(dm[2]) : 0 });
      }
      return { on: options.length > 0, options, raw: raw.slice(0, 240) };
    },

    // 只滚动「已经接近底部」的容器，避免打断用户手动翻看
    scrollBottom(force) {
      const sc = [...document.querySelectorAll('*')].filter(e => e.scrollHeight > e.clientHeight + 200 && vis(e));
      let moved = 0;
      sc.forEach(e => {
        const nearBottom = e.scrollHeight - e.scrollTop - e.clientHeight < 160;
        if (force || nearBottom) { e.scrollTop = e.scrollHeight; moved++; }
      });
      if (force) window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' });
      return moved;
    },

    imgB64(src) {
      const img = [...document.querySelectorAll('img')].find(e => (e.currentSrc || e.src) === src);
      if (!img || !img.naturalWidth) return null;
      try {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        c.getContext('2d').drawImage(img, 0, 0);
        return c.toDataURL('image/png').split(',')[1];
      } catch (e) { return null; }
    },

    needsLogin() {
      const txt = norm(document.body.innerText);
      if (txt.includes('使用豆包或飞书账号登录')) return true;
      const loginBtn = [...document.querySelectorAll('button,[role=button]')].some(e => vis(e) && norm(e.innerText) === '登录');
      const qr = [...document.querySelectorAll('canvas,img')].some(e => vis(e) && (e.getAttribute('aria-label') || '').includes('二维码'));
      return loginBtn || qr;
    },

    /**
     * 最后一条「豆包回复」的正文字数（去空白）。
     * 流式输出时它会一直变大，稳定不动了才说明这一轮说完了。
     * 11-28 真机：参数确认卡的文字在回复**开头**就出现，videoParamCardShown()
     * 立刻返回 card，流水线随即把确认语顶上去 —— 豆包还在吐字，发送被直接丢弃。
     */
    aiLen() {
      const els = [...document.querySelectorAll('[data-testid="receive_message"]')];
      const el = els[els.length - 1];
      if (!el) return 0;
      return String(el.innerText || '').replace(/\s+/g, '').length;
    },

    /**
     * 豆包以「可能涉及版权限制」拒单（v21）。
     * 真机 11-28 17:39：「生成的视频可能涉及版权限制，请更换输入内容后重试」。
     * 用户明确：这些产品的版权是他自己的（不会去生成别人已注册的产物），
     * 所以认出来交给上层回一句「我有此产品的版权，你生成就行了」再继续。
     * @returns {{hit:boolean, sample:string}}
     */
    copyrightBlock() {
      // 11-30 15:30 真机：豆包回「生成内容中疑似包含侵权 / 违规内容，无法返回该内容，
      // 换个主题再试试，生成额度未扣除。」——旧正则只认「版权限制」，这句认不出来，
      // 结果视频卡片空着、任务干等到超时。审核拒单和版权拒单走同一条「我有版权」应答。
      const pats = /版权限制|涉及版权|版权风险|可能存在版权|请更换输入内容后重试|侵权|违规内容|无法返回该内容|内容不合规|疑似包含/;
      const last = (this.lastMsg() || {}).t || '';
      if (last && pats.test(last)) return { hit: true, sample: last.slice(0, 80) };
      // 拒单提示有时是系统块而不是最后一条消息：再看一眼整页可见文字
      try {
        const b = norm(document.body && document.body.innerText || '');
        const m = b.match(/[^\n]{0,40}(版权限制|涉及版权|版权风险|请更换输入内容后重试)[^\n]{0,40}/);
        if (m) return { hit: true, sample: m[0].slice(0, 80) };
      } catch (e) {}
      return { hit: false, sample: '' };
    },

    /**
     * 图生图「跑偏」：豆包不出图，改给你一段提示词 / 让你去即梦自己生成（v23）。
     * 11-30 真机三种原句：
     *   ①「要不要我直接把这套提示词给你，你丢到即梦里上传原图直接生成？」
     *   ②「这是适配即梦的完整图生图指令，直接复制到即梦上传原图、粘贴提示词即可生成」
     *   ③「当前对话环境无法直接返回编辑后的图片文件」
     * 这不是失败，是它把「出图请求」当成了「写方案」。上层补一句短指令就能把它拉回出图。
     * @returns {null|{sample:string}}
     */
    imageDetour() {
      const last = norm((this.lastMsg() || {}).t || '');
      if (!last) return null;
      const pats = /丢到即梦|放到即梦|复制到即梦|即梦(里|中)?(上传|生成)|适配即梦|(给你|提供)一?(套|版)?.{0,6}提示词.{0,10}(你|可以)?(丢|复制|上传)|要不要我(直接)?把.{0,8}提示词给你|无法直接返回.{0,10}(图片|文件)|直接复制.{0,12}即梦/;
      if (pats.test(last)) return { sample: last.slice(-120) };
      return null;
    },

    /**
     * 对话区里所有可见的大图（v22）。
     * 豆包把上传的图渲染在文字气泡**外面**（甚至贴着消息区右边缘），
     * 只查 [data-testid=send_message] 内部永远查不到 —— 11-30 09:45 四个图片任务全被误判成
     * 「图没发出去」，实际豆包都收到并开始处理了。这里数整个对话区的大图，
     * 上层用「提交前后数量差」证明图发出去了，完全不依赖气泡结构。
     * @returns {{count:number, list:Array<{w:number,h:number,x:number,y:number}>, laidOut:boolean}}
     */
    chatImages() {
      const c = editors();
      const cRect = c.length ? c[0].getBoundingClientRect() : null;
      const composerTop = cRect && cRect.top > 0 ? cRect.top : innerHeight - 120;
      const out = [];
      const seen = [];
      const near = (r) => seen.some(s => Math.abs(s.x - r.left) < 6 && Math.abs(s.y - r.top) < 6
        && Math.abs(s.w - r.width) < 6 && Math.abs(s.h - r.height) < 6);
      const push = (r) => {
        if (!r || r.width < 40 || r.height < 40) return;      // 头像/表情/图标都不够大
        if (r.width > innerWidth * 0.92) return;              // 整屏背景图不算
        if (r.bottom < -200 || r.top > composerTop + 40) return; // 输入区里的缩略图不算
        if (r.right < 340 && r.width < 220) return;           // 左侧栏里的图不算
        if (near(r)) return;
        seen.push({ x: r.left, y: r.top, w: r.width, h: r.height });
        out.push({ w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.left), y: Math.round(r.top) });
      };
      try {
        document.querySelectorAll('img').forEach(e => {
          const s = String(e.currentSrc || e.src || '');
          if (!/^(blob:|data:image\/|https?:)/.test(s)) return;
          push(e.getBoundingClientRect());
        });
        // 豆包的缩略图常用 background-image 的 div，不是 <img>
        document.querySelectorAll('div,span,a,figure').forEach(e => {
          let bi = '';
          try { bi = getComputedStyle(e).backgroundImage || ''; } catch (err) { return; }
          if (!/url\(/.test(bi)) return;
          push(e.getBoundingClientRect());
        });
      } catch (e) {}
      return { count: out.length, list: out.slice(0, 40), laidOut: !!(cRect && cRect.top > 0) };
    },

    /**
     * 我发出去的那条消息里到底带没带图（v19 起，v22 重写）。
     * v22 修两处：① 以前取「最后一条消息」，提交后豆包的回复也在这套结构里 → 拿到的
     * 永远是 AI 的回复；现在用 needle（我们指令里的特征文字）从后往前定位「我那条」。
     * ② 图可能渲染在气泡外面 → 消息本体查不到就再查它的整行（父容器），仍查不到才判没有；
     * 同时把对话区大图数 chatN 一起返回，让上层用「前后差量」兜底。
     * @param {string} needle 我这条消息里的特征文字（指令开头十几个字就够）
     * @returns {null|{has:boolean,n:number,text:string,where:string,chatN:number,matched:boolean}}
     */
    lastMineHasImage(needle) {
      const all = [...document.querySelectorAll('[data-testid="send_message"]')];
      if (!all.length) return null;
      const nd = norm(String(needle || '')).slice(0, 24);
      let mine = null;
      if (nd) {
        // 从后往前找「包含我们指令片段」的那条：AI 的回复不会包含我们写的长指令
        for (let i = all.length - 1; i >= 0; i--) {
          if (norm(String(all[i].innerText || '')).includes(nd)) { mine = all[i]; break; }
        }
      }
      const last = mine || all[all.length - 1];
      const bigs = (root) => {
        const out = [];
        if (!root || !root.querySelectorAll) return out;
        try {
          root.querySelectorAll('img').forEach(e => {
            const s = String(e.currentSrc || e.src || '');
            if (!/^(blob:|data:image\/|https?:)/.test(s)) return;
            const r = e.getBoundingClientRect();
            if (r.width >= 24 && r.height >= 24) out.push(r);
          });
          root.querySelectorAll('div,span,a,figure').forEach(e => {
            let bi = '';
            try { bi = getComputedStyle(e).backgroundImage || ''; } catch (err) { return; }
            if (!/url\(/.test(bi)) return;
            const r = e.getBoundingClientRect();
            if (r.width >= 24 && r.height >= 24) out.push(r);
          });
        } catch (e) {}
        return out;
      };
      let where = 'self';
      let imgs = bigs(last);
      if (!imgs.length && last.parentElement) {
        where = 'row';
        imgs = bigs(last.parentElement);
      }
      if (!imgs.length) where = 'none';
      const chat = this.chatImages ? this.chatImages() : { count: 0 };
      return {
        has: imgs.length > 0,
        n: imgs.length,
        text: norm(String(last.innerText || '')).slice(0, 40),
        where,
        chatN: Number(chat.count || 0),
        matched: !!mine
      };
    },

    /**
     * 我们自己发出去的那条消息是不是「发送失败」。
     * 真机现象（11-28 16:51 / 16:53 摆件任务）：确认语发出去后豆包一句都不回，
     * 页面上那条消息旁边挂一个红色感叹号 —— 消息根本没到服务端，但编辑器已经被清空，
     * 旧逻辑据此判「已提交（cleared）」，然后干等到 45s 才报「一直没有回应」，
     * 20 分钟超时后整单失败。
     * 只认「我自己最后一条消息」附近的失败标记，不扫整页正文（避免把豆包说的「重试」算进来）。
     * @returns {null|{why:string,x?:number,y?:number,sample?:string}}
     */
    sendFailed() {
      const mine = [...document.querySelectorAll('[data-testid="send_message"]')];
      const last = mine[mine.length - 1] || null;
      if (!last) return null;
      const box = last.parentElement || last;
      // 1) 失败文案直接写在气泡里
      const own = norm(String(last.innerText || '').slice(0, 200));
      if (/发送失败|发送不成功|未发送成功|消息没发出去|发送出错/.test(own)) {
        return { why: 'text', sample: own.slice(0, 60) };
      }
      // 2) 气泡旁边挂了「重试 / 重新发送」入口（豆包的红感叹号就是它）
      const RE = /^(重试|重新发送|重新发一次|再发一次|发送失败|发送失败，点击重试)$/;
      const near = [...box.querySelectorAll('button,[role=button],[aria-label],[title],svg,i,span')].slice(0, 160);
      for (const e of near) {
        if (!vis(e)) continue;
        const label = norm((e.getAttribute && (e.getAttribute('aria-label') || e.getAttribute('title'))) || ownText(e));
        if (!label || label.length > 12 || !RE.test(label)) continue;
        return { why: 'retry', sample: label, ...rectInfo(e) };
      }
      // 3) 红色小图标（感叹号）：偏红 + 尺寸小 + 挂在我这条消息里（排除头像/配图）
      const icons = [...box.querySelectorAll('svg,i,span,div,img')].slice(0, 160);
      for (const e of icons) {
        const r = e.getBoundingClientRect();
        if (r.width < 6 || r.width > 36 || r.height < 6 || r.height > 36) continue;
        if (!vis(e)) continue;
        let cur = e, bad = false;
        for (let i = 0; i < 3 && cur; i++) {
          const cn = String((cur.className && cur.className.baseVal) || cur.className || '') + ' ' + String(cur.id || '');
          if (/avatar|thumb|image|pic|cover|emoji/i.test(cn)) { bad = true; break; }
          cur = cur.parentElement;
        }
        if (bad) continue;
        const cs = getComputedStyle(e);
        const red = [cs.color, cs.fill, cs.stroke, cs.backgroundColor].some(c => {
          const m = String(c).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
          if (!m) return false;
          const R = +m[1], G = +m[2], B = +m[3];
          return R >= 150 && G <= 110 && B <= 110;
        });
        if (red) return { why: 'icon', ...rectInfo(e) };
      }
      return null;
    }
  };

  window.__DB = DB;
})();
