// ============================================================
//  WorkBuddy 深度适配驱动
//  复用 GenericDriver 的全部执行方法（探针已把 __WB 别名为 __GEN），
//  只覆写站点专属的几步：登录判定、新建任务、账号信息、下载入口。
//  对外方法名与 driver.js / generic-agent.js 完全一致。
//
//  页面/广告/网络坑（来自电商视觉流水线的血泪教训）：
//   - 导航只等 domcontentloaded，超时不抛，判据永远是"输入框真的出现"
//   - reload() 返回 undefined，绝不能 .catch()
//   - openNewChat / waitComposer / enterText 三处都清广告弹窗（只点遮罩层）
//   - 拿到输入框立刻作废主进程排队中的自动重载（__navGen）
//   - 离屏视图 0x0 时用 CDP 设视口，否则鼠标事件打空
// ============================================================
const fs = require('fs');
const path = require('path');
const { GenericDriver } = require('./generic-agent');

const WB_SRC = fs.readFileSync(path.join(__dirname, 'workbuddy-agent.js'), 'utf-8');
const sleep = ms => new Promise(r => setTimeout(r, ms));

class WorkBuddyDriver extends GenericDriver {
  constructor(view, opts = {}) {
    super(view, opts);
    this.kind = 'workbuddy';
  }

  async inject() {
    if (!this.alive) return false;
    try {
      await this.wc.executeJavaScript(WB_SRC, true);
      this._injected = true;
      return true;
    } catch (e) {
      this.log('WorkBuddy 探针注入失败: ' + (e && e.message || e));
      return false;
    }
  }

  // 关键：豆包驱动是「每次 js() 都注入」，通用驱动只在首次注入。
  // WorkBuddy 点「新建任务」会整页导航，window.__WB 被冲掉；沿用一次性注入
  // 会让后面所有探针调用都拿到 __WB 未定义（实测诊断就是这么抓到的）。
  async js(expr) {
    if (!this.alive) throw new Error('页面已关闭');
    await this.inject();
    // 自检探针是否真的活着；CSP 可能让 executeJavaScript 默默不生效
    const alive = await this.wc.executeJavaScript('!!(window.__WB && window.__WB.v >= 15)', true).catch(() => false);
    if (!alive && !this._injectWarned) {
      this._injectWarned = true;
      this.log('警告：__WB 探针未出现在页面中，executeJavaScript 注入可能被 CSP 拦截');
      // 兜底：用 script 标签方式注入（绕过 CSP 对 eval 的限制）
      try {
        const src = '(function(){' + WB_SRC + '})();';
        await this.wc.executeJavaScript(`(() => {
          if (window.__WB && window.__WB.v >= 15) return true;
          const s = document.createElement('script');
          s.textContent = ${JSON.stringify(src)};
          (document.head || document.documentElement).appendChild(s);
          s.remove();
          return true;
        })()`, true);
      } catch (e) { this.log('script 标签注入失败: ' + e.message); }
    }
    return this.wc.executeJavaScript(expr, true);
  }

  async needsLogin() {
    try {
      return !(await this.js('(window.__WB ? __WB.loggedIn() : false)'));
    } catch (e) {
      return false;
    }
  }

  async userInfo() {
    try { return await this.js('(window.__WB ? __WB.userInfo() : {name:"",source:"none"})'); }
    catch (e) { return { name: '', source: 'error' }; }
  }

  // ---------- 导航：超时只记日志，以输入框为准 ----------
  async _navLoad(url) {
    try {
      await this.wc.loadURL(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      return true;
    } catch (e) {
      this.log('导航等待超时/失败，继续按输入框验收: ' + String(e && e.message || e).slice(0, 100));
      return false;
    }
  }

  async _navReload() {
    // Electron 的 webContents.reload() 不返回 Promise！旧写法 .catch() 直接抛
    // Cannot read properties of undefined，三次自动续跑全挂在同一个地方。
    try { this.wc.reload(); return true; }
    catch (e) { this.log('reload 调用失败: ' + String(e && e.message || e)); return false; }
  }

  _settleNav() {
    try {
      const v = this.view;
      if (v && v.__retryTimer) { clearTimeout(v.__retryTimer); v.__retryTimer = null; }
      if (v) {
        v.__navGen = (Number(v.__navGen) || 0) + 1;
        v.__retries = 0;
      }
    } catch (e) {}
  }

  // ---------- 视口：离屏视图 0x0 时 CDP 点击会打空 ----------
  async prepare() {
    const vis = await super.prepare();
    try {
      const size = await this.js('({w:innerWidth,h:innerHeight})').catch(() => null);
      if (size && (Number(size.w) < 200 || Number(size.h) < 200)) {
        await this.cdp('Emulation.setDeviceMetricsOverride', {
          width: 1500, height: 940, deviceScaleFactor: 1, mobile: false
        });
        this.log('页面视口过小，已强制设为 1500x940（0x0 视图会让点击打空）');
      }
    } catch (e) {}
    return vis;
  }

  // ---------- 等输入框：期间周期性关广告弹窗 ----------
  async waitComposer(timeout = 30000) {
    const t0 = Date.now();
    let popupTick = 0;
    while (Date.now() - t0 < timeout) {
      const c = await this.js('(window.__WB ? __WB.composer() : null)').catch(() => null);
      if (c) return c;
      if (Date.now() - popupTick >= 6000) {
        popupTick = Date.now();
        try { await this.dismissPopups(); } catch (e) {}
      }
      await sleep(600);
    }
    const dbg = await this.js('(window.__WB ? __WB.composerDebug() : {err:"__WB 未注入"})').catch((e) => ({ err: String(e && e.message || e) }));
    this.log('WorkBuddy 输入框诊断: ' + JSON.stringify(dbg).slice(0, 4000));
    return null;
  }

  async openNewChat(url) {
    if (!this.alive) return false;
    const target = url || (this.provider && this.provider.chatUrl);
    try {
      const cur = String(this.wc.getURL() || '');

      // 1) 先清一次弹窗，广告盖住「新建任务」时点不到
      await this.dismissPopups();

      // 2) 不在工作台就导航过去；超时不抛，继续按输入框验收
      if (target && cur && !cur.startsWith('about:') && !/workbuddy\.cn/i.test(cur)) {
        await this._navLoad(target);
        await sleep(1200);
      }

      // 3) 点「新建任务」拿干净上下文；被弹窗挡住时再清一次重找
      let btn = await this.js('(window.__WB ? __WB.newChatBtn() : null)').catch(() => null);
      if (!btn) {
        await this.dismissPopups();
        btn = await this.js('(window.__WB ? __WB.newChatBtn() : null)').catch(() => null);
      }
      if (btn) {
        await this.clickAt(btn.x, btn.y);
        await sleep(1600);
      } else {
        // 没有新建按钮：重载一次（domcontentloaded 版），仍以输入框为准
        if (target) await this._navLoad(target);
        else await this._navReload();
        await sleep(1800);
      }

      // 4) 页面切换后弹窗可能又冒出来
      await this.dismissPopups();

      // 旧项目铁律：先等输入框，等不到才判登录。页面切换瞬间就查登录，
      // 会把「正在渲染的工作台」误判成登录页（实测截图里输入框其实就在）。
      let c = await this.waitComposer(30000);
      if (!c) {
        await this.dismissPopups();
        await sleep(1500);
        c = await this.waitComposer(15000);
      }
      if (!c) {
        if (await this.needsLogin()) this.log('WorkBuddy 页面仍是登录入口');
        return false;
      }

      // 5) 拿到输入框：取消主进程可能还在排队的自动重载，避免任务刚开跑就被打断
      this._settleNav();
      this.log('WorkBuddy 输入框已就绪，已取消排队中的自动重载');
      return true;
    } catch (e) {
      this.log('打开 WorkBuddy 任务页失败: ' + String(e && e.message || e));
      return false;
    }
  }

  // 输入前再清一次弹窗，避免广告在等待期间浮上来
  async enterText(text) {
    try { await this.dismissPopups(); } catch (e) {}
    return super.enterText(text);
  }

  // 兜底上传通道：完全不依赖点击「+」。把本地图片读成 base64，在页面里
  // 构造 File + DataTransfer，向输入框派发 paste 事件。很多 web 聊天/工作台
  // 就是靠监听 paste 收图的，后台离屏视图点不到按钮时这条路最可靠。
  async _pasteImages(paths) {
    const items = [];
    for (const p of (paths || []).slice(0, 4)) {
      try {
        const buf = fs.readFileSync(p);
        if (buf.length > 2 * 1024 * 1024) continue;   // 太大不往页面塞
        items.push({
          b64: buf.toString('base64'),
          mime: /\.png$/i.test(p) ? 'image/png' : /\.webp$/i.test(p) ? 'image/webp' : 'image/jpeg',
          name: path.basename(p)
        });
      } catch (e) {}
    }
    if (!items.length) return false;
    try {
      const r = await this.js(`(() => {
        const items = ${JSON.stringify(items)};
        const dt = new DataTransfer();
        for (const it of items) {
          const bin = atob(it.b64);
          const arr = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
          dt.items.add(new File([arr], it.name, { type: it.mime }));
        }
        const c = window.__WB && window.__WB.composer();
        let target = null;
        if (c) {
          for (const el of document.querySelectorAll('[contenteditable="true"],textarea,[role="textbox"]')) {
            const r = el.getBoundingClientRect();
            if (Math.abs(r.left + r.width / 2 - c.x) < 24 && Math.abs(r.top + r.height / 2 - c.y) < 24) { target = el; break; }
          }
        }
        if (!target) target = document.activeElement;
        if (!target) return { ok: false, why: 'no-target' };
        try { target.focus(); } catch (e) {}
        let ev;
        try { ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }); }
        catch (e) {
          ev = new Event('paste', { bubbles: true, cancelable: true });
          try { Object.defineProperty(ev, 'clipboardData', { value: dt }); } catch (e2) {}
        }
        target.dispatchEvent(ev);
        // 单纯 paste 只会被浏览器当成 contenteditable 插图，发送时 WorkBuddy
        // 并不认（实测 AI 回「这条消息里并没有附带任何图片文件」）。再派发
        // drop：工作台类应用通常靠 drop 把 File 收进自己的附件 state。
        try {
          const mkDrop = () => {
            try { return new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }); }
            catch (e) {
              const d = new Event('drop', { bubbles: true, cancelable: true });
              try { Object.defineProperty(d, 'dataTransfer', { value: dt }); } catch (e2) {}
              return d;
            }
          };
          target.dispatchEvent(mkDrop());
          document.body.dispatchEvent(mkDrop());
        } catch (e) {}
        return { ok: true, files: dt.files.length, tag: target.tagName };
      })()`);
      this.log('WorkBuddy 粘贴通道: ' + JSON.stringify(r).slice(0, 300));
      return !!(r && r.ok && r.files > 0);
    } catch (e) {
      this.log('WorkBuddy 粘贴通道异常: ' + e.message);
      return false;
    }
  }

  // WorkBuddy 没有常驻 input[type=file]：点输入框旁的「+」才临时建 input
  // 并弹系统文件框。照搬旧项目做法：CDP 拦截文件选择框 + 轮询 input 塞文件。
  //
  // 这一路是「后台通道」：页面留在后台执行窗口里不动。它只适合「点 + 直接
  // 弹文件框」的站点；WorkBuddy 在离屏视图里连点击都收不到，所以失败后
  // 会由 uploadFiles() 自动转「临时前台」通道（见 _uploadForeground）。
  async _uploadBackground(paths) {
    if (!paths || !paths.length) return { ok: false, err: '没有文件' };
    const n = paths.length;
    // 上传前的文件芯片快照：后面判「真的多了一张」用，防旧任务残留冒充成功
    const before = await this._chipSnapshot();

    // 上一轮若把侧栏「资料库」误当上传菜单点进去，页面会停在子路由，
    // 之后每轮继续盲点 → 用户看到「一直在进资料库」。上传前先拉回工作台。
    try {
      const base = this.provider && (this.provider.chatUrl || this.provider.loginUrl);
      const cur = String(this.wc.getURL() || '');
      if (base && cur && /\/(library|space|knowledge|files|drive|docs|resource|wiki)\b/i.test(cur)) {
        this.log('WorkBuddy 上传前发现页面已离开工作台: ' + cur + '，先导航回去');
        await this._navLoad(String(base));
        await sleep(1600);
      }
    } catch (e) {}

    let inputs = await this.js('(window.__WB ? __WB.fileInputs() : [])').catch(() => []);
    if (inputs && inputs.length && await this._setFilesNative(paths)) {
      await sleep(1400);
      // 塞进去不等于工作台认了：必须看到附件卡片才算成功
      if (await this._verifyAttachments(paths, before)) return { ok: true, thumbs: n, fresh: n, generic: true };
      this.log('后台通道：常驻 input 塞文件后没出现附件卡片，继续走点击通道');
    }

    let intercepted = false;
    try {
      await this.cdp('Page.setInterceptFileChooserDialog', { enabled: true });
      intercepted = true;
    } catch (e) { this.log('文件选择框拦截不可用: ' + e.message); }

    // 后台离屏视图（不占屏幕、不抢焦点）收不到 CDP Input 鼠标事件，
    // 点「+」会完全没反应。上传阶段把它带到前台并模拟焦点。
    try { await this.cdp('Page.bringToFront'); } catch (e) {}
    try { await this.cdp('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch (e) {}

    // 关键：拦截后必须监听 fileChooserOpened，拿事件里的 backendNodeId 塞文件。
    // Electron 的 debugger 只发 'message' 事件（event, method, params），
    // 旧写法把 CDP 方法名 Page.fileChooserOpened 直接当事件名注册，是永不触发的
    // 自定义事件 → 文件框被拦下却没人接 → 页面无变化、inputs:0、上传必然失败。
    let chooser = null;
    let chooserSeen = 0;
    const cdpMethods = [];
    const onMessage = (event, method, params) => {
      if (cdpMethods.length < 40) cdpMethods.push(method);
      if (method === 'Page.fileChooserOpened') {
        chooser = params || {};
        chooserSeen++;
        this.log('WorkBuddy 捕获系统文件选择框: ' + JSON.stringify(chooser).slice(0, 240));
      }
    };
    try { this.wc.debugger.on('message', onMessage); }
    catch (e) { this.log('CDP message 监听失败: ' + e.message); }

    try {
      for (let round = 0; round < 4; round++) {
        const entry = await this.js('(window.__WB ? __WB.uploadEntry() : null)').catch(() => null);
        this.log('WorkBuddy 上传入口坐标: ' + JSON.stringify(entry));
        if (!entry && round === 0) {
          const edbg = await this.js('(window.__WB ? __WB.uploadEntryDebug() : {err:"__WB缺失"})').catch((e) => ({ err: String(e && e.message || e) }));
          this.log('WorkBuddy 上传入口诊断: ' + JSON.stringify(edbg).slice(0, 4000));
        }
        if (entry) {
          // 三重点击通道：CDP 坐标点击 + 页面内完整 Pointer/Mouse 事件序列 + 原生 click。
          // React 合成事件只派发一个 click 常常不生效，离屏视图 CDP 也可能打空。
          await this.clickAt(entry.x, entry.y);
          const clicked = await this.js(`(() => {
            const pts = ${JSON.stringify(entry)};
            let target = null, best = -1;
            for (const el of document.querySelectorAll('button,[role="button"],label,[aria-label]')) {
              const r = el.getBoundingClientRect();
              const x = r.left + r.width / 2, y = r.top + r.height / 2;
              if (Math.abs(x - pts.x) < 34 && Math.abs(y - pts.y) < 34 && r.width * r.height > best) {
                best = r.width * r.height; target = el;
              }
            }
            if (!target) return { hit: false };
            try { target.focus(); } catch (e) {}
            for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
              try {
                const down = type.indexOf('down') >= 0;
                target.dispatchEvent(new MouseEvent(type, {
                  bubbles: true, cancelable: true, view: window,
                  clientX: pts.x, clientY: pts.y, button: 0, buttons: down ? 1 : 0
                }));
              } catch (e) {}
            }
            try { target.click(); } catch (e) {}
            return { hit: true, tag: target.tagName, aria: String(target.getAttribute('aria-label') || '') };
          })()`).catch((e) => ({ hit: false, err: String(e && e.message || e) }));
          await sleep(900);
          if (round === 0) {
            this.log('WorkBuddy + 点击结果: ' + JSON.stringify(clicked));
            const pd = await this.js('(window.__WB ? __WB.plusDebug() : null)')
              .catch((e) => ({ err: String(e && e.message || e) }));
            this.log('WorkBuddy 点+后快照: ' + JSON.stringify(pd).slice(0, 3200));
          }
        }
        const menus = await this.js('(window.__WB ? __WB.uploadMenu() : [])').catch(() => []);
        // 已偏离工作台就绝不再点任何「菜单」，避免把导航项当上传项继续跳页
        const onWorkbench = !/\/(library|space|knowledge|files|drive|docs|resource|wiki)\b/i.test(String(this.wc.getURL() || ''));
        if (!onWorkbench) this.log('WorkBuddy 当前不在工作台，跳过本轮菜单点击');
        if (onWorkbench && Array.isArray(menus) && menus.length) {
          if (round === 0) this.log('WorkBuddy 上传菜单项: ' + JSON.stringify(menus).slice(0, 600));
          await this.clickAt(menus[0].x, menus[0].y);
          await this.js(`(() => {
            const pts = ${JSON.stringify(menus[0])};
            for (const el of document.querySelectorAll('[role="menuitem"],button,li,label,div,span')) {
              const r = el.getBoundingClientRect();
              const x = r.left + r.width / 2, y = r.top + r.height / 2;
              if (Math.abs(x - pts.x) < 26 && Math.abs(y - pts.y) < 26) {
                try { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y })); } catch (e) {}
                try { el.click(); } catch (e) {}
                return true;
              }
            }
            return false;
          })()`).catch(() => false);
          await sleep(700);
        }
        // 点击链条全落空时，用粘贴/拖放通道兜底（不依赖任何 DOM 点击）。
        if (round === 0 && await this._pasteImages(paths)) {
          await sleep(1800);
          // 判据统一交给 _verifyAttachments（含 fileTag 芯片数量对比）。
          // 血泪：不能只看 contenteditable 里的 blob <img>——那是浏览器插图；
          // 也不能按文件名匹配——平台会把 01.png 重命名成 01-2.png。
          if (await this._verifyAttachments(paths, before)) {
            this.log(`WorkBuddy 已上传 ${n} 个文件（粘贴/拖放通道）`);
            return { ok: true, thumbs: n, fresh: n, generic: true };
          }
          this.log('WorkBuddy 粘贴/拖放只产生了引用芯片（不是真附件），继续走前台文件框通道');
        }
        // 优先走事件通道：拦截到的文件框直接绑文件
        if (chooser && chooser.backendNodeId) {
          try {
            await this.cdp('DOM.setFileInputFiles', { files: paths, backendNodeId: chooser.backendNodeId });
            await sleep(1400);
            if (await this._verifyAttachments(paths, before)) {
              this.log(`WorkBuddy 已上传 ${n} 个文件（fileChooserOpened 事件通道）`);
              return { ok: true, thumbs: n, fresh: n, generic: true };
            }
            this.log('后台通道：事件通道塞了文件但没出现附件卡片');
          } catch (e) { this.log('事件通道塞文件失败: ' + e.message); chooser = null; }
        }
        for (let i = 0; i < 15; i++) {
          await sleep(200);
          if (chooser && chooser.backendNodeId) {
            try {
              await this.cdp('DOM.setFileInputFiles', { files: paths, backendNodeId: chooser.backendNodeId });
              await sleep(1400);
              if (await this._verifyAttachments(paths, before)) {
                return { ok: true, thumbs: n, fresh: n, generic: true };
              }
            } catch (e) {}
          }
          const arr = await this.js('(window.__WB ? __WB.fileInputs() : [])').catch(() => []);
          if (arr && arr.length && await this._setFilesNative(paths)) {
            await sleep(1400);
            if (await this._verifyAttachments(paths, before)) {
              this.log(`WorkBuddy 已上传 ${n} 个文件（DOM input 通道）`);
              return { ok: true, thumbs: n, fresh: n, generic: true };
            }
          }
        }
      }
    } finally {
      try { this.wc.debugger.off('message', onMessage); } catch (e) {}
      try { await this.cdp('Emulation.setFocusEmulationEnabled', { enabled: false }); } catch (e) {}
      if (intercepted) {
        try { await this.cdp('Page.setInterceptFileChooserDialog', { enabled: false }); } catch (e) {}
      }
      this.log('WorkBuddy 文件框事件捕获次数: ' + chooserSeen + '；CDP 事件样本: ' + JSON.stringify(cdpMethods.slice(0, 20)));
    }

    const dbg = await this.js('({inputs:(__WB.fileInputs()||[]).length,composer:__WB.composer(),debug:__WB.composerDebug(),tail:__WB.tail(300)})').catch(() => null);
    this.log('WorkBuddy 后台通道诊断: ' + JSON.stringify(dbg).slice(0, 4000));
    return { ok: false, err: '后台视图没接住文件（无常驻 input，点「+」不弹框，粘贴/拖放也进不了附件状态）' };
  }

  // ---------- 临时前台上传通道 ----------
  // 后台离屏视图里 WorkBuddy 的「+」是点不动的：既不弹系统文件框，粘贴/拖放
  // 也进不了它的 React 附件状态。唯一走得通的路是——把页面临时挂回主窗口，
  // 用原生鼠标事件点「+」，让它自己打开文件框（被 CDP 拦下），再把本地文件
  // 塞进那个真实 input。传完立刻送回后台窗口。

  /** 原生鼠标手势（真窗口里才有效；失败回退 CDP） */
  async _nativeClick(x, y) {
    x = Math.round(x); y = Math.round(y);
    try { this.wc.focus(); } catch (e) {}
    try {
      this.wc.sendInputEvent({ type: 'mouseMove', x, y });
      await sleep(60);
      this.wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
      await sleep(70);
      this.wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
      await sleep(180);
      return true;
    } catch (e) {
      this.log('原生鼠标事件失败，回退 CDP: ' + String(e && e.message || e));
      return this.clickAt(x, y);
    }
  }

  /** 监听 CDP 的 Page.fileChooserOpened（Electron 只发 'message' 事件） */
  _watchChooser() {
    let chooser = null;
    let seen = 0;
    const methods = [];
    const onMessage = (event, method, params) => {
      if (methods.length < 40) methods.push(method);
      if (method === 'Page.fileChooserOpened') {
        chooser = params || {};
        seen++;
        this.log('WorkBuddy 捕获系统文件选择框: ' + JSON.stringify(chooser).slice(0, 240));
      }
    };
    try { this.wc.debugger.on('message', onMessage); }
    catch (e) { this.log('CDP message 监听失败: ' + e.message); }
    return {
      get chooser() { return chooser; },
      get seen() { return seen; },
      methods,
      off: () => { try { this.wc.debugger.off('message', onMessage); } catch (e) {} }
    };
  }

  /**
   * 读 composer 里的「文件芯片」（WorkBuddy 真实附件形态）。
   * 17:21 实机日志里的形态是：`<span class="_tag_xxx _fileTag_xxx _inline">` +
   * `<svg aria-label="Remove 01.png">` —— 有文件名、有删除按钮，是平台自己的
   * 附件 state，跟浏览器粘贴出来的裸 blob <img> 完全是两回事。
   */
  async _chipSnapshot() {
    return await this.js(`(() => {
      const out = [];
      for (const el of document.querySelectorAll('[class*="fileTag"],[class*="file-tag"],svg[aria-label^="Remove "]')) {
        const aria = String((el.getAttribute && el.getAttribute('aria-label')) || '');
        const txt = (aria + ' ' + (el.innerText || el.textContent || '')).replace(/\\s+/g, ' ').trim();
        if (txt) out.push(txt.slice(0, 80));
      }
      return out;
    })()`).catch(() => []) || [];
  }

  /**
   * 清掉 composer 里残留的文件芯片。
   * 实测：点「新建任务」并不会清空已上传的附件（17:43 日志里新任务一开始就
   * 带着上一轮的 01.png / 01-1.png）。不清就会把旧图一起发出去，数量判据也
   * 会失真。只点带 `Remove <文件名>` 的删除键，不碰正文。
   */
  async _clearChips(real) {
    let total = 0;
    for (let round = 0; round < 5; round++) {
      const left = await this._chipSnapshot();
      if (!left.length) break;
      if (real) {
        // 真窗口里用 CDP 真实坐标点击：React 对 DOM dispatch 的 click 不响应
        // （17:47 实测点 24 次 DOM 事件，芯片一个没掉）。
        const items = await this.js(`(() => {
          const out = [];
          for (const el of document.querySelectorAll('svg[aria-label^="Remove "]')) {
            const btn = el.closest('button,[role="button"]') || el.parentElement || el;
            const r = btn.getBoundingClientRect();
            if (r.width < 4 || r.height < 4) continue;
            out.push({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) });
          }
          return out.slice(0, 10);
        })()`).catch(() => []) || [];
        if (!items.length) break;
        for (const it of items) {
          await this.clickAt(it.x, it.y);
          await sleep(450);
        }
        total += items.length;
        await sleep(500);
      } else {
        const n = await this.js(`(() => {
          let k = 0;
          for (const el of document.querySelectorAll('svg[aria-label^="Remove "]')) {
            const btn = el.closest('button,[role="button"]') || el.parentElement || el;
            let x = 0, y = 0;
            try {
              const r = btn.getBoundingClientRect();
              x = r.left + r.width / 2; y = r.top + r.height / 2;
            } catch (e) {}
            try {
              for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
                const down = type.indexOf('down') >= 0;
                btn.dispatchEvent(new MouseEvent(type, {
                  bubbles: true, cancelable: true, view: window,
                  clientX: x, clientY: y, button: 0, buttons: down ? 1 : 0
                }));
              }
              k++;
            } catch (e) {}
          }
          return k;
        })()`).catch(() => 0);
        total += n;
        await sleep(700);
        if (!n) break;
      }
    }
    if (total) {
      const left = await this._chipSnapshot();
      this.log('WorkBuddy 清残留附件芯片：点了 ' + total + ' 次，剩余 ' + left.length + ' 条');
    }
    return total;
  }

  /**
   * 附件校验。
   *  1) 输入框之外的附件卡片（含本次文件名）；
   *  2) 输入框之外、带上传语义父容器的 blob 缩略图；
   *  3) `allowChips` 时：composer 里的 fileTag 芯片数量比上传前多。
   *
   * 为什么芯片要分通道：
   *  - 后台「粘贴/拖放」产生的芯片是**引用标记**（17:47 实测：芯片从 2 变 4，
   *    判成功发了请求，AI 回「只有纯文本，没有实际附上图片文件」）→ 不认；
   *  - 前台「+ → 添加文件 → 本地文件」走的是平台真实文件选择（17:59 截图：
   *    右侧直接打开了 01-1.png 预览面板，输入框新增 01-4/01-5 芯片）→ 认。
   *  即使按 3) 判成功，发送后还有一道 AI 回复兜底（说没图就明确失败、不续跑）。
   */
  async _verifyAttachments(paths, before, opts) {
    const allowChips = !!(opts && opts.allowChips);
    const names = (paths || []).map(p => path.basename(p));
    const beforeCount = (before || []).length;
    const acc = await this.js(`(() => {
      const names = ${JSON.stringify(names)};
      const strict = [];
      for (const el of document.querySelectorAll('[class*="attach"],[class*="file-card"],[class*="file-item"],[class*="upload-item"],[class*="chip"],[class*="file-chip"],[data-file]')) {
        if (el.closest('[contenteditable="true"],[contenteditable="plaintext-only"]')) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 12 || r.height < 10 || r.width > 420) continue;
        const s = (el.innerText || '').trim();
        if (s && s.length < 80 && names.some(n => s.indexOf(n) >= 0)) strict.push(s.slice(0, 50));
      }
      // 缩略图卡片：输入框之外、尺寸像图标的 blob 图，且父容器 class 带上传语义词
      const thumbs = [];
      for (const img of document.querySelectorAll('img[src^="blob:"]')) {
        if (img.closest('[contenteditable="true"],[contenteditable="plaintext-only"]')) continue;
        const r = img.getBoundingClientRect();
        if (r.width < 24 || r.width > 200) continue;
        const host = img.closest('[class*="attach"],[class*="upload"],[class*="file"],[class*="thumb"],[class*="preview"]');
        if (!host) continue;
        if (host.closest('[contenteditable="true"]')) continue;
        if (host.innerText && host.innerText.length > 120) continue;
        thumbs.push((host.innerText || '').trim().slice(0, 40));
      }
      // 文件芯片：平台自己的附件组件（在 contenteditable 内也算），只数数量
      const chips = [];
      for (const el of document.querySelectorAll('[class*="fileTag"],[class*="file-tag"],svg[aria-label^="Remove "]')) {
        const aria = String((el.getAttribute && el.getAttribute('aria-label')) || '');
        const txt = (aria + ' ' + (el.innerText || el.textContent || '')).replace(/\\s+/g, ' ').trim();
        if (txt) chips.push(txt.slice(0, 60));
      }
      return { strict: strict.slice(0, 6), thumbs: thumbs.slice(0, 6), chips: chips.slice(0, 24) };
    })()`).catch(() => null);
    if (!acc) return false;
    const chipCount = (acc.chips || []).length;
    const hit = (acc.strict && acc.strict.length) || (acc.thumbs && acc.thumbs.length >= Math.min(2, (paths || []).length));
    const chipOk = allowChips && chipCount > beforeCount;
    // 前台轮询很密，只在"有结论或芯片数变了"时打日志，别刷屏
    if (hit || chipOk || chipCount !== beforeCount) {
      this.log('WorkBuddy 附件校验: ' + JSON.stringify({
        strict: acc.strict, thumbs: acc.thumbs, chips: chipCount, beforeCount,
        allowChips, ok: !!(hit || chipOk)
      }));
    }
    if (hit) return true;
    if (chipOk) {
      this.log('WorkBuddy 文件框通道已把文件交给工作台（芯片 +' + (chipCount - beforeCount) + ' 条），发送后由 AI 回复确认是否真带图');
      return true;
    }
    return false;
  }

  async _uploadForeground(paths) {
    const host = this.host;
    if (!host || typeof host.showForUpload !== 'function') {
      this.log('宿主不支持临时前台上传（showForUpload 缺失）');
      return null;
    }
    if (!this.accId) { this.log('临时前台上传缺少账号 id'); return null; }
    // 后台通道可能刚粘贴出一堆「引用芯片」，先清掉再走真上传，别让它们混进消息。
    // 前台用真实坐标点击才清得掉（DOM 事件 React 不认）。
    try { await this._clearChips(true); } catch (e) {}
    const before = await this._chipSnapshot();

    let shown = false;
    let watcher = null;
    let intercepted = false;
    let forcedVp = false;
    try {
      this.log('WorkBuddy 转入临时前台上传：页面挂回主窗口，用真实鼠标手势点「+」');
      shown = host.showForUpload(this.accId);
      if (!shown) { this.log('临时前台上传失败：页面挂不到主窗口'); return null; }
      await sleep(1000);
      try { this.wc.focus(); } catch (e) {}
      const vis = await this.js('document.visibilityState').catch(() => 'unknown');
      let vp = await this.js('({w:innerWidth,h:innerHeight})').catch(() => null);
      this.log('临时前台 · 可见性=' + vis + ' 视口=' + JSON.stringify(vp));
      if (vis !== 'visible') this.log('警告：页面仍被判为不可见，真人手势可能仍然打空');
      // 17:55 实测：窗口隐藏/最小化时视图只有 400x300，页面按小窗重排，
      // 「+」跑到 (45,267)，点击全打空。这里兜底强制成正常桌面视口再点。
      if (vp && (Number(vp.w) < 900 || Number(vp.h) < 600)) {
        try {
          await this.cdp('Emulation.setDeviceMetricsOverride', {
            width: 1500, height: 940, deviceScaleFactor: 1, mobile: false
          });
          await sleep(500);
          const vp2 = await this.js('({w:innerWidth,h:innerHeight})').catch(() => null);
          this.log('临时前台视口过小（' + vp.w + 'x' + vp.h + '），已强制到 ' + JSON.stringify(vp2));
          if (vp2) vp = vp2;
          forcedVp = true;
        } catch (e) { this.log('强制视口失败: ' + e.message); }
      }

      try {
        await this.cdp('Page.setInterceptFileChooserDialog', { enabled: true });
        intercepted = true;
      } catch (e) { this.log('文件框拦截不可用: ' + e.message); }
      watcher = this._watchChooser();

      // 前台布局可能和后台不同，坐标每次重取
      const entry = await this.js('(window.__WB ? __WB.uploadEntry() : null)').catch(() => null);
      this.log('临时前台 · 「+」坐标: ' + JSON.stringify(entry));
      if (!entry) return null;

      await this._nativeClick(entry.x, entry.y);
      await sleep(800);

      // 点「+」（更多操作）→「添加文件」→ 子菜单「本地文件」→ 系统文件框。
      // 17:57 截图证实：「添加文件」只是展开二级菜单，真正打开文件框的是
      // 「本地文件」。所以这里要逐级点下去，每点一层都看文件框有没有被拦到。
      if (!watcher.chooser) {
        const clicked = new Set();
        for (let level = 0; level < 3 && !watcher.chooser; level++) {
          let menus = [];
          for (let i = 0; i < 6; i++) {
            menus = await this.js('(window.__WB ? __WB.uploadMenu() : [])').catch(() => []);
            menus = (menus || []).filter(m => m && m.t && !clicked.has(m.t));
            if (menus.length) break;
            await sleep(400);
          }
          this.log('临时前台 · 菜单项(第' + (level + 1) + '层): ' + JSON.stringify(menus).slice(0, 400));
          if (!menus.length) break;
          // 优先点最终项（本地文件 / 从电脑上传…），别再回头点「添加文件」展开
          const target = menus.find(m => /本地文件|从电脑|选择文件|上传文件|上传图片|添加图片|添加附件/.test(m.t)) || menus[0];
          clicked.add(target.t);
          await this._nativeClick(target.x, target.y);
          await sleep(1300);
        }
      }

      // 等文件框事件；同时兜底新挂上的 input
      for (let i = 0; i < 22; i++) {
        if (watcher.chooser && watcher.chooser.backendNodeId) {
          try {
            await this.cdp('DOM.setFileInputFiles', { files: paths, backendNodeId: watcher.chooser.backendNodeId });
            await sleep(1600);
            if (await this._verifyAttachments(paths, before, { allowChips: true })) {
              this.log(`WorkBuddy 已上传 ${paths.length} 个文件（临时前台 · 系统文件框）`);
              return { ok: true, thumbs: paths.length, fresh: paths.length, generic: true };
            }
          } catch (e) { this.log('临时前台塞文件失败（事件通道）: ' + e.message); }
        }
        const arr = await this.js('(window.__WB ? __WB.fileInputs() : [])').catch(() => []);
        if (arr && arr.length && await this._setFilesNative(paths)) {
          await sleep(1600);
          if (await this._verifyAttachments(paths, before, { allowChips: true })) {
            this.log(`WorkBuddy 已上传 ${paths.length} 个文件（临时前台 · DOM input）`);
            return { ok: true, thumbs: paths.length, fresh: paths.length, generic: true };
          }
        }
        await sleep(320);
      }
      this.log('临时前台通道未成功：文件框捕获=' + watcher.seen + ' 次；CDP 事件样本=' + JSON.stringify(watcher.methods.slice(0, 20)));
      return null;
    } catch (e) {
      this.log('临时前台上传异常: ' + String(e && e.message || e));
      return null;
    } finally {
      if (watcher) watcher.off();
      if (forcedVp) { try { await this.cdp('Emulation.clearDeviceMetricsOverride'); } catch (e) {} }
      if (intercepted) {
        try { await this.cdp('Page.setInterceptFileChooserDialog', { enabled: false }); } catch (e) {}
      }
      if (shown) {
        try { host.hideAfterUpload(this.accId); this.log('WorkBuddy 上传结束，页面已送回后台'); } catch (e) {}
      }
    }
  }

  /**
   * 上传总入口：先走后台通道（不打扰用户），不行再临时挂主窗口走真手势。
   * 两条都失败就明确报失败，绝不冒充成功（否则会假运行 + 无限续跑）。
   */
  async uploadFiles(paths) {
    if (!paths || !paths.length) return { ok: false, err: '没有文件' };

    // 上一轮若把侧栏「资料库」误当上传菜单点进去，页面会停在子路由，
    // 之后每轮继续盲点 → 用户看到「一直在进资料库」。上传前先拉回工作台。
    try {
      const base = this.provider && (this.provider.chatUrl || this.provider.loginUrl);
      const cur = String(this.wc.getURL() || '');
      if (base && cur && /\/(library|space|knowledge|files|drive|docs|resource|wiki)\b/i.test(cur)) {
        this.log('WorkBuddy 上传前发现页面已离开工作台: ' + cur + '，先导航回去');
        await this._navLoad(String(base));
        await sleep(1600);
      }
    } catch (e) {}

    // 新任务里常带着上一轮的附件芯片（「新建任务」不清空 composer），
    // 先清干净，否则会把旧图一起发出去、数量判据也会失真。
    try { await this._clearChips(); } catch (e) {}

    const before = await this._chipSnapshot();
    if (before.length) this.log('WorkBuddy 上传前已有文件芯片: ' + JSON.stringify(before.slice(0, 6)));

    // 1) 常驻 input（有些版本会留一个隐藏 input）
    const inputs = await this.js('(window.__WB ? __WB.fileInputs() : [])').catch(() => []);
    if (inputs && inputs.length && await this._setFilesNative(paths)) {
      await sleep(1400);
      if (await this._verifyAttachments(paths, before)) {
        return { ok: true, thumbs: paths.length, fresh: paths.length, generic: true };
      }
      this.log('常驻 input 塞文件后没出现附件卡片，继续走其它通道');
    }

    // 2) 后台通道
    let bg = null;
    try { bg = await this._uploadBackground(paths); } catch (e) { this.log('后台通道异常: ' + String(e && e.message || e)); }
    if (bg && bg.ok) return bg;

    // 3) 临时前台上传（会短暂把页面挂到主窗口）
    const fg = await this._uploadForeground(paths);
    if (fg && fg.ok) return fg;

    const dbg = await this.js('({inputs:(__WB.fileInputs()||[]).length,composer:__WB.composer(),debug:__WB.composerDebug(),tail:__WB.tail(300)})').catch(() => null);
    this.log('WorkBuddy 上传诊断: ' + JSON.stringify(dbg).slice(0, 4000));
    return {
      ok: false,
      err: 'WorkBuddy 没接住参考图：后台离屏视图点不动「+」，临时挂主窗口用真实手势也没拿到附件卡片。'
        + '它是纯文字工作台，建议改用「文生图 / 文生视频」任务，或换成豆包账号传图'
    };
  }

  // WorkBuddy 里没有豆包的「图像生成 / 视频生成」技能面板
  async ensureChatMode() { return null; }

  async clickDownload(anchor) {
    if (!anchor) return false;
    await this.clickAt(anchor.x, anchor.y);
    await sleep(600);
    const list = await this.js('(window.__WB ? __WB.downloadEntries() : [])').catch(() => []);
    if (Array.isArray(list) && list.length) {
      const t = { x: anchor.x, y: anchor.y };
      let best = null;
      for (const it of list) {
        if (!it || typeof it.x !== 'number') continue;
        const d = Math.abs(it.x - t.x) + Math.abs(it.y - t.y);
        if (d > 520) continue;
        if (!best || d < best.d) best = { x: it.x, y: it.y, d: d };
      }
      if (best) {
        await this.clickAt(best.x, best.y);
        this.log('已点击 WorkBuddy 产物下载入口');
        return true;
      }
    }
    return super.clickDownload(anchor);
  }
}

module.exports = { WorkBuddyDriver };
