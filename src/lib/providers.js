// ============================================================
//  AI 平台适配注册表（多开管理器的「埋线」）
//
//  一份程序可以管理多个 AI 平台：默认内置豆包（图片 / 视频生成），
//  其他平台由用户在「账号矩阵 → 平台管理」里自行添加，写清楚
//  登录页和对话页地址即可。判断登录状态用 Cookie 域名，不写死豆包。
//
//  kind:
//    doubao    内置深度适配（页面探针 + 图像/视频面板识别 + 下载回收）
//    workbuddy 内置深度适配（WorkBuddy 工作台：新建任务 / 纯文字出图出片）
//    generic   通用适配（自动找输入框 / 上传入口 / 发送按钮 / 结果），
//            绝大多数「网页上能登录、能对话」的 AI 平台都能直接用，
//            个别站点结构特殊时，改 lib/generic-agent.js 里的选择器即可。
//
//  caps（平台能力）——调度层据此挑号，避免把「要参考图的电商任务」硬塞给
//  一个根本收不了图的平台，跑一轮才发现上传失败：
//    refImages  能否接收本地参考图
//                 true       直接可传（豆包）
//                 'foreground' 只能临时把页面挂到主窗口、用真实手势传
//                              （WorkBuddy：后台离屏视图点不动「+」）
//                 false      完全不能，只能纯文字
//    ecom       能否跑电商流水线（产品图 → 白底图 → 分镜带货片）
//    text2image 能否纯文字出图
//    text2video 能否纯文字出片
//  未声明的能力按「支持」处理，保证用户自己加的通用平台不会被误拦。
// ============================================================
const fs = require('fs');
const path = require('path');

const BUILTIN = [
  {
    id: 'doubao',
    name: '豆包',
    vendor: '字节跳动',
    kind: 'doubao',
    homeUrl: 'https://www.doubao.com/chat/',
    loginUrl: 'https://www.doubao.com/chat/',
    chatUrl: 'https://www.doubao.com/chat/',
    cookieDomains: ['.doubao.com', 'doubao.com'],
    caps: { refImages: true, ecom: true, text2image: true, text2video: true },
    note: '内置深度适配 · 免费图片 / 视频生成（Seedance）',
    builtin: true
  },
  {
    id: 'workbuddy',
    name: 'WorkBuddy',
    vendor: '腾讯',
    kind: 'workbuddy',
    homeUrl: 'https://www.workbuddy.cn/app',
    loginUrl: 'https://www.workbuddy.cn/app',
    chatUrl: 'https://www.workbuddy.cn/app',
    cookieDomains: ['www.workbuddy.cn', '.workbuddy.cn'],
    // 实测：Hy4 flash 文本工作台，没有常驻 input[type=file]，点「+」在后台
    // 视图不弹文件框；纯 DOM 粘贴/拖放进不了它的 React 附件状态。所以参考图
    // 只能走「临时挂主窗口 + 原生手势」那条路（'foreground'）；电商流水线
    // （第一步就要出白底图文件）仍然不给它。
    caps: { refImages: 'foreground', ecom: false, text2image: true, text2video: true },
    note: '内置深度适配 · 纯文字任务优先（参考图需临时挂主窗口上传）',
    builtin: true
  }
];

function hostToCookieDomain(u) {
  try {
    const h = new URL(u).hostname;
    const parts = h.split('.');
    const base = parts.length > 2 ? parts.slice(-2).join('.') : h;
    return [h, '.' + base];
  } catch (e) { return []; }
}

/** 能力归一化：只有明确写 false 才算不支持；'foreground' 保留为「只能前台传」 */
function normCaps(input) {
  const c = (input && typeof input === 'object') ? input : {};
  return {
    refImages: c.refImages === false ? false : (c.refImages === 'foreground' ? 'foreground' : true),
    ecom: c.ecom !== false,
    text2image: c.text2image !== false,
    text2video: c.text2video !== false
  };
}

function norm(input = {}) {
  const id = String(input.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  const loginUrl = String(input.loginUrl || input.homeUrl || input.chatUrl || '').trim();
  const chatUrl = String(input.chatUrl || input.homeUrl || loginUrl || '').trim();
  const domains = Array.isArray(input.cookieDomains) && input.cookieDomains.length
    ? input.cookieDomains.map(String).filter(Boolean)
    : hostToCookieDomain(chatUrl || loginUrl);
  return {
    id,
    name: String(input.name || '').trim() || id,
    vendor: String(input.vendor || '').trim(),
    kind: (input.kind === 'doubao' || input.kind === 'workbuddy') ? input.kind : 'generic',
    homeUrl: String(input.homeUrl || chatUrl).trim(),
    loginUrl,
    chatUrl,
    cookieDomains: domains,
    caps: normCaps(input.caps),
    ua: String(input.ua || '').trim(),
    note: String(input.note || '').trim(),
    builtin: false,
    createdAt: Number(input.createdAt) || Date.now()
  };
}

class ProviderStore {
  constructor(file) {
    this.file = file;
    this.custom = [];
    // 「平台开关」：'' = 所有平台都参与派单；否则只派给这一个平台的账号。
    // 注意它必须落在 providers.json 里而不是内存：用户关掉软件再打开，
    // 开关状态要和上次一致，否则会突然把另一个平台的号也拉进来跑。
    this.active = '';
    this.load();
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf-8'));
      const arr = Array.isArray(raw) ? raw : (raw && raw.providers) || [];
      this.custom = arr.map(norm).filter(p => p.id && p.chatUrl && !BUILTIN.some(b => b.id === p.id));
      const act = (!Array.isArray(raw) && raw && typeof raw.active === 'string') ? raw.active.trim() : '';
      // 存着的平台可能已经被删掉了，这里顺手兜底，避免「只派给一个不存在的平台」
      this.active = (act && this.list().some(p => p.id === act)) ? act : '';
    } catch (e) { this.custom = []; this.active = ''; }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify({ providers: this.custom, active: this.active }, null, 2), 'utf-8');
    } catch (e) { /* 写不进去也不影响本次运行 */ }
  }

  /** 当前只派单给哪个平台；'' = 全部都派（老数据 / 没开开关时的默认行为） */
  getActive() {
    return (this.active && this.list().some(p => p.id === this.active)) ? this.active : '';
  }

  /** 打开某个平台的开关（独占：打开它就等于只用它）；传 '' 表示恢复「全部平台」 */
  setActive(id) {
    const want = String(id || '').trim();
    if (want && !this.list().some(p => p.id === want)) return { ok: false, err: '没有这个平台' };
    this.active = want;
    this.save();
    return { ok: true, active: this.active };
  }

  list() { return [...BUILTIN, ...this.custom]; }

  get(id) {
    const all = this.list();
    return all.find(p => p.id === id) || BUILTIN[0];
  }

  add(input) {
    const p = norm(input);
    if (!p.id) return { ok: false, err: '平台标识只能用小写字母 / 数字 / 短横线' };
    if (!p.chatUrl || !/^https?:\/\//i.test(p.chatUrl)) return { ok: false, err: '请填写完整的对话页地址（https://…）' };
    if (this.list().some(x => x.id === p.id)) return { ok: false, err: '这个平台标识已经存在' };
    p.loginUrl = p.loginUrl || p.chatUrl;
    p.homeUrl = p.homeUrl || p.chatUrl;
    this.custom.push(p);
    this.save();
    return { ok: true, provider: p };
  }

  update(id, patch) {
    const p = this.custom.find(x => x.id === id);
    if (!p) return { ok: false, err: '只能修改自己添加的平台（内置平台不可改）' };
    const next = norm({ ...p, ...patch, id: p.id });
    if (!next.chatUrl || !/^https?:\/\//i.test(next.chatUrl)) return { ok: false, err: '对话页地址不合法' };
    Object.assign(p, next);
    this.save();
    return { ok: true, provider: p };
  }

  remove(id) {
    const before = this.custom.length;
    this.custom = this.custom.filter(p => p.id !== id);
    if (this.custom.length === before) return { ok: false, err: '内置平台不能删除' };
    // 删掉的正好是开关打开的那个平台 → 自动回到「全部平台」，
    // 否则开关会指着一个不存在的平台，任务永远等不到号
    if (this.active === id) this.active = '';
    this.save();
    return { ok: true };
  }
}

/** 按平台开关过滤账号：active='' 全部放行；busyIds 里的号永远放行（正在跑的任务不被打断） */
function filterByActive(list, active, busyIds) {
  const arr = Array.isArray(list) ? list : [];
  const only = String(active || '').trim();
  if (!only) return arr.slice();
  const busy = busyIds instanceof Set ? busyIds : new Set(busyIds || []);
  return arr.filter(a => String((a && a.providerId) || 'doubao') === only || busy.has(a && a.id));
}

module.exports = { ProviderStore, BUILTIN, hostToCookieDomain, normCaps, filterByActive };
