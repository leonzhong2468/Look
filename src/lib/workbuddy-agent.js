// ============================================================
//  WorkBuddy 页面探针（注入到 www.workbuddy.cn/app 里执行）
//  目标：像豆包 __DB 一样提供稳定的站点级锚点，同时保留 __GEN
//  同名接口，让通用驱动的全部方法无需改动即可复用。
//
//  设计约束：选择器分层，站点改版时优先命中专属规则，全部落空
//  才退回通用规则；任何一步失败都返回 null / false，不猜坐标。
// ============================================================
(function () {
  if (window.__WB && window.__WB.v === 15) return;

  function norm(s) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  }

  function visible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) return false;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) < 0.05) return false;
    return r.bottom > 0 && r.top < innerHeight + 240;
  }

  // 严重踩坑：uploadEntry / sendBtn / newChatBtn 排序后把 cands[0].r（DOMRect）
  // 传进这里，而旧实现只会调 el.getBoundingClientRect() → 抛
  // "getBoundingClientRect is not a function"，被驱动 .catch(() => null) 吞掉，
  // 表现为「上传入口坐标 null / Script failed to execute」，上传、发送、新建
  // 三个接口同时全废。这里同时兼容 Element 与裸 DOMRect。
  function rectOf(el) {
    if (!el) return null;
    const r = (typeof el.getBoundingClientRect === 'function')
      ? el.getBoundingClientRect() : el;
    if (!r || typeof r.left !== 'number') return null;
    return {
      x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2),
      w: Math.round(r.width), h: Math.round(r.height),
      left: Math.round(r.left), top: Math.round(r.top)
    };
  }

  function textOf(el) {
    return norm(el && (el.innerText || el.textContent || el.getAttribute('aria-label') || el.title));
  }

  function bodyText() {
    return String(document.body ? document.body.innerText : '');
  }

  function tail(n) {
    return bodyText().slice(-(Number(n) || 600));
  }

  function textAfter(marker) {
    const t = bodyText();
    if (!marker) return t.slice(-4000);
    const i = t.lastIndexOf(String(marker));
    if (i < 0) return t.slice(-4000);
    return t.slice(i + String(marker).length);
  }

  // ---------- 登录态 ----------
  // WorkBuddy 的登录态不能只看 Cookie 名：腾讯系 sso 域名多，
  // 以「页面已经渲染出工作台 + 没有登录入口」为准，Cookie 为辅。
  function loggedIn() {
    const u = String(location.href || '');
    if (/\/login\b|signin|sign-in|passport|auth\//i.test(u)) return false;
    const t = bodyText().slice(0, 5000);
    if (/微信扫码登录|其他登录方式|登录即表示/.test(t)) return false;
    // 旧项目铁律：以输入框为准。点开「新建任务」后外壳文字会变，
    // 但只要有可编辑区就不是登录页，别再用固定文案把已登录页面判成未登录。
    if (composer()) return true;
    if (/新建任务/.test(t) && /资料库|发现|专家/.test(t)) return true;
    if (/今天帮你做什么|新建任务/.test(t) && /消息|搜索/.test(t)) return true;
    return false;
  }

  function needsLogin() {
    return !loggedIn();
  }

  // 底部账号条里的脱敏手机号 / 昵称，用作账号识别兜底
  function userInfo() {
    const masked = /\d{2,4}\*{2,}\d{2,6}/;
    const nodes = [...document.querySelectorAll('span,div,p,button,[title],[aria-label]')];
    for (const el of nodes) {
      if (!visible(el) || el.children.length > 2) continue;
      const t = textOf(el);
      if (!t || t.length > 40) continue;
      if (masked.test(t) && /\d/.test(t)) return { name: t, source: 'wb-account-bar' };
    }
    for (const sel of ['[class*="user-name"]', '[class*="username"]', '[class*="nickname"]', '[class*="account-name"]']) {
      for (const el of document.querySelectorAll(sel)) {
        if (!visible(el)) continue;
        const t = textOf(el);
        if (t && t.length <= 40 && !/登录|注册/.test(t)) return { name: t, source: 'wb-' + sel };
      }
    }
    return { name: '', source: 'none' };
  }

  // ---------- 输入框 ----------
  // 有些 AI 工作台把聊天区套在同源 iframe 里；主文档找不到时进 iframe 找，
  // 并返回换算到主文档坐标的绝对位置（CDP 点击只认主文档坐标）。
  function iframeEditor() {
    const frames = document.querySelectorAll('iframe');
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      let doc = null;
      try { doc = f.contentDocument; } catch (e) { continue; }
      if (!doc || !doc.body) continue;
      const fr = f.getBoundingClientRect();
      if (fr.width < 200 || fr.height < 200) continue;
      const cands = [];
      doc.querySelectorAll('textarea,[contenteditable],[role="textbox"]').forEach(function (el) {
        const r = el.getBoundingClientRect();
        if (r.width < 140 || r.height < 20) return;
        cands.push({ el: el, r: r, top: r.top });
      });
      if (!cands.length) continue;
      cands.sort(function (a, b) { return a.top - b.top; });
      const hit = cands[0];
      window.__wbIframeEditor = hit.el;
      return {
        x: Math.round(fr.left + hit.r.left + hit.r.width / 2),
        y: Math.round(fr.top + hit.r.top + hit.r.height / 2),
        w: Math.round(hit.r.width), h: Math.round(hit.r.height),
        tag: hit.el.tagName, placeholder: '', iframe: true
      };
    }
    return null;
  }

  function composer() {
    const cands = [];
    document.querySelectorAll('textarea, [contenteditable], [role="textbox"], input[type="text"]').forEach(function (el) {
      if (!visible(el)) return;
      const r = el.getBoundingClientRect();
      if (r.width < 140 || r.height < 20) return;
      const ce = String(el.getAttribute('contenteditable') || '');
      if (ce === 'false' || ce === 'inherit') return;
      if (el.readOnly) return;
      const ph = String(el.getAttribute('placeholder') || '');
      let score = r.top + r.width * 0.02;
      if (/发送|输入|消息|问题|问|prompt|ask/i.test(ph)) score -= 4000;
      if (r.top > innerHeight * 0.45) score -= 1500;
      if (el.tagName === 'TEXTAREA') score -= 300;
      cands.push({ el: el, r: r, score: score });
    });
    if (!cands.length) {
      window.__wbIframeEditor = null;
      return iframeEditor();
    }
    cands.sort(function (a, b) { return a.score - b.score; });
    const hit = cands[0];
    window.__wbIframeEditor = null;
    const p = rectOf(hit.el);
    p.tag = hit.el.tagName;
    p.placeholder = String(hit.el.getAttribute('placeholder') || '');
    return p;
  }

  function composerValue() {
    if (window.__wbIframeEditor) {
      const e = window.__wbIframeEditor;
      return String(e.value !== undefined ? e.value : (e.innerText || ''));
    }
    const active = document.activeElement;
    if (active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT' || active.isContentEditable)) {
      return String(active.value !== undefined ? active.value : (active.innerText || ''));
    }
    const c = composer();
    if (!c) return '';
    for (const el of document.querySelectorAll('textarea, [contenteditable="true"], [role="textbox"]')) {
      const r = rectOf(el);
      if (r && Math.abs(r.x - c.x) < 8 && Math.abs(r.y - c.y) < 8) {
        return String(el.value !== undefined ? el.value : (el.innerText || ''));
      }
    }
    return '';
  }

  // 点「+」（更多操作）弹出的菜单项：添加文件 / 模式 / 专家 / 技能 / 连接器。
  // 血泪：RE 曾放宽到「资料|知识|上下文|添加|选择」，结果把左侧栏导航
  // 「资料库」当成上传菜单项点进去，页面被导航走、任务卡死且「一直在进」。
  // 17:47 实机：菜单文本确实是「添加文件\n模式\n专家\n技能\n连接器」，但旧版
  // 位置窗只允许「输入框上方 120px 内」，菜单在更上方 → menus:[] 永远为空，
  // 于是一直点不到「添加文件」，自然永远弹不出系统文件框。
  function uploadMenu() {
    const c = composer();
    const out = [];
    const STRICT = /(上传|文件|图片|附件|本地|照片|从电脑|选择文件|添加图片|添加文件|upload|file|image)/i;
    // 精确命中：这些词出现即可点，不像 STRICT 那样需要额外位置约束兜底
    const EXACT = /^(添加文件|添加图片|上传文件|上传图片|上传附件|添加附件|从本地上传|从电脑上传|本地文件|选择文件|选择图片|图片|文件|附件)$/;
    const seen = {};
    const accept = function (el, exact) {
      if (!visible(el)) return;
      if (el.children.length > 4) return;
      const t = textOf(el);
      if (!t || t.length > 20) return;
      const isExact = EXACT.test(t);
      if (!isExact && !STRICT.test(t)) return;
      if (/下载|客户端|知识库|帮助|询问|模式|专家|技能|连接器/i.test(t)) return;  // 导航/其它菜单一律排除
      const r = el.getBoundingClientRect();
      if (c) {
        // 菜单通常在输入框正上方，按实机放宽到上方 620px；仍限定同一列，避免扫到侧栏
        if (Math.abs(r.left - c.left) > 700) return;
        if (r.top < c.top - 620 || r.top > c.top + 340) return;
      }
      const p = rectOf(el);
      if (!p) return;
      const key = p.x + ':' + p.y + ':' + t;
      if (seen[key]) return;
      seen[key] = 1;
      p.t = t;
      p.exact = isExact;
      out.push(p);
    };
    // 优先只扫弹层/菜单容器，避免全页扫到侧边导航
    document.querySelectorAll('[role="menu"],[role="listbox"],[class*="popover"],[class*="dropdown"],[class*="menu"],[class*="overlay"],[class*="portal"]').forEach(function (root) {
      if (!visible(root)) return;
      root.querySelectorAll('[role="menuitem"],[role="option"],button,[role="button"],li,label,div,span').forEach(function (el) {
        accept(el, false);
      });
    });
    if (!out.length) {
      // 兜底：全页只认精确文本（「添加文件」等），绝不接受模糊词
      document.querySelectorAll('[role="menuitem"],button,[role="button"],li,label,div,span').forEach(function (el) {
        accept(el, true);
      });
    }
    // 精确项排前面（同一菜单里「添加文件」优先于「图片」）
    out.sort(function (a, b) { return (b.exact ? 1 : 0) - (a.exact ? 1 : 0); });
    return out.slice(0, 6);
  }

  // 诊断：找输入框失败时把候选元素特征写进日志，别再靠猜选择器
  function composerDebug() {
    const out = [];
    document.querySelectorAll('textarea,input[type="text"],[contenteditable],[role="textbox"]').forEach(function (el) {
      const r = el.getBoundingClientRect();
      out.push({
        tag: el.tagName,
        ce: String(el.getAttribute('contenteditable') || ''),
        role: String(el.getAttribute('role') || ''),
        ph: String(el.getAttribute('placeholder') || '').slice(0, 50),
        w: Math.round(r.width), h: Math.round(r.height),
        top: Math.round(r.top), left: Math.round(r.left),
        vis: visible(el), pe: getComputedStyle(el).pointerEvents
      });
    });
    const frames = [];
    document.querySelectorAll('iframe').forEach(function (f) {
      const r = f.getBoundingClientRect();
      let doc = null, err = '';
      try { doc = f.contentDocument; } catch (e) { err = String(e.message || e).slice(0, 60); }
      let inner = 0;
      try { if (doc && doc.querySelectorAll) inner = doc.querySelectorAll('textarea,[contenteditable],[role="textbox"]').length; } catch (e) {}
      frames.push({
        src: String(f.getAttribute('src') || '').slice(0, 120),
        w: Math.round(r.width), h: Math.round(r.height),
        accessible: !!doc, err: err, editors: inner
      });
    });
    // 上传入口诊断：composer 矩形 + 附近所有可点击小块（含 svg/span/i）
    const c = composer();
    const near = [];
    if (c) {
      document.querySelectorAll('button,[role="button"],svg,[class*="plus"],[class*="attach"],[class*="upload"],[aria-label],i,span').forEach(function (el) {
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8 || r.width > 90 || r.height > 90) return;
        if (Math.abs(r.left - c.left) > 200 || Math.abs(r.top - c.top) > 200) return;
        near.push({
          tag: el.tagName, cls: String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className || '').slice(0, 40),
          aria: String(el.getAttribute('aria-label') || ''),
          x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height)
        });
      });
    }
    return {
      url: String(location.href || '').slice(0, 160),
      vp: { w: innerWidth, h: innerHeight },
      composer: c,
      near: near.slice(0, 24),
      editors: out.slice(0, 16),
      frames: frames.slice(0, 8)
    };
  }

  // ---------- 发送 ----------
  var SEND_RE = /^(发送|发送消息|提交|生成|开始生成|send|submit|generate)$/i;
  function sendBtn() {
    const c = composer();
    if (!c) return null;
    const cands = [];
    document.querySelectorAll('button,[role="button"],a[role="button"],[aria-label]').forEach(function (el) {
      if (!visible(el)) return;
      const t = textOf(el);
      const aria = String(el.getAttribute('aria-label') || '');
      const cls = String(el.className || '');
      // class 常是 wb-button--send / send-btn 这类带连字符的写法，旧正则
      // /(^|\s)send(\s|$)/ 匹配不到；放宽成子串匹配。
      if (!SEND_RE.test(t) && !SEND_RE.test(aria) && !/send|submit|发送|提交/i.test(cls)) return;
      const r = el.getBoundingClientRect();
      const d = Math.abs((r.top + r.height / 2) - c.y) + Math.abs((r.left + r.width / 2) - c.x) * 0.6;
      if (d > 460) return;
      cands.push({ r: r, d: d, strong: SEND_RE.test(t) || SEND_RE.test(aria) });
    });
    // 兜底：WorkBuddy 首页的发送键是输入框右下角的圆形图标按钮，
    // 既没有文字也没有 send 类名。按「composer 右下角的小方块」定位，
    // 严格限定区域，避免误点模型选择下拉或「+」附件按钮。
    if (!cands.length) {
      document.querySelectorAll('button,[role="button"]').forEach(function (el) {
        if (!visible(el)) return;
        const r = el.getBoundingClientRect();
        if (r.width < 20 || r.width > 64 || r.height < 20 || r.height > 64) return;
        if (r.left < c.left + c.w - 130 || r.left > c.left + c.w + 24) return;
        if (r.top < c.top + c.h - 100 || r.top > c.top + c.h + 30) return;
        cands.push({ r: r, d: 0, strong: false });
      });
    }
    if (!cands.length) return null;
    cands.sort(function (a, b) {
      return (b.strong ? 1 : 0) - (a.strong ? 1 : 0) || a.d - b.d;
    });
    return rectOf(cands[0].r);
  }

  // ---------- 新建任务（等价于豆包的新对话） ----------
  function newChatBtn() {
    const RE = /^(新建任务|新任务|新建对话|新对话|新聊天|开始新任务)$/i;
    const cands = [];
    document.querySelectorAll('button,[role="button"],a,[aria-label]').forEach(function (el) {
      if (!visible(el)) return;
      const t = textOf(el);
      if (!RE.test(t)) return;
      const r = el.getBoundingClientRect();
      if (r.width < 30 || r.height < 18) return;
      cands.push({ r: r, d: r.top });
    });
    if (!cands.length) return null;
    cands.sort(function (a, b) { return a.d - b.d; });
    return rectOf(cands[0].r);
  }

  // ---------- 上传 ----------
  function fileInputs() {
    const out = [];
    document.querySelectorAll('input[type=file]').forEach(function (el) {
      const r = rectOf(el);
      if (r) out.push(r);
    });
    return out;
  }

  function uploadEntry() {
    const c = composer();
    const cands = [];
    // 实测：WorkBuddy 输入框左下角的附件按钮 aria-label 是「更多操作」，
    // 既没有"上传/图片"字样，也不是 role=button 的小图标，旧 RE 永远匹配不到。
    const RE = /(上传|添加图片|添加附件|附件|图片|upload|attach|image|photo|更多操作|more actions)/i;
    document.querySelectorAll('button,[role="button"],label,[aria-label]').forEach(function (el) {
      if (!visible(el)) return;
      const t = textOf(el) + ' ' + String(el.getAttribute('aria-label') || '');
      if (!RE.test(t) || /下载|download|客户端/i.test(t)) return;
      const r = el.getBoundingClientRect();
      const d = c ? Math.abs(r.top - c.y) + Math.abs(r.left - c.x) : 0;
      if (d > 520) return;
      cands.push({ r: r, d: d, btn: true });
    });
    // WorkBuddy 输入框内的「+」附件按钮：没有文字、常常只是 svg/span，也没有 role。
    // 须在 composer 矩形内按"左下角小图标"兜底扫描，且允许任意可点击元素。
    if (c) {
      document.querySelectorAll('button,[role="button"],svg,[class*="plus"],[class*="attach"],[class*="upload"],[aria-label],i,span').forEach(function (el) {
        if (!visible(el)) return;
        const r = el.getBoundingClientRect();
        if (r.width > 56 || r.height > 56 || r.width < 12 || r.height < 12) return;
        // 「+」在输入框内部左下角：left 略大于 composer 左边缘，top 接近下边缘
        if (r.left < c.left - 10 || r.left > c.left + 100) return;
        if (r.top < c.top - 30 || r.top > c.top + 120) return;
        // 左下角优先（加分越多距离越小）
        const inLeft = r.left < c.left + 40 ? -80 : 0;
        cands.push({
          r: r, d: Math.abs(r.top - c.y) + Math.abs(r.left - c.x) + inLeft,
          btn: /^(BUTTON|A|LABEL)$/i.test(el.tagName)
        });
      });
    }
    if (!cands.length) return null;
    // 真实按钮优先：svg/span 只是图标，坐标虽落在按钮内，但 DOM click 兜底
    // 只遍历 button/[role=button]/label，返回按钮元素更稳。
    cands.sort(function (a, b) {
      return (a.d - (a.btn ? 90 : 0)) - (b.d - (b.btn ? 90 : 0));
    });
    return rectOf(cands[0].r);
  }

  // 上传入口诊断：返回 composer 和所有"更像 + 按钮"的元素，便于定位为什么点不到
  function uploadEntryDebug() {
    const c = composer();
    const out = [];
    if (c) {
      document.querySelectorAll('button,[role="button"],svg,[class*="plus"],[class*="attach"],[class*="upload"],[aria-label],i,span').forEach(function (el) {
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8 || r.width > 90 || r.height > 90) return;
        out.push({
          tag: el.tagName,
          aria: String(el.getAttribute('aria-label') || ''),
          cls: String((el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className) || '').slice(0, 30),
          x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height),
          vis: visible(el)
        });
      });
    }
    return { composer: c, entry: uploadEntry(), cands: out.slice(0, 20) };
  }

  // 点「+」之后的完整快照：判断菜单到底有没有弹、有没有 input[type=file]、菜单项叫什么。
  // 之前只靠 uploadEntry/composerDebug 猜，十几次重启都没定位到，这次一次拿全。
  function plusDebug() {
    const inputs = [];
    document.querySelectorAll('input').forEach(function (el) {
      inputs.push({
        type: String(el.getAttribute('type') || 'text'),
        accept: String(el.getAttribute('accept') || ''),
        cls: String(el.className || '').slice(0, 60)
      });
    });
    const RE = /(上传|文件|图片|附件|本地|照片|从电脑|上下文)/;
    const menus = [];
    document.querySelectorAll('[role="menuitem"],[role="menu"],[class*="menu"],[class*="popover"],[class*="dropdown"],[class*="panel"],li,button,label,span,div,a').forEach(function (el) {
      if (!visible(el)) return;
      if (el.children.length > 3) return;
      const t = textOf(el);
      if (!t || t.length > 24 || !RE.test(t)) return;
      if (/下载|客户端|帮助|询问/i.test(t)) return;
      const r = rectOf(el);
      if (r) menus.push({ t: t, x: r.x, y: r.y, tag: el.tagName });
    });
    return {
      inputs: inputs.slice(0, 12),
      menus: menus.slice(0, 24),
      text: bodyText().slice(0, 1400)
    };
  }

  // ---------- 结果媒体 ----------
  function media(kind) {
    const out = [];
    const sel = kind === 'video' ? 'video' : 'img';
    document.querySelectorAll(sel).forEach(function (el) {
      if (!visible(el)) return;
      const r = el.getBoundingClientRect();
      if (r.width < 96 || r.height < 96) return;
      let src = el.currentSrc || el.src || '';
      if (!src && el.querySelector) {
        const s = el.querySelector('source');
        if (s) src = s.src || '';
      }
      if (!src) return;
      if (kind !== 'video' && /(logo|avatar|icon|emoji|sprite)/i.test(src)) return;
      out.push({
        src: src, kind: kind === 'video' ? 'video' : 'image',
        x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2),
        w: Math.round(r.width), h: Math.round(r.height),
        vw: kind === 'video' ? (el.videoWidth || 0) : (el.naturalWidth || 0),
        dur: kind === 'video' && isFinite(el.duration) ? el.duration : 0
      });
    });
    // WorkBuddy 的产物常以文件卡片呈现：卡片里有图标/缩略图，点开才出大图
    const cardSel = kind === 'video'
      ? '[class*="artifact"],[class*="file-card"],[class*="attachment"]'
      : '[class*="artifact"],[class*="file-card"],[class*="attachment"]';
    document.querySelectorAll(cardSel).forEach(function (card) {
      if (!visible(card)) return;
      const t = textOf(card);
      if (!t && !card.querySelector('img,video')) return;
      const r = rectOf(card);
      if (!r || r.w < 96) return;
      if (out.some(function (x) { return Math.abs(x.x - r.x) < 24 && Math.abs(x.y - r.y) < 24; })) return;
      out.push({
        src: '', kind: kind === 'video' ? 'video' : 'image',
        x: r.x, y: r.y, w: r.w, h: r.h, vw: 0, dur: 0,
        card: true, label: t.slice(0, 80)
      });
    });
    return out;
  }

  // ---------- 验证 / 确认 / 弹窗 ----------
  function verifyBlock() {
    const t = bodyText().slice(0, 6000);
    const kw = /(请完成.{0,6}验证|安全验证|人机验证|拖动滑块|滑动验证|点击.{0,8}验证|verify you are human|captcha|unusual traffic)/i;
    if (kw.test(t)) return { on: true, kind: 'image', hint: (t.match(kw) || [''])[0] };
    const frame = document.querySelector('iframe[src*="captcha"],iframe[src*="verify"],[class*="captcha"],[id*="captcha"]');
    if (frame) return { on: true, kind: 'image', hint: 'captcha-frame' };
    return null;
  }

  var CONFIRM_RE = /^(确认|确认生成|同意|继续|确定|confirm|continue)$/i;
  function confirmBtn() {
    const out = [];
    document.querySelectorAll('button,[role="button"]').forEach(function (el) {
      if (!visible(el)) return;
      if (!CONFIRM_RE.test(textOf(el))) return;
      const r = el.getBoundingClientRect();
      if (r.top < 80) return;
      out.push(rectOf(el));
    });
    return out.length ? out[out.length - 1] : null;
  }

  function needsConfirm() {
    return !!confirmBtn();
  }

  // 旧项目踩过坑：不限定遮罩层会误点正文里的「关闭」按钮，把正常页面点坏。
  // 这里只在明确的弹层/对话框里找关闭入口；兜底也只认视口边缘的 fixed 小按钮。
  function closeButtons() {
    const out = [];
    const add = function (el) {
      if (!visible(el)) return;
      const r = el.getBoundingClientRect();
      if (r.width > 80 || r.height > 80) return;
      const p = rectOf(el);
      if (out.some(function (q) { return Math.abs(q.x - p.x) < 6 && Math.abs(q.y - p.y) < 6; })) return;
      out.push(p);
    };
    const roots = [];
    document.querySelectorAll('[role="dialog"],[class*="modal"],[class*="overlay"],[class*="popup"],[class*="drawer"],[class*="dialog"]').forEach(function (el) {
      if (visible(el)) roots.push(el);
    });
    roots.forEach(function (root) {
      root.querySelectorAll('button,[role="button"],[aria-label],[title]').forEach(function (el) {
        const t = textOf(el);
        const aria = String(el.getAttribute('aria-label') || '') + ' ' + String(el.getAttribute('title') || '');
        if (/^(取消|关闭|×|x|✕|我知道了|下次再说|稍后再说|暂不)$/i.test(t) || /关闭|close|dismiss/i.test(aria)) add(el);
      });
    });
    if (!out.length) {
      document.querySelectorAll('button,[role="button"],[aria-label]').forEach(function (el) {
        if (!visible(el)) return;
        const st = getComputedStyle(el);
        if (st.position !== 'fixed' && st.position !== 'absolute') return;
        const r = el.getBoundingClientRect();
        if (r.width > 80 || r.height > 80) return;
        // 视口中间的按钮不算弹窗关闭键，避免误伤正文
        if (r.left > innerWidth * 0.25 && r.right < innerWidth * 0.75 && r.top > innerHeight * 0.25 && r.bottom < innerHeight * 0.75) return;
        const t = textOf(el) + ' ' + String(el.getAttribute('aria-label') || '');
        if (/^(×|x|✕|关闭|close)$/i.test(t.trim())) add(el);
      });
    }
    return out;
  }

  function busyHints() {
    const t = tail(1200);
    return /(生成中|正在生成|排队中|处理中|请稍候|generating|processing)/i.test(t)
      ? [{ t: 'busy', x: 0, y: 0 }] : [];
  }

  function downloadEntries() {
    const out = [];
    document.querySelectorAll('a[download],button,[role="button"],a').forEach(function (el) {
      if (!visible(el)) return;
      const t = textOf(el) + ' ' + String(el.getAttribute('aria-label') || '');
      if (!/下载|download|保存/i.test(t)) return;
      if (/客户端|client|app/i.test(t)) return;
      out.push(rectOf(el));
    });
    return out;
  }

  function clickables() {
    const out = [];
    document.querySelectorAll('button,[role="button"],[role="tab"],[role="menuitem"]').forEach(function (el) {
      if (!visible(el)) return;
      const t = textOf(el);
      if (t && t.length < 24) out.push({ t: t, x: 0, y: 0 });
    });
    return out;
  }

  var WB = {
    v: 15,
    loggedIn: loggedIn,
    needsLogin: needsLogin,
    userInfo: userInfo,
    composer: composer,
    composerValue: composerValue,
    composerDebug: composerDebug,
    sendBtn: sendBtn,
    newChatBtn: newChatBtn,
    fileInputs: fileInputs,
    uploadEntry: uploadEntry,
    uploadEntryDebug: uploadEntryDebug,
    plusDebug: plusDebug,
    uploadMenu: uploadMenu,
    media: media,
    bodyText: bodyText,
    textAfter: textAfter,
    tail: tail,
    verifyBlock: verifyBlock,
    confirmBtn: confirmBtn,
    needsConfirm: needsConfirm,
    closeButtons: closeButtons,
    busyHints: busyHints,
    downloadEntries: downloadEntries,
    clickables: clickables
  };

  window.__WB = WB;
  // 通用驱动（GenericDriver）全部方法按 __GEN 取名，这里做别名复用，
  // 避免为了换平台复制 500 行驱动代码。
  window.__GEN = WB;
})();
