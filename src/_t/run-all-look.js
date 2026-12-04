#!/usr/bin/env node
// ============================================================
//  Look 全量回归跑批（2026-12-04 重建版同步后建立）
//  用法：node _t/run-all-look.js            跑全部套件
//        node _t/run-all-look.js quota      只跑名字含 quota 的
//
//  覆盖范围：原 29 套（§4）里除 golden check 外的 28 个断言/生成脚本
//            + 重建版同步带进来的 11 套新能力验收 = 39 套。
//
//  golden check 故意不纳入自动判定：本次换了整条提示词引擎，
//  3416 项基线里 2274 项差异是**预期**的，按纪律必须先归因、经用户确认
//  才许 capture（见 _t/golden-classify.txt）。自动跑批把它算失败会误导。
//  需要看差异时单独跑：node _t/golden.js check / node _t/golden-classify.js
//
//  只做跑批与汇总，不改任何代码，不放宽任何断言。
// ============================================================
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const dir = __dirname;
const only = process.argv[2] || '';

// 顺序：先底层表 → 上层链路 → 运行态/平台 → 最后新能力验收
const ORDER = [
  // —— 原有 28 套（golden check 单独处理）——
  'cover.js',
  'check-prompt.js',
  'gen-formats-doc.js',
  'check-workbuddy.js',
  'test-workbuddy-nav.js',
  'check-caps.js',
  'check-account.js',
  'test-viral.js',
  'test-catalog.js',
  'test-catalog-quality.js',
  'test-scene.js',
  'test-footwear.js',
  'test-wear.js',
  'test-chain.js',
  'test-quota.js',
  'test-send-retry.js',
  'test-image-attach.js',
  'test-copyright.js',
  'test-platform-switch.js',
  'test-steps.js',
  'test-background.js',
  'test-page-focus.js',
  'test-verify-requeue.js',
  'test-outputs.js',
  'test-pub-route.js',
  'test-patch.js',
  'test-nav-retry.js',
  'test-workspace.js',
  // —— 重建版同步带进来的 11 套 ——
  'test-formats.js',
  'test-occasion.js',
  'test-mask.js',
  'test-sticker.js',
  'test-recognition.js',
  'test-quality-system.js',
  'test-chain-consistency.js',
  'test-image-json.js',
  'test-quota-system.js',
  'test-doc-coverage.js',
  'test-first-request.js'
];

const files = ORDER.filter(f => fs.existsSync(path.join(dir, f)))
  .filter(f => !only || f.includes(only));

// 各套件收尾统计格式不统一，按优先级依次匹配（只读统计行，不参与判定）
const PATTERNS = [
  /通过\s*(\d+)\s*项[，,]\s*失败\s*(\d+)\s*项/,
  /(\d+)\s*通过\s*\/\s*(\d+)\s*失败/,
  /结果:\s*(\d+)\s*通过\s*\/\s*(\d+)\s*失败/,
  /(\d+)\s*项[\s\S]{0,80}?全部通过/
];
function parseStat(out) {
  for (const re of PATTERNS) {
    const m = out.match(re);
    if (m) return { pass: +(m[1] || 0), fail: +(m[2] || 0) };
  }
  return null;
}

let totalPass = 0, totalFail = 0;
const rows = [];

for (const f of files) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [path.join(dir, f)], {
    cwd: path.join(dir, '..'),
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024
  });
  const out = (r.stdout || '') + (r.stderr || '');
  const st = parseStat(out);
  const pass = st ? st.pass : 0;
  const fail = st ? st.fail : (r.status === 0 ? 0 : 1);
  totalPass += pass;
  totalFail += fail;
  const bad = r.status !== 0 || fail > 0;
  rows.push({ f, pass, fail, ms: Date.now() - t0, bad, tail: out.trim().split('\n').slice(-3).join(' | ') });
}

console.log('套件'.padEnd(30) + '通过'.padStart(7) + '失败'.padStart(7) + '耗时'.padStart(9));
console.log('-'.repeat(56));
for (const r of rows) {
  console.log(
    (r.bad ? '✗ ' : '✓ ') + r.f.replace(/\.js$/, '').padEnd(28) +
    String(r.pass).padStart(7) + String(r.fail).padStart(7) + (r.ms + 'ms').padStart(9)
  );
}
console.log('-'.repeat(56));
console.log(`合计：${rows.length} 套 / ${totalPass} 通过 / ${totalFail} 失败`);

const badRows = rows.filter(r => r.bad);
if (badRows.length) {
  console.log('\n失败详情：');
  for (const r of badRows) console.log(`  ${r.f} → ${r.tail}`);
}
console.log('\n注：golden check 未纳入本跑批（基线分叉待用户确认，不许自动 capture）。');
process.exit(badRows.length ? 1 : 0);
