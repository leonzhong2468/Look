// 更新补丁回归（lib/patch.js）
// 覆盖：zip 读取 / 路径穿越拦截 / 可执行文件拦截 / md5 校验 / 语法检查 /
//      版本闸门 / 真落盘 + 备份 + 日志 / 不改动 userdata
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const P = require('../lib/patch');

let pass = 0;
let fail = 0;
const ok = (c, m, extra) => {
  if (c) pass++;
  else { fail++; console.log('  ✗ ' + m + (extra !== undefined ? '\n      ' + String(extra).slice(0, 300) : '')); }
};
const sec = (s) => console.log('\n' + s);

// ---------- 造 zip（不引第三方库） ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = (c >>> 8) ^ CRC_TABLE[(c ^ buf[i]) & 0xff];
  return (c ^ -1) >>> 0;
}

function makeZip(entries, opts = {}) {
  const chunks = [];
  const central = [];
  let off = 0;
  for (const [name, content] of entries) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const raw = Buffer.from(data);
    const crc = crc32(raw);
    const method = opts.store ? 0 : 8;
    const body = method === 0 ? raw : zlib.deflateRawSync(raw);
    const nameBuf = Buffer.from(name, 'utf8');
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x800, 6);           // UTF-8 名
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    chunks.push(lh, nameBuf, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(off, 42);
    central.push(Buffer.concat([ch, nameBuf]));
    off += lh.length + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...chunks, cd, eocd]);
}

const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');

// ---------- 沙箱：造一个假 appRoot ----------
const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'look-patch-'));
const appRoot = path.join(tmpBase, 'app');
fs.mkdirSync(path.join(appRoot, 'lib'), { recursive: true });
fs.writeFileSync(path.join(appRoot, 'package.json'), JSON.stringify({ name: 'look', version: '1.1.0' }));
fs.writeFileSync(path.join(appRoot, 'lib', 'catalog.js'), 'module.exports = { size: () => 1 };\n');
const zipPath = (n) => path.join(tmpBase, n);

function pack(name, manifest, filesObj, opts) {
  const entries = [['manifest.json', JSON.stringify(manifest, null, 2)]];
  for (const [k, v] of Object.entries(filesObj)) entries.push([k, v]);
  const p = zipPath(name);
  fs.writeFileSync(p, makeZip(entries, opts));
  return p;
}

sec('1) zip 读取');
{
  const p = pack('basic.zip', { name: 't', version: '1.1.1', files: [{ path: 'lib/x.js' }] }, { 'lib/x.js': 'module.exports=1;\n' });
  const r = P.inspect(p, { appRoot });
  ok(r.ok, 'deflate 压缩的补丁能读', r.err);
  ok(r.totalFiles === 1, '清单 1 个文件', r.totalFiles);
  ok(r.files[0].path === 'lib/x.js', '路径正确', r.files[0] && r.files[0].path);

  const p2 = pack('stored.zip', { name: 't', version: '1.1.1', files: [{ path: 'lib/x.js' }] }, { 'lib/x.js': 'module.exports=1;\n' }, { store: true });
  ok(P.inspect(p2, { appRoot }).ok, 'store（不压缩）的补丁也能读');

  const bad = zipPath('notzip.zip');
  fs.writeFileSync(bad, 'hello');
  ok(!P.inspect(bad, { appRoot }).ok, '非 zip 文件被拒绝');
}

sec('2) manifest 校验');
{
  const noMan = zipPath('noman.zip');
  fs.writeFileSync(noMan, makeZip([['lib/x.js', 'module.exports=1;']]));
  const r = P.inspect(noMan, { appRoot });
  ok(!r.ok && /manifest/.test(r.err), '缺 manifest.json 被拒绝', r.err);

  const noName = pack('noname.zip', { version: '1.1.1', files: [{ path: 'lib/x.js' }] }, { 'lib/x.js': 'module.exports=1;' });
  ok(!P.inspect(noName, { appRoot }).ok, '缺 name 被拒绝');

  const noFiles = pack('nofiles.zip', { name: 't', version: '1.1.1', files: [] }, { 'lib/x.js': 'module.exports=1;' });
  ok(!P.inspect(noFiles, { appRoot }).ok, 'files 为空被拒绝');

  const miss = pack('miss.zip', { name: 't', version: '1.1.1', files: [{ path: 'lib/nothere.js' }] }, { 'lib/x.js': 'module.exports=1;' });
  const rm = P.inspect(miss, { appRoot });
  ok(!rm.ok && /没有这个文件/.test(rm.err), '清单列了但包里没有 → 拒绝', rm.err);

  const badMd5 = pack('badmd5.zip', { name: 't', version: '1.1.1', files: [{ path: 'lib/x.js', md5: '0'.repeat(32) }] }, { 'lib/x.js': 'module.exports=1;' });
  const rb = P.inspect(badMd5, { appRoot });
  ok(!rb.ok && /md5/.test(rb.err), 'md5 不一致 → 拒绝', rb.err);
}

sec('3) 安全边界');
{
  const trav = pack('trav.zip', { name: 't', version: '1.1.1', files: [{ path: '../../../evil.js' }] }, { '../../../evil.js': 'x' });
  const r1 = P.inspect(trav, { appRoot });
  ok(!r1.ok && /向上跳转|绝对路径/.test(r1.err), '路径穿越被拒绝', r1.err);

  const abs = pack('abs.zip', { name: 't', version: '1.1.1', files: [{ path: 'C:/Windows/x.js' }] }, { 'C:/Windows/x.js': 'x' });
  ok(!P.inspect(abs, { appRoot }).ok, '绝对路径被拒绝');

  const exe = pack('exe.zip', { name: 't', version: '1.1.1', files: [{ path: 'Look.exe' }] }, { 'Look.exe': 'MZ' });
  const r3 = P.inspect(exe, { appRoot });
  ok(!r3.ok && /只允许源码/.test(r3.err), '.exe 被拒绝（补丁不许换主程序）', r3.err);

  const bat = pack('bat.zip', { name: 't', version: '1.1.1', files: [{ path: 'run.bat' }] }, { 'run.bat': 'del /q *' });
  ok(!P.inspect(bat, { appRoot }).ok, '.bat 被拒绝');

  const ud = pack('ud.zip', { name: 't', version: '1.1.1', files: [{ path: 'userdata/providers.json' }] }, { 'userdata/providers.json': '{}' });
  const r5 = P.inspect(ud, { appRoot });
  ok(!r5.ok && /userdata/.test(r5.err), '不许写 userdata（账号 / 任务）', r5.err);

  ok(P.safeRel('lib/forms/a.js') === 'lib/forms/a.js', '正常相对路径放行');
  let threw = false;
  try { P.safeRel('logs/x.txt'); } catch (e) { threw = true; }
  ok(threw, 'logs/ 被拒绝');
}

sec('4) 语法检查');
{
  const broken = pack('broken.zip', { name: 't', version: '1.1.1', files: [{ path: 'lib/bad.js' }] }, { 'lib/bad.js': 'function ( { syntax error' });
  const r = P.inspect(broken, { appRoot });
  ok(!r.ok && /语法错误/.test(r.err), '语法错的 js 被拒绝', r.err);
}

sec('5) 版本闸门');
{
  const high = pack('high.zip', { name: 't', version: '1.2.0', minVersion: '1.2.0', files: [{ path: 'lib/x.js' }] }, { 'lib/x.js': 'module.exports=1;' });
  const r = P.inspect(high, { appRoot });
  ok(!r.ok && /至少是/.test(r.err), 'minVersion 高于当前版本 → 拒绝', r.err);
  ok(P.cmpVer('1.1.0', '1.0.9') === 1 && P.cmpVer('1.1.0', '1.1.0') === 0 && P.cmpVer('1.0.9', '1.1.0') === -1, 'cmpVer 三段比较正确');
}

sec('6) 应用补丁（真落盘）');
{
  const newCatalog = 'module.exports = { size: () => 18876 };\n';
  const p = pack('apply.zip', {
    name: 'Look v1.1.1 补丁', version: '1.1.1', builtAt: '2026-12-01', notes: '词库扩到 18876',
    files: [{ path: 'lib/catalog.js', md5: md5(Buffer.from(newCatalog)) }, { path: 'lib/scene.js', md5: md5(Buffer.from('module.exports={ok:1};\n')) }]
  }, { 'lib/catalog.js': newCatalog, 'lib/scene.js': 'module.exports={ok:1};\n' });

  const insp = P.inspect(p, { appRoot });
  ok(insp.ok && insp.changedCount === 2, 'inspect：2 个文件都会变', insp.changedCount);

  const r = P.apply(p, { appRoot });
  ok(r.ok && r.applied === 2, 'apply 写入 2 个文件', r.err || r.applied);
  ok(r.needRestart === true, '需要重启才生效');
  ok(fs.readFileSync(path.join(appRoot, 'lib', 'catalog.js'), 'utf8').includes('18876'), 'catalog.js 真的被替换');
  ok(fs.existsSync(path.join(appRoot, 'lib', 'scene.js')), '新文件真的写进去了');
  ok(r.backupDir && fs.existsSync(path.join(r.backupDir, 'lib', 'catalog.js')), '旧文件已备份');
  ok(fs.readFileSync(path.join(r.backupDir, 'lib', 'catalog.js'), 'utf8').includes('size: () => 1'), '备份的是旧内容');
  const logFile = path.join(appRoot, '_patches', 'applied.json');
  ok(fs.existsSync(logFile) && JSON.parse(fs.readFileSync(logFile, 'utf8')).length === 1, '应用日志已写');

  const again = P.inspect(p, { appRoot });
  ok(again.ok && again.changedCount === 0, '同一个补丁再检查：0 个文件需要改（幂等）');
  const r2 = P.apply(p, { appRoot });
  ok(r2.ok && r2.applied === 0 && r2.needRestart === false, '重复应用不重复写、不要求重启');
}

sec('7) 坏补丁不动任何文件');
{
  const before = fs.readFileSync(path.join(appRoot, 'lib', 'catalog.js'), 'utf8');
  const p = pack('halfbad.zip', {
    name: 't', version: '1.1.2',
    files: [{ path: 'lib/catalog.js' }, { path: '../escape.js' }]
  }, { 'lib/catalog.js': 'module.exports = { size: () => 666 };\n', '../escape.js': 'x' });
  const r = P.apply(p, { appRoot });
  ok(!r.ok, '有非法文件时整包拒绝');
  ok(fs.readFileSync(path.join(appRoot, 'lib', 'catalog.js'), 'utf8') === before, '被拒绝时原文件一个字节都没改');
}

sec('8) 目录保护');
{
  ok(P.PROTECTED.includes('userdata') && P.PROTECTED.includes('_patches'), 'userdata / _patches 在保护名单里');
  ok(!P.ALLOW_EXT.includes('.exe') && !P.ALLOW_EXT.includes('.dll') && !P.ALLOW_EXT.includes('.bat'), '白名单里没有任何可执行扩展名');
}

sec('9) 界面接线（设置页 / 预加载 / 主进程）');
{
  const fsx = require('fs');
  const pathx = require('path');
  const uiSrc = fsx.readFileSync(pathx.join(__dirname, '..', 'renderer.js'), 'utf8');
  const preSrc = fsx.readFileSync(pathx.join(__dirname, '..', 'preload.js'), 'utf8');
  const mainSrc = fsx.readFileSync(pathx.join(__dirname, '..', 'main.js'), 'utf8');
  const cssSrc = fsx.readFileSync(pathx.join(__dirname, '..', 'style.css'), 'utf8');

  ok(/更新补丁/.test(uiSrc), '设置页有「更新补丁」卡片');
  ok(/id="patchDrop"/.test(uiSrc) && /drag.*drop|drop.*drag/s.test(uiSrc), '有拖拽区且绑定了 drop');
  ok(/api\.getFilePath\(f\)/.test(uiSrc), '拖进来的文件用 getFilePath 取真实路径');
  ok(/patchInspect|api\.patchPick/.test(uiSrc), '界面会调用检查接口');
  ok(/btnRestartPatch/.test(uiSrc), '应用后有「立即重启」入口');

  for (const k of ['patchPick', 'patchInspect', 'patchApply', 'patchRestart']) {
    ok(new RegExp(k + ':').test(preSrc), `preload 暴露 ${k}`);
  }
  for (const ch of ['patch:pick', 'patch:inspect', 'patch:apply', 'patch:restart']) {
    ok(new RegExp("ipcMain\\.handle\\('" + ch + "'").test(mainSrc), `main 注册 ${ch}`);
  }
  ok(/app\.relaunch\(\)/.test(mainSrc), '重启走 app.relaunch');
  ok(/\.patch-drop/.test(cssSrc) && /\.patch-list/.test(cssSrc), '补丁样式已定义');
}

// 清理沙箱
try { fs.rmSync(tmpBase, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
