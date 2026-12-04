#!/usr/bin/env node
/**
 * 重构安全网：把生成结果存成「标准答案」，拆分后逐字比对。
 *
 *   node _t/golden.js capture   # 拆之前跑，写 _t/golden.json
 *   node _t/golden.js check     # 每拆一段跑一次，逐字对比
 *
 * 覆盖范围：26 品类代表商品 + 用户点名的长尾商品 + 认不出的商品，
 * × 4 组参数（默认 / 音效+手动形态 / 音乐+free / 禁字幕人声），
 * × product 与 prompt 的全部导出生成函数。
 *
 * 所有输出都由显式 input.variant 决定，没有 Date / Math.random，
 * 所以两次运行的字符串必须逐字相同。
 */
const fs = require('fs');
const path = require('path');

// prompt.js 依赖 electron.clipboard，测试环境里给个空壳
const Module = require('module');
const _load = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return { clipboard: { readText: () => '', writeText: () => {} } };
  return _load.call(this, request, parent, isMain);
};

const P = require('../lib/product');
const PR = require('../lib/prompt');

const FILE = path.join(__dirname, 'golden.json');

const NAMES = [
  // 26 品类代表商品（每个品类至少 1 个）
  '保温杯', '马克杯', '真空保温壶',
  '破壁机', '空气炸锅', '厨房围裙', '压蒜器', '硅胶铲',
  '头戴式耳机', '真无线蓝牙耳机', '半入耳式耳机', '充电宝', '机械键盘',
  '运动鞋', '纯棉中筒袜', '防晒冰袖', '毛线帽', '手套', '双肩包', '连衣裙',
  '珍珠耳环', '耳钉', '口红', '防晒霜', '一次性口罩', '面膜', '吹风机',
  '螺蛳粉', '咖啡豆', '坚果礼盒',
  '拖把扫把收纳架', '床上防尘罩', '洗漱台收纳盒', '卫生间置物架', '收纳筐',
  '露营灯', '折叠铲', '望远镜',
  '婴儿背带', '腰凳', '儿童绘本',
  '万圣节面具', '圣诞精灵服饰', '节日礼盒',
  '蛛网发射器', '蜘蛛侠蛛网发射器玩具', '积木', '解压捏捏乐',
  '缝隙清洁刷', '洗涤剂', '牙刷收纳盒', '牙膏牙刷收纳盒',
  '丝巾', '红酒', '儿童帐篷', '车载挂饰',
  // 用户点名 / 长尾 / 认不出（必须走豆包当导演）
  '凉拖', '人字拖', '潜水减压表', '某神秘新物种', '超长名字的加厚保暖纯棉中筒袜子套装'
];

const PARAMS = [
  { tag: 'default', variant: 0, audio: '' },
  { tag: 'sfx-manual', variant: 1, audio: 'sfx', formatKey: 'tutorial' },
  { tag: 'bgm-free', variant: 2, audio: 'bgm', formatKey: 'free' },
  { tag: 'noword', variant: 0, audio: '', noText: true, noVoice: true }
];

// 递归排序 key，避免对象键顺序变化造成误报（但字符串仍逐字比较）
function stable(v) {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v).sort()) o[k] = stable(v[k]);
    return o;
  }
  if (typeof v === 'function') return '[Function]';
  if (v === undefined) return '[undefined]';
  return v;
}

function call(fn) {
  try {
    return { ok: true, value: stable(fn()) };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

function record() {
  const out = {};
  for (const name of NAMES) {
    for (const base of PARAMS) {
      const input = Object.assign({ name, sellingPoints: '轻便耐用，日常好打理', audience: '上班族', duration: 15, ratio: '9:16' }, base);
      const key = name + ' | ' + base.tag;
      out[key] = {
        analyze: call(() => P.analyze(input)),
        scoreCats: call(() => P.scoreCats(input)),
        coreName: call(() => P.coreName(name)),
        previewLook: call(() => PR.previewLook(input)),
        decideLook: call(() => PR.decideLook(input)),
        buildPlan: call(() => PR.buildPlan(input)),
        buildPrompt: call(() => PR.buildPrompt(input)),
        buildVideoBrief: call(() => PR.buildVideoBrief(input)),
        buildDoubaoBrief: call(() => PR.buildDoubaoBrief(input)),
        buildScript: call(() => PR.buildScript(input)),
        buildClips: call(() => PR.buildClips(input)),
        buildImagePrompt: call(() => PR.buildImagePrompt(input)),
        buildOtherRequest: call(() => PR.buildOtherRequest(input)),
        cleanDoubaoPrompt: call(() => PR.cleanDoubaoPrompt('【形态】测试\n【分镜】1. 近景，测试画面。'))
      };
    }
  }
  return out;
}

function firstDiff(a, b, trail) {
  if (typeof a !== typeof b) return `${trail}: 类型 ${typeof a} → ${typeof b}`;
  if (typeof a === 'string') {
    if (a === b) return null;
    let i = 0;
    while (i < Math.min(a.length, b.length) && a[i] === b[i]) i++;
    return `${trail}: 第 ${i} 字不同\n  旧: ${JSON.stringify(a.slice(Math.max(0, i - 30), i + 60))}\n  新: ${JSON.stringify(b.slice(Math.max(0, i - 30), i + 60))}`;
  }
  if (Array.isArray(a)) {
    if (a.length !== b.length) return `${trail}: 数组长度 ${a.length} → ${b.length}`;
    for (let i = 0; i < a.length; i++) {
      const d = firstDiff(a[i], b[i], `${trail}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (a && typeof a === 'object') {
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return `${trail}: 字段数 ${ka.length} → ${kb.length}（${ka.filter(k => !kb.includes(k))} / ${kb.filter(k => !ka.includes(k))}）`;
    for (const k of ka) {
      const d = firstDiff(a[k], b[k], `${trail}.${k}`);
      if (d) return d;
    }
    return null;
  }
  return a === b ? null : `${trail}: ${JSON.stringify(a)} → ${JSON.stringify(b)}`;
}

// 模块边界（2026-12-04 修）：本文件被 golden-classify.js / test-first-request.js require。
// 以前顶层无条件跑 check 并 process.exit(1)，导致调用方一 require 就跟着退出。
// 只有作为主程序执行时才跑 capture/check；被 require 时只导出工具函数。
const mode = require.main === module ? (process.argv[2] || 'check') : null;
if (mode) {
const now = record();
const keys = Object.keys(now);

if (mode === 'capture') {
  fs.writeFileSync(FILE, JSON.stringify(now));
  console.log(`已存标准答案：${keys.length} 组 × ${Object.keys(now[keys[0]]).length} 个函数 → ${FILE}`);
  console.log(`大小 ${(fs.statSync(FILE).size / 1024 / 1024).toFixed(2)} MB`);
} else if (mode === 'check') {
  if (!fs.existsSync(FILE)) { console.error('没有基线，先跑 node _t/golden.js capture'); process.exit(1); }
  const old = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const diffs = [];
  for (const k of keys) {
    if (!old[k]) { diffs.push(`${k}: 组合不存在于基线`); continue; }
    for (const fn of Object.keys(now[k])) {
      const d = firstDiff(old[k][fn], now[k][fn], `${k} → ${fn}`);
      if (d) diffs.push(d);
    }
  }
  for (const k of Object.keys(old)) if (!now[k]) diffs.push(`${k}: 基线组合丢失`);
  console.log(`逐字对比：${keys.length} 组 × ${Object.keys(now[keys[0]]).length} 个函数 = ${keys.length * Object.keys(now[keys[0]]).length} 项`);
  if (diffs.length) {
    console.error(`✗ ${diffs.length} 项不一致：`);
    diffs.slice(0, 12).forEach(d => console.error('  ' + d));
    process.exit(1);
  }
  console.log('✓ 全部与标准答案逐字一致');
} else {
  console.error('用法: node _t/golden.js capture | check');
  process.exit(1);
}
}

module.exports = { record, NAMES, PARAMS, firstDiff, FILE };
