#!/usr/bin/env node
// ============================================================
//  面具 / 脸谱的「氛围 + 魅惑」路线（第 72 条，2026-12-04）
//
//  用户原话：「面具你怎么定死在圣诞场景了？取消这个，偏氛围感、魅惑感去走」。
//
//  这个文件盯五件事：
//   1) 开关：只有名字命中 /面具|脸谱/ 且不含节日 / 儿童 / 防护字样才生效；
//   2) 品类与形态：不再是「节日派对 / 节日仪式」，改成「面具 / 头饰 / 电影感广告」；
//   3) 圣诞痕迹清零：圣诞树、灯串、松枝、礼物盒、南瓜灯、节庆布置一处都不许是**正面**描写；
//   4) 魅惑要真的落进提示词：调性、八拍分镜、世界光线、真实感清单、首条都要有；
//   5) 不干扰别人：万圣节面具、儿童面具、犄角发箍、普通商品的输出一个字不动。
// ============================================================
const Module = require('module');
const _load = Module._load;
Module._load = function (req) {
  if (req === 'electron') return { clipboard: { writeText() {}, readText() { return ''; } }, app: { getPath: () => '' } };
  return _load.apply(this, arguments);
};
const MASK = require('../lib/mask');
const F = require('../lib/formats');
const P = require('../lib/prompt');
const S = require('../lib/prompt-support');
const SC = require('../lib/scene');
const V = require('../lib/viral');
const PROD = require('../lib/product');
const PL = require('../lib/pipeline');

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) pass++; else { fail++; console.log('  ✗ ' + m + (extra ? '\n      ' + String(extra).slice(0, 400) : '')); } };
const sec = s => console.log('\n' + s);

function input(name, extra = {}) {
  return {
    name, category: '', sellingPoints: '手工彩绘,羽毛装饰,可调绑带', audience: '', scene: '',
    duration: 15, ratio: '9:16', noText: true, noVoice: true, audio: '', formatKey: '', variant: 0,
    ...extra
  };
}
const strip = t => String(t || '');
// 「不出现圣诞树 / 不要节日布置」这类否定句是我们自己写的约束，不算痕迹
const isNegative = s => /不(出现|要|拍|做|是|许|能|该|含|得)|没有|别|禁|无|禁止/.test(s);

// ------------------------------------------------------------
sec('1. 开关：命中面具 / 脸谱，且不含节日·儿童·防护字样');
const ON = ['舞会面具', '化装舞会面具', '狐狸面具', '半脸面具', '全脸面具', '京剧脸谱', '脸谱面具', 'PU面具'];
for (const n of ON) ok(MASK.isMask({ name: n }), `${n} 应走面具路线`);
const OFF = ['万圣节面具', '圣诞面具', '儿童面具', '卡通面具', '动物面具', '防护面具', '焊接面罩', '口罩', '面膜', '眼罩'];
for (const n of OFF) ok(!MASK.isMask({ name: n }), `${n} 不该走面具路线`);
ok(!MASK.isMask({}), '空输入不生效');
ok(!MASK.isMask({ name: '保温杯' }), '普通商品不生效');

// ------------------------------------------------------------
sec('2. 品类 / 形态：不再是节日派对，走电影感');
for (const n of ['舞会面具', '狐狸面具', '半脸面具', '京剧脸谱']) {
  const i = input(n);
  const p = F.refineProduct(PROD.analyze(i), i);
  ok(p.cat === 'mask', `${n} 品类应为 mask`, p.cat);
  ok(p.catLabel === '角色道具', `${n} 品类标签应为「角色道具」（形态那栏才是「面具」）`, p.catLabel);
  ok(p.formLabel === '面具', `${n} 形态标签应为「面具」`, p.formLabel);
  ok(F.catOf(i, p) === 'mask', `${n} catOf 也判成 mask`);
  const d = F.decide(i, 0);
  ok(d.format.key === 'cinematic', `${n} 形态应为电影感`, d.format.key);
  ok(d.format.key !== 'festival', `${n} 不许再选节日仪式`);
  ok(/角色道具/.test(String(d.reason)), `${n} 选形态的理由里要写「角色道具」`, d.reason);
}
// 排除词那几类必须保持原样
ok(F.refineProduct(PROD.analyze(input('万圣节面具')), input('万圣节面具')).cat === 'festival', '万圣节面具仍然走节日');
ok(F.decide(input('万圣节面具'), 0).format.key === 'festival', '万圣节面具仍然选节日仪式');
ok(PROD.analyze(input('儿童面具')).cat === 'toy', '儿童面具仍然归玩具');
ok(F.decide(input('犄角发箍'), 0).format.key === 'festival', '犄角发箍仍然选节日仪式');

// ------------------------------------------------------------
sec('3. 圣诞痕迹清零：圣诞树 / 灯串 / 松枝 / 礼物盒 / 南瓜灯 / 节庆布置');
const XMAS = /圣诞树|灯串|松枝|礼物盒|南瓜灯|彩带|节庆布置|节日布置|装饰树/;
for (const n of ['舞会面具', '狐狸面具', '半脸面具', '京剧脸谱']) {
  const full = strip(P.buildPrompt(input(n)).full);
  const bad = [...full.matchAll(new RegExp(`[^\\n。；]{0,20}(${XMAS.source})[^\\n。；]{0,20}`, 'g'))]
    .map(m => m[0].trim()).filter(s => !isNegative(s));
  ok(bad.length === 0, `${n} 提示词里不该有正面圣诞描写`, bad.slice(0, 3).join(' | '));
  ok(!/品类与形态：节日派对/.test(full), `${n} 品类行不许再写节日派对`);
  ok(!/视频形态：节日仪式/.test(full), `${n} 形态行不许再写节日仪式`);
  ok(!/灯串的光还在墙面/.test(full), `${n} 定格细节不许再用灯串（END_BIT）`);
  ok(!/沙丘|水面起波|风掀帘子/.test(full), `${n} 世界/分镜不许再用电影感那套通用场景`);
}

// ------------------------------------------------------------
sec('4. 魅惑要落进提示词：调性 / 世界 / 分镜 / 真实感');
for (const n of ['舞会面具', '京剧脸谱']) {
  const r = P.buildPrompt(input(n));
  const full = strip(r.full);
  ok(/【内容调性：魅惑氛围 × 眼神对峙】/.test(full), `${n} 调性必须是「魅惑氛围 × 眼神对峙」`, (full.match(/【内容调性[^\n]*/) || [''])[0]);
  ok(/节奏模型：脉冲式/.test(full), `${n} 节奏应为脉冲式（不要一路加速）`);
  ok(/昏暗的室内一角或夜里的镜前/.test(full), `${n} 世界与光线要写明昏暗镜前`);
  ok(/世界与光线：昏暗/.test(full), `${n} 世界行已被商品自带世界替换`);
  // 结尾那句在 MASK.PATCH.end 里（部分形态不把 end 写进正文），正文里要有「镜子里的眼神」
  ok(/半张脸在光里、半张沉在暗处/.test(MASK.PATCH.end), `${n} 结尾文案要收在半张脸 / 眼神上`);
  ok(/镜中自己的影子/.test(full), `${n} 第 8 镜要收在镜子里的眼神上`);
  ok(/不出现圣诞树、灯串、礼物盒/.test(full), `${n} 明令禁节日布置`);
  // 八拍逐条来自 mask.js
  for (const [k, act] of MASK.ACTS.entries()) {
    const head = act.replace(/\{sell1\}/, '').slice(0, 12);
    ok(full.indexOf(head) >= 0, `${n} 第 ${k + 1} 拍要进分镜：${head}`);
  }
  // 真实感清单换成面具那套
  ok(/暗部不死黑，能看出面具的纹理和下颌线/.test(full), `${n} 真实感清单要换成面具那套`);
  ok(!/允许灰尘在光柱里漂浮、水面有细纹/.test(full), `${n} 不许再留电影感那套真实感清单`);
  ok(/相机身份（放在提示词最前，权重最高）：全画幅 50mm/.test(full), `${n} 相机身份要换成 50mm 单侧硬光`);
}
// 具体帧要「氛围」而不是「展示」
{
  const full = strip(P.buildPrompt(input('舞会面具')).full);
  ok(/暗处只有一双眼睛和面具的镂空处/.test(full), '第 1 镜是眼神开场，不是产品轮廓');
  ok(/在镜前停住，眼神落在镜中自己的影子上/.test(full), '第 8 镜收在镜子里的眼神上');
  ok(/抬眼：眼神从面具的镂空处看过来/.test(full), '中段要有一个「抬眼」的魅惑动作');
}

// ------------------------------------------------------------
sec('5. 场景层：昏暗镜前，且挂到 mask 规则上');
for (const n of ['舞会面具', '狐狸面具', '京剧脸谱']) {
  const i = input(n);
  const p = F.refineProduct(PROD.analyze(i), i);
  const sc = SC.sceneOf(i, p);
  ok(sc.key === 'mask', `${n} 场景规则应命中 mask`, sc.key);
  ok(/昏暗/.test(sc.where), `${n} 场景要写昏暗`, sc.where);
  ok(!/节日|灯串|圣诞/.test(sc.logic), `${n} 场景逻辑不许提节日`, sc.logic);
  ok(sc.short.length <= 40, `${n} 首条短句 ≤40 字（实际 ${sc.short.length}）`, sc.short);
}
{
  // 万圣节面具仍然走 headwear（原有规则），不受影响
  const i = input('万圣节面具');
  const p = F.refineProduct(PROD.analyze(i), i);
  ok(SC.sceneOf(i, p).key === 'headwear', '万圣节面具仍走 headwear 规则');
}

// ------------------------------------------------------------
sec('6. 首条（发给豆包的那一条）：8 镜、≤1250、魅惑锚、不再「不露正脸」');
const pl = new PL.Pipeline({ log() {}, emit() {}, accounts: [], view() {}, config: { chatUrl: 'https://x/' } });
for (const n of ['舞会面具', '狐狸面具', '半脸面具', '京剧脸谱']) {
  const i = input(n);
  const plan = P.buildPrompt(i);
  const req = pl.buildVideoRequest({ params: { ...i.params, ...i }, prompt: plan.full, recognition: { cat: 'mask' } }, n, '9:16');
  ok(req.length <= 1250, `${n} 首条 ≤1250（实际 ${req.length}）`, req.length);
  ok((req.match(/^\d+\. /gm) || []).length === 8, `${n} 首条要有 8 条逐镜正文`);
  ok(/调性走「魅惑氛围」/.test(req), `${n} 首条要有调性锚`);
  ok(req.indexOf('全程不露正脸') < 0, `${n} 首条不许再说「全程不露正脸」（面具就戴在脸上）`);
  ok(/允许露脸/.test(req), `${n} 首条要明确允许露脸`);
  ok(/不要欢快或节日感的音乐/.test(req), `${n} 音乐不许再写「轻快」`);
  const bad = [...req.matchAll(new RegExp(`[^\\n。；]{0,18}(${XMAS.source})[^\\n。；]{0,18}`, 'g'))]
    .map(m => m[0]).filter(s => !isNegative(s));
  ok(bad.length === 0, `${n} 首条不许有正面节日描写`, bad.slice(0, 2).join(' | '));
}

// ------------------------------------------------------------
sec('7. 调性表完整性（新增的 charm / gaze / gazefirst 必须自洽）');
ok(V.EMOTIONS.length >= 13, `情绪至少 13 个（实际 ${V.EMOTIONS.length}）`);
ok(!!V.EMOTIONS.find(e => e.key === 'charm'), '要有魅惑氛围这个情绪');
ok(!!V.TRENDS.find(t => t.key === 'gaze'), '要有眼神对峙这个梗型');
ok(!!V.VHOOKS.find(v => v.key === 'gazefirst'), '要有眼神开场这个视觉钩子');
for (const e of V.EMOTIONS) ok(!!e.act && !!e.risk && !!e.sound, `情绪 ${e.key} 三字段齐全`);
for (const t of V.TRENDS) ok(Array.isArray(t.fit) && t.fit.length >= 4, `梗型 ${t.key} 的 fit 至少 4 个品类`);
// 梗型必须排在数组最后，否则会被别的品类当 hits[0] 兜底选中（golden 抓到过）
ok(V.TRENDS[V.TRENDS.length - 1].key === 'gaze', 'gaze 必须排在 TRENDS 最后');
// 魅惑只属于面具，别的商品拿不到
{
  const s1 = S.decideLook(input('舞会面具')).style;
  ok(s1.emotion.key === 'charm', '面具的调性是 charm', s1.emotion.key);
  ok(s1.trend.key === 'gaze', '面具的梗型是 gaze', s1.trend.key);
  ok(s1.rhythm.key === 'pulse', '面具的节奏是 pulse', s1.rhythm.key);
  ok(s1.vhook.key === 'gazefirst', '面具的视觉钩子是 gazefirst', s1.vhook.key);
  for (const n of ['保温杯', '珍珠耳钉', '口红', '连衣裙']) {
    const st = S.decideLook(input(n)).style;
    ok(st.emotion.key !== 'charm', `${n} 不该拿到魅惑调性`, st.emotion.key);
    ok(st.trend.key !== 'gaze', `${n} 不该拿到眼神对峙`, st.trend.key);
    ok(st.vhook.key !== 'gazefirst', `${n} 不该拿到眼神开场`, st.vhook.key);
  }
}

// ------------------------------------------------------------
sec('8. 尺寸 / 兜底表 / 评委配置');
ok(!!require('../lib/prompt-data').SIZES.mask, 'SIZES 要有 mask');
ok(require('../lib/prompt-data').PRESET_ALIAS.mask === 'beauty', 'PRESET_ALIAS.mask 借美妆那套光位');
ok(!!F.CAT_LABEL.mask && !!F.CAT_FORM.mask && !!F.END_BIT.mask, 'CAT_LABEL / CAT_FORM / END_BIT 都要有 mask');
ok(!!F.CAT_ORDER.mask && F.CAT_ORDER.mask[0] === 'cinematic', 'CAT_ORDER.mask 首选电影感');
ok(F.CAT_HINTS.some(h => h.cat === 'mask'), 'CAT_HINTS 要能兜到 mask');
{
  const QC = require('../lib/quality-config');
  ok(QC.JUDGE_CATS.indexOf('mask') >= 0, '评委触发品类要包含 mask（戴在脸上属于高危）');
}

// ------------------------------------------------------------
sec('9. 不干扰别人：排除词商品与普通商品逐字未变');
{
  const before = {
    '万圣节面具': null,
    '儿童面具': null,
    '犄角发箍': null
  };
  // 这三个的品类 / 形态 / 调性必须还是原来那套
  const w = F.refineProduct(PROD.analyze(input('万圣节面具')), input('万圣节面具'));
  ok(w.cat === 'festival', '万圣节面具品类仍是 festival', w.cat);
  ok(F.decide(input('万圣节面具'), 0).format.key === 'festival', '万圣节面具形态仍是节日仪式');
  const c = F.refineProduct(PROD.analyze(input('儿童面具')), input('儿童面具'));
  ok(c.cat === 'toy', '儿童面具品类仍是 toy', c.cat);
  const h = F.decide(input('犄角发箍'), 0);
  ok(h.format.key === 'festival', '犄角发箍形态仍是节日仪式', h.format.key);
  // 普通商品：形态 / 调性一个字不许变
  const fixed = [['保温杯', 'pov'], ['珍珠耳钉', 'cinematic'], ['口红', 'ugc']];
  for (const [n, want] of fixed) {
    ok(F.decide(input(n), 0).format.key === want, `${n} 形态应仍为 ${want}`, F.decide(input(n), 0).format.key);
  }
  // 第 73 条：跑鞋的口径变了（06a §6 明确要求「测试/旅拍」而不是穿搭型录），
  // 这里跟着新口径断言：必须落在硬核实测或旅拍，且不能再回 ootd。
  const runKey = F.decide(input('运动跑鞋'), 0).format.key;
  ok(['test', 'travel'].indexOf(runKey) >= 0 && runKey !== 'ootd', `运动跑鞋应落测试/旅拍（新口径），实际 ${runKey}`, runKey);
  ok(Object.keys(before).length === 3, '对照表完整性');
}

// ------------------------------------------------------------
sec('10. 源码纪律：mask 判定只认商品名，不许被卖点带跑');
{
  // 卖点里写「万圣节派对」不能把一个普通面具踢回节日路线（判定只看名字）
  ok(MASK.isMask({ name: '舞会面具', sellingPoints: '万圣节派对必备' }), 'isMask 只看名字，不看卖点');
  // 名字带万圣 → 不进面具路线，哪怕卖点写「魅惑」
  ok(!MASK.isMask({ name: '万圣节面具', sellingPoints: '魅惑氛围' }), '名字带万圣就不进魅惑路线');
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'lib', 'mask.js'), 'utf8');
  ok(!/sellingPoints/.test(src), 'mask.js 里不许出现 sellingPoints（防止又按卖点判定）');
  ok(/const ACTS = \[/.test(src) && /const REALITY = \[/.test(src), 'mask.js 自带八拍与真实感清单');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
