#!/usr/bin/env node
// ============================================================
//  贴纸内置特殊流程（第 70 条 2026-12-03；第 71 条改「括号标记 + 禁撕纸」）
//
//  用户约定（第 71 条）：**只有产品名里带「（贴纸）」时才启用这套流程**，
//  不带标记的商品行为一点都不许变。所以这个文件先盯住开关的唯一性，
//  再盯住三件事：识别对、措辞里没有纸、图片步骤不再白底化。
//
//  第 71 条真机反馈：允许「撕背纸」之后，模型画了一只手捏着一大张白纸糊在车门上，
//  纸边和车漆融在一起 —— 比白边更严重。所以「撕纸」现在是明令禁止项。
// ============================================================
const fs = require('fs');
const path = require('path');
const Module = require('module');
const _load = Module._load;
Module._load = function (req) {
  if (req === 'electron') return { clipboard: { writeText() {}, readText() { return ''; } }, app: { getPath: () => '' } };
  return _load.apply(this, arguments);
};
const STK = require('../lib/sticker');
const F = require('../lib/formats');
const P = require('../lib/prompt');
const RC = require('../lib/reality-check');
const EVID = require('../lib/evidence');
const PROD = require('../lib/product');

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) pass++; else { fail++; console.log('  ✗ ' + m + (extra ? '\n      ' + String(extra).slice(0, 400) : '')); } };
const sec = s => console.log('\n' + s);

function input(name, extra = {}) {
  return {
    name, category: '', sellingPoints: '', audience: '', scene: '',
    duration: 15, ratio: '9:16', noText: true, noVoice: true, audio: '', formatKey: '', variant: 0,
    ...extra
  };
}
const refined = (n, extra = {}) => {
  const i = input(n, extra);
  return { i, p: F.refineProduct(PROD.analyze(i), i) };
};

// ------------------------------------------------------------
sec('1. 开关：只有名字里带「（贴纸）」才启用');
const ON = ['汽车贴纸（贴纸）', '汽车后视镜贴（贴纸）', '汽车尾部贴纸（贴纸）', '手账贴纸（贴纸）', '纹身贴（贴纸）', '墙贴（贴纸）'];
for (const name of ON) {
  ok(STK.isSticker(input(name)) === true, `${name} 应启用贴纸流程`);
}
const OFF = ['汽车贴纸', '汽车尾部贴纸', '车尾贴', '后视镜装饰贴', '车身拉花', '墙贴', '手账贴纸', '纹身贴', '冰箱贴', '鼠标脚贴', '镜头膜', '车载挂饰', '贴纸'];
for (const name of OFF) {
  ok(STK.isSticker(input(name)) === false, `${name}（不带括号）不许启用贴纸流程`);
}
ok(STK.isSticker(input('保温杯（贴纸）')) === true, '标记是唯一开关：加了（贴纸）就走，不看品类');
ok(STK.marked('汽车贴纸（贴纸）') && STK.marked('汽车贴纸(贴纸)'), '全角 / 半角括号都认');
ok(!STK.marked('汽车贴纸（车贴）') && !STK.marked('汽车贴纸【贴纸】'), '括号里不是「贴纸」、或不是圆括号，都不算标记');

// ------------------------------------------------------------
sec('2. 名字清洗：标记不属于商品名，发给模型前要摘掉');
ok(STK.stripMark('老虎汽车贴纸（贴纸）') === '老虎汽车贴纸', '去掉全角标记', STK.stripMark('老虎汽车贴纸（贴纸）'));
ok(STK.stripMark('后视镜贴 (贴纸)') === '后视镜贴', '去掉半角标记', STK.stripMark('后视镜贴 (贴纸)'));
ok(STK.stripMark('老虎 汽车贴纸 （贴纸）') === '老虎 汽车贴纸', '多余空格收干净', STK.stripMark('老虎 汽车贴纸 （贴纸）'));
// 摘掉标记后仍必须认得出是贴纸（内部用 _stk 传）
{
  const clean = input(STK.stripMark('老虎汽车贴纸（贴纸）'), { _stk: true });
  ok(STK.isSticker(clean) === true, '名字摘掉标记后，靠 _stk 仍走贴纸流程');
  const rp = F.refineProduct(PROD.analyze(clean), clean);
  ok(/贴纸/.test(String(rp.formLabel || '')), '摘掉标记后形态仍是贴纸档', rp.formLabel);
  ok(/车身|车库|停车位/.test(String(rp.scene || '')), '摘掉标记后场景仍是车身档', rp.scene);
}

// ------------------------------------------------------------
sec('3. 品类与形态：带标记的归对，不带标记的原样（不干扰）');
{
  const { i, p } = refined('汽车贴纸（贴纸）');
  ok(F.catOf(i, p) === 'car', '汽车贴纸（贴纸）归汽车用品', F.catOf(i, p));
  ok(/贴纸/.test(String(p.formLabel || '')), '形态标签含「贴纸」', p.formLabel);
}
for (const [n, cat, form] of [['墙贴（贴纸）', 'home', /贴纸/], ['手账贴纸（贴纸）', 'office', /贴纸/], ['纹身贴（贴纸）', 'beauty', /纹身贴/]]) {
  const { i, p } = refined(n);
  ok(F.catOf(i, p) === cat, `${n} 品类应为 ${cat}`, F.catOf(i, p));
  ok(form.test(String(p.formLabel || '')), `${n} 形态标签不对`, p.formLabel);
}
// 不带标记：必须回到原来的档，不能被贴纸档劫持
{
  const { p } = refined('汽车贴纸');
  ok(!/贴纸（只有图案/.test(String(p.formLabel || '')), '汽车贴纸（不带括号）不该走贴纸档', p.formLabel);
  ok(!/车身是画面主体/.test(String(p.scene || '')), '汽车贴纸（不带括号）不该拿到贴纸场景', p.scene);
  const hand = refined('手账贴纸');
  ok(!/指腹压平/.test(String(hand.p.hand || '')), '手账贴纸（不带括号）动作不变', hand.p.hand);
}

// ------------------------------------------------------------
sec('4. 写盘提示词：白底 / 方形 / 整版 / 无纸 四类约束都在');
const carPlan = P.buildPrompt(input('老虎汽车贴纸（贴纸）', { sellingPoints: '防水防晒,不留胶,贴合曲面' }));
const cons = carPlan.full.slice(carPlan.full.indexOf('【约束条件】'));
ok(/白色 \/ 浅灰底/.test(cons), '约束要说明白底只是拍摄底纸');
ok(/方形白边/.test(cons) && /白底色块/.test(cons), '约束要禁止方形白边与白底色块');
ok(/不规则/.test(cons), '约束要说明边缘按轮廓不规则裁切');
ok(/整版/.test(cons), '约束要禁止整版连纸一起贴');
ok(/完全贴合/.test(cons) && /曲面/.test(cons), '约束要求贴合曲面、随曲面弯折');
ok(/零厚度/.test(cons), '约束要写零厚度（不能像硬纸片盖上去）');
ok(/全程不出现纸/.test(cons) && /不拍撕背纸/.test(cons), '第 71 条：必须明令不出现纸、不拍撕纸');
ok(!/允许出现撕背纸/.test(carPlan.full), '旧的「允许撕背纸」必须彻底删掉');
ok(!/商品与 @图片1 严格一致：形态、比例、颜色、Logo、材质、包装文字、配件数量都不变/.test(cons), '贴纸不能再沿用整件商品的一致性锁');
ok(/必须继承：图案本身/.test(carPlan.full), '参考素材的继承项要改成只锁图案');
ok(/白底与纸边不算商品|底纸、背景、拍摄角度都不属于商品/.test(carPlan.full), '要写明白底不属于商品');

// ------------------------------------------------------------
sec('5. 写盘提示词：动作链里没有撕纸，首末镜不是「拿起 / 放回」');
ok(!/撕下背纸/.test(carPlan.full), '提示词里不该再出现「撕下背纸」');
ok(/对准位置按上去/.test(carPlan.full) && /压平/.test(carPlan.full), '动作应是「对准按上去 + 压平」');
ok(!/手刚拿起/.test(carPlan.full), '第一镜不能是「手刚拿起商品」（拿起来就是一张纸）');
ok(!/放回原位/.test(carPlan.full), '末镜不能是「放回原位」（贴纸没有原位）');
ok(!/扔进水里|从高处落下|被重物压过/.test(carPlan.full), '贴纸不能走「扔水里 / 摔打 / 压实测」');
ok(/商品本身就是贴纸/.test(cons), '「无贴纸」要改成「无额外贴片装饰（商品本身就是贴纸）」');

// ------------------------------------------------------------
sec('6. 首条：≤1250 字、8 条镜头、带贴纸约束、无标记残留');
const { Pipeline } = require('../lib/pipeline');
const pl = new Pipeline({ log() {}, emit() {}, accounts: [], view() {}, config: { chatUrl: 'https://x/' } });
for (const [name, sell] of [['老虎汽车贴纸（贴纸）', '防水防晒,不留胶,贴合曲面'], ['汽车后视镜贴（贴纸）', '高清透光,不掉色'], ['汽车尾部贴纸（贴纸）', '防水防晒,不留胶,贴合曲面,加厚']]) {
  const i = input(name, { sellingPoints: sell });
  const pr = P.buildPrompt(i);
  const t = { params: { ...i.params, ...i }, prompt: pr.full, recognition: { cat: 'car' }, _stickerMatte: true };
  const req = pl.buildVideoRequest(t, name, '9:16');
  ok(req.length <= 1250, `${name} 首条应 ≤1250 字`, req.length);
  ok((req.match(/^\d+\. /gm) || []).length === 8, `${name} 首条要有 8 条镜头`, (req.match(/^\d+\. /gm) || []).length);
  ok(/不许带白边/.test(req) && /方形底纸/.test(req), `${name} 首条必须带白边约束`);
  ok(/只锁图案本身/.test(req), `${name} 首条要说明只锁图案`);
  ok(/不拍撕纸/.test(req) && /不出现离型纸/.test(req), `${name} 首条必须禁止撕纸 / 离型纸`);
  ok(!/（贴纸）|\(贴纸\)/.test(req), `${name} 首条不许残留「（贴纸）」标记`);
  ok(!/产品的外观、颜色、材质、比例和参考图严格一致/.test(req), `${name} 首条不能沿用整件商品一致性`);
  ok(/RL-013/.test(req), `${name} 自查段要带 RL-013`);
  ok(!/RL-001|RL-002|RL-003/.test(req), `${name} 自查段不该混入拖鞋/袜子/围裙`, req.match(/出画面前[^\n]*/));
}

// ------------------------------------------------------------
sec('7. 形态：不选穿搭 / 美食 / 萌宠 / 硬核实测，手动选也不许拆开撕膜');
for (const name of ['汽车贴纸（贴纸）', '墙贴（贴纸）', '手账贴纸（贴纸）', '纹身贴（贴纸）']) {
  const meta = P.buildPrompt(input(name, { sellingPoints: '防水防晒' }));
  const key = meta.meta.format.key;
  ok(['ootd', 'food', 'pet', 'test', 'teardown'].indexOf(key) < 0, `${name} 形态不该是 ${key}`, key);
}

// 第 71 条续：手动指定形态时，贴纸不等于普通商品 ——
// unbox 的 acts 里就写着「撕膜的声音」，照写＝撕纸穿模；teardown / asmr / stack / pet 同理。
ok(Array.isArray(F.STICKER_BAN_FORMATS) && F.STICKER_BAN_FORMATS.length >= 4, '禁用形态清单要存在');
for (const k of ['unbox', 'teardown', 'asmr', 'stack', 'pet']) {
  const d = F.decide({ name: '老虎汽车贴纸（贴纸）', formatKey: k }, {});
  ok(d.format.key !== k && d.auto === true, `贴纸手动选 ${k} 必须回落自动匹配`, d.format.key);
  ok(/对贴纸不成立/.test(String(d.reason)), `回落时要说明原因（不能静默改写）`, String(d.reason).slice(0, 40));
}
for (const k of ['cinematic', 'tutorial', 'beforeafter', 'pov']) {
  const d = F.decide({ name: '老虎汽车贴纸（贴纸）', formatKey: k }, {});
  ok(d.format.key === k && d.auto === false, `贴纸手动选合法的 ${k} 要保留用户选择`, d.format.key);
}
for (const n of ['蓝牙耳机', '保温杯', '面膜']) {
  const d = F.decide({ name: n, formatKey: 'unbox' }, {});
  ok(d.format.key === 'unbox' && d.auto === false, `普通商品（${n}）手动选 unbox 一个字都不许改`, d.format.key);
}

// ------------------------------------------------------------
sec('8. 卖点证据：贴纸换一套（不说「内侧贴的纸巾」）');
const ev = EVID.landFor('防水防晒', { sticker: true });
ok(/滚成水珠/.test(ev), '贴纸的防水证据应是水珠滚落', ev);
ok(!/内侧/.test(ev), '贴纸没有内侧，不能沿用「内侧贴的纸巾」', ev);
ok(/不留胶/.test(EVID.landFor('不留胶', { sticker: true })), '不留胶证据应单独给');
ok(/内侧贴的纸巾/.test(EVID.landFor('防水')), '非贴纸商品仍用原来的防水证据（不能被改坏）');

// ------------------------------------------------------------
sec('9. 质检 RL-013：白边 / 整版 / 撕纸拿纸 都判 fail，正确句放行');
const fails = [
  '镜头 2：把整张贴纸连底纸一起贴到车尾。',
  '镜头 3：一张方形贴纸按在车门上，四周是白色底。',
  '镜头 4：图案外圈留着一圈白边。',
  '镜头 5：手里捏着一大张白纸，糊在车门上。',      // 第 71 条真机穿模
  '镜头 2：撕下背纸贴到车尾。'                       // 第 71 条：撕纸动作本身也禁
];
for (const txt of fails) {
  const r = RC.audit(txt, { name: '汽车贴纸（贴纸）', cat: 'car' });
  const hit = r.results.find(x => x.id === 'RL-013');
  ok(hit && hit.state === 'fail', `应判穿帮：${txt}`, JSON.stringify(hit));
}
const passes = [
  '镜头 2：把图案对准车尾按上去，用指腹从中间向两边压平。',
  '镜头 3：图案边缘和车漆贴成一体，凑近看没有白边。',
  '镜头 4：手掌按着图案从一侧推到另一侧，边缘严丝合缝。',
  '画面里不出现离型纸、转移膜、底纸或白纸，不拍撕纸动作。'   // 我们自己的约束句，不能判自己穿帮
];
for (const txt of passes) {
  const r = RC.audit(txt, { name: '汽车贴纸（贴纸）', cat: 'car' });
  const hit = r.results.find(x => x.id === 'RL-013');
  ok(hit && hit.state === 'pass', `正确句不该判错：${txt}`, JSON.stringify(hit));
}
{
  const r = RC.audit('镜头 2：白底桌面上摆着鼠标脚贴。', { name: '鼠标脚贴', cat: 'digital' });
  ok(r.results.find(x => x.id === 'RL-013').state === 'unknown', '非贴纸商品 RL-013 应 unknown 放行');
  const r2 = RC.audit('镜头 2：白底桌面上摆着汽车贴纸。', { name: '汽车贴纸', cat: 'car' });
  ok(r2.results.find(x => x.id === 'RL-013').state === 'unknown', '不带括号的汽车贴纸也不进 RL-013');
}

// ------------------------------------------------------------
sec('10. 图片步骤：只有带标记的贴纸跳过白底图');
{
  const pl2 = new Pipeline({ log() {}, emit() {}, accounts: [], view() {}, config: { chatUrl: 'https://x/' } });
  const a = pl2.shouldProcessImage({ name: '汽车贴纸（贴纸）', doImage: true });
  ok(a.do === false && a.why === 'sticker', '带标记的贴纸即使勾了白底图也必须跳过（why=sticker）', JSON.stringify(a));
  const b = pl2.shouldProcessImage({ name: '保温杯', doImage: true });
  ok(b.do === true && b.why === '', '非贴纸默认正常处理', JSON.stringify(b));
  const c = pl2.shouldProcessImage({ name: '保温杯', doImage: false });
  ok(c.do === false && c.why === 'param', '用户勾掉时按用户意愿跳过', JSON.stringify(c));
  const d = pl2.shouldProcessImage({ name: '汽车贴纸', doImage: true });
  ok(d.do === true, '不带括号的汽车贴纸照常处理白底图（不干扰）', JSON.stringify(d));
  const e = pl2.shouldProcessImage({ name: '鼠标脚贴', doImage: true });
  ok(e.do === true, '鼠标脚贴不是贴纸，不该被强制跳过', JSON.stringify(e));
}
const pipeSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'pipeline.js'), 'utf8');
ok(/shouldProcessImage\(t\.params\)\.do/.test(pipeSrc), 'runTask 的白底图开关必须走 shouldProcessImage()');
ok(/STK\.isSticker\(\{ name: t\.params\.name, category: t\.params\.category \}\)/.test(pipeSrc), '流水线要按商品名判定贴纸');
ok(/贴纸不做白底图/.test(pipeSrc), '跳过白底图要有明确日志');

// ------------------------------------------------------------
sec('11. 单一口径：四个模块都问 lib/sticker.js，不各写一套正则');
for (const f of ['formats.js', 'prompt.js', 'pipeline.js', 'scene.js', 'reality-check.js']) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', f), 'utf8');
  ok(/require\('\.\/sticker'\)/.test(src), `${f} 必须 require('./sticker')`);
}
{
  const fmSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'formats.js'), 'utf8');
  const scSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'scene.js'), 'utf8');
  ok((fmSrc.match(/gate: 'sticker'/g) || []).length >= 6, 'REFINE 五档 + PRODUCT_TUNE 都要带 gate', (fmSrc.match(/gate: 'sticker'/g) || []).length);
  ok(/gate: 'sticker'/.test(scSrc), 'scene 的贴纸规则要带 gate');
  ok(/r\.gate === 'sticker' && !STK\.isSticker/.test(fmSrc), 'refineProduct / rankFormats 必须真的判 gate');
  ok(/r\.gate === 'sticker' && !STK\.isSticker/.test(scSrc), 'sceneOf 必须真的判 gate');
  ok(!/STK\.NOT_STICKER/.test(fmSrc) && !/STK\.NOT_STICKER/.test(scSrc), '旧排除表已从判定链撤掉（开关只有一个）');
}

// ------------------------------------------------------------
sec('12. 回归：普通商品行为不变');
{
  const cup = P.buildPrompt(input('保温杯', { sellingPoints: '24 小时保温' }));
  ok(/商品与 @图片1 严格一致/.test(cup.full), '非贴纸仍用整件商品一致性锁');
  ok(!/不许带白边/.test(cup.full), '非贴纸不该出现贴纸约束');
  ok(!/RL-013/.test(cup.full), '非贴纸自查段不该出现 RL-013');
  ok(!/全程不出现纸/.test(cup.full), '非贴纸不该出现贴纸的无纸约束');
}
{
  // 不带括号的汽车贴纸：提示词、首条都与「普通汽车用品」一致，不带任何贴纸专属约束
  const p2 = P.buildPrompt(input('汽车贴纸', { sellingPoints: '防水防晒' }));
  ok(!/不许带白边/.test(p2.full) && !/全程不出现纸/.test(p2.full), '不带括号的汽车贴纸不该有贴纸约束');
  ok(!/只锁图案本身/.test(p2.full), '不带括号的汽车贴纸仍锁整件商品');
  const t2 = { params: { name: '汽车贴纸', duration: 15, ratio: '9:16', sellingPoints: '防水防晒', noVoice: true, noText: true }, prompt: p2.full, recognition: { cat: 'car' } };
  const r2 = pl.buildVideoRequest(t2, '汽车贴纸', '9:16');
  ok(!/不拍撕纸|不出现离型纸|零厚度/.test(r2), '不带括号的首条不该出现贴纸约束');
}

// ------------------------------------------------------------
sec('13. 参考图去背（白边仍在时，必须在喂给模型之前把白底去掉）');
{
  const M = require('../lib/sticker-matte');
  ok(M.isWhite(255, 255, 255) && M.isWhite(250, 248, 246), '纯白与暖白都算背景');
  ok(!M.isWhite(200, 200, 200) && !M.isWhite(250, 120, 60), '灰色与彩色不算背景（图案不能被杀）');

  const W = 20, H = 20;
  const make = () => {
    const a = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) { const o = i * 4; a[o] = a[o + 1] = a[o + 2] = 255; a[o + 3] = 255; }
    return a;
  };
  const set = (a, x, y, r, g, b) => { const o = (y * W + x) * 4; a[o] = r; a[o + 1] = g; a[o + 2] = b; a[o + 3] = 255; };
  const at = (a, w, x, y) => { const o = (y * w + x) * 4; return [a[o], a[o + 1], a[o + 2]]; };

  // ① 白底 + 中间一块红 + 底部一条灰色「尺寸标注线」
  const img = make();
  for (let y = 8; y < 12; y++) for (let x = 8; x < 12; x++) set(img, x, y, 200, 30, 20);
  for (let x = 0; x < W; x++) set(img, x, 18, 120, 120, 120);
  const r1 = M.cutout(img, W, H);
  ok(r1.cropped && r1.box && r1.box.x0 === 8 && r1.box.x1 === 11, '裁到最大前景块的包围盒', JSON.stringify(r1.box));
  // 第 71 条续：留边不再固定 2px，按图案尺寸给（这里 4×4 → pad=4，输出 12×12），
  // 太贴边模型会把图案边缘当成「被切断」，但也不能大到把底下的标注线包进来。
  ok(r1.w === 12 && r1.h === 12, '留边按图案尺寸给（4px），标注线仍在裁剪外', `${r1.w}x${r1.h}`);
  ok(r1.removed > 0.2, '白底被清掉', String(Math.round(r1.removed * 100)));
  let hasRed = false, alphaZero = 0;
  for (let y = 0; y < r1.h; y++) for (let x = 0; x < r1.w; x++) {
    const px = at(r1.rgba, r1.w, x, y);
    if (px[0] > 150 && px[1] < 80) hasRed = true;
    if (r1.rgba[(y * r1.w + x) * 4 + 3] === 0) alphaZero++;
  }
  ok(hasRed, '图案本体保留');
  // 第 71 条：**不能再合成黑底**。12:04 成片里模型把黑底当成图案自带的黑色块贴上去了。
  ok(alphaZero > 0, '背景 alpha=0（真透明，不合成黑底 / 白底）', String(alphaZero));
  ok(!/BG_HEX/.test(fs.readFileSync(path.join(__dirname, '..', 'lib', 'sticker-matte.js'), 'utf8')), '黑底常量必须彻底删掉');

  // ⑥ 虚线裁切框：1-2px 的断续灰线，flood 删不掉，必须按形状当细线删
  const img4 = make();
  for (let y = 8; y < 12; y++) for (let x = 8; x < 12; x++) set(img4, x, y, 200, 30, 20);
  for (let x = 7; x < 13; x += 2) { set(img4, x, 6, 170, 170, 170); set(img4, x, 13, 170, 170, 170); }
  const r4 = M.cutout(img4, W, H);
  let gray = 0;
  for (let y = 0; y < r4.h; y++) for (let x = 0; x < r4.w; x++) {
    const px = at(r4.rgba, r4.w, x, y);
    if (r4.rgba[(y * r4.w + x) * 4 + 3] > 0
      && Math.abs(px[0] - 170) < 14 && Math.abs(px[1] - 170) < 14 && Math.abs(px[2] - 170) < 14) gray++;
  }
  ok(gray === 0, '虚线细线被删干净（不留在图案外围）', String(gray));
  ok(r4.thinned > 0, '细线统计要能报出来（日志用）', String(r4.thinned));

  // ② 图案内部的白色（虎纹白毛/高光）不许被吃掉
  const img2 = make();
  for (let y = 7; y <= 11; y++) for (let x = 7; x <= 11; x++) {
    if (y === 7 || y === 11 || x === 7 || x === 11) set(img2, x, y, 210, 60, 20);
  }
  const r2 = M.cutout(img2, W, H);
  let innerWhite = 0;
  for (let y = 0; y < r2.h; y++) for (let x = 0; x < r2.w; x++) {
    const px = at(r2.rgba, r2.w, x, y);
    if (px[0] === 255 && px[1] === 255 && px[2] === 255) innerWhite++;
  }
  ok(innerWhite >= 9, '图案内部的白色高光保留（只去连到边缘的白）', String(innerWhite));

  // ③ 挨着背景的浅灰「白雾」要收掉，不能留一圈白边
  const img3 = make();
  for (let y = 8; y < 12; y++) for (let x = 8; x < 12; x++) set(img3, x, y, 200, 30, 20);
  for (let x = 7; x < 13; x++) { set(img3, x, 7, 243, 243, 243); set(img3, x, 12, 243, 243, 243); }
  const r3 = M.cutout(img3, W, H);
  let paleEdge = 0;
  for (let y = 0; y < r3.h; y++) for (let x = 0; x < r3.w; x++) {
    const px = at(r3.rgba, r3.w, x, y);
    // 只看「还不透明」的像素：透明区域的 RGB 是原图残留，不参与判断
    if (r3.rgba[(y * r3.w + x) * 4 + 3] > 0 && px[0] > 200 && px[1] > 200 && px[2] > 200) paleEdge++;
  }
  ok(paleEdge === 0, '浅灰白雾被收干净（输出里不再有不透明的近白像素）', String(paleEdge));

  // ④ BGRA/RGBA 互转（Electron 位图是 BGRA）
  const rt = M.bgraToRgba(Buffer.from([10, 20, 30, 255]), 1);
  ok(rt[0] === 30 && rt[1] === 20 && rt[2] === 10, 'BGRA→RGBA 通道顺序正确');
  const back = M.rgbaToBgra(rt, 1, 1);
  ok(back[0] === 10 && back[1] === 20 && back[2] === 30, 'RGBA→BGRA 可逆');

  // ⑦ 合格判据：去背「没生效」或「把图案吃光」必须报失败，交给调用方退回原图。
  //    这两种图硬传上去比原图更糟（一张等于原图、一张几乎是空白）。
  ok(M.verdict(r1).ok, '正常白底图案判成功', M.verdict(r1).err);
  // 灰底：isWhite 不成立 → flood 进不去 → removed≈0
  const grayAll = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const o = i * 4;
    grayAll[o] = grayAll[o + 1] = grayAll[o + 2] = 190;
    grayAll[o + 3] = 255;
  }
  const rg = M.cutout(grayAll, W, H);
  ok(M.verdict(rg).ok === false && /不是白底/.test(M.verdict(rg).err), '灰底图必须判「不是白底」并退回原图', M.verdict(rg).err);
  // 纯白图案：整张都被当背景吃掉 → 前景比例≈0
  const allWhite = make();
  const rw = M.cutout(allWhite, W, H);
  ok(M.verdict(rw).ok === false, '图案本身是白色时必须判失败（否则传上去是空白图）', M.verdict(rw).err);
  ok(!M.verdict({ cropped: false, removed: 0.9, fgRatio: 0.5 }).ok, '没裁过的图不算去背成功');
  ok(M.VER !== 'v2', '改过判据必须升 VER，否则旧的坏产物会被缓存命中', M.VER);
  ok(/verdict\(cut\)/.test(fs.readFileSync(path.join(__dirname, '..', 'lib', 'sticker-matte.js'), 'utf8')), 'matteFile 必须真的走 verdict 判据');

  // ⑤ 只有贴纸任务才去背，普通商品不许被动
  ok(/matteStickerRefs\(t, refsRaw, dir\)/.test(pipeSrc), '流水线在生成视频前对参考图去背');
  ok(/STK\.isSticker\(\{ name: t\.params\.name, category: t\.params\.category \}\)\s*\n?\s*\? this\.matteStickerRefs/.test(pipeSrc),
    '只有贴纸才去背（普通商品走原图）');
  ok(/贴纸去背没成功/.test(pipeSrc), '去背失败必须留下日志（不能静默退回原图）');
  // 混着传（一张透明 + 一张白底）时若仍声明「参考图图案外是透明背景」＝ 说谎，
  // 模型会把白底那张连纸一起贴。必须每一张都成功才置 true。
  ok(/okN === refs\.length/.test(pipeSrc), '只有每一张参考图都去背成功，才声明「透明背景」');
  ok(/图案只有 \$\{r\.w\}×\$\{r\.h\}/.test(pipeSrc), '去背后图案过小要提示换图（否则参考图太糊）');
  ok(/STK\.zeroThicknessLine\(/.test(pipeSrc), '首条约束区必须走 zeroThicknessLine()（这段不会被 capRequest 砍）');
}

// ------------------------------------------------------------
sec('14. 第 71 条：内置特殊类不干扰别的商品');
{
  // 名字里带「贴」但没标记的，全部走原流程：它们的提示词里不该出现贴纸专属措辞
  for (const n of ['冰箱贴', '鼠标脚贴', '镜头膜', '车载挂饰', '墙贴', '纹身贴']) {
    const pr = P.buildPrompt(input(n, { sellingPoints: '防水' }));
    ok(!/不许带白边|全程不出现纸|只锁图案本身/.test(pr.full), `${n} 不该出现贴纸专属约束`);
  }
  // CAT_HINTS / PURPOSE_HINTS 的改动只影响文案，不影响开关
  ok(!STK.isSticker(input('汽车贴纸', { category: 'car', sellingPoints: '防水' })), '品类与卖点都不能打开开关');
}

console.log(`\n${fail === 0 ? '✅' : '❌'} test-sticker: ${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
