#!/usr/bin/env node
/**
 * golden 差异归因（完整版）：每一项不一致都归到一条具体根因，并去重计数。
 *
 *   node _t/golden-classify.js
 *
 * 两个计数口径，必须都对得上：
 *   差异格子 = golden check 报的「N 项不一致」（一个 (组合, 函数) 格子算一项）
 *   行级差异 = 把格子拆成行逐行累加（一格换两行记两条）
 *
 * 归因类别：
 *   A 纯新增字段       对象只是多了 key，值一字未动
 *   B 新增「· 使用场合」行
 *   C 场景句替换       场合层把场景换成该场合的场景（含嵌在长句里的情况）
 *   D 人物句重写       补年龄 / 妆造 / 穿着 / 气质
 *   F 调性句换条       内容调性 / 节奏 / 情绪 / 声音
 *   G 开场运镜错峰     百分比运镜随种子错开
 *   H 视觉钩子句替换
 *   I 叙事角度换槽     新增 / 换「叙事角度：」独立行
 *   J 梗型换条         八拍 acts / 痛点 turn / 生活场景 / 商品出场 / 收尾
 *   E 其余             以上都不是，必须人工逐条看
 *
 * C 的判定靠「场景片段替换回代」：从同组 `· 场景：` 行取逗号分句，把旧分句换成分句后
 * 长句能逐字复原 → 这条差异就是场景换的，不管它藏在现实逻辑还是分镜里。
 */
const fs = require('fs');
const path = require('path');
const { record, firstDiff, FILE } = require('./golden');

const old = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const now = record();
const OUT = path.join(__dirname, 'golden-classify.txt');

const OCC_LINE = /^· 使用场合：/;
const ANGLE_LINE = /^叙事角度：/;

const BUCKET_NAMES = {
  A: 'A 纯新增字段（只多 key，值未动）',
  B: 'B 新增「· 使用场合」行',
  C: 'C 场景句替换（场合层，含嵌在长句里）',
  D: 'D 人物句重写（年龄/妆造/穿着/气质）',
  F: 'F 调性句换条（内容调性/节奏/情绪/声音）',
  G: 'G 开场运镜随种子错峰',
  H: 'H 视觉钩子句替换',
  I: 'I 叙事角度换槽',
  J: 'J 梗型换条（八拍/痛点/生活场景/出场/收尾）',
  E: 'E 其余（必须人工逐条看）',
};

const buckets = new Map();
function put(code, sig, info) {
  if (!buckets.has(code)) buckets.set(code, new Map());
  const m = buckets.get(code);
  if (!m.has(sig)) m.set(sig, { n: 0, groups: new Set(), fns: new Set(), sample: '', oldLine: '', newLine: '' });
  const r = m.get(sig);
  r.n += 1;
  r.groups.add(info.group);
  r.fns.add(info.fn);
  if (info.oldLine !== undefined) { r.oldLine = info.oldLine; r.newLine = info.newLine; }
  if (!r.sample) r.sample = `${info.group} | ${info.fn}`;
}

/** 换了形态的组（形态换条是 73 条里最大的一类连带变化） */
const fmtChanged = new Set();
/** 候选池组成变了的组（top3 换人，形态没变但备选清单变了） */
const candChanged = new Set();

/** 每组的场景片段对：[旧分句, 新分句] */
const scenePairs = new Map();

const strip = s => String(s).split('\n').filter(l => !OCC_LINE.test(l) && !ANGLE_LINE.test(l));
const sceneOf = s => String(s).split('\n').map(l => /^·?\s*(?:场景|世界与光线)：(.+)$/.exec(l)).filter(Boolean).map(m => m[1]);

function learnScenes(group, oTxt, nTxt) {
  const a = sceneOf(oTxt), b = sceneOf(nTxt);
  if (!a.length || a.length !== b.length) return;
  const pairs = scenePairs.get(group) || [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    const sa = a[i].split('，'), sb = b[i].split('，');
    if (sa.length === sb.length) for (let j = 0; j < sa.length; j++) if (sa[j] !== sb[j] && sa[j].length >= 3) pairs.push([sa[j], sb[j]]);
    else pairs.push([a[i], b[i]]);
  }
  scenePairs.set(group, pairs);
}

/** 这条差异能不能完全由「场景片段替换」解释 */
function explainByScene(group, ol, nl) {
  const pairs = scenePairs.get(group);
  if (!pairs) return false;
  let cur = ol;
  for (const [a, b] of pairs) if (a && cur.includes(a)) cur = cur.split(a).join(b);
  return cur === nl;
}

function codeOf(ol, nl, sec) {
  // ① 行首前缀最可靠：先判，再判段落
  if (/^[·\s]*(场景|世界与光线|生活场景)：/.test(ol)) return 'C';
  if (/^[·\s]*(人物(设定)?|谁穿在哪|谁在用|使用者|真人模特)：/.test(ol)) return 'D';
  if (/^(形态：|相机身份|构图：|风格：|【本条片子的形态)/.test(ol)) return 'J';
  if (/【形态】|第一行必须是「【形态】/.test(ol)) return 'J';
  // ② 分镜行：只有「落点」变了是叙事角度换槽，运镜也变了才算开场机位轮换
  if (/^\d+%-\d+%（/.test(ol)) {
    const cut = x => String(x).split('落点：')[0];
    if (nl !== undefined && cut(ol) === cut(nl)) return 'I';
    if (/叙事角度/.test(ol)) return 'I';
    return 'G';
  }
  if (/视觉钩子|开场画面/.test(ol)) return 'H';
  if (/叙事角度/.test(ol)) return 'I';
  if (/内容调性|结构上借|梗型怎么用|这一条的忌讳|不要碰这些|观众要的情绪|情绪怎么演出来|节奏|声音：|调性/.test(ol)) return 'F';
  // ③ 段落兜底
  if (sec && /形态/.test(sec)) return 'J';
  if (sec && /内容调性|调性|风格|真实感|声音|画质/.test(sec)) return 'F';
  if (sec && /创作要求/.test(sec)) return /场景|场地|地点/.test(ol) ? 'C' : (/人物|模特|谁/.test(ol) ? 'D' : 'E');
  if (/^动作：|生活场景|商品出场|收尾：|极限一点的使用|要被解决的小状况|微距|剧情|冲突|反转|卖点怎么出|镜头怎么走/.test(ol)) return 'J';
  return 'E';
}

function classifyText(group, fn, oTxt, nTxt) {
  if (OCC_LINE.test(nTxt) && !OCC_LINE.test(oTxt)) put('B', '新增 · 使用场合 行', { group, fn });

  // 叙事角度独立行
  const angO = String(oTxt).split('\n').filter(l => ANGLE_LINE.test(l));
  const angN = String(nTxt).split('\n').filter(l => ANGLE_LINE.test(l));
  if (angO.length !== angN.length || angO.join() !== angN.join()) {
    put('I', `${angO.join(' / ') || '（无）'}␟${angN.join(' / ') || '（无）'}`,
      { group, fn, oldLine: angO[0] || '（旧版没有这一行）', newLine: angN[0] || '（新版没有这一行）' });
  }

  const A = strip(oTxt), B = strip(nTxt);
  if (A.length !== B.length) {
    const shifted = fmtChanged.has(group) || candChanged.has(group);
    const code = shifted ? 'J' : 'E';
    const why = shifted
      ? `形态换条导致段落行数 ${A.length}→${B.length}（八拍 / 真实感条数跟着变）`
      : `去掉场合/叙事角度行后行数 ${A.length}→${B.length}`;
    put(code, why, { group, fn });
    return;
  }
  let sec = '';
  for (let i = 0; i < A.length; i++) {
    const sm = /^【([^】]+)】/.exec(A[i]);
    if (sm) sec = sm[1];
    if (A[i] === B[i]) continue;
    const sig = `${A[i]}␟${B[i]}`;
    if (explainByScene(group, A[i], B[i])) { put('C', sig, { group, fn, oldLine: A[i], newLine: B[i] }); continue; }
    const c = codeOf(A[i], B[i], sec);
    put(c, sig, { group, fn, oldLine: A[i], newLine: B[i] });
  }
}

// ── 第零遍：哪些组换了形态（后面归因连带变化用）─────────────
for (const key of Object.keys(now)) {
  const o = old[key], n = now[key];
  if (!o || !n) continue;
  const fmtOf = (rec) => {
    if (!rec || !rec.ok) return null;
    const v = rec.value;
    if (v && v.meta && v.meta.format && v.meta.format.key) return v.meta.format.key;
    if (v && typeof v.format === 'string') return v.format;
    return null;
  };
  const a = fmtOf(o.buildScript) || fmtOf(o.buildVideoBrief);
  const b = fmtOf(n.buildScript) || fmtOf(n.buildVideoBrief);
  if (a && b && a !== b) fmtChanged.add(key);
}

// ── 第一遍：收集差异格子 + 学习场景片段 ────────────────────
const cells = [];
for (const key of Object.keys(now)) {
  if (!old[key]) { cells.push({ key, fn: '—', missing: true }); continue; }
  for (const fn of Object.keys(now[key])) {
    const a = old[key][fn], b = now[key][fn];
    const d = firstDiff(a, b, `${key} → ${fn}`);
    if (!d) continue;
    cells.push({ key, fn, a, b, d });
    const ov = a && a.ok ? a.value : null, nv = b && b.ok ? b.value : null;
    if (typeof ov === 'string' && typeof nv === 'string') learnScenes(key, ov, nv);
    else if (ov && nv && typeof ov === 'object') {
      const of = typeof ov.full === 'string' ? ov.full : (typeof ov.scene === 'string' ? ov.scene : '');
      const nf = typeof nv.full === 'string' ? nv.full : (typeof nv.scene === 'string' ? nv.scene : '');
      if (of && nf) learnScenes(key, of, nf);
    } else if (Array.isArray(ov) && Array.isArray(nv) && ov[0] && typeof ov[0].text === 'string') {
      for (let i = 0; i < Math.min(ov.length, nv.length); i++) learnScenes(key, ov[i].text, nv[i].text);
    }
  }
}

// ── 第二遍：归因 ────────────────────────────────────────
for (const c of cells) {
  if (c.missing) { put('E', '组合缺失', { group: c.key, fn: '—' }); continue; }
  const { key, fn, a, b, d } = c;

  if (/字段数 \d+ → \d+/.test(d) && /（ \/ /.test(d)) {
    put('A', d.replace(/^[^:：]*?\|\s*/, ''), { group: key, fn });
    continue;
  }
  if (/candidates\[/.test(d)) {
    candChanged.add(key);
    put('J', '形态候选池换人 / 打分变了（CAT_ORDER 或情绪命中变了）', { group: key, fn });
    continue;
  }
  if (/数组长度 \d+ → \d+/.test(d)) {
    put('A', d.replace(/^[^:：]*?\|\s*/, ''), { group: key, fn });
    continue;
  }
  if (/format\.key|meta\.format/.test(d)) { fmtChanged.add(key); put('J', '形态整体换条（format.key 变了）', { group: key, fn }); continue; }
  if (/\.mood/.test(d)) { put('F', '调性（mood）换条', { group: key, fn }); continue; }
  if (/format\.acts\[\d+\]/.test(d)) {
    put('J', '梗型八拍 acts 换条（情绪 / 命中规则变了，整条形态跟着换）', { group: key, fn });
    continue;
  }

  const ov = a && a.ok ? a.value : null, nv = b && b.ok ? b.value : null;

  if (typeof ov === 'string' && typeof nv === 'string') { classifyText(key, fn, ov, nv); continue; }

  if (ov && nv && typeof ov === 'object' && !Array.isArray(ov)) {
    const of = typeof ov.full === 'string' ? ov.full : '';
    const nf = typeof nv.full === 'string' ? nv.full : '';
    if (of && nf) { classifyText(key, fn, of, nf); continue; }
    if ('scene' in ov && typeof ov.scene === 'string') {
      const o = String(ov.scene || ''), n = String(nv.scene || '');
      if (o !== n) {
        const split = s => { const i = s.indexOf('人物：'); return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i)]; };
        const [os, op] = split(o), [ns, np] = split(n);
        if (os !== ns) put('C', `${os}␟${ns}`, { group: key, fn, oldLine: os, newLine: ns });
        if (op !== np) put('D', `${op}␟${np}`, { group: key, fn, oldLine: op, newLine: np });
        continue;
      }
    }
  }

  if (Array.isArray(ov) && Array.isArray(nv) && ov[0] && typeof ov[0].text === 'string') {
    if (ov.length !== nv.length) { put('E', `分镜条数 ${ov.length}→${nv.length}`, { group: key, fn }); continue; }
    for (let i = 0; i < ov.length; i++) if (ov[i].text !== nv[i].text) classifyText(key, fn, ov[i].text, nv[i].text);
    continue;
  }
  put('E', String(d).slice(0, 80), { group: key, fn });
}

// ── 输出 ────────────────────────────────────────────────
const order = k => (k === 'E' ? 99 : 'ABCDEFGHIJ'.indexOf(k));
const codes = [...buckets.keys()].sort((x, y) => order(x) - order(y));
let totalItems = 0, totalRoots = 0;
const stat = [];
for (const c of codes) {
  const m = buckets.get(c);
  let n = 0; const gs = new Set();
  for (const r of m.values()) { n += r.n; for (const g of r.groups) gs.add(g); }
  totalItems += n; totalRoots += m.size;
  stat.push({ c, items: n, roots: m.size, groups: gs.size });
}

const out = [];
out.push('golden 差异归因（完整）');
out.push(`组数 ${Object.keys(now).length} · 函数 ${Object.keys(now[Object.keys(now)[0]]).length} · 差异格子 ${cells.length} · 行级差异 ${totalItems} · 去重根因 ${totalRoots} 条`);
out.push('');
out.push('口径：差异格子 = golden check 报的「N 项不一致」；行级差异 = 把格子拆行后累加；根因 =「旧句␟新句」去重。');
out.push('');
out.push('| 类别 | 行级差异 | 根因条数 | 涉及组合 |');
out.push('|---|---|---|---|');
for (const s of stat) out.push(`| ${BUCKET_NAMES[s.c]} | ${s.items} | ${s.roots} | ${s.groups} |`);
out.push(`| **合计** | **${totalItems}** | **${totalRoots}** | — |`);

for (const c of codes) {
  const m = buckets.get(c);
  out.push('');
  out.push(`## ${BUCKET_NAMES[c]}`);
  let i = 0;
  for (const [sig, r] of m.entries()) {
    i += 1;
    const gs = [...r.groups];
    const tail = gs.length > 6 ? `${gs.slice(0, 6).join(' / ')} 等 ${gs.length} 组` : gs.join(' / ');
    out.push(`${i}. 〔${r.n} 项 · ${gs.length} 组 · ${[...r.fns].join(',')}〕`);
    if (r.oldLine || r.newLine) { out.push(`   旧: ${r.oldLine}`); out.push(`   新: ${r.newLine}`); }
    else if (sig.includes('␟')) { const [x, y] = sig.split('␟'); out.push(`   旧: ${x}`); out.push(`   新: ${y}`); }
    else { out.push(`   签名: ${sig}`); out.push(`   样例: ${r.sample}`); }
    out.push(`   涉及: ${tail}`);
  }
}

out.push('');
out.push('## 按组合反查');
const byGroup = new Map();
for (const c of codes) for (const r of buckets.get(c).values()) for (const g of r.groups) {
  if (!byGroup.has(g)) byGroup.set(g, new Set());
  byGroup.get(g).add(c);
}
for (const g of [...byGroup.keys()].sort()) out.push(`- ${g}: ${[...byGroup.get(g)].sort((x, y) => order(x) - order(y)).join(' ')}`);

fs.writeFileSync(OUT, out.join('\n'));
console.log(`差异格子 ${cells.length} · 行级差异 ${totalItems} · 去重根因 ${totalRoots} 条`);
console.log(stat.map(s => `${BUCKET_NAMES[s.c]}: ${s.items} 行 / ${s.roots} 条 / ${s.groups} 组`).join('\n'));
console.log(`\n明细已写 ${OUT}`);
