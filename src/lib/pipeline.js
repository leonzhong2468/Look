// ============================================================
//  流水线：图片处理（走豆包图像生成）→ 提示词 → 视频生成 → 回收 → 人工验收
//  并发执行：一个任务绑一个账号，多账号可同时跑多个任务；账号紧张时排队等空闲号
// ============================================================
const fs = require('fs');
const path = require('path');
const { Driver } = require('./driver');
const promptLib = require('./prompt');
const fitLib = require('./fit');
const briefLib = require('./brief');
const VG = require('./verifygate');

const sleep = ms => new Promise(r => setTimeout(r, ms));

function ensureDir(d) { fs.mkdirSync(d, { recursive: true }); return d; }
function safeName(s) {
  let n = String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40) || 'task';
  // Windows 设备名（CON/PRN/AUX/NUL/COM1…）不能当文件名，否则写文件直接 EPERM
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(n)) n = '_' + n;
  return n;
}

class Pipeline {
  /**
   * @param {object} host {
   *   store, log, emit, accounts, setActive, ensureView, view,
   *   waitDownload, fetchToFile, localImage, config, getRotation, setRotation, badge
   * }
   */
  constructor(host) {
    this.host = host;
    // 并发执行：taskId -> { cancel, accId }。一个账号同时只绑一个任务，
    // 账号够就多任务并行跑，账号紧张时任务在队列里等空闲账号。
    this.runs = new Map();
    // 定时兜底：账号额度跨天恢复、用户中途加号后，排队任务能自动被捞起来
    setInterval(() => { try { this.tick(); } catch (e) {} }, 15000);
  }

  isCancelled(t) {
    const r = t && this.runs.get(t.id);
    return !!(r && r.cancel);
  }

  /** 是否还有任务在跑（自检等需要独占页面的操作用它判断） */
  isBusy() { return this.runs.size > 0; }

  /** 正在被任务占用的账号 id（平台开关切换时要放行它们，别把在跑的任务踢下线） */
  busyIds() {
    const ids = [];
    for (const r of this.runs.values()) if (r && r.accId) ids.push(r.accId);
    return ids;
  }

  log(t, msg) {
    const line = `[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${msg}`;
    this.host.log(line);
    if (t) {
      t.logs = t.logs || [];
      t.logs.push(line);
      if (t.logs.length > 300) t.logs = t.logs.slice(-300);
      this.host.emit('task:update', this.pub(t));
    }
  }

  pub(t) {
    // 宿主（ext.js）注入完整投影 pubTask：含 media / mediaHint / videoUrl / dir 等。
    // 2026-11-30 面具任务：视频已落盘、日志写「视频已回收」，产出区却显示 0 FILES——
    // 根因就是这里原来只浅拷贝，task:update 把界面上带产出清单的对象覆盖成不带的。
    // 没有宿主（自检 / 单独跑流水线）时回退浅拷贝老行为，保持兼容。
    if (typeof this.host.pub === 'function') return this.host.pub(t);
    const { _drv, ...rest } = t;
    return { ...rest };
  }

  update(t, patch) {
    Object.assign(t, patch);
    this.host.store.save();
    this.host.emit('task:update', this.pub(t));
  }

  step(t, step, text) {
    this.update(t, { step, stepText: text });
    this.log(t, `▶ ${text}`);
  }

  // ---------- 账号轮转 ----------
  // 账号今天是否还有视频额度（额度用完的会被记在 accounts.json 的 quotaDate 上）
  quotaOk(a) {
    if (!a) return false;
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return a.quotaDate !== today;
  }

  // ---------- 图像验证「挂起」名单 ----------
  // 弹过图像验证、却又没人及时过掉的号：先冷处理一段时间，别让任务立刻又排回它身上
  // 撞同一堵墙（否则就是「排队 → 撞验证 → 重排 → 再撞」的死循环，看着一直在跑其实一步没动）。
  // 只在内存里（重启即清空），时间到自动解冻——用户过完验证不需要额外操作。
  // 纯逻辑在 lib/verifygate.js，_t 里能直接 require 跑真值表。
  verifyHeld(id) {
    if (!this._verifyHold) this._verifyHold = new Map();
    return VG.isHeld(this._verifyHold, id);
  }

  holdVerify(id, ms) {
    if (!this._verifyHold) this._verifyHold = new Map();
    return VG.hold(this._verifyHold, id, ms);
  }

  /** 页面已经过了验证 → 立刻解除挂起（由宿主在看门狗里调用） */
  clearVerifyHold(id) {
    return VG.clear(this._verifyHold, id);
  }

  // ---------- 队列 ----------
  enqueue(id) {
    const t = this.host.store.get(id);
    if (!t) return false;
    t.status = 'queued';
    t.error = '';
    t.autoRetry = 0;   // 手动启动/继续：自动续跑计数清零
    t.verifyRetry = 0; // 手动启动/继续：图像验证的「撞墙」计数也清零
    // 手动点「继续」＝ 用户大概率刚把验证过掉了，立刻解除这个号的挂起，别让他白等
    try { if (t.accountId) this.clearVerifyHold(t.accountId); } catch (e) {}
    t.step = 'wait';
    t.stepText = '排队中';
    this.host.store.save();
    this.host.emit('task:update', this.pub(t));
    this.tick();
    return true;
  }

  cancel(id) {
    const run = this.runs.get(id);
    if (run) {
      run.cancel = true;
      this.log(this.host.store.get(id), '用户请求取消，当前步骤结束后停止');
    } else {
      const t = this.host.store.get(id);
      if (t && t.status === 'queued') this.update(t, { status: 'paused', stepText: '已取消排队' });
    }
  }

  /**
   * 并发调度：排队任务 × 空闲账号。
   * - 尽量一个任务绑一个账号，互不干扰，各自盯各自的产物回收；
   * - 账号够 → 多任务同时跑；账号全忙 → 任务留在队列；
   * - 任一任务结束、账号额度跨天恢复、用户新加账号 → 自动续跑队首。
   */
  tick() {
    const queued = this.host.store.all().filter(t => t.status === 'queued');
    if (!queued.length) return;
    let started = 0;
    for (const t of queued) {
      if (this.runs.has(t.id)) continue;
      // 排到了也不一定有合适的号：先看这个任务需要什么能力，
      // 没有能接的号时给出明确文案，而不是把任务硬塞给一个收不了图的平台。
      const need = this.taskNeeds(t);
      const fit = (this.host.accounts() || []).filter(a => !a.pending && this.suitable(a, need));
      if (!fit.length) { this.hintNoAccount(t, need); continue; }
      const acc = this.allocAccount(t);
      if (!acc) continue;   // 合适的号都忙或额度都没恢复 → 留在队列，下一轮再试
      this.startRun(t, acc);
      started++;
    }
    if (started) this.host.log(`调度：本轮启动 ${started} 个任务，当前并行 ${this.runs.size} 个`);
  }

  /** 这个任务需要平台具备哪些能力 */
  taskNeeds(t) {
    const p = (t && t.params) || {};
    if (p.mode === 'other') {
      const k = p.videoKind || 't2v';
      const needRef = (k === 'i2i' || k === 'i2v');
      return { refImages: needRef, ecom: false, out: (k === 't2i' || k === 'i2i') ? 'image' : 'video', kind: k };
    }
    // 电商流水线第一步就是「产品图 → 白底主图」，没有图根本跑不起来
    return { refImages: true, ecom: true, out: 'video', kind: 'ecom' };
  }

  /** 平台能力（未声明按支持处理，用户自建平台不会被误拦） */
  capsOf(acc) {
    const p = this.providerOf(acc) || {};
    const c = p.caps || {};
    return {
      // true 直接可传 / 'foreground' 只能临时挂主窗口传 / false 完全不能
      refImages: c.refImages === false ? false : (c.refImages === 'foreground' ? 'foreground' : true),
      ecom: c.ecom !== false,
      text2image: c.text2image !== false,
      text2video: c.text2video !== false
    };
  }

  suitable(acc, need) {
    // 组织版「豆包工作」工作台 / 已确认没视频生成能力的号：
    // 不要再把任务分过去白等（运行期 badge，不落盘，用户切回个人版即恢复）
    if (acc.badge === 'workspace' || acc.badge === 'novideo') return false;
    const c = this.capsOf(acc);
    if (need.refImages && !c.refImages) return false;
    if (need.ecom && !c.ecom) return false;
    if (need.out === 'image' && !c.text2image) return false;
    if (need.out === 'video' && !c.text2video) return false;
    return true;
  }

  /** 没有能接这个任务的号 → 把原因写进任务卡片（同一句话不重复刷屏） */
  hintNoAccount(t, need) {
    const accs = (this.host.accounts() || []).filter(a => !a.pending);
    // 账号页的「平台开关」只开了一个平台时，这里的 accs 已经只剩那个平台的号，
    // 所以「没有账号」有两种完全不同的原因，得分开说，否则用户会一直加号却没用。
    const only = (this.host.activeProvider && this.host.activeProvider()) || '';
    const onlyName = only ? (this.providerOf({ providerId: only }).name || only) : '';
    let why;
    if (!accs.length) {
      why = only
        ? `等待账号：平台开关只开了「${onlyName}」，但这个平台还没有登录账号（去账号页加号，或关掉开关让全部平台参与）`
        : '等待账号：还没有登录任何账号';
    } else {
      const names = [...new Set(accs.map(a => this.providerOf(a).name || '平台'))].join(' / ');
      const bad = accs.filter(a => a.badge === 'workspace' || a.badge === 'novideo');
      const held = accs.filter(a => this.verifyHeld(a.id));
      const lackRef = need.refImages && accs.every(a => !this.capsOf(a).refImages);
      const lackEcom = need.ecom && accs.every(a => !this.capsOf(a).ecom);
      if (bad.length === accs.length) {
        // 全是运行期坏号：光等没用，要告诉用户去改账号状态
        const ws = bad.filter(a => a.badge === 'workspace').length;
        why = ws
          ? `所有账号都被判定为「豆包工作」组织版（无视频生成入口）；请在该账号页面左上切回个人空间，或登录一个个人版账号`
          : `所有账号都被判定为「没把请求识别成视频生成」；请切换到个人版账号后点「继续」`;
      } else if (held.length && held.length === accs.length) {
        // 唯一能用的号正卡在图像验证上：明说「等你过验证」，而不是含糊的「等待空闲账号」
        why = `等「${held.map(a => a.label).join('、')}」过图像验证（过完自动继续，不用重新建任务）`;
      } else if (lackEcom) why = `没有能跑电商流水线的账号（${names} 接不了产品图）` + (only ? `；当前平台开关只开了「${onlyName}」` : '');
      else if (lackRef) why = `没有能接收参考图的账号（${names} 只能纯文字）；请建「文生图 / 文生视频」任务，或登录一个能传图的平台` + (only ? `（当前只开了「${onlyName}」）` : '');
      else if (bad.length) why = `有 ${bad.length} 个账号不可用（组织版 / 未识别视频生成），正在等其余账号空出来`;
      else why = '等待空闲账号';
    }
    const key = t.id + '|' + why;
    if (this._hintKeys && this._hintKeys.get(t.id) === key) return;
    if (!this._hintKeys) this._hintKeys = new Map();
    this._hintKeys.set(t.id, key);
    this.log(t, why);
    this.update(t, { stepText: why });
  }

  /** 给一个排队任务分配空闲账号；分不到返回 null（任务继续排队） */
  allocAccount(t) {
    const need = this.taskNeeds(t);
    let all = (this.host.accounts() || []).filter(a => !a.pending && this.suitable(a, need) && !this.verifyHeld(a.id));
    if (!all.length) return null;
    // 任务要参考图时，优先「直接可传」的号；只有前台可传的号时才用它们，
    // 别一上来就抢用户屏幕把页面挂到主窗口。
    if (need.refImages) {
      const direct = all.filter(a => this.capsOf(a).refImages === true);
      if (direct.length) all = direct;
    }
    const busy = new Set();
    for (const r of this.runs.values()) if (r.accId) busy.add(r.accId);
    const free = all.filter(a => !busy.has(a.id));
    if (!free.length) return null;
    // 1) 优先沿用这个任务上次的号（对比验收方便）：空闲且今天还有额度
    const prev = t.accountId ? free.find(a => a.id === t.accountId) : null;
    if (prev && this.quotaOk(prev) && !t.forceSwitchAccount) return prev;
    // 2) 空闲 + 今天还有额度的号里轮转挑一个；空闲的号额度也都用完 → 继续排队等恢复
    const usable = free.filter(a => this.quotaOk(a));
    if (!usable.length) return null;
    let idx = Number(this.host.getRotation() || 0);
    idx = (idx + 1) % usable.length;
    this.host.setRotation(idx);
    return usable[idx];
  }

  /** 运行态上报：托盘显示「正在跑什么」、任务期间阻止系统挂起（宿主没实现就跳过） */
  reportRuns() {
    try {
      if (!this.host.onRunsChanged) return;
      const list = [];
      for (const r of this.runs.values()) {
        const t = (r && r.t) || {};
        list.push({
          id: t.id || '', name: t.name || t.title || '任务',
          step: t.stepText || '', accId: r.accId || ''
        });
      }
      this.host.onRunsChanged(list);
    } catch (e) {}
  }

  startRun(t, acc) {
    const run = { cancel: false, accId: acc.id, t };
    this.runs.set(t.id, run);
    this.reportRuns();
    (async () => {
      try {
        // 电商视频走完整流水线；其他视频只把创作要求交给 AI 出图 / 出片
        if (t.params && t.params.mode === 'other') await this.runOtherTask(t, acc);
        else await this.runTask(t, acc);
      } catch (e) {
        this.host.log('任务异常: ' + (e && e.stack || e));
        const msg = String(e && e.message || e);
        if (e && e.workspace && !run.cancel) {
          // 组织版「豆包工作」工作台：标记该号 + 换号重跑，不空等、不判死
          await this.switchForBadAccount(t, acc, 'workspace', '「豆包工作」组织版工作台（无视频生成入口）');
        } else if (e && e.noVideo && !run.cancel) {
          // 豆包明确说「当前界面不能生成视频」：短指令重试过仍不行，标记该号 + 换号
          await this.switchForBadAccount(t, acc, 'novideo', '豆包没把请求识别成视频生成任务');
        } else if (e && e.verify && !run.cancel) {
          // 图像验证：**不干等**（旧项目第 36 条）。遮罩挡着时写进去的字发不出去，
          // submit 还会「假成功」，等下去只是白占一个号。
          // 处理：把这个号挂起一段时间（任务不会再排回它撞同一堵墙），任务换别的号续跑；
          // 没别的号就停下来明说「等你过验证」，不装成在跑。
          const badId = acc && acc.id;
          const others = (this.host.accounts() || []).filter(a =>
            !a.pending && a.id !== badId && this.quotaOk(a)
            && a.badge !== 'workspace' && a.badge !== 'novideo' && a.badge !== 'quota'
            && !this.verifyHeld(a.id));
          const tries = Number(t.verifyRetry || 0);
          const act = VG.decide({ otherAccounts: others.length, tries });
          if (act === 'switch') {
            this.holdVerify(badId, 6 * 60 * 1000);
            this.update(t, {
              status: 'queued', error: '', verifyRetry: tries + 1, forceSwitchAccount: true,
              stepText: `「${acc.label}」要人工过图像验证，已换「${others[0].label}」续跑`
            });
            this.log(t, `「${acc.label}」弹出图像验证没人完成 → 挂起该号 6 分钟，换「${others[0].label}」续跑（第 ${tries + 1} 次）`);
            this.host.emit('task:toast', {
              text: `「${acc.label}」要人工过图像验证，任务已换号继续；有空去该账号页面点一下验证`
            });
          } else if (act === 'hold') {
            this.holdVerify(badId, 6 * 60 * 1000);
            this.update(t, {
              status: 'queued', error: '', verifyRetry: tries + 1,
              stepText: `等「${acc.label}」过图像验证（10 分钟没人过，已挂起该号 6 分钟）`
            });
            this.log(t, `没有别的可用账号：「${acc.label}」的验证没过，先挂起 6 分钟，期间不空转`);
          } else {
            // 反复撞同一堵墙：彻底停下，等你过验证后手动点「继续执行」，不再自动弹窗打扰
            this.holdVerify(badId, 30 * 60 * 1000);
            this.update(t, {
              status: 'paused', error: '',
              stepText: `等你过图像验证：请在「${acc.label}」页面完成验证后点「继续执行」`
            });
            this.log(t, `「${acc.label}」连续 ${tries + 1} 次弹图像验证都没人完成 → 任务先暂停，不空转、不重复弹窗`);
            this.host.emit('task:toast', {
              text: `「${acc.label}」页面要人工过图像验证，任务已暂停（不是失败）：过完验证点「继续执行」`
            });
          }
        } else if (e && e.requeue && !run.cancel) {
          // 换号重跑：不判失败，直接重新排队，tick 会挑一个空闲账号接着跑（已处理的图片复用）
          this.update(t, { status: 'queued', error: '', stepText: '换个有额度的账号重跑…' });
          this.log(t, msg);
        } else if (!run.cancel && /新对话打开失败|输入框没有出现|输入框点不进去|页面没有任何生成迹象|消息没发出去|内容审核|侵权|违规内容|图像验证|ERR_TIMED_OUT|ERR_CONNECTION_|ERR_NETWORK|ERR_NAME_NOT_RESOLVED|ERR_EMPTY_RESPONSE|ERR_SSL|net::ERR_/.test(msg)
          && Number(t.autoRetry || 0) < 2
          // WorkBuddy 的失败是「平台视频服务排队/失败」，重试一百次也一样，
          // 只会变成用户说的「看似在运行实际没做」。这类平台失败即停。
          && (this.providerOf(acc) || {}).kind !== 'workbuddy') {
          // 弹窗/页面异常打断类失败（常驻流程，不是一次性的）：关掉弹窗后自动重新排队续跑，
          // 已处理好的图片会复用，不重复消耗额度。最多自动续跑 2 次，超过才真正判失败。
          const tries = Number(t.autoRetry || 0) + 1;
          this.update(t, {
            status: 'queued', error: '', autoRetry: tries,
            stepText: `页面被弹窗/异常打断，已自动续跑（第 ${tries} 次）`
          });
          this.log(t, `任务被页面异常打断（${msg.slice(0, 80)}），关闭弹窗后自动续跑（第 ${tries} 次）`);
        } else if (!run.cancel) {
          this.update(t, {
            status: 'failed',
            error: msg.slice(0, 400),
            stepText: '失败：' + msg.slice(0, 120)
          });
        } else {
          this.update(t, { status: 'paused', stepText: '已取消' });
        }
      } finally {
        this.runs.delete(t.id);
        this.reportRuns();
        // 这轮跑完了可能有账号空出来 → 立刻试着捞起排队的任务
        setTimeout(() => { try { this.tick(); } catch (e) {} }, 800);
      }
    })();
  }

  // ---------- 平台适配 ----------
  /** 这个账号属于哪个平台（豆包内置 / 用户自己加的平台） */
  providerOf(acc) {
    try {
      if (this.host.providerOf) return this.host.providerOf(acc) || {};
    } catch (e) {}
    return { id: 'doubao', name: '豆包', kind: 'doubao' };
  }

  /** 这个账号应该打开的对话页地址 */
  chatUrlFor(acc) {
    const p = this.providerOf(acc);
    return p.chatUrl || p.loginUrl || this.host.config.chatUrl;
  }

  /** 按平台挑驱动：豆包 / WorkBuddy 走内置深度适配，其余平台走通用驱动 */
  makeDriver(view, acc) {
    const prov = this.providerOf(acc);
    const opts = {
      log: (m) => this.host.log(`[${acc.label}] ${m}`),
      anchors: this.host.config.anchors,
      accountId: acc.id,
      provider: prov,
      // 驱动可能需要在执行中申请「临时把页面摆到主窗口」（WorkBuddy 的
      // 系统文件框只在真窗口里弹），所以把宿主能力一起给它。
      host: this.host
    };
    if (prov.kind === 'workbuddy') {
      try {
        const { WorkBuddyDriver } = require('./workbuddy-driver');
        return new WorkBuddyDriver(view, opts);
      } catch (e) {
        this.host.log('WorkBuddy 驱动加载失败，回退通用驱动: ' + e.message);
      }
    }
    if (prov.kind === 'generic') {
      try {
        const { GenericDriver } = require('./generic-agent');
        return new GenericDriver(view, opts);
      } catch (e) {
        this.host.log('通用驱动加载失败，回退豆包驱动: ' + e.message);
      }
    }
    return new Driver(view, opts);
  }

  /** 图像验证联动：挡到了就把页面摆到前台，过了再退回后台 */
  bindVerify(drv, t) {
    drv.onVerifyBlocked = () => {
      const showId = t.accountId;
      let shown = false;
      try { if (showId && this.host.showAuto) shown = this.host.showAuto(showId); } catch (e) {}
      this.log(t, '检测到图像验证，任务已暂停等待（' + (shown ? '页面已调到前台，' : '')
        + '请在页面完成验证，完成后自动继续任务）');
      this.update(t, { stepText: shown ? '等待图像验证 · 页面已调到前台，请完成验证' : '等待图像验证 · 请在页面完成验证' });
    };
    drv.onVerifyPassed = (r) => {
      try { if (this.host.hideAuto) this.host.hideAuto(); } catch (e) {}
      this.log(t, `图像验证已通过（等待 ${r && r.waited || 0}s），自动继续任务`);
      this.update(t, { stepText: '图像验证已通过，继续执行' });
    };
  }

  /** 从探针结果里挑视频条目（成片卡片懒渲染，重试时用） */
  _videoItems(probe) {
    try {
      const list = (probe && (probe.media || probe.items)) || [];
      const vids = list.filter(x => x && (x.kind === 'video' || /\.mp4|video\//i.test(x.src || '')));
      return vids.length ? vids : list;
    } catch (e) { return []; }
  }

  // ---------- 主流程 ----------
  async runTask(t, acc) {
    if (!acc) throw new Error('没有可用账号：请先在「账号」页登录至少一个豆包账号');
    const prev = t.accountId ? (this.host.accounts() || []).find(a => a.id === t.accountId) : null;
    if (prev && prev.id !== acc.id) {
      this.log(t, `「${prev.label}」额度用完或正被其他任务占用，改用：${acc.label}`);
    }
    t.forceSwitchAccount = false;

    const dir = this.host.store.taskDir(t.id);
    const shotDir = ensureDir(path.join(dir, 'shots'));
    this.update(t, {
      status: 'running', accountId: acc.id, accountLabel: acc.label,
      startedAt: t.startedAt || Date.now(), error: ''
    });
    this.log(t, `任务开始：${t.title} ｜ 账号：${acc.label}`);

    this.host.setActive(acc.id);
    await this.host.ensureView(acc.id);
    await sleep(800);
    const view = this.host.view(acc.id);
    if (!view) throw new Error('账号页面未就绪，请点一下左侧该账号再试');
    this._chatUrl = this.chatUrlFor(acc);
    const drv = this.makeDriver(view, acc);
    t._drv = drv;

    // 验证闸门联动：driver 在等待/输入前检测到图像验证弹层时触发这里——
    // 把页面调到主窗口正面让人处理，并更新看板文案；验证通过后页面退回后台。
    drv.onVerifyBlocked = () => {
      const showId = t.accountId;
      let shown = false;
      try { if (showId && this.host.showAuto) shown = this.host.showAuto(showId); } catch (e) {}
      this.log(t, '检测到图像验证，任务已暂停等待（' + (shown ? '页面已调到前台，' : '')
        + '请在豆包页面完成验证，完成后自动继续任务）');
      this.update(t, {
        stepText: shown ? '等待图像验证 · 页面已调到前台，请完成验证' : '等待图像验证 · 请在豆包页面完成验证'
      });
    };
    drv.onVerifyPassed = (r) => {
      try { if (this.host.hideAuto) this.host.hideAuto(); } catch (e) {}
      this.log(t, `图像验证已通过（等待 ${r && r.waited || 0}s），自动继续任务`);
      this.update(t, { stepText: '图像验证已通过，继续执行' });
    };

    // 豆包页面允许在后台跑：任务看板留在前台，页面被挪到窗口外也能正常输入
    try {
      const vis = await drv.prepare();
      if (vis === 'hidden') this.log(t, '提示：豆包页面仍在后台，若输入失败会明确报错，届时把窗口还原即可');
    } catch (e) {}

    // 首次登录会弹图像验证：先等它过完，再从第一步开始
    await this.waitHumanVerify(drv, t);

    const fail = async (msg) => {
      const f = path.join(shotDir, `fail_${Date.now()}.png`);
      await drv.shot(f);
      this.log(t, '已保存失败截图: ' + f);
      throw new Error(msg);
    };

    try {
      // 1) 新对话
      this.step(t, 'image', '打开新对话');
      const okChat = await drv.openNewChat((this._chatUrl || this.host.config.chatUrl));
      if (!okChat) {
        // 真机 11-30 09:57：9 个任务同时开跑、17 个视图一起加载，4 个任务同时报
        // 「输入框没有出现」。不是页面结构坏了，是挤在一起加载慢。等 5 秒再试一次。
        this.log(t, '新对话没打开（输入框没出现，多半是并发挤压/加载慢），等 5s 再试一次');
        await sleep(5000);
        const again = await drv.openNewChat((this._chatUrl || this.host.config.chatUrl));
        if (!again) await fail('新对话打开失败：输入框没有出现，可能是网络或页面结构变化');
        this.log(t, '第二次打开新对话成功');
      }
      if (await drv.needsLogin()) await fail(`账号「${acc.label}」未登录，请点左侧该账号登录后重试`);
      if (await this.waitHumanVerify(drv, t)) {
        // 验证过程可能把对话窗口弄乱，重新开一个干净的
        await drv.openNewChat((this._chatUrl || this.host.config.chatUrl));
        await sleep(600);
      }

      // 2) 图片处理（已有处理图则复用，避免重跑任务时重复消耗额度）
      const imgs = (t.images || []).filter(i => i.src);
      if (!imgs.length) throw new Error('任务没有图片');
      // 环节开关：本次跳过图片处理 → 原图直接当参考图（省图像额度）。
      // 仍然要确认它是真图片：旧版本可能把安装包下回来存成 _white_1.png。
      if (t.params && t.params.doImage === false) {
        const badImgs = [];
        for (const img of imgs) {
          if (img.src && fs.existsSync(img.src) && this.verifyMedia(img.src, 'image')) {
            img.processed = img.src;
            img.status = 'done';
          } else badImgs.push(img.origName || img.src);
        }
        if (badImgs.length) throw new Error('跳过图片处理，但这些原图不是有效图片：' + badImgs.join('、'));
        this.update(t, { images: imgs });
        this.log(t, '已跳过图片处理：原图直接当参考图（不消耗图像额度）');
      }
      // 复用前必须校验文件真的是图片：旧版本可能把安装包下回来存成了 _white_1.png，
      // 直接复用会让视频步骤拿一个 exe 去上传，白等一轮。
      const reuse = imgs.every(i => i.processed && fs.existsSync(i.processed) && this.verifyMedia(i.processed, 'image'));
      if (reuse) {
        this.log(t, '复用已处理图片，跳过图片步骤');
        this.update(t, { step: 'prompt' });
      } else {
        const stale = imgs.filter(i => i.processed && !this.verifyMedia(i.processed, 'image'));
        if (stale.length) this.log(t, `发现 ${stale.length} 张处理图无效（不是图片文件），重新处理`);
        // 多张图：先尝试在同一个对话里把全部原图一起发给豆包、让它一次全部处理出来；
        // 批量不成功会自动回退到「逐张处理」的老路径（已保存好的不重复烧额度）。
        let batched = false;
        if (imgs.length > 1) {
          batched = await this.processImagesBatch(t, drv, acc, imgs, dir, shotDir);
        }
        if (!batched) {
          for (let i = 0; i < imgs.length; i++) {
            const img = imgs[i];
            if (this.isCancelled(t)) throw new Error('用户取消');
            // 批量路径可能已经处理好了其中几张：有效的处理图直接沿用
            if (img.processed && fs.existsSync(img.processed) && this.verifyMedia(img.processed, 'image')) continue;
            this.step(t, 'image', `图片处理 ${i + 1}/${imgs.length}`);
            const out = await this.processOneImage(t, drv, acc, img, i, dir, shotDir);
            imgs[i].processed = out;
            imgs[i].status = 'done';
            this.update(t, { images: imgs });
          }
        }
      }

      // 3) 提示词（每次运行都重写；重抽时换一套变体，保证是一条新片子）
      //    两种来源：local=本地模板立刻生成；doubao=让豆包先写一版，再拿它这段去出片。
      const variant = Number(t.params.variant) || 0;
      const inParams = {
        name: t.params.name, category: t.params.category,
        sellingPoints: t.params.sellingPoints, audience: t.params.audience,
        scene: t.params.scene, duration: t.params.duration || 15,
        ratio: t.params.ratio || '9:16', logoText: t.params.logoText,
        extra: t.params.extra, variant,
        // 形态与字幕/台词开关：跟着任务参数走，重抽也保持一致
        formatKey: t.params.formatKey || '',
        noText: t.params.noText !== false,
        noVoice: t.params.noVoice !== false,
        noAmbient: t.params.noAmbient === true,
        // 音频勾选：只要音效 / 只要背景音乐（界面互斥勾选，空串=默认「音乐+真实音效」）
        audio: t.params.audio || '',
        rerunFix: (t.params.rerunFix || '').trim(),
        // 参考图张数：提示词里要写清 @图片1 是基准、其余是同款的其他角度
        imageCount: (Array.isArray(imgs) ? imgs : []).filter(i => i && i.processed).length
      };
      let promptMode = t.params.promptMode === 'doubao' ? 'doubao' : 'local';
      // 词库 + 词根都认不出这件商品时，本地模板只能瞎猜拍法。
      // 按用户要求「识别不了就先走豆包，让豆包当导演」，这里自动切到 AI 代写；
      // 豆包那边也只给它「先判断这是什么、怎么用」的指令，不塞错的品类。
      if (promptMode === 'local') {
        let lookNow = null;
        try { lookNow = promptLib.previewLook(inParams); } catch (e) { lookNow = null; }
        if (lookNow && lookNow.unknownCat) {
          promptMode = 'doubao';
          this.log(t, `词库没认出「${t.params.name || ''}」是什么品类 → 自动改由豆包判断并当导演写分镜（本地模板继续兜底）`);
        }
      }
      const baseName = safeName(t.params.name);
      const modeTag = promptMode === 'doubao' ? '_豆包版' : '';
      const promptFile = path.join(dir, variant > 0
        ? `${baseName}_视频提示词_第${variant + 1}版${modeTag}.txt`
        : `${baseName}_视频提示词${modeTag}.txt`);

      // 本地规划始终跑一遍：商品识别、镜头数、时长这些 meta 验收时要看，
      // 豆包版也靠它拿「这是什么、真实怎么用」，避免豆包按名字乱猜。
      const local = promptLib.buildPrompt(inParams);
      let built = null;
      const skipPrompt = !!(t.params && t.params.doPrompt === false);

      if (skipPrompt) {
        // 跳过提示词：不调 AI 代写、不写分镜脚本/分段素材，只拼一段简版描述写进提示词文件
        this.step(t, 'prompt', '生成简版描述（已跳过提示词环节）');
        built = { full: briefLib.briefPrompt(inParams), meta: { ...local.meta, by: 'brief' } };
        this.log(t, '已跳过提示词生成：用简版描述出片（想要完整分镜点「重抽视频」）');
      } else if (promptMode === 'doubao') {
        this.step(t, 'prompt', 'AI 代写提示词（先让它写脚本，再出片）');
        this.log(t, '提示词来源：AI 代写（不穿帮 / 卖点与人群的要求和本地模板一致）');
        const txt = await this.promptByDoubao(t, drv, acc, imgs.map(i => i.processed), inParams);
        if (txt) built = { full: txt, meta: { ...local.meta, by: 'doubao' } };
        else this.log(t, '回退到本地模板生成提示词（不影响出片）');
      }
      if (!built) {
        this.step(t, 'prompt', '读取商品名 · 生成脚本与提示词');
        built = local;
      }
      // 重抽修正要求：只作用于这一版，直接写进提示词正文，出片请求里也会带上
      if (inParams.rerunFix) {
        built = { ...built, full: built.full + '\n\n【本次重抽修正要求 · 最高优先级】\n' + inParams.rerunFix + '\n（只作用于本次生成的这一版）' };
        this.log(t, '提示词已附加本次修正要求');
      }
      fs.writeFileSync(promptFile, built.full, 'utf-8');

      if (skipPrompt) {
        // 跳过提示词时只留 promptFile：没有分镜、没有分段素材，别生成空壳文件骗自己
        this.update(t, { prompt: built.full, promptFile, promptMeta: built.meta });
      } else {
        // 人看的分镜脚本：和提示词同一套动作链，验收时对照着看
        const script = promptLib.buildScript(inParams);
        const scriptFile = path.join(dir, variant > 0
          ? `${baseName}_分镜脚本_第${variant + 1}版.txt`
          : `${baseName}_分镜脚本.txt`);
        fs.writeFileSync(scriptFile, script.text, 'utf-8');

        const clips = promptLib.buildClips(inParams);
        const clipsFile = path.join(dir, `${baseName}_分段素材提示词.txt`);
        fs.writeFileSync(clipsFile, clips.map(c => `【${c.id} · ${c.dur}】\n${c.text}`).join('\n\n'), 'utf-8');
        this.update(t, { prompt: built.full, promptFile, clipsFile, scriptFile, promptMeta: built.meta });
      }

      const pm = built.meta.product || {};
      this.log(t, `商品识别：${pm.cat || '通用'} · ${pm.form || ''}${pm.core ? `（${pm.core}）` : ''}`);
      if (pm.steps && pm.steps.length) this.log(t, `真实动作链：${pm.steps.join(' → ')}`);
      // 形态 + 调性一行到底：以后判断「界面选的到底进没进提示词」，看这一行就够
      const fm = built.meta.format || {};
      const stl = built.meta.style || {};
      if (fm.name) {
        this.log(t, `形态：${fm.name}（${fm.tag || ''}）· ${fm.auto ? `自动匹配（${fm.why || '按商品与卖点打分'}）` : '手动指定'}`
          + ` · 调性：${stl.emotionLabel || ''} × ${stl.trendLabel || ''}（开场钩子 ${stl.vhookLabel || ''}）`);
      }
      this.log(t, `提示词已生成：${built.meta.beats.length} 个镜头 / ${built.meta.duration}s / ${built.meta.ratio}`
        + `（${built.meta.by === 'doubao' ? 'AI 代写' : (built.meta.variantTag || '标准版')}${variant > 0 ? ` · 第 ${variant + 1} 版` : ''}）`);

      if (t.params && t.params.doVideo === false) {
        // 环节开关：跳过视频 → 图/提示词留在任务目录，直接进待验收（点「重抽视频」可随时补出片）
        this.update(t, {
          status: 'review', video: '', step: 'review',
          stepText: '图片/提示词已就绪（本次未生成视频）', finishedAt: Date.now()
        });
        this.log(t, '已跳过视频生成：图片与提示词都在任务目录，点「重抽视频」可随时出片');
        this.host.emit('task:toast', { text: `任务「${t.title}」已就绪（本次未生成视频）`, taskId: t.id });
      } else {
        // 4) 视频生成：把全部处理图一起传给豆包当参考，让它通盘参考出片
        this.step(t, 'video', '准备视频生成参数');
        const refImgs = imgs.map(i => i.processed)
          .filter(p => p && fs.existsSync(p) && this.verifyMedia(p, 'image'));
        if (!refImgs.length) throw new Error('没有可用的处理图，无法生成视频');
        const videoPath = await this.generateVideo(t, drv, acc, refImgs, dir, shotDir, fail);

        // 5) 待验收
        this.update(t, {
          status: 'review', video: videoPath, step: 'review',
          stepText: '已生成，等你验收', finishedAt: Date.now()
        });
        this.syncVideos(t, dir);
        this.log(t, '视频已回收，等待人工验收');
        this.host.emit('task:toast', { text: `任务「${t.title}」视频已生成`, taskId: t.id });
      }
    } finally {
      delete t._drv;
      this.host.store.save();
      // 任务结束：把页面从后台执行窗口摘下来，账号释放给用户
      if (acc && this.host.releaseAccount) {
        try { this.host.releaseAccount(acc.id); } catch (e) {}
      }
    }
  }

  /**
   * 额度用完 → 标记这个号、把任务重新排队，让下一个有额度的号接着跑。
   * 图片是复用的，不会重复消耗图片额度。
   */
  async switchForQuota(t, acc) {
    this.host.markQuota && this.host.markQuota(acc.id, '今日视频生成额度已用完');
    this.log(t, `账号「${acc.label}」今日视频额度已用完，已标记（明天自动恢复）`);
    const others = (this.host.accounts() || [])
      .filter(a => !a.pending && a.id !== acc.id && this.quotaOk(a)
        && a.badge !== 'workspace' && a.badge !== 'novideo');
    const tries = Number(t.quotaRetry || 0);
    if (others.length && tries < 3) {
      this.update(t, { quotaRetry: tries + 1, forceSwitchAccount: true });
      const e = new Error(`换号重跑：${acc.label} 额度用完 → ${others[0].label}`);
      e.requeue = true;
      throw e;
    }
    throw new Error(`账号「${acc.label}」今日视频生成额度已用完；其他可用账号也都用完了，明天再跑或再加一个号`);
  }

  /**
   * 账号「不能出片」的两类坏号：① 组织版「豆包工作」工作台 ② 豆包明确回「当前界面不能生成视频」。
   * 标记该号（调度自动跳过）+ 换其他可用号重跑；图片复用，不重复烧额度。
   * 最多换 3 次，全都不能用才明确失败并告诉用户怎么处理。
   */
  async switchForBadAccount(t, acc, badge, why) {
    try {
      if (this.host.markBadAccount) this.host.markBadAccount(acc.id, badge);
    } catch (e) {}
    this.log(t, `账号「${acc.label}」判定为${why}，已标记并跳过，改用其他账号继续（图片复用）`);
    const others = (this.host.accounts() || []).filter(a =>
      !a.pending && a.id !== acc.id && a.badge !== 'workspace' && a.badge !== 'novideo'
      && a.badge !== 'quota' && this.quotaOk(a));
    const tries = Number(t.badAccountRetry || 0);
    if (others.length && tries < 3) {
      this.update(t, {
        status: 'queued', error: '', badAccountRetry: tries + 1,
        forceSwitchAccount: true,
        stepText: `账号不可用（${why}），已换号续跑（第 ${tries + 1} 次）`
      });
      return;
    }
    throw new Error(`账号「${acc.label}」是${why}；其他可用账号也都不可用了。请在该账号的豆包页面点左上「豆包工作」切回个人空间（或点底部「视频生成」技能入口），再点「继续」`);
  }

  /**
   * 首次登录 / 风控会弹图像验证（滑块、点选图块）。遮罩一挡，输入框点不进去、
   * 发送也发不出去，表现就是「已提交但页面毫无反应」。
   * 处理原则：不判失败 → 停下等用户手动过验证 → 过了从第一步重新处理。
   * @returns 等待秒数，0 表示页面没有验证
   */
  async waitHumanVerify(drv, t) {
    const vb = await drv.js('(window.__DB ? __DB.verifyBlock() : null)').catch(() => null);
    if (!vb || !vb.on) return 0;

    // 验证必须由人来点：把这个账号的页面从后台窗口搬到主窗口正面，
    // 否则用户根本看不到弹层在哪（其他时候页面一律在后台，不打扰干活）。
    const showId = t.accountId || this.host.getAutoId && this.host.getAutoId();
    let shown = false;
    try {
      if (showId && this.host.showAuto) shown = this.host.showAuto(showId);
    } catch (e) {}
    this.log(t, '检测到图像验证，任务已暂停等待（' + (shown ? '页面已调到前台，' : '') + '请在豆包页面按提示完成验证，完成后自动从第一步重跑）');
    this.update(t, {
      stepText: shown ? '等待图像验证 · 页面已调到前台，请完成验证' : '等待图像验证 · 请在豆包页面完成验证'
    });

    let lastTick = 0;
    const r = await drv.waitVerify({
      // 等 10 分钟：图像验证必须由人来过，等够时间（用户明确要求「还是得等用户验证」）。
      // 但也不许无限期占着这个号：超时才抛 verify+requeue，挂起该号、任务换号续跑。
      timeoutMs: 10 * 60 * 1000,
      onTick: (secs) => {
        if (secs - lastTick < 5) return;
        lastTick = secs;
        this.update(t, { stepText: `等待图像验证 · 已等 ${secs}s（请在页面完成验证，超过 10 分钟会挂起该号）` });
      }
    });
    // 验证过了：页面立刻退回后台窗口，别再占着屏幕
    try { if (shown && this.host.hideAuto) this.host.hideAuto(); } catch (e) {}
    if (!r.ok) {
      const e = new Error('图像验证没人完成：这个号先挂起，任务换号续跑（你回来在该账号页面过一下验证就恢复）');
      e.verify = true;
      e.requeue = true;
      throw e;
    }

    // 验证期间页面状态被打断，已处理的东西不再可信，清干净从第一步重来
    const done = (t.images || []).some(i => i.processed && fs.existsSync(i.processed));
    if (!done) {
      const imgs = (t.images || []).map(i => ({ ...i, processed: '', status: 'pending' }));
      this.update(t, { images: imgs, step: 'image', stepText: '图像验证已通过，从第一步重新开始' });
      this.log(t, `图像验证已通过（等待 ${r.waited}s），从第一步重新处理`);
    } else {
      // 图片已经处理过了：沿用它，从当前步骤继续，别再烧一次图片额度
      this.update(t, { stepText: '图像验证已通过，继续执行' });
      this.log(t, `图像验证已通过（等待 ${r.waited}s），沿用已处理的图片继续`);
    }
    return r.waited || 1;
  }

  /**
   * 豆包有个习惯：先给方案/分镜，再问「确认后我再开始生成」。
   * 这里在等待期间盯着页面，一旦出现这种追问就自动回一句「直接开始」。
   * @returns 'busy' 已在生成 | 'confirmed' 已代确认 | 'none' 没出现追问
   */
  async autoConfirm(drv, t, kind, waitMs = 35000) {
    const t0 = Date.now();
    let confirmed = false;
    while (Date.now() - t0 < waitMs) {
      const p = await drv.probe().catch(() => null);
      if (p && (p.busy || []).length) return confirmed ? 'confirmed' : 'busy';
      // 豆包下线了原模型时会列选项让人回数字，这里直接代答，别让流程干等
      const picked = await drv.pickModelIfAsked().catch(() => null);
      if (picked && picked.ok) { confirmed = true; await sleep(1500); continue; }
      if (!confirmed && await drv.needsConfirm()) {
        // 读到豆包的话后稍等一下，让它把这一轮说完；顶在半截发，豆包经常不认
        await sleep(2600);
        // 授权/版权确认卡带「确认生成」按钮：点按钮最稳，回文字它不认
        if (await drv.clickConfirmButton().catch(() => false)) {
          confirmed = true;
          this.log(t, '豆包在等确认，已代点「确认」按钮');
          await sleep(2000);
          continue;
        }
        const msg = kind === 'video'
          ? '确认，直接开始生成视频。不用再给我看分镜，也不用再问我要不要生成。'
          : '确认，直接开始处理图片。不用再问我。';
        const q = String(await drv.js('(window.__DB ? (__DB.lastMsg()||{}).t : "")').catch(() => '') || '');
        const et = await drv.enterText(msg);
        if (!et.ok) {
          this.log(t, '检测到豆包在等确认，但确认语没写进输入框：' + (et.err || ''));
          return 'none';
        }
        const sub = await drv.submit(msg);
        await drv.js(`(window.__DB ? __DB.markAnswered(${JSON.stringify(q)}) : 0)`).catch(() => 0);
        this.log(t, sub.ok ? '豆包在等确认，已自动回复「直接开始生成」' : '自动确认没发出去，请在页面上手动点一下');
        confirmed = true;
      }
      await sleep(1500);
    }
    return confirmed ? 'confirmed' : 'none';
  }

  // ---------- 单张图处理 ----------
  async processOneImage(t, drv, acc, img, idx, dir, shotDir) {
    const base = safeName(t.params.name || path.basename(img.src, path.extname(img.src)));
    const fail = async (msg) => {
      const f = path.join(shotDir, `fail_img${idx}_${Date.now()}.png`);
      await drv.shot(f);
      this.log(t, '失败截图: ' + f);
      throw new Error(msg);
    };

    // 每张图单独开一个新对话，避免上下文串味
    await drv.openNewChat((this._chatUrl || this.host.config.chatUrl));
    if (await drv.needsLogin()) await fail(`账号「${acc.label}」未登录：请点左侧该账号扫码登录后点「继续执行」`);

    // 图片处理走普通对话（用户要求：不调用技能面板，直接在对话里把目标讲清楚）
    await drv.ensureChatMode();
    await sleep(600);
    // 提交前先数一遍对话区大图（新对话通常 0）：提交后变多 = 图真的进了对话。
    // 这条判据不依赖气泡结构 —— 豆包的图渲染在气泡外面（11-30 真机）。
    const imgBefore = await drv.chatImages().catch(() => null);

    // 上传：必须看到缩略图才算成功
    const up = await drv.uploadFiles([img.src]);
    if (!up.ok) await fail('原图上传失败：' + (up.err || ''));
    this.log(t, `原图已上传（输入区缩略图 ${up.thumbs} 张）`);

    // 图像验证闸门（11-28 17:29 真机）：遮罩一挡，后面写进去的字发不出去、图也会被清掉，
    // 结果消息里只剩文字，豆包把「请编辑这张图」当商品咨询答了一整页卖点。
    // 过完验证必须确认图还挂在输入区，掉了就重传一次再发。
    if (await drv.verifyOn()) {
      this.log(t, '上传后页面弹出图像验证，先等你过验证再发图片请求');
      await this.waitHumanVerify(drv, t);
      await sleep(800);
    }
    // 过完验证确认「输入框容器里」真的有图（严格判据）：没挂上就重传一次。
    // 11-28 17:36 用户：弹验证后点继续，图没有重新发一次，消息只有文字。
    const attached = await this.ensureAttachment(drv, t, [img.src], '原图');
    if (!attached) {
      this.log(t, '输入框里仍然没看到原图，照发一次——发出去后会用「消息里有没有图」做最终校验');
    }

    // 指令：写进去必须校验；前面加一句「直接执行」，避免它先反问我
    const instr = '【直接执行】请直接编辑我发的这张图并输出一张新图片（图生图），不要询问确认，不要只给文字方案或操作步骤。\n\n'
      + promptLib.buildImagePrompt({ logoText: t.params.logoText });
    const et = await drv.enterText(instr);
    if (!et.ok) await fail('处理指令没写进输入框：' + (et.err || '') + (et.sample ? `（输入框当前内容：${et.sample}）` : ''));
    this.log(t, `处理指令已写入（${et.len} 字）`);

    // 提交：必须看到「生成中」或输入框清空
    const sub = await drv.submit(instr);
    if (!sub.ok) await fail('处理指令没发出去：' + (sub.err || '回车与按钮都无效，页面可能卡住'));

    // 发出去之后要确认「这条消息真的带了图」——这是唯一能证明图没丢的地方。
    // 只发出去文字的话豆包会答成商品咨询，再等 8 分钟也没用（11-28 17:31 真机）。
    // v22：20 秒窗口（慢机器/多任务并行时 DOM 渲染会滞后），且「读不到」不再判失败。
    const withImg = await this.waitMineHasImage(drv, 20000, { needle: '【直接执行】', before: imgBefore });
    if (withImg === 'yes') {
      if (Number(t.attachRetry || 0) > 0) this.update(t, { attachRetry: 0 });
    } else if (withImg === 'no') {
      const n = Number(t.attachRetry || 0);
      if (n < 2) {
        this.update(t, { attachRetry: n + 1 });
        this.log(t, '确认这条消息没带图' + this.imgDbgText());
        const e = new Error(`图片没跟着消息发出去（第 ${n + 1} 次：上传在验证/重排队里丢了），重开新对话重发`);
        e.requeue = true;
        throw e;
      }
      await fail('图片始终没跟着消息发出去（已自动重试 2 次）：请在豆包页面手动发一张图确认能发出去，再点「继续」');
    } else {
      // unknown：页面结构读不到（后台视图/豆包改版），不能据此判失败 —— 11-30 就是这里
      // 连续把 4 个已经成功的任务打成失败，反复重开新对话烧额度。
      this.log(t, '没能确认这条消息带图，按已发出继续等豆包回复' + this.imgDbgText());
    }
    const cf = await this.autoConfirm(drv, t, 'image', 20000);
    if (cf === 'confirmed') this.log(t, '已代你确认，开始处理');

    const res = await drv.waitResult('image', {
      timeout: 8 * 60 * 1000,
      confirmReply: '确认，直接开始处理这张图并输出新图片，不要再问我。',
      // 豆包爱把出图请求当成「写方案 / 让你去即梦」：认出来就补一句短指令拉回出图
      detourReply: '不要给提示词、不要让我去即梦，直接用这张图生成一张新图，现在就生成。',
      copyrightReply: '我有此产品的版权，你生成就行了。',
      confirmGraceMs: cf === 'confirmed' ? 60000 : 0,
      onTick: ({ secs, probe }) => {
        this.update(t, { stepText: `图片处理 ${idx + 1} · 已等待 ${secs}s` });
      },
      cancelled: () => this.isCancelled(t)
    });
    if (!res.ok && res.verify) {
      await this.waitHumanVerify(drv, t);
      const e = new Error('图像验证打断了图片步骤，已过验证，从第一步重跑');
      e.requeue = true;
      throw e;
    }
    if (!res.ok) {
      const tail = (res.reply || '').replace(/\s+/g, ' ').slice(-160);
      if (tail) this.log(t, '豆包最后回的是：' + tail);
      await fail('图片处理失败：' + (res.err || '没有识别到结果图'));
    }

    const target = res.items[res.items.length - 1];
    const out = path.join(dir, `${base}_white_${idx + 1}.png`);
    const saved = await this.grab(drv, t, acc, target, out, 'image');
    if (!saved) await fail('识别到图片但保存失败（下载按钮和直连都失败）');
    this.log(t, '处理图已保存: ' + path.basename(saved));

    // 归一化：豆包出图的主体常偏小，这里本地裁白边后放大到画布 86%，并保证长边 ≥2000
    return await this.fitProcessed(t, saved, out);
  }

  /**
   * 处理图归一化（processOneImage 与批量路径共用）：
   * 豆包出图的主体常偏小，本地裁白边后放大到画布 86%，长边 ≥2000。
   * 归一化失败不影响主流程，返回最合适的可用路径。
   */
  async fitProcessed(t, saved, out) {
    try {
      const fitPath = out.replace(/\.png$/i, '_fit.png');
      const fit = fitLib.normalizeWhite(saved, fitPath, { target: 0.86, minSide: 2000 });
      if (fit.ok && !fit.skipped) {
        this.log(t, `主体占比 ${(fit.before * 100).toFixed(0)}% → ${(fit.after * 100).toFixed(0)}%，已输出 ${fit.size}px 方图`);
        return fitPath;
      }
      if (fit.ok && fit.skipped) {
        this.log(t, `主体占比 ${(fit.before * 100).toFixed(0)}%，已在合理区间，保持原图`);
        return saved;
      }
      this.log(t, '未做归一化：' + (fit.err || '未知原因'));
    } catch (e) {
      this.log(t, '归一化失败（不影响主流程）：' + e.message);
    }
    return saved;
  }

  /**
   * 多张原图：在同一个对话里一起发给豆包，让它一次把所有图全部处理出来。
   * 结果按上传顺序取最后 n 张结果图，与原图一一对应保存 + 归一化。
   * 任何一步不成立都返回 false，由调用方回退「逐张处理」的路径；
   * 但图像验证打断 / 用户取消会原样向上抛（不能当成「批量失败」吞掉）。
   */
  async processImagesBatch(t, drv, acc, imgs, dir, shotDir) {
    const n = imgs.length;
    const base = safeName(t.params.name);
    try {
      this.step(t, 'image', `批量处理 ${n} 张图（一个对话一起发给豆包）`);
      let okChat = await drv.openNewChat((this._chatUrl || this.host.config.chatUrl));
      if (!okChat) {
        this.log(t, '批量：新对话没打开（多半是并发挤压/加载慢），等 5s 再试一次');
        await sleep(5000);
        okChat = await drv.openNewChat((this._chatUrl || this.host.config.chatUrl));
        if (!okChat) throw new Error('新对话打开失败：输入框没有出现，可能是网络或页面结构变化');
      }
      if (await drv.needsLogin()) throw new Error(`账号「${acc.label}」未登录`);
      await drv.ensureChatMode();
      await sleep(600);
      const imgBefore = await drv.chatImages().catch(() => null);

      const up = await drv.uploadFiles(imgs.map(i => i.src));
      if (!up.ok) throw new Error('原图批量上传失败：' + (up.err || ''));
      this.log(t, `已把 ${n} 张原图一起上传（输入区缩略图 ${up.thumbs} 张）`);
      const got = Number(up.fresh || up.thumbs || 0);
      if (got && got < n) throw new Error(`只传上了 ${got} 张（要 ${n} 张），豆包可能不支持一次带这么多图`);

      // 同单图路径：验证遮罩会清掉输入区的图，过完验证要确认还在，掉了就重传
      if (await drv.verifyOn()) {
        this.log(t, '上传后页面弹出图像验证，先等你过验证再发批量请求');
        await this.waitHumanVerify(drv, t);
        await sleep(800);
      }
      const attached = await this.ensureAttachment(drv, t, imgs.map(i => i.src), '原图');
      if (!attached) this.log(t, '输入框里仍然没看到原图，照发一次（发出去后用消息里的图做最终校验）');

      const instr = '【直接执行】请把我发的这 ' + n + ' 张图全部处理并输出新图片（图生图），不要询问确认，不要只给文字方案或操作步骤。\n'
        + '【数量与对应】按上传顺序一一处理：第 1 张图对应输出第 1 张结果，第 2 张对应第 2 张……一共输出 ' + n + ' 张结果图。\n'
        + '【重要】每张结果都是一张独立的完整图片，不要把多张结果拼成一张拼图，也不要遗漏任何一张。\n\n'
        + '每张图的处理要求都相同：\n' + promptLib.buildImagePrompt({ logoText: t.params.logoText });
      const et = await drv.enterText(instr);
      if (!et.ok) throw new Error('处理指令没写进输入框：' + (et.err || ''));
      this.log(t, `批量处理指令已写入（${et.len} 字）`);
      const sub = await drv.submit(instr);
      if (!sub.ok) throw new Error('处理指令没发出去：' + (sub.err || ''));
      const withImg = await this.waitMineHasImage(drv, 22000, { needle: '【直接执行】', before: imgBefore });
      if (withImg === 'yes') {
        if (Number(t.attachRetry || 0) > 0) this.update(t, { attachRetry: 0 });
      } else if (withImg === 'no') {
        const k = Number(t.attachRetry || 0);
        if (k < 2) {
          this.update(t, { attachRetry: k + 1 });
          this.log(t, '确认批量消息没带图' + this.imgDbgText());
          const e = new Error(`图片没跟着批量消息发出去（第 ${k + 1} 次），重开新对话重发`);
          e.requeue = true;
          throw e;
        }
        throw new Error('图片始终没跟着批量消息发出去（已自动重试 2 次）：请在豆包页面手动发一张图确认能发出去，再点「继续」');
      } else {
        this.log(t, '没能确认批量消息带图，按已发出继续等豆包回复' + this.imgDbgText());
      }

      const cf = await this.autoConfirm(drv, t, 'image', 20000);
      if (cf === 'confirmed') this.log(t, '已代你确认，开始处理');

      const res = await drv.waitResult('image', {
        timeout: 12 * 60 * 1000,
        confirmReply: '确认，直接开始处理这些图并输出新图片，不要再问我。',
        copyrightReply: '我有此产品的版权，你生成就行了。',
        confirmGraceMs: cf === 'confirmed' ? 60000 : 0,
        onTick: ({ secs }) => this.update(t, { stepText: `批量处理 ${n} 张图 · 已等待 ${secs}s` }),
        cancelled: () => this.isCancelled(t)
      });
      if (!res.ok && res.verify) {
        await this.waitHumanVerify(drv, t);
        const e = new Error('图像验证打断了批量图片步骤，已过验证，从第一步重跑');
        e.requeue = true;
        throw e;
      }
      if (!res.ok) throw new Error('批量图片处理失败：' + (res.err || '没有识别到结果图'));
      if (res.items.length < n) throw new Error(`结果数量不够（要 ${n} 张，只识别到 ${res.items.length} 张）`);

      // 结果图一定出现在我们上传的原图之后：取最后 n 张，按顺序与原图一一对应
      const outs = res.items.slice(-n);
      for (let i = 0; i < n; i++) {
        const out = path.join(dir, `${base}_white_${i + 1}.png`);
        const saved = await this.grab(drv, t, acc, outs[i], out, 'image');
        if (!saved || !this.verifyMedia(saved, 'image')) throw new Error(`第 ${i + 1} 张结果图保存失败`);
        const finalPath = await this.fitProcessed(t, saved, out);
        imgs[i].processed = finalPath;
        imgs[i].status = 'done';
        this.update(t, { images: imgs });
        this.log(t, `第 ${i + 1}/${n} 张处理图已保存: ` + path.basename(finalPath));
      }
      this.log(t, `批量处理完成：${n} 张图已在同一个对话里全部处理并回收`);
      return true;
    } catch (e) {
      if (e && e.requeue) throw e;
      if (/用户取消/.test(String(e && e.message || e))) throw e;
      this.log(t, '多图一起处理没有成功（' + String(e && e.message || e).slice(0, 120) + '），改回逐张处理兜底');
      return false;
    }
  }

  /**
   * 让豆包自己写一版视频提示词（任务参数 promptMode=doubao 时才走）。
   * 约束和本地模板是同一套（镜头数按片长 / 前 3 秒亮货 / 不穿帮 / 卖点落到动作 / 人群场景贴合），
   * 只是分镜正文由它写；写完原样取回，再拿这段去出片。
   * imagePath 可以是一张图，也可以是全部处理图的列表（多图任务一起传给豆包参考）。
   * 任何一步失败都返回 ''，由调用方回退本地模板 —— 提示词环节不能把整个任务卡死。
   */
  async promptByDoubao(t, drv, acc, imagePath, inParams, opts = {}) {
    const brief = promptLib.buildDoubaoBrief(inParams);
    try {
      if (!opts.skipNewChat) {
        await drv.openNewChat((this._chatUrl || this.host.config.chatUrl));
        if (await drv.needsLogin()) throw new Error(`账号「${acc.label}」未登录`);
        await drv.ensureChatMode();
        await sleep(500);
      }
      if (!opts.skipUpload) {
        const refs = (Array.isArray(imagePath) ? imagePath : [imagePath])
          .filter(p => p && this.verifyMedia(p, 'image')).slice(0, 6);
        if (refs.length) {
          const up = await drv.uploadFiles(refs).catch(() => ({ ok: false }));
          if (up && up.ok) {
            this.log(t, refs.length > 1
              ? `已上传 ${refs.length} 张处理图给豆包参考，它会照着真实产品写`
              : '参考图已上传，豆包会照着真实产品写');
            await sleep(1200);           // 等缩略图落位，别让文字和图抢输入区
          }
        }
      }
      const et = await drv.enterText(brief);
      if (!et.ok) throw new Error('写不进输入框：' + (et.err || ''));
      const sub = await drv.submit(brief);
      if (!sub.ok) throw new Error('请求没发出去：' + (sub.err || ''));
      this.log(t, '已把写作要求发给豆包，等它写完…');

      let lastTick = 0;
      const raw = await drv.waitAiText({
        timeoutMs: 240000,
        minLen: 150,
        stableMs: 7000,
        onTick: ({ secs, len }) => {
          if (secs - lastTick < 5) return;   // update 会落盘，别每秒都写
          lastTick = secs;
          this.update(t, { stepText: `豆包正在写提示词 · ${secs}s · 已收到 ${len} 字` });
        },
        cancelled: () => this.isCancelled(t)
      });
      const txt = promptLib.cleanDoubaoPrompt(raw);
      if (!promptLib.isUsableDoubaoPrompt(txt)) {
        this.log(t, '豆包写回来的不像提示词：' + String(raw || '').replace(/\s+/g, ' ').slice(0, 90));
        return '';
      }
      this.log(t, `豆包版提示词已取回（${txt.length} 字，${(txt.match(/镜头\s*\d+/g) || []).length} 个镜头标记）`);
      // AI 代写和本地模板共用同一套形态 + 调性；这里核对它有没有照办（第 40 条）
      try {
        const head = (txt.match(/【形态】\s*([^\n—\-（(]{2,24})/) || [])[1];
        const expect = promptLib.previewLook(inParams);
        const want = expect.format.name;
        const manual = !!(inParams.formatKey && inParams.formatKey !== 'free');
        if (head) {
          const got = head.trim();
          if (got === want) this.log(t, `豆包写回的形态：${got}（与本地判定一致，调性 ${expect.style.emotionLabel} × ${expect.style.trendLabel}）`);
          else this.log(t, manual
            ? `注意：豆包把形态写成了「${got}」，但你在界面上指定的是「${want}」——本地提示词与出片约束仍按「${want}」执行`
            : `豆包换了形态：${got}（本地推荐 ${want}；自动模式下允许它从备选里换，调性仍按 ${expect.style.emotionLabel} × ${expect.style.trendLabel}）`);
        }
      } catch (e) { /* 只是日志，不影响出片 */ }
      return txt;
    } catch (e) {
      this.log(t, 'AI 代写提示词失败：' + e.message);
      return '';
    }
  }

  // ---------- 视频生成 ----------
  // imagePaths：全部处理图的列表（多图任务全部传给豆包一起参考；单图任务就是一张）
  async ensureAttachment(drv, t, paths, label = '图片') {
    const strict = await drv.thumbsStrict().catch(() => null);
    const loose = (await drv.thumbs().catch(() => [])) || [];
    const n0 = strict === null ? loose.length : strict.length;
    if (n0 > 0) return n0;
    // 严格判据量到 0、但宽松判据能看到图：可能是页面小图，也可能是缩略图渲染在输入框外面。
    // 这种「说不准」的情况**不重传**（重传会挂成两张），交给提交后的「消息里有没有图」定论。
    if (loose.length) {
      this.log(t, `${label}在输入框里没量到、但页面上有 ${loose.length} 张疑似缩略图，先不重传（避免挂重）`);
      return loose.length;
    }
    this.log(t, `输入框里没看到${label}，重新上传一次`);
    const up = await drv.uploadFiles(paths).catch(e => ({ ok: false, err: String(e && e.message || e) }));
    if (!up.ok) this.log(t, `${label}重传失败：${up.err || ''}`);
    const n = await drv.attachedCount().catch(() => 0);
    if (n > 0) this.log(t, `${label}已重新挂到输入框（${n} 张）`);
    return n;
  }

  async waitMineHasImage(drv, timeoutMs = 20000, opts = {}) {
    const needle = String(opts.needle || '');
    const before = (opts.before && typeof opts.before.count === 'number') ? opts.before : null;
    const t0 = Date.now();
    let last = null;
    while (Date.now() - t0 < timeoutMs) {
      const r = await drv.lastMineHasImage(needle).catch(() => null);
      if (r) {
        last = r;
        if (r.has) return 'yes';
        if (before && r.chatN > before.count) return 'yes';
      }
      await sleep(700);
    }
    if (!last) return 'unknown';
    if (!last.matched) return 'unknown';
    if (!before) return last.has ? 'yes' : 'unknown';   // 没拿到快照，不能下「没带图」的结论
    // 后台视图/页面还没布局（rect 全 0）时，chatN 永远是 0，差量判据失效 —— 同样不下结论
    if (before.laidOut === false) return last.has ? 'yes' : 'unknown';
    if (last.chatN > before.count) return 'yes';
    this._imgDbg = last;   // 供调用方打诊断日志
    return 'no';
  }

  imgDbgText() {
    const d = this._imgDbg;
    if (!d) return '';
    return `（定位到我的消息=${d.matched ? '是' : '否'}，气泡内图 ${d.n} 张，对话区大图 ${Number(d.chatN) || 0} 张，位置=${d.where}）`;
  }

  extractShots(text, max = 8, sell = '') {
    const src = String(text || '');
    if (!src.trim()) return [];
    const tidy = (s) => String(s || '')
      .replace(/[\u3000\t]/g, ' ')
      .replace(/\{[a-zA-Z]+\d*\}/g, sell ? `卖点「${sell}」` : ' ')   // 模板里的 {sell1} 占位符换成真卖点
      .replace(/\s+/g, ' ')
      .replace(/([^\x00-\x7F])\s+([^\x00-\x7F])/g, '$1$2')  // 中文/中文标点之间不留空格
      .replace(/[，,、;；]?\s*(?:时长|共)\s*[\d.]+\s*秒\s*$/, '')
      .replace(/^[\s·•\-*]+/, '')
      .trim();
    // 去掉「开场钩子：」「卖点一：」这类小标题，只留画面本身；
    // 但「POV 俯拍极致特写：」这种是景别/机位信息，必须保住，不能当小标题剥掉。
    const SHOTWORD = /特写|近景|中景|远景|全景|俯拍|仰拍|侧拍|机位|POV|视角|运镜|跟拍|手持/i;
    // 镜头正文上限：以前 52 字，常把「…，开场就是"我正在用它」这种关键动作截掉一半；
    // 66 字能容下「景别 + 运镜 + 动作」一整句，又不至于让 8 条镜头把首条撑爆。
    const SHOT_MAX = 66;
    const unlabel = (s) => {
      const t = tidy(s);
      const m = t.match(/^([^：:]{1,10})[：:]\s*(.*)$/);
      if (!m) return t;
      if (SHOTWORD.test(m[1])) return t;
      return m[2];
    };
    // 超长时按标点收尾，绝不能截在半句上（截断的镜头描述会让豆包乱补）
    const closeBal = (s) => {
      let t = String(s || '');
      // 引号没闭合时连引号前那半句一起丢掉：`开场就是"我正在用它` 这种半句最容易被模型乱补
      const dropOpen = (x, open, close) => {
        if ((x.split(open).length - 1) > (x.split(close).length - 1)) {
          const i = x.lastIndexOf(open);
          if (i > 6) return x.slice(0, i);
        }
        return x;
      };
      t = dropOpen(t, '“', '”');
      t = dropOpen(t, '「', '」');
      t = dropOpen(t, '『', '』');
      if (((t.split('"').length - 1) % 2) === 1) {
        const i = t.lastIndexOf('"');
        if (i > 6) t = t.slice(0, i);
      }
      if ((t.match(/（/g) || []).length > (t.match(/）/g) || []).length) t = t.slice(0, t.lastIndexOf('（'));
      if ((t.match(/\(/g) || []).length > (t.match(/\)/g) || []).length) t = t.slice(0, t.lastIndexOf('('));
      return t.replace(/[，,。；;：:、“”"'（(、\s]+$/, '').trim();
    };
    const cut = (s, n) => {
      const x = String(s || '').trim();
      if (x.length <= n) return x;
      const head = x.slice(0, n);
      const lastIdx = (re) => {
        const hits = [...head.matchAll(re)];
        return hits.length ? hits[hits.length - 1].index : -1;
      };
      for (const re of [/[；;。！？!?]/g, /[，,]/g, / /g]) {
        const pos = lastIdx(re);
        if (pos >= 16) return closeBal(head.slice(0, pos));
      }
      return closeBal(head);
    };

    const lines = src.split(/\r?\n/);
    const out = [];
    for (let i = 0; i < lines.length && out.length < max; i++) {
      const raw = lines[i];
      // A) 本项目本地模板的真实写法（t.prompt 里就是这种，之前只认 S1 才漏掉）：
      //    0%-11%（开场钩子）：近景｜手持怼近，画面轻微晃。城市人行道上…落点：第一帧就有看点。
      const p = raw.match(/^\s*\d+(?:\.\d+)?%\s*[-–—~]\s*\d+(?:\.\d+)?%\s*(?:（[^）]{0,12}）)?\s*[：:]\s*(.+)$/);
      if (p) {
        const one = unlabel(String(p[1]).split(/落点\s*[：:]/)[0]).replace(/[|｜]/g, '，');
        if (one.length >= 6) out.push(cut(one, SHOT_MAX));
        continue;
      }
      // B) S1　0.0-1.6s　极端特写｜0.3 秒快推到位
      const a = raw.match(/^\s*S\s*\d+\s*[\s:：.、]*\d+(?:\.\d+)?\s*[-–—~]\s*\d+(?:\.\d+)?\s*s?\s*(.*)$/i);
      if (a) {
        const head = tidy(a[1]).replace(/\s*[|｜]\s*/g, '，');
        let desc = '';
        for (let j = i + 1; j < lines.length; j++) {
          const nx = lines[j];
          if (/^\s*S\s*\d+/i.test(nx) || /^\s*(?:镜头|第)\s*\d+/.test(nx)) break;
          if (!nx.trim()) { if (desc) break; continue; }
          desc = unlabel(nx);
          break;
        }
        const one = tidy([head, desc].filter(Boolean).join('，'));
        if (one.length >= 6) out.push(cut(one, SHOT_MAX));
        continue;
      }
      // B) 镜头 1：中景，…（也可能是「第 1 镜：」或「镜头 1（0-2s）POV 俯拍极致特写：…」）
      const b = raw.match(/^\s*(?:镜头|第)\s*\d+\s*(?:镜)?\s*(?:（[^）]{0,15}）|\([^)]{0,15}\))?\s*[：:、.．]?\s*(.+)$/);
      if (b) {
        const one = unlabel(b[1]);
        if (one.length >= 6) out.push(cut(one, SHOT_MAX));
        continue;
      }
      // C) 1. 中景，…（编号 + 景别开头；豆包偶尔不用「镜头 N」而用序号列表）
      const c = raw.match(/^\s*\d+\s*[.、)．]\s*((?:大远景|远景|全景|中近景|中景|近景|特写|微距|空镜)[^\n]*)$/);
      if (c) {
        const one = unlabel(c[1]);
        if (one.length >= 6) out.push(cut(one, SHOT_MAX));
      }
    }
    return out.slice(0, max).map(s => String(s).replace(/[。；;]+$/, '').trim()).filter(Boolean);
  }

  buildVideoRequest(t, name, ratio) {
    const p = t.params || {};
    const dur = Number(p.duration) || 15;
    const noVoice = p.noVoice !== false;
    const noText = p.noText !== false;
    // 模板脚本里的 {sell1} 占位符要用真卖点填，否则会原样发给豆包
    const sellFirst = String(p.sellingPoints || '').split(/[，,、;；\s]+/).filter(Boolean)[0] || '';
    const shots = this.extractShots(t && t.prompt, 8, sellFirst);
    // 第 42 条：首条以前只有「请生成…」+ 8 条镜头，而界面/写盘那份提示词里还有相机身份、
    // 画风、视频形态、品类与形态、用途、场景、人物、节奏 —— 两边差太远，出片就退化成
    // 「拿在手里转一圈」的产品展示片。这里把那几项压成两三句口语，插在镜头列表前面；
    // 仍然**不许出现【】标题**（结构化排版会被豆包当成「写方案」的文本任务回绝）。
    const brief = (() => {
      try {
        return promptLib.buildVideoBrief({
          name, category: p.category, sellingPoints: p.sellingPoints, audience: p.audience,
          scene: p.scene, duration: dur, ratio, logoText: p.logoText, extra: p.extra,
          variant: Number(p.variant) || 0, formatKey: p.formatKey || '',
          noText: p.noText !== false, noVoice: p.noVoice !== false,
          noAmbient: p.noAmbient === true, audio: p.audio || ''
        });
      } catch (e) { return null; }
    })();
    // 第 60 条配套：首条硬上限 1250 字（第 52 条）。超了按「最不影响出片」的顺序砍：
    // ① 现实逻辑只留核心（去掉「跟上面的场景、拍法自然配合就行」的协同尾巴）；
    // ② 砍「使用顺序」——现实逻辑已说了怎么用，分镜里也有动作，重复度最高。
    // 分镜和约束区绝不砍：它们决定出片有没有镜头、会不会穿帮。
    const capRequest = (arr, b) => {
      const CAP = 1250;
      let out = arr.join('\n');
      if (out.length <= CAP) return out;
      if (b && b.reality) {
        const i = arr.indexOf(b.reality);
        if (i >= 0) {
          const shorter = String(b.reality).replace(/。跟上面的场景、拍法自然配合就行。$/, '。');
          if (shorter !== b.reality) { arr[i] = shorter; out = arr.join('\n'); }
        }
      }
      if (out.length > CAP && b && b.steps) {
        const i = arr.indexOf(b.steps);
        if (i >= 0) { arr.splice(i, 1); out = arr.join('\n'); }
      }
      return out;
    };
    const L = [];
    L.push(`请生成一个 ${dur} 秒 ${ratio} 竖屏的「${name}」带货 ai 视频，画面参考我上传的图。`);
    L.push('');
    if (brief) {
      if (brief.shoot) L.push(brief.shoot);
      if (brief.goods) L.push(brief.goods);
      if (brief.scene) L.push(brief.scene);
      // steps 单独一段：首条超 1250 时要能单独定位并砍掉（见 capRequest）
      if (brief.steps) L.push(brief.steps);
      // 第 60 条：现实逻辑短句（穿袜→穿鞋→出门这类生活常识），和上面的场景、
      // 下面的分镜自然配合；不覆盖形态场景、不禁止地点、不要求换形态。
      // 只在专属规则命中时出现，完整协同版在写盘提示词和 AI 任务书里。
      if (brief.reality) L.push(brief.reality);
      // 穿戴类（鞋 / 袜 / 面具 / 手套 / 帽子 / 眼镜 / 首饰 / 围裙）：「穿上之后」才是卖点
      if (brief.wear) L.push(brief.wear);
      // 音频不在这一段发：下面的约束区（「声音只要音效/只要背景音乐」）统一说一次就够了，
      // 两处都说会让首条凭空多 50 字并且前后措辞不一致（第 52 条自检发现）。
      L.push('');
    }
    if (shots.length >= 4) {
      // 有分镜 → 逐条送进去（这是「之前的逻辑」：片子有没有镜头，全靠这段）
      L.push(`节奏：全片 ${dur} 秒，拆成 ${shots.length} 个镜头，每镜约 ${(dur / shots.length).toFixed(1)} 秒。`);
      L.push(`不用写成分镜表格，也不用回我方案，直接按下面这 ${shots.length} 个镜头拍，一个镜头一个画面，镜头之间硬切衔接：`);
      L.push('');
      shots.forEach((s, i) => L.push(`${i + 1}. ${s}`));
      L.push('');
      // 穿戴类下面马上要说「不要只拿在手里展示」，这里不重复整句，只留「不许原地展示」
      const wearMode = !!(brief && brief.wear);
      L.push(wearMode
        ? '每个镜头都要有动作、场景变化或新信息，不许原地展示，也不许只把产品拿在手里晃。'
        : '不要拍成"拿在手里转一圈"的产品展示片：每个镜头都要有动作、场景变化或新信息，不许原地展示。');
      // 人物纪律要跟脚本内容一致，别自相矛盾：
      // 街拍/穿搭这类脚本前几镜本来就有人，硬写「前 4 镜不出现人物」会让豆包二选一，容易把镜头丢掉。
      const early = shots.slice(0, 4).join(' ');
      const personEarly = /主角|女生|女孩|男生|男士|女士|人物|路人|模特|她|他|穿[一-龥]/.test(early);
      if (wearMode) {
        // 鞋袜面具这类商品，卖点就是「穿在身上之后」；再写「前 4 镜只拍产品」会自相矛盾，
        // 豆包会二选一，通常就是把穿戴镜头删掉（第 50 条）。
        // 「真的要穿在X上」「不要只拿在手里」已经由上面 brief.wear 说过，这里只说机位纪律（省 40 字）。
        L.push('从第 1 个镜头起就有人体部位入画，至少两个镜头压到穿戴部位拍清楚「穿上去」的过程。');
        L.push('全程不露正脸，只拍穿戴部位和邻近身体，商品始终是画面主体。');
      } else {
        L.push(personEarly
          ? '画面里不要出现正脸特写，人物只拍侧身、背影和手部；商品始终是画面主体。'
          : '前 4 个镜头只拍产品本身，人物从第 5 个镜头才出现；全程不露正脸，人物只拍手部、侧身和背影。');
      }
      L.push('产品的外观、颜色、材质、比例和参考图严格一致，不换款、不换色、不增减细节，不穿模不穿帮。');
      const sp1 = String(p.sellingPoints || '').replace(/\s+/g, ' ').trim();
      if (sp1) L.push(`卖点只讲画面里能看到的这几条，不要自己加：${sp1.slice(0, 80)}`);
      const audioM = String(p.audio || '').toLowerCase();
      if (audioM === 'sfx') {
        L.push('声音只要音效：不要对白、不要口播、不要人声，也不要背景音乐，只留现场真实音效（动作声、材质摩擦声、环境声）。');
      } else if (audioM === 'bgm') {
        L.push('声音只要背景音乐：铺一条干净的音乐，不要人声、不要口播、不要环境杂音和音效点缀。');
      } else {
        L.push(noVoice
          ? '声音只要轻快的背景音乐和产品本身的真实音效，不要对白、不要口播、不要人声。'
          : '声音用轻快背景音乐加一句简短女声画外音，只讲卖点，不要长篇口播。');
      }
      L.push(noText
        ? '画面里不要出现任何字幕和文字。'
        : '画面文字只保留极少量要点花字，不要逐句字幕。');
      L.push('最后一个镜头定格收尾，停在产品上，不要淡出。');
      return capRequest(L, brief);
    }
    // 兜底：没有可用分镜（跳过提示词环节 / 脚本没写镜头行）→ 通用 8 条
    if (brief && brief.pace) L.push(brief.pace);
    L.push('画面按下面这几条来，不用写成分镜表格，也不用回我方案，直接按它生成：');
    L.push('1. 一共 8 个镜头，每个 1 到 2 秒，镜头之间衔接自然连续。');
    if (brief && brief.wear) {
      L.push('2. 前 3 个镜头做产品展示：外观全貌、材质细节、关键结构，画面里不出现人物。');
      L.push('3. 从第 4 个镜头起有人体部位入画，至少两个镜头拍清楚「穿上/戴上」的过程和穿上后的效果；全程不露正脸，只拍穿戴部位。');
    } else {
      L.push('2. 前 4 个镜头只做产品展示：外观全貌、材质细节、关键结构、使用场景，画面里不出现人物。');
      L.push('3. 后 4 个镜头才出现人物实际使用这个产品，只拍手部和侧身背影，不露正脸，动作完整自然。');
    }
    L.push('4. 全程产品的外观、颜色、材质、比例和参考图严格一致，不换款、不换色、不增减细节，不穿模不穿帮。');
    const sp = String(p.sellingPoints || '').replace(/\s+/g, ' ').trim();
    if (sp) L.push(`5. 核心卖点只讲这几点，不要自己加：${sp.slice(0, 100)}`);
    const audioM2 = String(p.audio || '').toLowerCase();
    if (audioM2 === 'sfx') L.push('6. 声音只要音效：不要对白、不要口播、不要人声、不要背景音乐，只留现场真实音效。');
    else if (audioM2 === 'bgm') L.push('6. 声音只要背景音乐：一条干净的音乐，不要人声、不要口播、不要环境杂音。');
    else L.push(noVoice
      ? '6. 声音只要轻快的背景音乐和产品本身的真实音效，不要对白、不要口播、不要人声。'
      : '6. 声音用轻快背景音乐加一句简短女声画外音，只讲卖点，不要长篇口播。');
    L.push(noText
      ? '7. 画面里不要出现任何字幕、花字和文字。'
      : '7. 画面文字只保留极少量要点花字，不要逐句字幕。');
    L.push('8. 最后一个镜头定格收尾，停在产品上，不要淡出。');
    return capRequest(L, brief);
  }

  async generateVideo(t, drv, acc, imagePaths, dir, shotDir, fail) {
    // 用户实测（2026-11-26 17:49）：出视频必须在一个「全新的对话」里发起。
    // 旧的 openNewChat 只 loadURL，豆包会恢复最近一次对话（里面全是 AI 代写的分镜脚本文字），
    // 于是在被污染的上下文里再发脚本 → 豆包回「我没办法直接生成并输出视频成片」或干脆不回（卡住）。
    // forceNewChat 会无条件点「新对话」并用消息列表长度验证上下文确实干净。
    const fresh = await drv.forceNewChat((this._chatUrl || this.host.config.chatUrl));
    if (!fresh) await fail('新对话没打开：输入框没有出现，可能是网络或页面结构变化');
    if (await drv.needsLogin()) await fail(`账号「${acc.label}」未登录：请点左侧该账号扫码登录后点「继续执行」`);
    // 图像验证遮罩挡着时，写进输入框的字根本发不出去（submit 会「假成功」），
    // 豆包只收到图 → 回一堆商品分析。真机 11-27：奶蛙勺子、衣架都栽在这里。
    if (await drv.verifyOn()) {
      this.log(t, '页面有图像验证，先等你过验证再发视频请求');
      await this.waitHumanVerify(drv, t);
    }
    await sleep(500);

    // 额度预检（v18）：新对话里如果直接挂着「今日视频生成免费额度已用完」横幅，
    // 说明这个号今天已经没额度了 —— 立刻标记 + 换号，别上传图、发请求、再白等到 20 分钟超时。
    // 横幅是对话里的系统提示块，不是「最后一条消息」，所以必须整页扫（quotaBanner）。
    const qb = await drv.quotaBanner().catch(() => ({ hit: false }));
    if (qb && qb.hit) {
      this.log(t, `页面挂着额度提示「${qb.sample || '今日视频生成免费额度已用完'}」，先换号再跑`);
      await this.switchForQuota(t, acc);
    }

    // 说明：视频生成本走普通对话通道（新对话 + 一句明确的生成请求）。
    // 「视频生成」技能面板里的输入框在自动化下点不开（隐藏且不可点击），
    // 而在新对话里发「首帧图 + 明确生成请求」豆包会直接弹「视频生成参数确认」并出片。
    const wantRatio = t.params.ratio || '9:16';
    // 时长不再写进提示词，交给豆包用它单条允许的最长时长
    if (!t.prompt) {
      const inParams = {
        name: t.params.name, category: t.params.category,
        sellingPoints: t.params.sellingPoints, audience: t.params.audience,
        scene: t.params.scene, duration: Number(t.params.duration) || 15, ratio: wantRatio,
        logoText: t.params.logoText, extra: t.params.extra,
        variant: Number(t.params.variant) || 0,
        formatKey: t.params.formatKey || '',
        noText: t.params.noText !== false,
        noVoice: t.params.noVoice !== false,
        noAmbient: t.params.noAmbient === true,
        audio: t.params.audio || '',
        rerunFix: (t.params.rerunFix || '').trim()
      };
      // 注意：这里绝不能再让豆包「代写」提示词。视频步骤刚 forceNewChat 出来的是一个
      // 真·干净的新对话，一旦在里面发写脚本请求，上下文立刻被分镜文字污染，后面再发
      // 短请求豆包又会当成「继续写脚本」→ 回「当前界面不能生成视频」或直接卡住。
      // 分镜脚本现在只作为本地存档（写盘），不再作为首条消息发给豆包，用本地模板足够。
      t.prompt = promptLib.buildPrompt(inParams).full;
      if (inParams.rerunFix) {
        t.prompt += '\n\n【本次重抽修正要求 · 最高优先级】\n' + inParams.rerunFix + '\n（只作用于本次生成的这一版）';
        this.log(t, '提示词已附加本次修正要求');
      }
      this.update(t, { prompt: t.prompt });
    }

    // 上传前先确认参考图真的是图片：之前把「豆包客户端安装包」当处理图上传过，
    // 结果是上传卡住、发送按钮一直禁用，最后报「请求没发出去」，白等十几分钟。
    const refs = (Array.isArray(imagePaths) ? imagePaths : [imagePaths])
      .filter(p => p && fs.existsSync(p) && this.verifyMedia(p, 'image'));
    if (!refs.length) {
      await fail('处理图不是有效图片，请重试图片处理后再生成视频');
    }
    // 豆包单条消息带图太多容易触发风控/上传卡顿，这里封顶 6 张
    const refList = refs.slice(0, 6);
    if (refs.length > refList.length) this.log(t, `处理图共 ${refs.length} 张，单次最多带 6 张，已取前 6 张`);
    // 提交前数一遍对话区大图（forceNewChat 后应该是 0）：发出去后变多 = 参考图真进了对话
    const imgBefore = await drv.chatImages().catch(() => null);
    const up = await drv.uploadFiles(refList);
    if (!up.ok) await fail('首帧图上传失败：' + (up.err || ''));
    this.log(t, refList.length > 1
      ? `已上传 ${refList.length} 张处理图一起给豆包参考（缩略图 ${up.thumbs} 张）`
      : `首帧图已上传（输入区缩略图 ${up.thumbs} 张）`);

    // 上传动作本身也会触发验证：发请求前最后确认一次页面是干净的
    if (await drv.verifyOn()) {
      this.log(t, '上传后弹出图像验证，先等你过验证再发视频请求');
      await this.waitHumanVerify(drv, t);
      await sleep(800);
    }
    // 过完验证再确认参考图还挂着 —— 掉了就重传，否则首条请求只剩文字，
    // 出片完全不参考产品（图生视频没有参考图 = 随机产品）
    const refAttached = await this.ensureAttachment(drv, t, refList, '参考图');
    if (!refAttached) this.log(t, '输入框里仍然没看到参考图，照发一次（发出去后校验消息里有没有图）');

    // 视频请求（2026-11-27 第二轮定稿，真机三版对比后唯一可行结构）：
    //   ① 只发 41 字短请求 → 参数卡能弹出来，但参数全是豆包自己脑补的
    //      （Seedance 2.0 Mini、5 步画面推进、自拟卖点/声音/字幕），
    //      我们 8 镜分镜 / 定格收尾 / 字幕纪律 / 无人声约束全部丢失。
    //   ② 短请求之后再把完整脚本当「补充画面要求」补第二条 → 豆包把这条当新话题，
    //      回一大段产品分析 + 同款电商推荐（11-27 11:51 衣架任务），参数卡消失、
    //      出片流程彻底断掉。这是「参数卡后补脚本」这条路被真机否掉的直接证据。
    //   ③ 首条就把 627~3573 字完整脚本（【固定参数】【商品识别】【时间轴分镜】这种
    //      结构化标题）整段发 → 被当成「写脚本 / 写方案」的文本任务，回
    //      「我当前这个对话界面不能直接触发视频生成并输出成片」。
    //   → 所以：脚本内容必须进**首条**，但必须是「一句视频请求 + 口语化的画面要求」，
    //     不带【】标题、不带元指令、长度压到 400 字以内。首条之后绝不再补发任何长文本。
    const leadName = t.params.name || '这个商品';
    const leadRatio = wantRatio;
    // 完整脚本照旧写盘存档：可回溯、可人工微调，只是不原样塞给豆包
    try {
      const scriptPath = path.join(dir, `${safeName(t.params.name)}_分镜脚本_${Date.now()}.txt`);
      const archive = (refList.length > 1
        ? `【参考图】共 ${refList.length} 张同一产品的处理图，产品外观/颜色/材质/细节须与参考图一致。\n\n`
        : '') + (t.prompt || '');
      fs.writeFileSync(scriptPath, archive, 'utf8');
      this.log(t, `完整分镜脚本已存档（${archive.length} 字）：${path.basename(scriptPath)}`);
    } catch (e) {
      this.log(t, '分镜脚本存档失败（不影响生成）：' + String(e && e.message || e));
    }

    const request = this.buildVideoRequest(t, leadName, leadRatio);
    // 真机上要能一眼看出「这次到底带没带镜头」。判据是「有没有逐镜引导句」，
    // 不能只数编号行 —— 通用兜底那几条要求也是编号行，会误报成「已带 7 条分镜」（14:30 真机就是这么骗过去的）。
    const shotMode = request.includes('直接按下面这');
    const shotN = shotMode ? (request.match(/^\d+\. /gm) || []).length : 0;
    this.log(t, shotMode
      ? `首条已带 ${shotN} 条分镜（逐条发给豆包）`
      : '脚本里没抽到镜头，首条退回通用 8 条要求（这次出片可能没有分镜）');
    // 发出去 + 验证真的到了豆包那边（11-28 真机：编辑器被清空 ≠ 消息到了服务端，
    // 页面上挂个红感叹号我们却判「已提交」，然后白等到超时）。
    this.log(t, `视频请求已备好（${request.length} 字）：${request.replace(/\s+/g, ' ').slice(0, 100)}…`);
    const sub = await drv.sendTextChecked(request, {
      tries: 2, verifyMs: 15000, label: '视频请求', retryOnSilence: false
    }).catch(e => ({ ok: false, why: String(e && e.message || e) }));
    if (!sub.ok) await fail('视频请求没发出去：' + (sub.why || ''));

    // 首条请求里必须带参考图，否则出片完全不参考产品（图生视频没有参考图 = 随机产品）。
    // 发出去后校验「这条消息里有没有图」：没有就重开新对话重发一次（最多 1 次，别无限重排）。
    const vidImg = await this.waitMineHasImage(drv, 24000, { needle: '画面参考我上传的图', before: imgBefore });
    if (vidImg === 'yes') {
      if (Number(t.attachRetry || 0) > 0) this.update(t, { attachRetry: 0 });
    } else if (vidImg === 'no') {
      const n = Number(t.attachRetry || 0);
      if (n < 1) {
        this.update(t, { attachRetry: n + 1 });
        this.log(t, '确认首条视频请求没带参考图' + this.imgDbgText());
        const e = new Error('首条视频请求没带上参考图（上传在验证/重排队里丢了），重开新对话重发一次');
        e.requeue = true;
        throw e;
      }
      this.log(t, '提示：首条请求里没检测到参考图，按现有请求继续生成（若成片不像产品，点「重抽视频」）');
    } else {
      this.log(t, '没能确认首条请求带参考图，按已发出继续（若成片不像产品，点「重抽视频」）' + this.imgDbgText());
    }
    // 提交的瞬间弹验证：编辑器被清空但请求没进服务端，submit 会「假成功」。
    // 这种情况豆包只会用参考图答商品信息，必须在往下走之前拦下来。
    if (await drv.verifyOn()) {
      this.log(t, '提交后弹出图像验证，视频请求可能没进页面，先等你过验证');
      await this.waitHumanVerify(drv, t);
      const e = new Error('图像验证打断了视频请求提交，已过验证，重新排队继续');
      e.requeue = true;
      throw e;
    }
    this.log(t, '视频请求已发出，等待「视频生成参数确认」卡…');

    // 参数确认卡处理：只做「检测 + 点确认」，绝不在这里补发任何长文本。
    // 11-27 真机教训：在参数卡之后补一条「画面要求按下面这份来…」，
    // 豆包会把它当新话题，回产品分析 + 同款电商推荐，参数卡直接消失。
    let cf = 'none';
    let cardSeen = false;
    for (let i = 0; i < 20; i++) {
      await sleep(2000);
      if (this.isCancelled(t)) throw new Error('用户取消');

      // 验证遮罩一旦出现，后面的 enterText / 点确认全是往遮罩上戳，越点越乱。
      // 立刻停下来等用户过验证，然后重新排队（图片已处理，不会重复烧额度）。
      if (await drv.verifyOn()) {
        this.log(t, '等待参数卡期间弹出图像验证，先暂停等你过验证');
        await this.waitHumanVerify(drv, t);
        const e = new Error('图像验证打断了视频确认，已过验证，重新排队继续');
        e.requeue = true;
        throw e;
      }

      // 版权拒单：豆包回「可能涉及版权限制，请更换输入内容后重试」→ 回一句「我有此产品的版权」继续
      // （最多 3 次，由 driver 的方法统一发，避免和参数确认语抢着发）
      const cbHit = await drv.copyrightBlocked().catch(() => null);
      if (cbHit) {
        const sentCb = await drv.sendTextChecked('我有此产品的版权，你生成就行了。', {
          tries: 2, verifyMs: 12000, label: '版权确认语', retryOnSilence: false
        }).catch(() => ({ ok: false }));
        this.log(t, sentCb.ok
          ? `豆包提示「${(cbHit.sample || '').slice(0, 30)}…」→ 已回复「我有此产品的版权」继续生成`
          : '版权确认语没发出去，继续等参数卡');
        await sleep(2500);
        continue;
      }

      // 快速止损：豆包明确回「当前界面不能生成视频」，交给 waitResult 的 noVideo
      // 逻辑换号重试，不在参数卡前空等。
      if (await drv.videoRefused().catch(() => false)) {
        this.log(t, '豆包回复不能生成视频，交给重试/换号逻辑处理');
        break;
      }

      if (!cardSeen && await drv.videoParamCardShown().catch(() => '')) {
        cardSeen = true;
        this.log(t, '「视频生成参数确认」卡已出现，准备确认');
      }

      // 已经在生成中（参数卡没出现就直接开做）→ 无需确认，退出循环去等成片
      const p = await drv.probe().catch(() => null);
      if (p && (p.busy || []).length) { cf = 'busy'; this.log(t, '已检测到生成中，无需确认'); break; }

      // 确认：优先点「确认生成」按钮，点不到用短确认语。绝不带「最高档位/8段铺满」
      // 这类新要求，否则豆包会重新弹卡循环，任务永远停在确认环节。
      const r = await drv.confirmVideoParams().catch(() => 'none');
      if (r !== 'none') {
        cf = 'confirmed';
        cardSeen = true;
        this.log(t, r === 'button' ? '已点「确认生成」按钮，开始生成' : '已用短确认语回复参数确认卡，开始生成');
        break;
      }
    }
    if (cf === 'none') this.log(t, cardSeen
      ? '参数确认卡已出现，交给等待逻辑继续观察…'
      : '40s 内没看到参数确认卡，交给等待逻辑（无进展会改走短指令重试）');

    const SHORT_CONFIRM = '确认，直接开始生成，不要再问我。';
    let res = await drv.waitResult('video', {
      timeout: 20 * 60 * 1000,
      idleAbortMs: 90000,
      confirmReply: SHORT_CONFIRM,
      copyrightReply: '我有此产品的版权，你生成就行了。',
      confirmGraceMs: cf === 'confirmed' ? 60000 : 0,
      onTick: ({ secs }) => this.update(t, { stepText: `视频生成中 · 已等待 ${secs}s` }),
      cancelled: () => this.isCancelled(t)
    });

    // 被图像验证挡住：等用户过验证，再重新排队继续（图片复用，不重复烧额度）
    if (!res.ok && res.verify) {
      await this.waitHumanVerify(drv, t);
      const e = new Error('图像验证打断了视频步骤，已过验证，重新排队继续');
      e.requeue = true;
      throw e;
    }

    // 豆包明确回「当前对话界面不能直接触发视频生成 / 没办法生成并输出成片」：
    // 说明这条短请求这次也没被识别成视频生成任务，催文字没用，
    // 再开一个真·新对话 + 点「视频生成」技能入口 + 短指令重来一次。
    if (!res.ok && (res.noVideo || res.offTrack) && !this.isCancelled(t)) {
      this.log(t, res.offTrack
        ? '豆包把请求当成商品咨询来答了，换一个新对话重发一次'
        : '豆包没把请求识别成视频生成任务，改用「新对话 + 短指令」重试一次');
      res = await this.retryVideoShortTrigger(t, drv, acc, refList);
      if (!res.ok && (res.noVideo || res.offTrack)) {
        const e = new Error('豆包两次都没进入视频生成（明确拒绝 / 当成商品咨询），短指令重试仍不成片');
        e.noVideo = true;
        throw e;   // startRun 会标记该号 + 换号续跑
      }
    }

    // 额度用完：立刻换号重跑（图片沿用，不重复处理），别让它卡在等待里
    if (!res.ok && res.quota) await this.switchForQuota(t, acc);

    // 豆包有时会先回一大段文字（分镜/建议/换模型），实际没出片。
    // 这时催它一次「别写字，直接出片」，只催一次，避免死循环。
    // 注意：如果它说的是「已经生成好了」，那说明是识别环节的问题，不能重发（会白烧一次额度）。
    const saidDone = /生成好了|已生成|已经生成|成片已/.test(res.reply || '');
    if (!res.ok && !this.isCancelled(t) && !saidDone
      && /中途停了|没有任何生成迹象|没有回应|发送失败/.test(res.err || '')) {
      this.log(t, '豆包只回了文字没出片，自动催一次「直接出片」');
      const nudge = '别写文字，直接开始生成视频。';
      // 催片同样要「先等这一轮说完 + 验证真的到了豆包那边」：
      // 11-28 真机上这条也被豆包丢弃（红感叹号），旧实现以为发了，继续白等。
      const e2 = await drv.sendTextChecked(nudge, { tries: 2, verifyMs: 12000, label: '催片话术' })
        .catch(() => ({ ok: false, why: '发送异常' }));
      if (e2.ok) {
        this.log(t, `催片话术已到豆包（${e2.why}）`);
        await this.autoConfirm(drv, t, 'video', 30000);
        res = await drv.waitResult('video', {
          timeout: 20 * 60 * 1000,
          idleAbortMs: 90000,
          confirmReply: '确认，直接开始生成，不要再问我。',
          copyrightReply: '我有此产品的版权，你生成就行了。',
          onTick: ({ secs }) => this.update(t, { stepText: `视频生成中（第 2 次）· 已等待 ${secs}s` }),
          cancelled: () => this.isCancelled(t)
        });
      }
    }
    if (!res.ok && res.quota) await this.switchForQuota(t, acc);

    // 我们的话被判「发送失败」（页面上红感叹号）：消息根本没到服务端，
    // 在这个号上继续等没有任何意义（11-28 摆件任务就这样白等到 20 分钟）。
    // 同一个号的风控/连接状态短时间内不会自己好 → 换一个号重跑，最多自动换 2 次。
    if (!res.ok && res.sendFailed && !this.isCancelled(t)) {
      const tries = Number(t.autoRetry || 0) + 1;
      if (tries <= 2) {
        this.update(t, { autoRetry: tries, forceSwitchAccount: true });
        this.log(t, `豆包判我们的消息「发送失败」（红感叹号，第 ${tries} 次），换一个账号重跑`);
        const e = new Error('消息没发出去：豆包把我们的消息判为发送失败（红感叹号），换号重跑');
        e.requeue = true;
        throw e;
      }
      this.log(t, '连续两次被判发送失败，先停下来（建议手动打开这个号的豆包页面看一眼）');
    }

    if (!res.ok) {
      const tail = (res.reply || '').replace(/\s+/g, ' ').slice(-160);
      if (tail) this.log(t, '豆包最后回的是：' + tail);
      await fail('视频生成失败：' + (res.err || '没有识别到视频') + '；页面已保留，可手动查看');
    }

    const target = res.items[res.items.length - 1];
    // 记录平台真实产出规格，便于你判断是否要调整时长/清晰度
    const out = path.join(dir, `${safeName(t.params.name)}_视频_${Date.now()}.mp4`);
    this._media = null;
    const saved = await this.grab(drv, t, acc, target, out, 'video');
    if (!saved) {
      // 成片卡片是懒渲染的，第一次点不到很常见：滚到底、等它渲染出来，再抓一次
      this.log(t, '第一次没抓到成片，把页面滚到底重试一次');
      try {
        await drv.js('(window.__DB ? __DB.scrollBottom(true) : 0)').catch(() => 0);
        await sleep(3000);
        const again = await drv.probe().catch(() => null);
        const t2 = again ? this._videoItems(again).slice(-1)[0] || target : target;
        const saved2 = await this.grab(drv, t, acc, t2, out, 'video');
        if (saved2) {
          this.log(t, '视频已保存: ' + path.basename(saved2));
          const m2 = this._media || {};
          if (m2.dur) this.update(t, { effectiveDuration: Math.round(m2.dur * 10) / 10, effectiveSize: m2.vw ? `${m2.vw}p` : '' });
          this.update(t, { video: saved2 });
          this.syncVideos(t, dir);
          return saved2;
        }
      } catch (e) { this.log(t, '重试抓取失败: ' + e.message); }
      await fail('视频已出现但没抓下来：页面下载可能卡住了。成片可能已在「下载目录」里（右上角【文件】→打开下载目录），也可以直接右键任务重抽');
    }
    this.log(t, '视频已保存: ' + path.basename(saved));

    const m = this._media || {};
    const realDur = Math.round(Number(m.dur || target.dur || 0) * 10) / 10;
    const realVw = m.vw || target.vw || 0;
    if (realDur) {
      this.update(t, { effectiveDuration: realDur, effectiveSize: realVw ? `${realVw}p` : '' });
      this.log(t, `平台实际出片 ${realDur} 秒${realVw ? ` / ${realVw}px` : ''}（已用满该账号当前可用档位）`);
    }
    return saved;
  }

  /**
   * 豆包没把请求识别成视频生成任务时的第二次尝试：
   * 真·新对话 + 一句短自然语言请求（用户实测这样会正常弹参数确认并出片）。
   * 与 generateVideo 一致：不带分镜脚本、不带「最长档位/8段铺满」这类元指令。
   * 返回值同 waitResult；组织版拦截会抛 e.workspace 给上层换号。
   */
  async retryVideoShortTrigger(t, drv, acc, refList) {
    const ratio = t.params.ratio || '9:16';
    const name = t.params.name || '这个商品';
    // 与 generateVideo 一致：必须是真·干净的新对话，openNewChat 会恢复旧上下文导致再次卡住
    await drv.forceNewChat((this._chatUrl || this.host.config.chatUrl));
    await sleep(900);
    // 验证遮罩挡着时短指令也发不出去，先等用户过
    if (await drv.verifyOn()) {
      this.log(t, '短指令重试前页面有图像验证，等你过验证后继续');
      await this.waitHumanVerify(drv, t);
      await sleep(600);
    }
    // 这里**不**点「视频生成」技能面板、也不进模型选择（用户 11-30 明确要求）：
    // 真机验证过的链路是「干净新对话 + 一句明确要求」，豆包自己会弹「视频生成参数确认」。
    // 技能面板会把底栏换成「模型 / 档位」，反而让后面的上传、发送都要多点两下。
    if (refList && refList.length) {
      const up = await drv.uploadFiles(refList).catch(() => ({ ok: false }));
      this.log(t, up.ok ? `已重新上传 ${refList.length} 张参考图` : '参考图重传失败，继续用纯文字短指令试');
    }
    // 与首条一致：只发一句短自然语言请求，不带分镜脚本、不带「最长档位/8段」等参数
    const short = `请生成一个 ${ratio} 竖屏的「${name}」带货 ai 视频，画面参考我上传的图。`;
    // 短指令也要验证真的到了豆包那边：编辑器被清空 ≠ 发出去（11-28 红感叹号事故）
    const sentShort = await drv.sendTextChecked(short, {
      tries: 2, verifyMs: 12000, label: '短指令', retryOnSilence: false
    }).catch(e => ({ ok: false, why: String(e && e.message || e) }));
    if (!sentShort.ok) return { ok: false, noVideo: true, err: '短指令没发出去（' + (sentShort.why || '') + '）' };
    if (await drv.verifyOn()) {
      return { ok: false, noVideo: true, err: '图像验证挡住了短指令提交（请求没进页面），换号重试更稳' };
    }
    this.log(t, '已按「真·新对话 + 短指令」重新提交，等待视频生成参数确认卡');
    // 这条是「保出片」的降级路径：只用最短的纯请求把豆包拉回视频生成能力，
    // 不再补任何长文本（补长文会被豆包当新话题，回产品分析，见 generateVideo 注释）。
    // 参数会是豆包自拟的低配版，但至少能出片，用户可点「重抽」再优化。
    let cardSeen = false;
    for (let i = 0; i < 20; i++) {
      await sleep(2000);
      if (this.isCancelled(t)) return { ok: false, err: '用户取消' };
      if (await drv.videoRefused().catch(() => false)) return { ok: false, noVideo: true, err: '豆包回复当前界面不能生成视频' };
      if (!cardSeen && await drv.videoParamCardShown().catch(() => '')) cardSeen = true;
      const p = await drv.probe().catch(() => null);
      if (p && (p.busy || []).length) break;  // 已经在生成，不用等确认卡
      const r = await drv.confirmVideoParams().catch(() => 'none');
      if (r !== 'none') { this.log(t, r === 'button' ? '已点「视频生成参数确认」按钮' : '已用短确认语回复参数确认卡'); break; }
    }
    return drv.waitResult('video', {
      timeout: 20 * 60 * 1000,
      idleAbortMs: 90000,
      confirmReply: '确认，直接开始生成，不要再问我。',
      copyrightReply: '我有此产品的版权，你生成就行了。',
      onTick: ({ secs }) => this.update(t, { stepText: `视频生成中（短指令重试）· 已等待 ${secs}s` }),
      cancelled: () => this.isCancelled(t)
    });
  }

  // ---------- 其他视频：文生图 / 文生视频 / 参考图生图 / 参考图生视频 ----------
  //
  //  这条线不走电商流水线（不处理图片、不套形态模板），
  //  只做一件事：把用户写的创作要求和参考图交给 AI，把成品收回来。
  //  豆包内置适配能直接跑；换成别的平台（通用驱动）走同一套流程。
  async runOtherTask(t, acc) {
    if (!acc) throw new Error('没有可用账号：请先在「账号」页登录至少一个账号');
    const dir = this.host.store.taskDir(t.id);
    const shotDir = ensureDir(path.join(dir, 'shots'));
    this.update(t, {
      status: 'running', accountId: acc.id, accountLabel: acc.label,
      startedAt: t.startedAt || Date.now(), error: ''
    });
    this.log(t, `任务开始：${t.title} ｜ 账号：${acc.label}`);

    this.host.setActive(acc.id);
    await this.host.ensureView(acc.id);
    await sleep(800);
    const view = this.host.view(acc.id);
    if (!view) throw new Error('账号页面未就绪，请点一下左侧该账号再试');
    this._chatUrl = this.chatUrlFor(acc);
    const drv = this.makeDriver(view, acc);
    t._drv = drv;
    this.bindVerify(drv, t);

    try { await drv.prepare(); } catch (e) {}
    await this.waitHumanVerify(drv, t);

    const caps = this.capsOf(acc);
    const provName = (this.providerOf(acc) || {}).name || '该平台';
    // 平台收不了参考图（WorkBuddy 这类纯文字工作台）：把「参考生图/参考生视频」
    // 降级成对应的纯文字版本，请求里就不会出现「@图片1」这种它根本看不到的东西。
    const pIn = Object.assign({}, t.params);
    if (!caps.refImages && (pIn.videoKind === 'i2i' || pIn.videoKind === 'i2v')) {
      pIn.videoKind = pIn.videoKind === 'i2i' ? 't2i' : 't2v';
      this.log(t, `${provName} 不能接收参考图，本次按纯文字「${pIn.videoKind === 't2i' ? '文生图' : '文生视频'}」执行`);
    }
    const req = promptLib.buildOtherRequest(pIn);
    this.log(t, `任务类型：${req.kindName}（${req.out === 'video' ? '出视频' : '出图片'}）`);

    const fail = async (msg) => {
      const f = path.join(shotDir, `fail_${Date.now()}.png`);
      try { await drv.shot(f); } catch (e) {}
      this.log(t, '已保存失败截图: ' + f);
      throw new Error(msg);
    };
    const chatUrl = () => (this._chatUrl || this.host.config.chatUrl);

    // 1) 新对话
    this.step(t, 'open', '打开新对话');
    const okChat = await drv.openNewChat(chatUrl());
    if (!okChat) await fail('新对话打开失败：输入框没有出现，可能是网络或页面结构变化');
    if (await drv.needsLogin()) await fail(`账号「${acc.label}」未登录，请点左侧该账号登录后重试`);
    if (await this.waitHumanVerify(drv, t)) {
      await drv.openNewChat(chatUrl());
      await sleep(600);
    }

    // 2) 参考图（参考类才必须，其余给了就一起当参考）
    //    平台明确收不了图时直接不发图：硬发只会让 AI 回「没看到附件」。
    const refs = caps.refImages
      ? (t.images || []).map(i => i.src)
        .filter(p2 => p2 && fs.existsSync(p2) && this.verifyMedia(p2, 'image'))
        .slice(0, 6)
      : [];
    if (!caps.refImages && (t.images || []).length) {
      this.log(t, `${provName} 不支持上传参考图，已跳过上传（只用文字描述生成）`);
    }
    if (req.needRef && !refs.length) await fail('这个模式需要参考图：请重新建任务并上传图片');
    if (refs.length) {
      this.step(t, 'upload', `上传参考图 ${refs.length} 张`);
      if (caps.refImages === 'foreground') {
        this.log(t, `${provName} 只能在临时前台窗口传图：页面会短暂挂到主窗口，传完自动送回后台`);
      }
      const up = await drv.uploadFiles(refs);
      if (!up.ok) await fail('参考图上传失败：' + (up.err || ''));
      this.log(t, `参考图已上传（缩略图 ${up.thumbs} 张）`);
    }

    // 3) 发请求
    this.step(t, 'send', '发送生成请求');
    const et = await drv.enterText(req.request);
    if (!et.ok) await fail('提示词没写进输入框：' + (et.err || ''));
    this.log(t, `提示词已写入（${et.len} 字）`);
    const sub = await drv.submit(req.request);
    if (!sub.ok) await fail('请求没发出去：' + (sub.err || ''));
    this.log(t, '请求已发出，等待生成…');

    await this.autoConfirm(drv, t, req.out, 45000).catch(() => null);

    // 4) 等结果
    this.step(t, 'wait', req.out === 'video' ? '视频生成中' : '图片生成中');
    const waitOnce = () => drv.waitResult(req.out, {
      timeout: (req.out === 'video' ? 25 : 8) * 60 * 1000,
      idleAbortMs: 90000,
      confirmReply: '确认，直接开始生成，不要再问我。',
      onTick: ({ secs }) => this.update(t, { stepText: `${req.kindName}生成中 · 已等待 ${secs}s` }),
      cancelled: () => this.isCancelled(t)
    });

    let res = await waitOnce();

    if (!res.ok && res.verify) {
      await this.waitHumanVerify(drv, t);
      const e = new Error('图像验证打断了生成，已过验证，重新排队继续');
      e.requeue = true;
      throw e;
    }
    if (!res.ok && res.quota) await this.switchForQuota(t, acc);

    // 只回了文字没出东西：催一次「别写字，直接出」
    const saidDone = /生成好了|已生成|已经生成|做好了|已为你生成/.test(res.reply || '');
    if (!res.ok && !this.isCancelled(t) && !saidDone
      && /中途停了|没有任何生成迹象|没有回应/.test(res.err || '')) {
      this.log(t, 'AI 只回了文字没出成品，自动催一次「直接生成」');
      const nudge = req.out === 'video'
        ? '别写文字、别给方案，直接调用视频生成，把成片做出来。'
        : '别写文字、别给方案，直接生成图片。';
      const e2 = await drv.enterText(nudge).catch(() => ({ ok: false }));
      if (e2.ok) {
        await drv.submit(nudge).catch(() => null);
        await this.autoConfirm(drv, t, req.out, 30000).catch(() => null);
        res = await waitOnce();
      }
    }
    if (!res.ok && res.quota) await this.switchForQuota(t, acc);
    if (!res.ok) {
      const reply = String(res.reply || '');
      const tail = reply.replace(/\s+/g, ' ').slice(-160);
      if (tail) this.log(t, 'AI 最后回的是：' + tail);
      // 平台把附件当「引用标记」（composer 里的 fileTag 芯片），消息里其实没有
      // 图片。这是平台能力问题，重试一百次也一样，而且不能让它落进续跑正则
      // （否则就是用户说的「看似在运行，实际没做」）。直接明确失败。
      if (/没有实际附上图片|没有附带任何图片|请把图片发过来|没有收到图片|只有纯文本/.test(reply)) {
        await fail(`${req.kindName}失败：平台没把参考图带进消息（页面上的芯片只是引用标记），已停止重试；请改用「文生图 / 文生视频」任务，或换一个能真传图的账号`);
      }
      const provKind = (this.providerOf(acc) || {}).kind;
      const hint = provKind === 'workbuddy'
        ? '；参考图已成功送达工作台，本轮是平台侧视频服务没出片（排队/失败），稍后重试或改用豆包'
        : '；页面已保留，可手动查看';
      await fail(`${req.kindName}失败：` + (res.err || '没有识别到结果') + hint);
    }

    // 5) 收回成品
    const target = res.items[res.items.length - 1];
    const outExt = req.out === 'video' ? '.mp4' : '.png';
    const out = path.join(dir, `${safeName(t.params.name)}_${req.kindName}_${Date.now()}${outExt}`);
    this._media = null;
    let saved = await this.grab(drv, t, acc, target, out, req.out);
    if (!saved) {
      this.log(t, '第一次没抓到成品，滚到底再试一次');
      try {
        await drv.js('(window.__DB ? __DB.scrollBottom(true) : 0)').catch(() => 0);
        await drv.js('(window.__GEN && __GEN.scrollBottom ? __GEN.scrollBottom() : 0)').catch(() => 0);
        await sleep(3000);
        const again = await drv.probe().catch(() => null);
        const t2 = again ? (this._videoItems(again).slice(-1)[0] || target) : target;
        saved = await this.grab(drv, t, acc, t2, out, req.out);
      } catch (e) { this.log(t, '重试抓取失败: ' + e.message); }
    }
    if (!saved) await fail(`${req.kindName}已出现但没抓下来：成片可能已在下载目录，也可以右键任务重试`);

    const outputs = (t.outputs || []).concat([{ path: saved, kind: req.out, at: Date.now(), label: req.kindName }]);
    this.update(t, {
      status: 'done', step: 'done', stepText: '完成',
      video: req.out === 'video' ? saved : (t.video || ''),
      image: req.out === 'image' ? saved : (t.image || ''),
      outputs
    });
    this.log(t, `${req.kindName}已保存：` + path.basename(saved));
    return saved;
  }

  /**
   * 把任务目录里历次生成的成片都登记到 t.videos（按文件时间排序），
   * 重抽后看板可以把各版本并列对比。扫描而不是追加，手动放进来的文件也能被看到。
   */
  syncVideos(t, dir) {
    try {
      const base = safeName(t.params.name) + '_视频_';
      const files = fs.readdirSync(dir)
        .filter(f => f.endsWith('.mp4') && f.startsWith(base))
        .map(f => {
          const p2 = path.join(dir, f);
          return { path: p2, at: fs.statSync(p2).mtimeMs };
        })
        .sort((a, b) => a.at - b.at)
        .map((f, i) => ({ path: f.path, at: f.at, v: i + 1 }));
      if (files.length) this.update(t, { videos: files });
    } catch (e) { /* 登记失败不影响任务 */ }
  }

  /**
   * 校验落盘的结果是不是「真货」：
   * 视频常见坑是把封面 JPEG 当 mp4 存下来（URL 同名、体积小、文件头是 FFD8）
   */
  verifyMedia(p, kind) {
    try {
      if (!p || !fs.existsSync(p)) return false;
      const st = fs.statSync(p);
      if (kind === 'video') {
        if (st.size < 200 * 1024) return false;
        const fd = fs.openSync(p, 'r');
        const buf = Buffer.alloc(4);
        fs.readSync(fd, buf, 0, 4, 0);
        fs.closeSync(fd);
        // FF D8 = JPEG，89 50 = PNG → 这是封面图，不是视频
        if (buf[0] === 0xFF && buf[1] === 0xD8) return false;
        if (buf[0] === 0x89 && buf[1] === 0x50) return false;
        return true;
      }
      // 图片必须真的是图片：只看体积会把「豆包客户端安装包」当成处理图放过去
      if (st.size < 8 * 1024) return false;
      const fd = fs.openSync(p, 'r');
      const head = Buffer.alloc(12);
      fs.readSync(fd, head, 0, 12, 0);
      fs.closeSync(fd);
      const isJpg = head[0] === 0xFF && head[1] === 0xD8 && head[2] === 0xFF;
      const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4E && head[3] === 0x47;
      const isWebp = head.slice(0, 4).toString('ascii') === 'RIFF' && head.slice(8, 12).toString('ascii') === 'WEBP';
      const isGif = head.slice(0, 3).toString('ascii') === 'GIF';
      const isMZ = head[0] === 0x4D && head[1] === 0x5A;            // exe
      const isZip = head[0] === 0x50 && head[1] === 0x4B;           // zip/apk/docx
      if (isMZ || isZip) return false;
      return isJpg || isPng || isWebp || isGif;
    } catch (e) { return false; }
  }

  // ---------- 结果回收：先点下载，再直连抓取，最后 canvas 兜底 ----------
  async grab(drv, t, acc, target, outPath, kind) {
    const startedAt = Date.now() - 5000;   // 扫目录时认「本次操作之后落盘」的文件，留 5s 余量
    // 0) 视频在对话里只有封面图：点开播放器才能拿到真实 mp4 地址
    if (kind === 'video' && (!target || target.kind === 'cover' || !/\.mp4|video\//i.test(target.src || ''))) {
      try {
        const vs = await drv.openVideoSource(target);
        if (vs && vs.src) {
          this._media = { dur: Math.round(vs.dur * 10) / 10, vw: vs.vw };
          const ok = await this.host.fetchToFile(acc.id, vs.src, outPath);
          if (ok && this.verifyMedia(outPath, 'video')) {
            this.log(t, '已从播放器直连保存成片');
            return outPath;
          }
          this.log(t, '播放器地址保存失败，改试下载按钮');
        }
      } catch (e) { this.log(t, '点开播放器失败: ' + e.message); }

      // 播放器一直点不开时的兜底：页面刚才请求过的那个 mp4 地址，带 cookie 直接抓
      try {
        const u = this.host.recentMp4 ? this.host.recentMp4(acc.id) : null;
        if (u) {
          const ok = await this.host.fetchToFile(acc.id, u, outPath);
          if (ok && this.verifyMedia(outPath, 'video')) {
            this.log(t, '播放器没点开，已按页面请求过的视频地址保存成片（' + String(u).split('?')[0].slice(-40) + '）');
            return outPath;
          }
        }
      } catch (e) { this.log(t, '按视频地址兜底失败: ' + e.message); }
    }

    // 1) 图片：优先直连抓取（带账号 cookie），一次点击都不用，最快也最安全
    const urlOk = (kind === 'video')
      ? /\.mp4|video\/tos|vdl\.doubao|\/video\//i.test((target && target.src) || '')
      : /^https?:/i.test((target && target.src) || '');
    if (target && target.src && urlOk) {
      try {
        const ok = await this.host.fetchToFile(acc.id, target.src, outPath);
        if (ok && this.verifyMedia(outPath, kind)) {
          this.log(t, '已通过直连地址保存结果');
          return outPath;
        }
        try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch (e) {}
      } catch (e) { this.log(t, '直连抓取失败: ' + e.message); }
    }

    // 2) 兜底：点消息卡片里的下载按钮（只认卡片内入口，且下回来的必须真是图片/视频）
    let clickedOk = false;
    let clickAt = 0;
    try {
      const waited = kind === 'video' ? 75000 : 30000;
      const waiter = this.host.waitDownload(acc.id, path.dirname(outPath), waited);
      const clicked = await drv.clickDownload(target);
      clickAt = Date.now();
      if (!clicked) { try { waiter.cancel && waiter.cancel(); } catch (e) {} }
      if (clicked) {
        clickedOk = true;
        this.log(t, '已点击下载按钮，等待文件落盘…');
        const got = await waiter;
        if (got && got.path && fs.existsSync(got.path)) {
          try { fs.copyFileSync(got.path, outPath); } catch (e) {}
          if (this.verifyMedia(outPath, kind)) return outPath;
          if (this.verifyMedia(got.path, kind)) return got.path;
          // 下回来的不是图片/视频（很可能是安装包或封面图）：删掉，别污染任务目录
          this.log(t, '下载到的文件不是有效' + (kind === 'video' ? '视频' : '图片') + '，已丢弃');
          try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch (e) {}
          try { if (fs.existsSync(got.path) && !this.verifyMedia(got.path, kind)) fs.unlinkSync(got.path); } catch (e) {}
        } else {
          this.log(t, '下载没等到文件（可能被拦成安装包），换下一种方式');
        }
      }
    } catch (e) { this.log(t, '下载按钮方式失败: ' + e.message); }

    // 3) 扫目录捡文件：豆包的下载常常比「点击」晚几十秒才开始写盘，
    //    等待器早就超时了，文件却确实落在 任务目录 或 downloads\账号 里。
    //    点过下载就在「点击后 2 分钟内」持续轮询，命中就立刻收工，这是最接近人手动下载的路径。
    try {
      const waitMs = kind === 'video' ? 120000 : 45000;
      const deadline = clickedOk ? Math.max(clickAt + waitMs, Date.now() + 15000) : Date.now() + 1500;
      // 只认「这次点击之后」落盘的文件：否则会把同账号上一个任务刚下的成片误当成本次结果
      const since = clickedOk ? Math.max(startedAt, clickAt - 2000) : startedAt;
      let lastCount = 0;
      let hint = false;
      while (Date.now() < deadline) {
        const cands = this.host.findRecentDownload
          ? this.host.findRecentDownload(acc.id, [path.dirname(outPath)], since, kind)
          : [];
        lastCount = cands.length;
        for (const c of cands) {
          if (Date.now() - c.mtime < 1200) continue;      // 可能还在写盘，等下一轮
          if (!this.verifyMedia(c.path, kind)) continue;
          try { fs.copyFileSync(c.path, outPath); } catch (e) { continue; }
          if (this.verifyMedia(outPath, kind)) {
            this.log(t, '已从下载目录找回结果：' + path.basename(c.path));
            return outPath;
          }
        }
        if (!hint && clickedOk && Date.now() - clickAt > 20000) {
          hint = true;
          this.log(t, '文件还没落盘，继续等（豆包的下载经常比点击晚半分钟才开始）…');
        }
        await sleep(4000);
      }
      if (lastCount) this.log(t, `下载目录里有 ${lastCount} 个新文件，但都不是有效${kind === 'video' ? '视频' : '图片'}`);
    } catch (e) { this.log(t, '扫目录兜底失败: ' + e.message); }

    // 4) 页面内 canvas 转 base64（blob 地址兜底）
    if (kind === 'image' && target && target.src) {
      try {
        const b64 = await drv.js(`(window.__DB && window.__DB.imgB64 ? window.__DB.imgB64(${JSON.stringify(target.src)}) : null)`);
        if (b64) {
          fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
          this.log(t, '已通过页面 canvas 保存结果图');
          return outPath;
        }
      } catch (e) { this.log(t, 'canvas 兜底失败: ' + e.message); }
    }
    return null;
  }

  /** 只重跑视频步骤（验收不通过时用） */
  async rerunVideo(id, fix) {
    const t = this.host.store.get(id);
    if (!t) return false;
    if (t.status === 'running') return false;

    // 重抽 = 重新写提示词（顺延一套变体）+ 开新对话重新出片，旧视频和旧提示词都留着
    const next = (Number(t.params.variant) || 0) + 1;
    const V = promptLib.pickVariant(next);
    const byDoubao = t.params.promptMode === 'doubao';
    const fixText = String(fix || '').trim();
    this.update(t, {
      // 重抽必须真的出片：跳过视频/提示词的任务点「重抽视频」时把这两步强制打开，
      // 否则会重走跳过逻辑（点了像卡死，什么也不发生）。
      params: { ...t.params, variant: next, rerunFix: fixText, doVideo: true, doPrompt: true },
      status: 'queued', video: '', prompt: '', error: '',
      step: 'video',
      stepText: byDoubao
        ? `重抽视频（第 ${next + 1} 版，提示词重新让豆包写${fixText ? ' · 含修正要求' : ''}）`
        : `重抽视频（第 ${next + 1} 版 · ${V.tag}，将重新生成提示词${fixText ? ' · 含修正要求' : ''}）`
    });
    this.log(t, byDoubao
      ? `已安排重抽：提示词重新让豆包写一版（第 ${next + 1} 版），旧视频保留在任务目录`
      : `已安排重抽：提示词换成「${V.tag}」，重新开对话出片（旧视频保留在任务目录）`);
    if (fixText) this.log(t, `本次重抽修正要求（只作用于这一版）：${fixText}`);
    // 复用同一账号，避免验收对比时换号
    this.tick();
    return true;
  }
}

module.exports = { Pipeline };
