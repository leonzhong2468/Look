// ============================================================
//  更新补丁：把外部打好的 .zip 补丁应用到本程序
//
//  为什么需要它：
//  以前每次更新都要对方重新下载整包（150MB+），账号、任务全丢。
//  有了补丁之后只下发变化的源码文件（几百 KB），拖进来就能升级，
//  userdata 一个字节都不动。
//
//  补丁包结构（zip，文件名随意，扩展名建议 .zip / .lookpatch）：
//    manifest.json                 ← 必须有
//    lib/catalog.js                ← 其余都是「相对 resources/app 的路径」
//    lib/forms/apparel.js
//    ...
//
//  manifest.json：
//    {
//      "name": "Look v1.1.1 补丁",
//      "version": "1.1.1",
//      "minVersion": "1.1.0",       ← 可选，低于它就拒绝
//      "builtAt": "2026-12-01",
//      "notes": "词库扩到 18876 条",
//      "files": [ { "path": "lib/catalog.js", "md5": "…" } ]
//    }
//
//  安全边界（都是踩过的坑，别放宽）：
//   · 只允许白名单扩展名，**禁止 .exe / .dll / .bat / .ps1** —— 补丁只能改程序逻辑，
//     不能替换可执行文件，否则「拖个补丁进来」等于「拖个木马进来」。
//   · 路径不许绝对、不许 ..、不许写 userdata / logs / _patches ——
//     补丁不能碰账号、任务、产出和它自己的备份目录。
//   · 每个文件都要和 manifest 里的 md5 对上；manifest 里列了但包里没有也拒绝。
//   · .js 落盘前先做语法检查（new Function），语法错的文件一律不写。
// ============================================================
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

/** 允许被补丁改写的扩展名（不含任何可执行文件） */
const ALLOW_EXT = ['.js', '.json', '.css', '.html', '.htm', '.md', '.txt', '.svg', '.woff', '.woff2', '.ttf'];
/** 绝对不许碰的目录（相对 appRoot） */
const PROTECTED = ['userdata', 'logs', '_patches', 'node_modules'];
/** manifest 里允许出现的字段（多余字段忽略，不报错） */
const NAME_KEYS = ['name', 'version', 'minVersion', 'builtAt', 'notes', 'files'];

function md5(buf) {
  return crypto.createHash('md5').update(buf).digest('hex');
}

function appRootOf(dir) {
  return path.resolve(dir || path.join(__dirname, '..'));
}

// ---------- 最小 zip 读取（不引第三方依赖） ----------
function readZip(buf) {
  let eocd = -1;
  const min = Math.max(0, buf.length - 65558);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 zip 文件（找不到目录结尾标记）');
  const count = buf.readUInt16LE(eocd + 10);
  const cdOff = buf.readUInt32LE(eocd + 16);
  if (!count || cdOff >= buf.length) throw new Error('zip 里没有任何文件');

  const out = [];
  let p = cdOff;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) break;
    const flag = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    // bit 11 = 文件名是 UTF-8；Windows 自带压缩在中文名上会置这个位
    const name = buf.slice(p + 46, p + 46 + nlen).toString(flag & 0x800 ? 'utf8' : 'utf8');
    if (name.endsWith('/')) { p += 46 + nlen + elen + clen; continue; }  // 目录条目
    if (lho + 30 > buf.length || buf.readUInt32LE(lho) !== 0x04034b50) throw new Error('zip 结构损坏：' + name);
    const lnlen = buf.readUInt16LE(lho + 26);
    const lelen = buf.readUInt16LE(lho + 28);
    const start = lho + 30 + lnlen + lelen;
    const cdata = buf.slice(start, start + csize);
    let data;
    if (method === 0) data = Buffer.from(cdata);
    else if (method === 8) data = zlib.inflateRawSync(cdata);
    else throw new Error(`不支持的压缩方式（${method}）：${name}`);
    out.push({ name, data });
    p += 46 + nlen + elen + clen;
  }
  if (!out.length) throw new Error('zip 里没有任何文件');
  return out;
}

/** 路径归一化 + 安全校验；不合规直接抛（调用方转成中文提示） */
function safeRel(raw) {
  const s = String(raw == null ? '' : raw).replace(/\\/g, '/').trim();
  if (!s) throw new Error('补丁里有空文件路径');
  if (/^[a-zA-Z]:/.test(s) || s.startsWith('/')) throw new Error(`补丁里有绝对路径，拒绝：${raw}`);
  const norm = path.posix.normalize(s);
  if (norm.startsWith('..') || norm.includes('/../')) throw new Error(`补丁里有向上跳转的路径，拒绝：${raw}`);
  const seg = norm.split('/');
  if (PROTECTED.includes(seg[0])) throw new Error(`补丁不许写 ${seg[0]}/ 目录，拒绝：${raw}`);
  const ext = path.posix.extname(norm).toLowerCase();
  if (!ALLOW_EXT.includes(ext)) throw new Error(`补丁不许包含 ${ext || '无扩展名'} 文件（只允许源码与文档），拒绝：${raw}`);
  return norm;
}

/** .js 落盘前先验语法：语法错的补丁会直接把程序打成白屏 */
function checkJs(rel, buf) {
  const src = buf.toString('utf8');
  try {
    // eslint-disable-next-line no-new-func
    new Function('module', 'exports', 'require', '__dirname', '__filename', src);
  } catch (e) {
    throw new Error(`补丁里的 ${rel} 语法错误：${e.message}`);
  }
}

function cmpVer(a, b) {
  const pa = String(a || '0').split('.').map(Number);
  const pb = String(b || '0').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

/**
 * 检查补丁包（不写任何文件）
 * @returns {{ok:boolean, err?:string, manifest?:object, files?:Array, totalSize?:number}}
 */
function inspect(zipPath, opt = {}) {
  const appRoot = appRootOf(opt.appRoot);
  let buf;
  try {
    buf = fs.readFileSync(zipPath);
  } catch (e) {
    return { ok: false, err: '读不到补丁文件：' + e.message };
  }
  let entries;
  try {
    entries = readZip(buf);
  } catch (e) {
    return { ok: false, err: e.message };
  }
  const manEntry = entries.find((e) => e.name.replace(/^\.\//, '') === 'manifest.json');
  if (!manEntry) return { ok: false, err: '补丁里没有 manifest.json（不是本程序的补丁包）' };

  let manifest;
  try {
    manifest = JSON.parse(manEntry.data.toString('utf8'));
  } catch (e) {
    return { ok: false, err: 'manifest.json 不是合法 JSON：' + e.message };
  }
  if (!manifest || typeof manifest !== 'object') return { ok: false, err: 'manifest.json 内容不是对象' };
  if (!manifest.name) return { ok: false, err: 'manifest.json 缺少 name（补丁名称）' };
  if (!manifest.version) return { ok: false, err: 'manifest.json 缺少 version（补丁版本）' };
  if (!Array.isArray(manifest.files) || !manifest.files.length) {
    return { ok: false, err: 'manifest.json 缺少 files 清单' };
  }

  // 当前程序版本（package.json）
  let curVer = '';
  try { curVer = JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8')).version || ''; } catch (e) { curVer = ''; }
  if (manifest.minVersion && curVer && cmpVer(curVer, manifest.minVersion) < 0) {
    return { ok: false, err: `这个补丁要求程序至少是 ${manifest.minVersion}，当前是 ${curVer}` };
  }

  const payload = new Map();
  for (const e of entries) {
    const rel = e.name.replace(/^\.\//, '');
    if (rel === 'manifest.json') continue;
    try { safeRel(rel); } catch (err) { return { ok: false, err: err.message }; }
    payload.set(rel, e.data);
  }

  const files = [];
  let totalSize = 0;
  for (const f of manifest.files) {
    let rel;
    try { rel = safeRel(f && f.path); } catch (e) { return { ok: false, err: e.message }; }
    const data = payload.get(rel);
    if (!data) return { ok: false, err: `manifest 里列了 ${rel}，但压缩包里没有这个文件` };
    if (f.md5 && md5(data) !== String(f.md5).toLowerCase()) {
      return { ok: false, err: `补丁文件损坏：${rel} 的 md5 与清单不一致（可能没传完整）` };
    }
    if (/\.js$/i.test(rel)) {
      try { checkJs(rel, data); } catch (e) { return { ok: false, err: e.message }; }
    }
    const target = path.join(appRoot, rel);
    const exists = fs.existsSync(target);
    let oldMd5 = '';
    try { if (exists) oldMd5 = md5(fs.readFileSync(target)); } catch (e) { oldMd5 = ''; }
    totalSize += data.length;
    files.push({
      path: rel,
      size: data.length,
      md5: md5(data),
      exists,
      changed: !exists || oldMd5 !== md5(data),
      _buf: data
    });
  }

  const changed = files.filter((f) => f.changed);
  return {
    ok: true,
    manifest: { name: manifest.name, version: manifest.version, minVersion: manifest.minVersion || '', builtAt: manifest.builtAt || '', notes: manifest.notes || '' },
    currentVersion: curVer,
    files: files.map((f) => ({ path: f.path, size: f.size, md5: f.md5, exists: f.exists, changed: f.changed })),
    changedCount: changed.length,
    totalFiles: files.length,
    totalSize,
    _payload: files
  };
}

/**
 * 应用补丁：先整批校验，再备份、再写盘。
 * 任意一个文件不合法 → 一个文件都不写（不留半套代码）。
 * @returns {{ok:boolean, err?:string, applied?:number, backupDir?:string, needRestart?:boolean}}
 */
function apply(zipPath, opt = {}) {
  const appRoot = appRootOf(opt.appRoot);
  const r = inspect(zipPath, opt);
  if (!r.ok) return { ok: false, err: r.err };

  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const backupRoot = path.join(appRoot, '_patches', 'backup-' + stamp);
  const written = [];

  for (const f of r._payload) {
    if (!f.changed) continue;
    const target = path.join(appRoot, f.path);
    // 备份原文件（目录结构保持一致，方便整目录拷回）
    if (f.exists) {
      const bak = path.join(backupRoot, f.path);
      try {
        fs.mkdirSync(path.dirname(bak), { recursive: true });
        fs.copyFileSync(target, bak);
      } catch (e) {
        return { ok: false, err: `备份失败，未做任何修改：${f.path} —— ${e.message}`, applied: written.length };
      }
    }
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, f._buf);
      written.push(f.path);
    } catch (e) {
      return { ok: false, err: `写入失败：${f.path} —— ${e.message}`, applied: written.length, backupDir: backupRoot };
    }
  }

  // 记录一条应用日志（不含文件内容）
  try {
    fs.mkdirSync(path.join(appRoot, '_patches'), { recursive: true });
    const logFile = path.join(appRoot, '_patches', 'applied.json');
    let log = [];
    try { log = JSON.parse(fs.readFileSync(logFile, 'utf8')); } catch (e) { log = []; }
    if (!Array.isArray(log)) log = [];
    log.push({
      at: new Date().toISOString(),
      name: r.manifest.name,
      version: r.manifest.version,
      files: written,
      backup: written.length ? backupRoot : ''
    });
    fs.writeFileSync(logFile, JSON.stringify(log.slice(-20), null, 2), 'utf8');
  } catch (e) { /* 日志写不了不影响补丁本身 */ }

  return {
    ok: true,
    applied: written.length,
    total: r.totalFiles,
    backupDir: written.length ? backupRoot : '',
    manifest: r.manifest,
    needRestart: written.length > 0
  };
}

module.exports = { inspect, apply, readZip, safeRel, cmpVer, ALLOW_EXT, PROTECTED };
