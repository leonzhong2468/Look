// ============================================================
//  打补丁包：比较两个版本的程序目录，只把「新增 / 改动」的文件打成 .zip
//
//  用法（Windows，在程序目录里跑）：
//    node tools/make-patch.js --from "D:/Look备档/resources/app" --to "D:/Look/resources/app" ^
//         --out "D:/补丁/Look-1.1.1.zip" --version 1.1.1 --name "Look v1.1.1 补丁" ^
//         --min 1.1.0 --notes "词库扩到 18876 条，鞋履口径统一"
//
//  参数：
//    --from     旧版程序目录（一般是上一次发布时的 resources/app）
//    --to       新版程序目录（当前 resources/app）
//    --out      输出 zip 路径（目录不存在会自动建）
//    --version  补丁版本号（写进 manifest）
//    --name     补丁名称
//    --min      可选，最低可打补丁的程序版本
//    --notes    可选，一句话说明（会显示在设置页）
//    --dry      只打印差异，不写文件
//
//  规则和 lib/patch.js 完全一致：只收白名单扩展名，跳过 userdata / logs / _patches /
//  node_modules；文件路径相对程序目录，直接进 zip 根（manifest.json 也在根）。
// ============================================================
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const P = require('../lib/patch');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return (v && !v.startsWith('--')) ? v : true;
}

const from = arg('from', '');
const to = arg('to', '');
const out = arg('out', '');
const version = arg('version', '');
const name = arg('name', '');
const minVer = arg('min', '');
const notes = arg('notes', '');
const dry = !!arg('dry', false);

if (!from || !to || (typeof out !== 'string' && !dry)) {
  console.error('缺参数。至少需要 --from --to --out（--dry 可不给 out）');
  console.error('例：node tools/make-patch.js --from old/app --to new/app --out patch.zip --version 1.1.1 --name "Look 补丁"');
  process.exit(2);
}

const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');

function walk(root) {
  const out = {};
  if (!fs.existsSync(root)) return out;
  (function rec(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      const rel = path.relative(root, full).replace(/\\/g, '/');
      const seg = rel.split('/')[0];
      if (seg === 'userdata' || seg === 'logs' || seg === '_patches' || seg === 'node_modules') continue;
      if (ent.isDirectory()) { rec(full); continue; }
      if (!P.ALLOW_EXT.includes(path.extname(ent.name).toLowerCase())) continue;
      try { out[rel] = fs.readFileSync(full); } catch (e) { /* 读不到就跳过 */ }
    }
  })(root);
  return out;
}

const A = walk(from);
const B = walk(to);
const added = [];
const changed = [];
for (const [rel, buf] of Object.entries(B)) {
  if (!(rel in A)) added.push(rel);
  else if (md5(A[rel]) !== md5(buf)) changed.push(rel);
}
const removed = Object.keys(A).filter((r) => !(r in B));

const list = [...added, ...changed].sort();
if (!list.length) {
  console.log('两个版本没有需要更新的文件（除了被删除的）。');
  if (removed.length) console.log('新版删掉的文件（补丁不会删除它们，需要手动清）：\n  ' + removed.join('\n  '));
  process.exit(0);
}

console.log(`比较完成：新增 ${added.length} / 改动 ${changed.length} / 删除 ${removed.length}`);
for (const r of added) console.log('  + ' + r);
for (const r of changed) console.log('  ~ ' + r);
if (removed.length) {
  console.log('注意：下面这些文件新版没有了，补丁不会删（避免误删用户数据），需要的话手动清：');
  for (const r of removed) console.log('  - ' + r);
}

if (dry) {
  console.log('\n--dry：没有写任何文件。');
  process.exit(0);
}

// ---------- 最小 zip 写入 ----------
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

function writeZip(file, entries) {
  const chunks = [];
  const central = [];
  let off = 0;
  for (const [nameStr, bufRaw] of entries) {
    const raw = Buffer.from(bufRaw);
    const body = zlib.deflateRawSync(raw, { level: 9 });
    const crc = crc32(raw);
    const nameBuf = Buffer.from(nameStr, 'utf8');
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x800, 6);
    lh.writeUInt16LE(8, 8);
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
    ch.writeUInt16LE(8, 10);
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
  fs.writeFileSync(file, Buffer.concat([...chunks, cd, eocd]));
}

const manifest = {
  name: typeof name === 'string' ? name : 'Look 更新补丁',
  version: typeof version === 'string' ? version : '0.0.0',
  minVersion: typeof minVer === 'string' ? minVer : '',
  builtAt: new Date().toISOString().slice(0, 10),
  notes: typeof notes === 'string' ? notes : '',
  files: list.map((rel) => ({ path: rel, md5: md5(B[rel]), size: B[rel].length }))
};

const entries = [['manifest.json', JSON.stringify(manifest, null, 2)]];
for (const rel of list) entries.push([rel, B[rel]]);

const outAbs = path.resolve(out);
fs.mkdirSync(path.dirname(outAbs), { recursive: true });
writeZip(outAbs, entries);
const size = fs.statSync(outAbs).size;

console.log(`\n补丁已生成：${outAbs}`);
console.log(`  ${manifest.name} · v${manifest.version} · ${list.length} 个文件 · ${(size / 1024).toFixed(0)} KB`);

// 自检：生成的包必须能被 lib/patch.js 读出来，且和清单一致
const back = P.inspect(outAbs, { appRoot: to });
if (!back.ok) {
  console.error('\n[自检失败] 生成的补丁读不回来：' + back.err);
  process.exit(1);
}
console.log(`  自检通过：${back.totalFiles} 个文件全部校验 OK`);
