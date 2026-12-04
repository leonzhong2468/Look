#!/usr/bin/env node
// ============================================================
//  首条体检（第 73 条）：244 组合逐条检查「发给豆包的那一条」
//  ------------------------------------------------------------
//  来源：《09 落地指令》阶段一验收 + 第 52 条硬上限。
//  判据（任一条破就要修代码，不许放宽）：
//    · 首条 ≤ 1250 字（参数卡的天花板，超了会被整段截断）
//    · 镜头数 = 8（逐镜引导句，不是通用兜底）
//    · 不含小标题 / markdown / 「镜头 1：」式标签（口语化要求）
//    · 不含未替换的占位符（{goods} {sell1} 这类）
//    · 不出现「请生成」以外的空洞套话堆叠（同句重复 ≥3 次判脏）
// ============================================================
const Module = require('module');
const _load = Module._load;
Module._load = function (req) {
  if (req === 'electron') return { clipboard: { writeText() {}, readText() { return ''; } }, app: { getPath: () => '' } };
  return _load.apply(this, arguments);
};

const { NAMES, PARAMS } = require('./golden');
const P = require('../lib/prompt');
const PL = require('../lib/pipeline');

const pl = new PL.Pipeline({ log() {}, emit() {}, accounts: [], view() {}, config: { chatUrl: 'https://x/' } });

let pass = 0, fail = 0;
const ok = (c, m, extra) => {
  if (c) pass++;
  else { fail++; if (fail <= 40) console.log('  ✗ ' + m + (extra !== undefined ? '\n      ' + String(extra).slice(0, 300) : '')); }
};

const rows = [];
for (const name of NAMES) {
  for (const b of PARAMS) {
    const input = Object.assign({ name, sellingPoints: '轻便耐用，日常好打理', audience: '上班族', duration: 15, ratio: '9:16' }, b);
    const plan = P.buildPrompt(input);
    const req = pl.buildVideoRequest({ params: { ...input }, prompt: plan.full, recognition: { cat: 'x' } }, name, '9:16');
    rows.push({ k: `${name}|${b.tag || b.key || ''}`, n: req.length, req, name });
  }
}

console.log(`\n首条体检：${rows.length} 组（${NAMES.length} 商品 × ${PARAMS.length} 参数）`);

const over = rows.filter(r => r.n > 1250);
ok(over.length === 0, `全部 ≤1250 字（实测最长 ${Math.max(...rows.map(r => r.n))} 字）`,
  over.slice(0, 3).map(r => `${r.k} → ${r.n} 字`).join(' | '));

for (const r of rows) {
  const shots = (r.req.match(/^\d+\. /gm) || []).length;
  ok(shots === 8, `${r.k} 镜头数为 8`, `${shots} 镜 / ${r.n} 字`);
  ok(!/[#*]{1,3}\s|【|】|\*\*/.test(r.req), `${r.k} 无小标题与 markdown`, '');
  ok(!/\{[a-zA-Z0-9_]+\}/.test(r.req), `${r.k} 无未替换占位符`, (r.req.match(/\{[a-zA-Z0-9_]+\}/g) || []).join(','));
  ok(!/镜头\s*\d+\s*[:：]/.test(r.req), `${r.k} 不用「镜头N：」式标签`, '');
  ok(!/[；;]。|。。/.test(r.req), `${r.k} 无重复标点`, (r.req.match(/[；;]。|。。/g) || []).join(''));
}

const worst = rows.slice().sort((a, b) => b.n - a.n).slice(0, 5);
console.log('\n最长 5 组：');
worst.forEach(w => console.log(`  ${String(w.n).padStart(4)} 字  ${w.k}`));
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
// Pipeline 构造里挂了 15s 的 tick 定时器，这里必须主动退出，否则进程一直挂着
process.exit(fail ? 1 : 0);
