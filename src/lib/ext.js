// ============================================================
//  扩展层：任务存储 / IPC / 下载路由 / 界面模式 / 流水线装配
//  由 main.js 在完成自身函数定义后调用 create(deps) 装配
// ============================================================
const fs = require('fs');
const path = require('path');
const { ipcMain, shell, session, dialog, app } = require('electron');
const { pathToFileURL } = require('url');
const { Store } = require('./store');
const { Pipeline } = require('./pipeline');
const { DEFAULT_ANCHORS } = require('./driver');
const { collectMedia, emptyHint, readDocText } = require('./media');

function ensureDir(d) { fs.mkdirSync(d, { recursive: true }); return d; }
function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

function create(deps) {
  const {
    app, USER_DIR, DOWNLOAD_DIR, log,
    loadAccounts, saveAccounts, setActiveAccount, createViewForAccount, viewPool, badges,
    pushToRenderer, getActiveId, getContentBounds,
    leaseView, releaseView, takeoverView, isLeased, getAutoId, setAutoId, ensureWorkerWin,
    leasedIds
  } = deps;

  const TASKS_DIR = path.join(USER_DIR, 'tasks');
  const store = new Store(TASKS_DIR);

  // ---------- 配置 ----------
  const CONFIG_FILE = path.join(USER_DIR, 'config.json');
  const DEFAULT_CONFIG = {
    chatUrl: 'https://www.doubao.com/chat/',
    imageMode: 'doubao',
    anchors: {},
    autoSwitchToBoard: true,
    keepBoardFront: true // 任务看板留在前台，豆包页面挪到窗口外后台执行
  };
  let config = { ...DEFAULT_CONFIG };
  try {
    ensureDir(USER_DIR);
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
    config = { ...DEFAULT_CONFIG, ...raw, anchors: { ...(raw.anchors || {}) } };
  } catch (e) {
    try { ensureDir(USER_DIR); fs.writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULT_CONFIG, null, 2), 'utf-8'); } catch (e2) {}
  }

  // ---------- 下载等待器 ----------
  const downloadWaiters = new Map(); // accountId -> [ {dir, resolve, timer, path} ]

  function pickDownloadPath(accountId, filename) {
    const arr = downloadWaiters.get(accountId);
    if (!arr || !arr.length) return null;
    const w = arr[0];
    ensureDir(w.dir);
    let base = filename || ('dl-' + Date.now());
    let p = path.join(w.dir, base);
    let i = 1;
    while (fs.existsSync(p)) {
      const ext = path.extname(base), stem = path.basename(base, ext);
      p = path.join(w.dir, `${stem}(${i})${ext}`);
      i++;
    }
    w.path = p;
    return p;
  }

  function onDownloadDone(accountId, savePath, state) {
    const arr = downloadWaiters.get(accountId);
    if (!arr || !arr.length) return;
    const w = arr[0];
    if (state === 'completed') {
      arr.shift();
      clearTimeout(w.timer);
      w.resolve({ path: savePath });
    } else if (state === 'interrupted') {
      arr.shift();
      clearTimeout(w.timer);
      w.resolve(null);
    }
  }

  function waitDownload(accountId, dir, timeoutMs) {
    let w = null;
    const p = new Promise((resolve) => {
      w = { dir, resolve, timer: null, path: null };
      w.timer = setTimeout(() => {
        const arr = downloadWaiters.get(accountId) || [];
        const i = arr.indexOf(w);
        if (i >= 0) arr.splice(i, 1);
        resolve(null);
      }, timeoutMs);
      const arr = downloadWaiters.get(accountId) || [];
      arr.push(w);
      downloadWaiters.set(accountId, arr);
    });
    // 允许提前撤销（比如压根没点到下载按钮），避免占着队列吞掉下一次下载
    p.cancel = () => {
      try {
        clearTimeout(w.timer);
        const arr = downloadWaiters.get(accountId) || [];
        const i = arr.indexOf(w);
        if (i >= 0) arr.splice(i, 1);
        w.resolve(null);
      } catch (e) {}
    };
    return p;
  }

  /** 页面最近请求过的视频地址（播放器点不开时的兜底） */
  function recentMp4(accountId, maxAgeMs = 3 * 60 * 1000) {
    try {
      const ses = session.fromPartition('persist:' + accountId);
      const arr = (ses.__mp4 || []).filter(x => Date.now() - x.at < maxAgeMs);
      return arr.length ? arr[arr.length - 1].url : null;
    } catch (e) { return null; }
  }

  /**
   * 扫目录找「这次之后才落盘」的内容文件。
   * 用途：豆包的下载有时不经过等待器（点了下载，40 秒后才真正开始写盘，
   * 等待器已经超时退出），文件就静静躺在 downloads\账号 里 —— 这时候只能靠扫目录捡回来。
   * @param {string[]} dirs 额外目录（任务目录等）
   * @param {number} sinceMs 只认这个时间点之后修改过的文件
   * @returns {{path:string,mtime:number,size:number}[]} 按时间倒序
   */
  function findRecentDownload(accountId, dirs, sinceMs, kind) {
    const out = [];
    const isVid = kind === 'video';
    const re = isVid ? /\.(mp4|mov|webm|m4v)$/i : /\.(png|jpe?g|webp|gif)$/i;
    const min = isVid ? 200 * 1024 : 8 * 1024;
    const roots = (dirs || []).filter(Boolean);
    try { roots.push(path.join(DOWNLOAD_DIR, accountId || '_通用')); } catch (e) {}
    try { roots.push(DOWNLOAD_DIR); } catch (e) {}
    const seen = new Set();
    for (const d of roots) {
      let list = [];
      try { list = fs.readdirSync(d); } catch (e) { continue; }
      for (const f of list) {
        if (!re.test(f)) continue;
        const p = path.join(d, f);
        if (seen.has(p)) continue;
        seen.add(p);
        try {
          const st = fs.statSync(p);
          if (!st.isFile() || st.size < min) continue;
          if (st.mtimeMs < sinceMs) continue;
          out.push({ path: p, mtime: st.mtimeMs, size: st.size });
        } catch (e) {}
      }
    }
    out.sort((a, b) => b.mtime - a.mtime);
    return out;
  }

  async function fetchToFile(accountId, url, outPath) {
    try {
      const ses = session.fromPartition('persist:' + accountId);
      const res = await ses.fetch(url);
      if (!res.ok) return false;
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(outPath, buf);
      return true;
    } catch (e) { log('fetchToFile 失败: ' + e.message); return false; }
  }

  // ---------- 界面模式：任务看板 / 豆包页面 ----------
  // 页面平时挂在「后台执行窗口」里跑（离屏、不抢焦点），主窗口只显示看板。
  // 只有用户主动点「显示豆包页面」时，才把那个页面挪到主窗口里来。
  let uiMode = 'tasks';
  // 用户明确要看哪个号（旧项目第 30 条）。没有它的时候，「看页面」只能退而求其次去猜
  // 流水线正在跑的号 —— 多任务并发时就会点 A 显示 B（点了没反应的经典表现）。
  // 优先级：调用方显式给的 accountId > 这个焦点 > 正在跑的号 > 侧栏当前选中的号。
  let focusAccountId = null;

  function setUiMode(arg, explicitId) {
    // 兼容两种调用：setUiMode('doubao') 与 setUiMode({ mode:'doubao', accountId })。
    const opt = (arg && typeof arg === 'object') ? arg : { mode: arg };
    const want = String(opt.accountId || explicitId || '');
    const quiet = opt.quiet === true;   // 调用方自己已经给过提示时，别再弹一遍
    uiMode = (opt.mode === 'doubao') ? 'doubao' : 'tasks';
    const win = deps.mainWindow();
    if (!win) return uiMode;
    if (uiMode === 'tasks') {
      // 回看板就清掉焦点：下次进页面重新按当时的任务/选中号挑，别记着上一次的
      focusAccountId = null;
      // 先把主窗口上挂着的页面摘掉（不管是哪个号）
      deps.detachView();
      // 被任务占用的号：页面必须回到后台窗口，不能就这么摘掉变 hidden。
      // 这里要对**所有**被占用的号做，不只「正在跑的那一个」—— 用户连着看了
      // A、B 两个执行中的号时，只送回一个，另一个就会留在主窗口摘下来的状态，
      // 渲染进程变 hidden → 那条任务的输入框退化成不可交互副本，写不进字。
      for (const id of (leasedIds ? leasedIds() : [])) {
        try { if (isLeased(id)) leaseView(id, { mode: 'worker', silent: true }); } catch (e) {}
      }
      return uiMode;
    }
    // 用户明确点的那个号优先；其次才是「流水线正在跑的那个号」
    const id = want || focusAccountId || getAutoId() || getActiveId();
    if (want) focusAccountId = want;
    if (!id) return uiMode;
    if (isLeased(id)) {
      // 用户明确要看正在跑的页面：接管到前台，同时提醒会打断任务
      takeoverView(id);
      const acc = loadAccounts().find(a => a.id === id);
      if (!quiet) {
        pushToRenderer('task:toast', {
          text: '已把「' + (acc ? acc.label : '豆包') + '」页面调到前台，手动操作可能打断正在执行的任务'
        });
      }
    } else {
      setActiveAccount(id);
    }
    return uiMode;
  }

  // ---------- 账号 ----------
  //
  // 「平台开关」在这里生效：用户在账号页打开了某个平台的开关（providers:setActive），
  // 调度层只看得见这个平台的账号，其他平台一个都不派，避免两个平台抢同一批任务、
  // 或者视频任务被塞给只会聊天的平台。
  //
  // 两个例外必须放行，否则正在跑的任务会被自己的开关打断：
  //   ① 已经在跑的号（pipeline.runs）—— 中途切开关不能让任务失去自己的页面；
  //   ② 开关指向的平台不存在了 —— ProviderStore.getActive() 已经兜底成 ''。
  function activePlatform() {
    try {
      return (deps.providerStore && deps.providerStore.getActive) ? deps.providerStore.getActive() : '';
    } catch (e) { return ''; }
  }

  function accountsForPipeline() {
    const today = todayKey();
    const only = activePlatform();
    const busy = new Set();
    try { if (pipeline && pipeline.busyIds) for (const id of pipeline.busyIds()) busy.add(id); } catch (e) {}
    return require('./providers').filterByActive(loadAccounts(), only, busy)
      .map(a => ({
        ...a,
        badge: a.pending ? 'pending'
          : (a.quotaDate === today ? 'quota' : (badges.get(a.id) || 'online'))
      }));
  }

  const todayKey = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  // 记下「这个号今天的视频额度用完了」，选中账号时自动跳过它（第二天自动恢复）
  function markQuota(accountId, note) {
    const list = loadAccounts();
    const a = list.find(x => x.id === accountId);
    if (!a) return false;
    a.quotaDate = todayKey();
    a.quotaNote = note || '今日视频额度已用完';
    try { saveAccounts(list); } catch (e) {}
    pushToRenderer('accounts:changed', { id: accountId, quota: a.quotaNote });
    log(`[账号] ${a.label || accountId} 标记为今日额度用完`);
    return true;
  }

  // 反向操作：真的确认这个号又有额度了（比如当天开通了订阅）才清标记。
  // **当前没有任何自动路径会调它** —— 教训：「页面没看到横幅」不等于「有额度」，
  // 横幅只在被拒的那条对话里出现，切到新对话/重启后页面干干净净，一按键就把
  // 真没额度的号全清成「在线」，调度立刻把它们派出去，又白等到超时。
  // 要清，必须是人工确认过的单号操作（侧栏右键徽标 / 「额度核对」不解封）。
  function clearQuota(accountId, why) {
    const list = loadAccounts();
    const a = list.find(x => x.id === accountId);
    if (!a || !a.quotaDate) return false;
    delete a.quotaDate;
    delete a.quotaNote;
    try { saveAccounts(list); } catch (e) {}
    pushToRenderer('accounts:changed', { id: accountId, quota: '' });
    log(`[账号] ${a.label || accountId} 额度标记已清除（${why || '人工解除'}）`);
    return true;
  }

  // 额度巡检只对豆包号有意义：Look 支持自建平台（WorkBuddy / 通用网页），
  // 它们没有「今日视频生成额度」这个概念，误标会把好号永久跳过。
  // 判据与 main.js 一致：providerId 为空或 doubao 视为豆包。
  function isDoubaoAccount(acc) {
    if (!acc) return false;
    let prov = null;
    try { prov = deps.providerOf ? deps.providerOf(acc) : null; } catch (e) { prov = null; }
    if (!prov) return !acc.providerId || acc.providerId === 'doubao';
    return prov.kind === 'doubao';
  }

  // ---------- 额度核对 ----------
  // 为什么必须整页扫：额度用完的提示是**对话里的系统提示块**（下面挂「开通豆包订阅」），
  // 既不是 message_text_content，也不一定是最后一条消息 —— 只在跑任务时读 lastMsg
  // 才碰得到它，号闲着的时候侧栏就一直显示「在线」，调度继续往没额度的号上派任务。
  //   · 自动巡检（启动后 + 每 5 分钟）和手动核对都**只增不清**：
  //     页面挂着横幅 = 这个号今天确实没额度 → 标成「今日额度用完」。
  //   · 反过来不成立：页面没横幅**不代表**有额度。所以「核对」不能用「没看到提示」解封。
  //   · 标记只按天失效：quotaDate 一到第二天自动不算（豆包额度每天刷新）。
  const quotaAuditAt = new Map();
  let quotaAuditing = false;

  async function auditQuota({ ids = null, reason = '定时核对' } = {}) {
    if (quotaAuditing) return { skipped: true, checked: 0, marked: [], cleared: [] };
    quotaAuditing = true;
    const { Driver } = require('./driver');
    const today = todayKey();
    const out = { checked: 0, marked: [], cleared: [], quiet: 0, skipped: 0 };
    try {
      const list = loadAccounts();
      const targets = (Array.isArray(ids) && ids.length ? ids : list.map(a => a.id))
        .filter(id => viewPool.has(id));
      for (const id of targets) {
        const acc = list.find(a => a.id === id);
        if (!acc || acc.pending) { out.skipped++; continue; }
        if (!isDoubaoAccount(acc)) { out.skipped++; continue; }
        // 只有「定时核对」受 60s 节流限制：启动核对 / 手动核对都要真的看一眼，
        // 否则启动那一刻所有号刚被页面加载核过，全被跳过 → 一行日志都没有，等于没核。
        if (reason === '定时核对' && Date.now() - (quotaAuditAt.get(id) || 0) < 60000) { out.skipped++; continue; }
        const view = viewPool.get(id);
        if (!view || !view.webContents || view.webContents.isDestroyed()) { out.skipped++; continue; }
        let r = null;
        try {
          const drv = new Driver(view, { log: () => {}, accountId: id });
          r = await drv.quotaBanner();
        } catch (e) { r = null; }
        quotaAuditAt.set(id, Date.now());
        if (!r) { out.skipped++; continue; }
        out.checked++;
        if (r.hit) {
          if (acc.quotaDate !== today) {
            markQuota(id, '今日视频生成额度已用完（页面提示）');
            out.marked.push(acc.label || id);
          }
        } else {
          // 页面没横幅：**什么都不做**（没提示 ≠ 有额度，绝不能解封）
          out.quiet++;
        }
      }
    } catch (e) {
      log('[额度核对] 异常: ' + (e && e.message || e));
    } finally { quotaAuditing = false; }
    // 每次核对都留一行日志：没变化也打，方便在 app-run.log 里确认「核对真的跑了」
    if (out.checked > 0 || reason === '手动核对') {
      log(`[额度核对] ${reason}：检查 ${out.checked} 个账号（跳过 ${out.skipped} 个），页面明确提示额度用完 ${out.marked.length} 个`
        + (out.marked.length ? `（${out.marked.join('、')}）` : '')
        + `，页面无提示 ${out.quiet} 个（不代表有额度，保持原状态）`);
    }
    return out;
  }

  // 启动后 60 秒（视图逐个预热 + 页面加载完）先核一遍，之后每 5 分钟一遍；只增不清。
  // 25s 太早：视图是一个个建的，最后几个还没建出来就核完了。
  setTimeout(() => { auditQuota({ reason: '启动核对' }).catch(() => {}); }, 60000).unref();
  setInterval(() => { auditQuota({ reason: '定时核对' }).catch(() => {}); }, 5 * 60 * 1000).unref();

  // 标记「不能出片」的坏号：组织版「豆包工作」工作台 / 豆包明确回「当前界面不能生成视频」。
  // 只写运行期 badge（不落盘、不删号）：用户切回个人空间 / 重启后重新检测即可恢复。
  function markBadAccount(accountId, badge) {
    if (!['workspace', 'novideo'].includes(badge)) return false;
    try {
      badges.set(accountId, badge);
      pushToRenderer('badge:update', { id: accountId, status: badge });
      pushToRenderer('accounts:changed', { reason: 'bad-account' });
      log(`[账号] ${accountId} 标记为 ${badge}（调度自动跳过）`);
      return true;
    } catch (e) { return false; }
  }

  /**
   * 用户点「继续」时给运行期坏号一次翻身机会。
   * badge 是运行期缓存：用户可能已经在页面上切回个人空间，但不重新检测会一直跳过这个号，
   * 结果点了继续还是「所有账号都不可用」。这里重探一次组织版，并放开 novideo（靠重跑验证）。
   */
  async function recheckBadBadges() {
    const bad = loadAccounts().filter(a => {
      const b = badges.get(a.id);
      return b === 'workspace' || b === 'novideo';
    });
    if (!bad.length) return 0;
    bad.forEach(a => { if (badges.get(a.id) === 'novideo') badges.set(a.id, 'online'); });
    if (deps.checkWorkspaceBadge) {
      for (const a of bad) { try { await deps.checkWorkspaceBadge(a.id); } catch (e) {} }
    }
    pushToRenderer('accounts:changed', { reason: 'recheck-bad' });
    log(`[账号] 重新检测 ${bad.length} 个不可用账号（组织版 / 未识别视频生成）`);
    return bad.length;
  }

  function getRotation() {
    return Number(deps.getPrefs().rotationIndex || 0);
  }  function setRotation(n) {
    deps.getPrefs().rotationIndex = n;
    deps.savePrefs();
  }

  async function ensureView(accountId) {
    if (!viewPool.has(accountId)) {
      const acc = loadAccounts().find(a => a.id === accountId);
      if (!acc) throw new Error('账号不存在');
      viewPool.set(accountId, createViewForAccount(acc));
      await new Promise(r => setTimeout(r, 1200));
    }
    return viewPool.get(accountId);
  }

  function viewOf(accountId) { return viewPool.get(accountId); }

  // ---------- 流水线 ----------
  const pipeline = new Pipeline({
    store,
    // 完整投影：pipeline 推 task:update 时也走 pubTask，否则产出区会在任务跑完
    // 后被不带 media 的对象覆盖（2026-11-30 面具任务 0 FILES 根因）。
    pub: (t) => pubTask(t),
    // 平台查询：任务绑的账号属于哪个 AI 平台（豆包 / 用户自己加的）
    providerOf: (acc) => {
      try { return deps.providerOf ? deps.providerOf(acc) : null; } catch (e) { return null; }
    },
    log: (m) => log('[流水线] ' + m),
    emit: (ch, payload) => {
      pushToRenderer(ch, payload);
      if (ch === 'task:update' && payload && config.autoSwitchToBoard && uiMode === 'doubao' &&
        ['review', 'failed', 'done'].indexOf(payload.status) >= 0) {
        setUiMode('tasks');
        pushToRenderer('ui:mode', { mode: 'tasks' });
      }
    },
    accounts: accountsForPipeline,
    // 给调度层报「现在只开了哪个平台的开关」，用于把「等不到号」的原因说清楚
    activeProvider: activePlatform,
    markQuota,
    markBadAccount,
    // 任务开始：把该账号页面「租」给后台执行窗口。
    // 注意：这里不再切换主窗口的显示账号——用户在看什么就看什么，互不干扰。
    setActive: (id) => {
      setAutoId(id);
      try { leaseView(id, { mode: 'worker' }); } catch (e) { log('转入后台执行失败: ' + e.message); }
      pushToRenderer('active:changed', { id, background: true });
    },
    releaseAccount: (id) => {
      try { releaseView(id); } catch (e) {}
      pushToRenderer('active:changed', { id, background: false });
    },
    // 需要人来过验证：把正在跑的页面摆到主窗口（这是唯一会「占屏」的时机，且必须让人看到）
    showAuto: (id) => {
      const ok = takeoverView(id);
      if (ok) {
        uiMode = 'doubao';
        pushToRenderer('ui:mode', { mode: 'doubao' });
      }
      return ok;
    },
    hideAuto: () => {
      const id = getAutoId();
      if (id) {
        if (isLeased(id)) leaseView(id, { mode: 'worker' });
        else deps.detachView(id);
      }
      uiMode = 'tasks';
      pushToRenderer('ui:mode', { mode: 'tasks' });
    },
    // 「临时前台」上传通道：WorkBuddy 这类工作台只有在真窗口里点「+」才会
    // 弹系统文件框，后台离屏视图既不弹框也收不到原生手势。把页面借到主窗口
    // 几秒钟，传完立刻送回后台，用户当前所在板块不变。
    showForUpload: (id) => {
      // 先把主窗口真正显示出来：隐藏/最小化时 getContentBounds() 只有几百像素，
      // 视图会按 400x300 布局，页面里所有坐标全变形，点「+」必然点空（17:55 实测）。
      let w = null;
      try { w = deps.mainWindow && deps.mainWindow(); } catch (e) {}
      if (w && !w.isDestroyed()) {
        try { if (w.isMinimized()) w.restore(); } catch (e) {}
        try { if (!w.isVisible()) w.show(); } catch (e) {}
        try { w.focus(); } catch (e) {}
      }
      const ok = takeoverView(id);
      if (ok) {
        pushToRenderer('view:temp', { id, on: true });
        // 窗口刚显示时的那一帧尺寸还没稳定，稍后再校准一次
        setTimeout(() => {
          try {
            const v = viewOf(id);
            if (v && w && !w.isDestroyed()) v.setBounds(deps.getContentBounds());
          } catch (e) {}
        }, 150);
      } else {
        log('临时前台上传失败：页面挂不到主窗口');
      }
      return ok;
    },
    hideAfterUpload: (id) => {
      pushToRenderer('view:temp', { id, on: false });
      try {
        if (isLeased(id)) leaseView(id, { mode: 'worker', silent: true });
        else deps.detachView(id);
      } catch (e) { log('上传后送回后台失败: ' + e.message); }
    },
    ensureView,
    getAutoId: () => getAutoId(),
    // 关键：绝不再把主窗口 pop 到前台抢用户焦点。
    // 页面在后台执行窗口里，只要那个窗口是 shown 的，页面就一直 visible。
    ensureWindow: () => {
      try {
        const w = ensureWorkerWin();
        if (w) { try { w.webContents.setBackgroundThrottling(false); } catch (e) {} }
      } catch (e) { log('后台窗口就绪失败: ' + e.message); return false; }
      return true;
    },
    view: viewOf,
    waitDownload,
    fetchToFile,
    recentMp4,
    findRecentDownload,
    downloadDir: () => DOWNLOAD_DIR,
    config: {
      chatUrl: config.chatUrl,
      anchors: { ...DEFAULT_ANCHORS, ...(config.anchors || {}) }
    },
    getRotation,
    setRotation
  });

  function pubTask(t) {
    const { _drv, ...rest } = t;
    const dir = path.join(TASKS_DIR, 'files', t.id);
    return {
      ...rest,
      dir,
      thumb: (t.images && t.images[0])
        ? (t.images[0].processed || t.images[0].src)
        : null,
      videoUrl: t.video ? pathToFileURL(t.video).href : null,
      imageUrl: t.image ? pathToFileURL(t.image).href : null,
      outputs: (t.outputs || []).map(o => ({ ...o, url: fileUrl(o.path) })),
      // 统一产出清单（含白底主图 / 提示词脚本文档），渲染层只吃这一份；
      // 不改 tasks.json 落库结构，老任务、重抽、其他视频任务都原样兼容。
      media: collectMedia(t).map(o => ({ ...o, url: fileUrl(o.path), text: o.kind === 'doc' ? readDocText(o.path) : '' })),
      mediaHint: emptyHint(t),
      promptFileUrl: t.promptFile ? pathToFileURL(t.promptFile).href : null,
      scriptFileUrl: t.scriptFile ? pathToFileURL(t.scriptFile).href : null,
      clipsFileUrl: t.clipsFile ? pathToFileURL(t.clipsFile).href : null
    };
  }

  function fileUrl(p) { return p ? pathToFileURL(p).href : null; }

  // ---------- IPC ----------
  ipcMain.handle('tasks:list', () => store.all().map(pubTask));

  // 运行态快照：托盘/排障用，返回「现在到底有几个任务在真的跑、跑的是谁」
  ipcMain.handle('tasks:running', () => {
    try {
      const list = [];
      for (const r of pipeline.runs.values()) {
        const t = (r && r.t) || {};
        list.push({ id: t.id || '', name: t.name || t.title || '任务', step: t.stepText || '', accId: r.accId || '' });
      }
      return { ok: true, count: list.length, list };
    } catch (err) {
      return { ok: false, count: 0, list: [], err: err.message };
    }
  });

  // 形态 / 调性实时预览：全程本地计算，不调模型、不落盘（第 40 条）
  ipcMain.handle('look:preview', (e, params) => {
    try {
      const promptLib = require('./prompt');
      return promptLib.previewLook(params || {});
    } catch (err) {
      log('预览形态失败: ' + err.message);
      return { ok: false, err: err.message };
    }
  });

  ipcMain.handle('tasks:create', (e, payload) => {
    const params = payload.params || {};
    const imgs = payload.images || [];
    const isOther = params.mode === 'other';

    // 环节开关（① 图片处理 ② 提示词 ③ 视频生成）：界面勾选 + 「补充要求」自然语言识别双保险。
    // 后端这份才是真正生效的（防止绕过界面直接调 IPC）；正则必须与 task-ui.js 里那份一字不差。
    const extraText = String(params.extra || '');
    const skipHint = {
      image: /(不用|不需要|无需|不必|别)\s*(处理|做|修|生成)?\s*(图片|照片|白底图|白底|修图)|(不处理|跳过|省略)\s*(图片|照片|修图|白底)|直接用原图|原图(直接|就行|即可)|用原图(直接|就行|即可)/.test(extraText),
      prompt: /(不用|不需要|无需|不必|别)\s*(写|生成|做)?\s*(提示词|脚本)|(跳过|省略)\s*(提示词|分镜)/.test(extraText),
      video: /(不用|不需要|无需|不必|别)\s*(生成|做|出)?\s*(视频|成片)|(跳过|省略)\s*(视频|出片)|不出片|只要(提示词|脚本|图片)/.test(extraText)
    };
    const doImage = isOther ? true : (params.doImage !== false && !skipHint.image);
    const doPrompt = isOther ? true : (params.doPrompt !== false && !skipHint.prompt);
    const doVideo = isOther ? true : (params.doVideo !== false && !skipHint.video);
    if (!isOther && !doImage && !doPrompt && !doVideo) {
      return { ok: false, err: '三个环节全被跳过了：至少保留一个（只出提示词也可以）' };
    }
    if (!imgs.length && !isOther) return { ok: false, err: '请先选择产品图片' };
    if (isOther && !String(params.prompt || '').trim() && !imgs.length) {
      return { ok: false, err: '其他视频请写一段画面描述（或上传参考图）' };
    }
    const id = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const dir = store.taskDir(id);
    const inDir = ensureDir(path.join(dir, 'input'));
    const images = [];
    imgs.forEach((src, i) => {
      try {
        const ext = path.extname(src) || '.png';
        const dst = path.join(inDir, `${String(i + 1).padStart(2, '0')}${ext}`);
        fs.copyFileSync(src, dst);
        images.push({ src: dst, origName: path.basename(src), status: 'pending' });
      } catch (err) { log('复制图片失败: ' + err.message); }
    });
    if (!images.length) return { ok: false, err: '图片复制失败' };

    const OTHER_NAME = { t2i: '文生图', t2v: '文生视频', i2i: '参考图生图', i2v: '参考图生视频' };
    const otherKind = OTHER_NAME[params.videoKind] ? params.videoKind : 't2v';
    const autoName = String(params.name || '').trim()
      || (isOther ? (String(params.prompt || '').trim().slice(0, 18) || OTHER_NAME[otherKind])
                  : '未命名商品');

    const task = {
      id,
      mode: isOther ? 'other' : 'ecom',
      title: autoName + ' · ' + stamp(),
      params: {
        // 模式：ecom=电商视频（完整流水线）；other=其他视频（直接把创作要求交给 AI）
        mode: isOther ? 'other' : 'ecom',
        videoKind: isOther ? otherKind : '',
        prompt: isOther ? String(params.prompt || '').slice(0, 4000) : '',
        name: autoName,
        category: params.category || '',
        sellingPoints: params.sellingPoints || '',
        audience: params.audience || '',
        scene: params.scene || '',
        logoText: params.logoText || '',
        extra: params.extra || '',
        duration: Number(params.duration || 15),
        ratio: params.ratio || '9:16',
        // 提示词来源：local=本地模板（默认）；doubao=先让豆包写一版再出片
        promptMode: params.promptMode === 'doubao' ? 'doubao' : 'local',
        // 视频形态：空=自动匹配；否则强制指定（见 lib/formats.js 的 FORMATS.key）
        formatKey: typeof params.formatKey === 'string' ? params.formatKey.slice(0, 32) : '',
        // 用户可在新建任务时勾选：不出现字幕 / 不出现台词（勾上=true 表示不要）
        noText: params.noText !== false,
        noVoice: params.noVoice !== false,
        // 是否连背景人声也不要（默认 false = 保留听不清内容的现场人声）
        noAmbient: params.noAmbient === true,
        // 声音取向：'' = 音乐 + 真实音效（默认）/ 'sfx' 只要音效 / 'bgm' 只要背景音乐
        audio: (params.audio === 'sfx' || params.audio === 'bgm') ? params.audio : '',
        // 环节开关：false = 本次跳过这一步（默认全做，老任务行为不变）
        doImage,
        doPrompt,
        doVideo,
        // 其他视频：是否按 Seedance 规范补全镜头结构（默认 true）
        expand: isOther ? params.expand !== false : true
      },
      images,
      status: 'draft',
      step: 'wait',
      stepText: '待开始',
      prompt: '',
      video: '',
      logs: [],
      createdAt: Date.now(),
      accountId: '',
      accountLabel: ''
    };
    store.add(task);
    pushToRenderer('task:update', pubTask(task));
    return { ok: true, task: pubTask(task) };
  });

  ipcMain.handle('tasks:start', async (e, id) => {
    // 继续/开始前先给坏号一次翻身机会（切回个人空间后不用重启程序）
    try { await recheckBadBadges(); } catch (err) {}
    return { ok: pipeline.enqueue(id) };
  });
  ipcMain.handle('tasks:cancel', (e, id) => { pipeline.cancel(id); return { ok: true }; });
  ipcMain.handle('tasks:rerunVideo', async (e, id, fix) => ({ ok: await pipeline.rerunVideo(id, fix) }));
  ipcMain.handle('tasks:approve', (e, id) => {
    const t = store.get(id);
    if (!t) return { ok: false };
    t.status = 'done';
    t.stepText = '已通过验收';
    t.approvedAt = Date.now();
    store.save();
    pushToRenderer('task:update', pubTask(t));
    return { ok: true };
  });
  ipcMain.handle('tasks:delete', (e, id) => {
    const t = store.get(id);
    if (t && t.status === 'running') return { ok: false, err: '任务正在运行，先取消再删除' };
    store.remove(id);
    try { fs.rmSync(path.join(TASKS_DIR, 'files', id), { recursive: true, force: true }); } catch (err) {}
    pushToRenderer('task:removed', { id });
    return { ok: true };
  });
  ipcMain.handle('tasks:openFolder', (e, id) => {
    const d = path.join(TASKS_DIR, 'files', id);
    ensureDir(d);
    shell.openPath(d);
    return true;
  });
  ipcMain.handle('tasks:reveal', (e, p) => {
    if (p && fs.existsSync(p)) shell.showItemInFolder(p);
    return true;
  });
  // 「看豆包页面」精准定位：切到这个任务绑定的账号页面，而不是上次看的那个号。
  // - 任务正在后台执行（页面被租用）→ 临时调到主窗口给用户看，自动化不受影响
  //   （鼠标/输入走 CDP，页面挂在哪个窗口都能正常干活）；用户切走时 attachToMain
  //   会自动把它送回后台执行窗口。
  // - 任务没在跑 → 直接切到该账号页面（随便看，不影响任何东西）。
  ipcMain.handle('tasks:showPage', (e, id) => {
    const t = store.get(id);
    if (!t) return { ok: false, err: '任务不存在' };
    const accId = t.accountId;
    if (!accId) return { ok: false, err: '任务还没分配账号（先点「开始执行」）' };
    const acc = loadAccounts().find(a => a.id === accId);
    if (!acc) return { ok: false, err: '该任务的账号已不存在' };
    const running = isLeased(accId);
    try {
      if (running) {
        if (!takeoverView(accId)) return { ok: false, err: '页面调不到前台，请稍后再试' };
        pushToRenderer('task:toast', {
          text: '已定位到任务账号「' + acc.label + '」（正在后台执行，切走会自动回后台）'
        });
      } else {
        setActiveAccount(accId);
      }
      uiMode = 'doubao';
      // 焦点锁：定位到哪个号，后续界面再调「看页面」（哪怕没带 id）也必须还是它，
      // 否则 setUiMode 会退回「正在跑的那个号」，多任务并发时就是点 A 显示 B。
      focusAccountId = accId;
      pushToRenderer('ui:mode', { mode: 'doubao' });
      // 侧栏高亮必须跟着「主窗口实际显示的账号」走：执行中的任务是用 takeover 调出来的，
      // 不走 accounts:select，所以这里单独推一条 view:focus 同步高亮（旧项目第 30 条同款问题）。
      pushToRenderer('view:focus', { id: accId, label: acc.label });
    } catch (err) {
      return { ok: false, err: String(err && err.message || err) };
    }
    log('看板「看豆包页面」→ 已定位任务账号: ' + acc.label + (running ? '（执行中，临时调到前台）' : ''));
    return { ok: true, account: acc.label, running };
  });
  ipcMain.handle('tasks:readPrompt', (e, id) => {
    const t = store.get(id);
    return t ? t.prompt : '';
  });

  ipcMain.handle('files:pickImages', async () => {
    const win = deps.mainWindow();
    const r = await dialog.showOpenDialog(win, {
      title: '选择产品图片',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }]
    });
    if (r.canceled) return [];
    return r.filePaths;
  });

  // ---------- 页面自检：登录后跑一次，定位哪一步的按钮对不上 ----------
  // 调度层「现在看得见哪些账号」——平台开关开着时这里只剩那个平台的号。
  // 用途：排障（任务一直排队时，先看是没号、还是被平台开关挡住了），以及真机回归。
  ipcMain.handle('accounts:forPipeline', () => accountsForPipeline().map(a => ({
    id: a.id, label: a.label, providerId: a.providerId || 'doubao', badge: a.badge
  })));

  ipcMain.handle('diag:run', async () => {
    const { Driver } = require('./driver');
    if (pipeline.isBusy()) {
      return { ok: false, steps: [{ name: '自检', ok: false, msg: '任务正在后台执行，等它跑完再自检（自检会抢页面）' }] };
    }
    const list = accountsForPipeline();
    if (!list.length) return { ok: false, steps: [{ name: '账号', ok: false, msg: '还没有账号，先在「账号」页添加并扫码登录' }] };
    const acc = list.find(a => !a.pending) || list[0];
    const steps = [];
    const add = (name, ok, msg) => steps.push({ name, ok, msg });
    add('使用账号', true, acc.label);
    // 后台运行链路：托盘进度 + 电源策略都挂在这条上报链上，断了任务跑到一半
    // 系统待机就会被冻住，表现是「看着在跑、其实没在生成」。这里真调一次上报。
    try {
      if (typeof deps.onRunsChanged !== 'function') throw new Error('宿主没接 onRunsChanged（托盘进度 / 防挂起不会生效）');
      pipeline.reportRuns();
      add('后台运行上报', true, '运行态已上报（当前并行 ' + pipeline.runs.size + ' 个），托盘进度 / 防系统挂起可用');
    } catch (e) {
      add('后台运行上报', false, '上报失败：' + e.message);
    }

    try {
      await ensureView(acc.id);
      setActiveAccount(acc.id);
      setUiMode('doubao');
      pushToRenderer('ui:mode', { mode: 'doubao' });
      pushToRenderer('active:changed', { id: acc.id });
      await new Promise(r => setTimeout(r, 1200));
      const view = viewOf(acc.id);
      const drv = new Driver(view, { log: (m) => log('[自检] ' + m), anchors: { ...DEFAULT_ANCHORS, ...(config.anchors || {}) }, accountId: acc.id });

      const okChat = await drv.openNewChat(config.chatUrl);
      add('打开对话页', !!okChat, okChat ? '输入框已就绪' : '输入框未出现（网络或页面结构变化）');

      const needLogin = await drv.needsLogin();
      add('登录状态', !needLogin, needLogin ? '页面仍是登录入口，请扫码登录后重跑自检' : '已登录');
      if (needLogin) return finish(steps, drv);

      const comp = await drv.js('(window.__DB ? __DB.composer() : null)');
      add('输入框定位', !!comp, comp ? `坐标 (${comp.x},${comp.y})` : '未找到可编辑区');

      // 上传入口（普通对话）：图片处理和视频都走普通对话通道，不点「图片生成 / 视频生成」
      // 技能面板（用户 11-30 明确：直接在真对话界面发要求）。这里只看「+ / 上传」能不能
      // 唤出 file input —— 电商第一步就是把原图丢进去，这一步不通后面全废。
      let nInputs = await drv.js('(window.__DB ? __DB.fileInputs().length : 0)').catch(() => 0);
      if (!nInputs) {
        await drv.clickAny(Object.assign([], (config.anchors.upload || DEFAULT_ANCHORS.upload)), { exact: false }).catch(() => null);
        await new Promise(r => setTimeout(r, 1200));
        nInputs = await drv.js('(window.__DB ? __DB.fileInputs().length : 0)').catch(() => 0);
      }
      add('上传入口（普通对话）', nInputs > 0,
        nInputs > 0 ? `发现 ${nInputs} 个 file input` : '未发现上传入口：请在 anchors.upload 里补按钮文字');

      // 视频/图片请求都是「干净的新对话 + 一句明确要求」，不点技能面板、不进模型选择。
      const backNew = await drv.forceNewChat(config.chatUrl).catch(() => false);
      add('回到干净新对话（发请求前）', !!backNew, backNew ? '上下文已清空' : '新对话没打开，请求会带上一轮的上下文');

      // 只验证「要求写得进输入框」，不按发送（自检不耗额度、不产生垃圾对话）。
      // 这一段能抓到最常见的事故：输入框点不进去 / 写进去的字发不出去（图像验证遮罩）。
      const probeReq = '请生成一个 15 秒 9:16 竖屏的「自检示例」带货 ai 视频，画面参考我图上这个产品。';
      const wrote = await drv.enterText(probeReq).catch(e => ({ ok: false, err: String(e && e.message || e) }));
      add('对话输入框能写进要求', !!wrote.ok,
        wrote.ok ? `已写入 ${wrote.len} 字（未发送，不耗额度）` : ('写入失败：' + (wrote.err || '未知原因')));
      if (wrote.ok) {
        const left = await drv.clearComposer().catch(() => -1);
        add('写进去的要求能清空', left === 0,
          left === 0
            ? '输入框已恢复空白（豆包会固定留一个空行，不算残留文字）'
            : ('清空后仍残留 ' + left + ' 个非空白字符'));
      }

      return finish(steps, drv);
    } catch (e) {
      add('自检异常', false, e.message);
      return finish(steps, null);
    }

    function finish(stp, drv) {
      const file = path.join(USER_DIR, 'diag-' + Date.now() + '.json');
      const detail = {
        time: new Date().toISOString(),
        account: acc && acc.label,
        steps: stp,
        anchors: config.anchors || {},
        defaults: DEFAULT_ANCHORS
      };
      try { fs.writeFileSync(file, JSON.stringify(detail, null, 2), 'utf-8'); } catch (e) {}
      log('[自检] 结果: ' + stp.map(s => (s.ok ? '✔' : '✘') + s.name).join(' '));
      return { ok: stp.every(s => s.ok), steps: stp, file };
    }
  });
  ipcMain.handle('diag:openFolder', () => { shell.openPath(USER_DIR); return true; });

  // ---------- 打开内置文档（docs/*.md）+ 环境检测脚本 ----------
  function findDoc(name) {
    const appRoot = path.join(__dirname, '..');
    const base = path.dirname(process.execPath);
    const cands = [
      path.join(base, '文档', name),
      path.join(base, 'docs', name),
      path.join(appRoot, 'docs', name)
    ];
    for (const c of cands) { try { if (fs.existsSync(c)) return c; } catch (e) {} }
    return null;
  }
  ipcMain.handle('docs:open', (e, name) => {
    const p = findDoc(String(name || ''));
    if (!p) return { ok: false, err: '文档不存在：可在程序目录的「文档」文件夹里找' };
    shell.openPath(p);
    return { ok: true, path: p };
  });
  ipcMain.handle('docs:reveal', () => {
    const p = findDoc('AI使用说明.md') || findDoc('使用说明.md');
    if (p) shell.showItemInFolder(p);
    else shell.openPath(path.join(__dirname, '..', 'docs'));
    return true;
  });
  ipcMain.handle('tools:doctor', () => {
    const base = path.dirname(process.execPath);
    const cands = ['环境检测与修复.bat', 'tools/环境检测与修复.bat', '环境检测.bat'];
    for (const c of cands) {
      const p = path.join(base, c);
      if (fs.existsSync(p)) { shell.openPath(p); return { ok: true, path: p }; }
    }
    return { ok: false, err: '没找到「环境检测与修复.bat」，请在程序目录里手动运行' };
  });

  // 兼容 setMode('doubao') 与 setMode({ mode:'doubao', accountId }) 两种入参
  ipcMain.handle('ui:setMode', (e, arg) => setUiMode(arg));
  ipcMain.handle('ui:getMode', () => uiMode);

  // ---------- 图像验证看门狗（常驻，写进流程不是一次性的） ----------
  // 每 6 秒扫一遍正在后台执行的账号页面：谁弹了图像验证，立刻把那个页面
  // 强制调到主窗口正面让人处理（这是唯一会占屏的时机），并提示对应任务在等验证。
  setInterval(() => {
    try {
      const ids = leasedIds ? leasedIds() : [];
      if (!ids.length) return;
      for (const id of ids) {
        const v = viewPool.get(id);
        if (!v || v.webContents.isDestroyed()) continue;
        v.webContents.executeJavaScript('(window.__DB ? __DB.verifyBlock() : null)').then((vb) => {
          const on = !!(vb && vb.on);
          // 已经过掉验证了：立刻解除「挂起」，让排队的任务别再干等那 6 分钟
          if (!on) {
            try {
              if (pipeline.verifyHeld(id)) {
                pipeline.clearVerifyHold(id);
                log('看门狗：' + id + ' 图像验证已通过，挂起解除，任务继续排队');
                setTimeout(() => { try { pipeline.tick(); } catch (e) {} }, 600);
              }
            } catch (e) {}
            return;
          }
          if (uiMode === 'doubao') return;   // 用户已经在前台看某个页面了
          const ok = takeoverView(id);
          if (ok) {
            uiMode = 'doubao';
            pushToRenderer('ui:mode', { mode: 'doubao' });
            const acc = loadAccounts().find(a => a.id === id) || {};
            pushToRenderer('task:toast', {
              text: `「${acc.label || '豆包'}」页面弹出图像验证，已强制调到前台，请完成验证（等你验证，超过 10 分钟才挂起该号）`
            });
            log('看门狗：' + id + ' 弹出图像验证，页面已调到前台');
          }
        }).catch(() => {});
      }
    } catch (e) {}
  }, 6000).unref();

  // 人工单号标记 / 解除：侧栏右键徽标触发。这是**唯一**会解封额度标记的入口，
  // 必须有人明确点，绝不自动做（自动解封会把真没额度的号放出去派任务）。
  ipcMain.handle('accounts:setQuota', (e, payload) => {
    const id = payload && payload.id;
    if (!id) return { ok: false, err: '缺少账号 id' };
    const on = !!payload.quota;
    const ok = on ? markQuota(id, '手动标记：今日额度用完') : clearQuota(id, '手动解除标记');
    pushToRenderer('accounts:changed', { reason: 'manual-quota', id });
    return { ok: !!ok, quota: on, accounts: accountsForPipeline() };
  });

  // 手动「额度核对」：只把「页面明确提示额度用完」的号标出来，绝不解封。
  // 解封只能靠日期翻篇（第二天 quotaDate 自动不算），或人工确认后单独处理。
  ipcMain.handle('accounts:checkQuota', async () => {
    const r = await auditQuota({ reason: '手动核对' });
    const list = accountsForPipeline();
    const quota = list.filter(a => a.badge === 'quota').length;
    pushToRenderer('accounts:changed', { reason: 'check-quota' });
    return { ok: true, ...r, total: list.length, quota };
  });

  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    tasksDir: TASKS_DIR,
    configFile: CONFIG_FILE,
    config
  }));
  ipcMain.handle('app:openConfig', () => { shell.openPath(CONFIG_FILE); return true; });

  return {
    store, pipeline, config, setUiMode, isTasksMode: () => uiMode === 'tasks',
    pickDownloadPath, onDownloadDone, waitDownload, fetchToFile, recentMp4, findRecentDownload, pubTask, fileUrl,
    accountsForPipeline, markBadAccount, auditQuota, clearQuota
  };
}

module.exports = { create };
