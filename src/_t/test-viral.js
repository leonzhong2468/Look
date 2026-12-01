#!/usr/bin/env node
// ============================================================
//  提示词/调性层回归（改 viral.js / product-forms.js / formats.js 必跑）
//
//  用法（在 resources/app 目录下）：
//    node _t/test-viral.js
//
//  判定标准（任一条不满足就 exit 1）：
//    1) 26 个品类都认得出来、都有专属形态，没有掉进「通用商品」；
//    2) 每个品类都能选出「不是默认治愈」的情绪（品类兜底表不能有盲区）；
//    3) 6 个新形态都在册，每个形态的 8 个节拍、世界、声音、禁忌都写全；
//    4) 每条提示词都带内容调性 / 视觉钩子 / 合规红线；
//    5) 正文里不出现绝对化用语（除合规红线那一条本身）；
//    6) 允许口播时钩子占位符必须被填满，不漏 {pain} 这种。
// ============================================================
const path = require('path');
const Module = require('module');

// prompt.js 顶层 require('electron') 只为拿 clipboard，这里给个空壳
const origLoad = Module._load;
Module._load = function (req) {
  if (req === 'electron') return { clipboard: { readText: () => '', writeText: () => {} } };
  return origLoad.apply(this, arguments);
};
const P = require('../lib/prompt');
const PRODUCT = require('../lib/product');
const FMT = require('../lib/formats');
const VIRAL = require('../lib/viral');
Module._load = origLoad;

let pass = 0, fail = 0;
const bad = [];
function ok(name, cond, extra) {
  if (cond) { pass++; return; }
  fail++; bad.push(name + (extra ? ' → ' + extra : ''));
}

// ---------- 1. 26 个品类全覆盖 ----------
const CATS = [
  'drinkware', 'kitchen', 'digital', 'apparel', 'beauty', 'food', 'home', 'appliance',
  'sports', 'pet', 'jewelry', 'eyewear', 'office', 'toy', 'car', 'health', 'garden',
  'tool', 'maternal', 'gift', 'festival', 'stress', 'cleaning', 'textile', 'liquor', 'book'
];
for (const c of CATS) {
  ok(`品类 ${c} 有中文标签`, !!FMT.CAT_LABEL[c], FMT.CAT_LABEL[c]);
  ok(`品类 ${c} 有兜底形态名`, !!FMT.CAT_FORM[c], FMT.CAT_FORM[c]);
  ok(`品类 ${c} 有收尾细节`, !!FMT.END_BIT[c], FMT.END_BIT[c]);
  ok(`品类 ${c} 有形态打分顺序`, Array.isArray(FMT.CAT_ORDER[c]) && FMT.CAT_ORDER[c].length > 0);
  // 每个品类都要至少有一个专属形态（cat 字段匹配），否则只能吃通用预设
  const forms = PRODUCT.FORMS.filter(f => f.cat === c);
  ok(`品类 ${c} 至少 1 个专属形态`, forms.length >= 1, forms.length + ' 个');
}

// ---------- 2. 每个品类都能选出非盲区情绪 ----------
const SAMPLE_BY_CAT = {
  drinkware: '大容量保温杯', kitchen: '不粘炒锅', digital: '蓝牙耳机', apparel: '真丝连衣裙',
  beauty: '雾面唇釉', food: '每日坚果', home: '折叠收纳箱', appliance: '空气炸锅',
  sports: '折叠露营椅', pet: '猫爬架', jewelry: '银质项链', eyewear: '偏光墨镜',
  office: '桌面收纳架', toy: '遥控越野车', car: '车载手机支架', health: '颈椎按摩仪',
  garden: '多肉花盆', tool: '电动螺丝刀', maternal: '婴儿睡袋', gift: '伴手礼盒',
  festival: '圣诞精灵服饰', stress: '解压键盘钥匙扣', cleaning: '厨房油污净',
  textile: '纯棉四件套', liquor: '干红葡萄酒', book: '儿童绘本'
};
const usedEmotion = {};
for (const c of CATS) {
  const name = SAMPLE_BY_CAT[c];
  const p = PRODUCT.analyze({ name });
  ok(`${name} 判为 ${c}`, p.cat === c, p.cat + '/' + p.catLabel);
  ok(`${name} 有专属形态（不是通用商品）`, p.formLabel && p.formLabel !== '通用商品', p.formLabel);
  const st = VIRAL.styleOf({ name }, p, { energy: 'fast', key: 'x' });
  ok(`${name} 有情绪与梗型`, !!(st.emotion && st.trend && st.vhook && st.rhythm));
  usedEmotion[st.emotion.key] = (usedEmotion[st.emotion.key] || 0) + 1;
  ok(`${name} 的卖点规则能命中或商品名可读`, String(p.name || '').length > 0);
}
// 情绪不能全挤在一个上（那就是「一套模板套所有」）
ok('26 个品类至少用到 5 种不同情绪', Object.keys(usedEmotion).length >= 5, JSON.stringify(usedEmotion));

// ---------- 3. 6 个新形态在册且写全 ----------
const NEW_FORMATS = ['abstract', 'meme', 'twist', 'festival', 'stack', 'myth'];
for (const k of NEW_FORMATS) {
  const f = FMT.FORMATS.find(x => x.key === k);
  ok(`新形态 ${k} 已注册`, !!f);
  if (!f) continue;
  ok(`${k} 有 8 个节拍`, Array.isArray(f.acts) && f.acts.length === 8, (f.acts || []).length + ' 条');
  ok(`${k} 有世界与声音`, !!f.world && !!f.sound);
  ok(`${k} 有真实感清单`, Array.isArray(f.reality) && f.reality.length >= 3);
  ok(`${k} 有禁忌`, !!f.ban);
  ok(`${k} 有适配品类`, Array.isArray(f.cats) && f.cats.length >= 4);
  ok(`${k} 节拍里用到了商品占位符`, (f.acts || []).join('').includes('{goods}'));
}

// ---------- 4. 提示词必须带调性 / 钩子 / 合规 ----------
const probe = P.buildPrompt({
  name: '解压键盘钥匙扣', category: '解压潮玩',
  sellingPoints: '按着解压、键帽回弹', duration: 15, ratio: '9:16', noText: true, noVoice: true
});
const txt = probe.full || '';
ok('提示词带【内容调性】', /【内容调性：.+ × .+】/.test(txt));
ok('提示词把视觉钩子写死在第 1 镜', /第 1 个镜头必须就是这个视觉钩子/.test(txt));
ok('提示词带合规红线', /合规红线/.test(txt));
ok('meta 里带调性信息', !!(probe.meta && probe.meta.style && probe.meta.style.emotionLabel), JSON.stringify(probe.meta && probe.meta.style));

// 绝对化用语只允许出现在合规红线那一条里
const absWords = /最好|第一品牌|最强|唯一|顶级|100%|永久|根治/g;
const hits = txt.match(absWords) || [];
const lawLine = txt.split('\n').find(l => l.includes('合规红线')) || '';
// 时间轴里的「91%-100%」不是绝对化用语，先把百分比区间剔掉再检查
const outside = txt.replace(lawLine, '').replace(/\d+%[-–~]100%/g, '').match(absWords) || [];
ok('合规红线以外不出现绝对化用语', outside.length === 0, (outside.join('/') || '') + `（总命中 ${hits.length}）`);

// ---------- 5. 口播钩子占位符必须填满 ----------
const voiceProbe = P.buildPrompt({
  name: '厨房油污净', category: '家清日化',
  sellingPoints: '喷一喷就化油', audience: '常做饭的上班族',
  duration: 15, ratio: '9:16', noText: true, noVoice: false, formatKey: 'myth'
});
const vTxt = voiceProbe.full || '';
ok('允许口播时给出开场钩子', /开场第一句可以直接用这个钩子/.test(vTxt));
const hookRow = vTxt.split('\n').find(l => l.includes('开场第一句可以直接用这个钩子')) || '';
ok('钩子里的占位符已填满', !/[{}]/.test(hookRow), hookRow.slice(0, 60));

// ---------- 6. 指定新形态能被采纳 ----------
for (const k of NEW_FORMATS) {
  const r = P.buildPrompt({ name: '圣诞精灵服饰', formatKey: k, duration: 15, ratio: '9:16' });
  ok(`指定形态 ${k} 生效`, (r.meta.format || {}).key === k, (r.meta.format || {}).key);
}

// ---------- 7. 合规条目本身要够用 ----------
ok('合规红线至少 8 条', VIRAL.complianceLines().length >= 8, VIRAL.complianceLines().length + ' 条');
ok('合规红线覆盖绝对化用语', VIRAL.complianceLines().some(s => s.includes('绝对化')));
ok('合规红线覆盖医疗断言', VIRAL.complianceLines().some(s => s.includes('医疗')));
ok('合规红线覆盖版权形象', VIRAL.complianceLines().some(s => s.includes('版权')));
ok('合规红线覆盖价格虚假', VIRAL.complianceLines().some(s => s.includes('价格')));

// ---------- 8. 梗型 / 钩子都写了禁忌 ----------
for (const t of VIRAL.TRENDS) ok(`梗型 ${t.key} 有禁忌`, !!t.ban && !!t.how && Array.isArray(t.fit) && t.fit.length >= 4);
for (const e of VIRAL.EMOTIONS) ok(`情绪 ${e.key} 有画面与风险`, !!e.act && !!e.risk && !!e.sound);

// ---------- 9. 自动构思：形态 + 调性一次决策（第 40 条） ----------
const auto1 = P.previewLook({ name: '解压键盘钥匙扣', sellingPoints: '按着解压、键帽回弹', audience: '学生党' });
ok('自动构思有形态与调性', !!(auto1.format.name && auto1.style.emotionLabel), JSON.stringify(auto1.format));
ok('自动构思给出 3 个候选', (auto1.candidates || []).length === 3, (auto1.candidates || []).length + ' 个');
ok('自动构思能解释为什么选它', (auto1.reason || '').length >= 8, auto1.reason);
ok('解压类自动匹配到抽象发疯', auto1.format.key === 'abstract', auto1.format.key);
ok('自动匹配带置信度', ['high', 'mid', 'low'].indexOf(auto1.confidence) >= 0, auto1.confidence);

const auto2 = P.previewLook({ name: '圣诞精灵服饰', sellingPoints: '节日氛围、配帽子和腰带' });
ok('节日服饰自动匹配到节日仪式', auto2.format.key === 'festival', auto2.format.key);

// 同一件商品，卖点/人群不同 → 拍法不同（以前卖点只值 5 分，压不过品类顺序）
const cupA = P.previewLook({ name: '316 不锈钢保温杯', sellingPoints: '24 小时保温、单手开盖', audience: '通勤白领' });
const cupB = P.previewLook({ name: '316 不锈钢保温杯', sellingPoints: '礼盒装、送客户有面子', audience: '商务送礼' });
ok('卖点/人群会改变自动匹配的形态', cupA.format.key !== cupB.format.key, cupA.format.key + ' vs ' + cupB.format.key);

// 重抽：自动模式轮换候选，不会八条片子一个样
const v0 = P.previewLook({ name: '解压键盘钥匙扣', sellingPoints: '按着解压' });
const v1 = P.previewLook({ name: '解压键盘钥匙扣', sellingPoints: '按着解压', variant: 1 });
ok('重抽会换一种形态', v0.format.key !== v1.format.key, v0.format.key + ' vs ' + v1.format.key);

// ---------- 10. 手动指定：形态锁死，调性自动适配 ----------
const man = P.previewLook({ name: '解压键盘钥匙扣', sellingPoints: '按着解压', formatKey: 'cinematic' });
ok('手动指定形态生效', man.format.key === 'cinematic', man.format.key);
ok('手动指定后调性跟着形态走（不再是发疯）', man.style.emotionLabel === '优越感', man.style.emotionLabel);
ok('手动模式标记正确', man.mode === 'manual' && man.auto === false, man.mode);

const man2 = P.previewLook({ name: '圣诞精灵服饰', formatKey: 'abstract' });
ok('节日服饰手动选抽象发疯 → 调性也随之发疯', man2.style.emotionLabel === '发疯解压', man2.style.emotionLabel);

const free = P.previewLook({ name: '解压键盘钥匙扣', formatKey: 'free' });
ok('自由构想模式可用', free.mode === 'free' && free.format.key === 'free', free.mode);
ok('自由构想保留商品本身的调性', free.style.emotionLabel === '发疯解压', free.style.emotionLabel);

// ---------- 11. 本地模板：meta 带自动/手动与理由 ----------
const bp = P.buildPrompt({ name: '解压键盘钥匙扣', sellingPoints: '按着解压、键帽回弹', duration: 15, ratio: '9:16' });
ok('提示词 meta 标记自动匹配', bp.meta.format.auto === true && bp.meta.format.mode === 'auto');
ok('提示词 meta 带匹配理由', (bp.meta.format.why || '').length >= 8, bp.meta.format.why);
ok('提示词 meta 带 3 个候选', (bp.meta.format.candidates || []).length === 3);
ok('提示词正文写明形态来源', /自动匹配理由：/.test(bp.full));
ok('形态与调性一致（meta 与正文同一套）', bp.full.includes(bp.meta.format.name) && bp.full.includes(bp.meta.style.emotionLabel));

const bpm = P.buildPrompt({ name: '解压键盘钥匙扣', formatKey: 'cinematic', duration: 15, ratio: '9:16' });
ok('手动指定写进提示词正文', /用户在界面上指定了这个形态/.test(bpm.full));
ok('手动指定 meta 不是自动', bpm.meta.format.auto === false && bpm.meta.format.mode === 'manual');

// 分镜脚本 / 分段素材必须和提示词同一个形态（以前三处各算一遍，会打架）
const bs = P.buildScript({ name: '解压键盘钥匙扣', sellingPoints: '按着解压', duration: 15, ratio: '9:16' });
ok('分镜脚本与提示词同一形态', bs.meta.format.key === bp.meta.format.key, bs.meta.format.key + ' vs ' + bp.meta.format.key);
ok('分镜脚本写明形态来源', /形态是怎么选的：自动匹配/.test(bs.text));
const bc = P.buildClips({ name: '解压键盘钥匙扣', sellingPoints: '按着解压', duration: 15, ratio: '9:16' });
ok('分段素材与提示词同一形态', bc[0].text.includes('形态：' + bp.meta.format.name), bc[0].text.slice(0, 40));

// ---------- 12. AI 代写：与本地共用形态 + 调性 ----------
const briefAuto = P.buildDoubaoBrief({ name: '解压键盘钥匙扣', sellingPoints: '按着解压、键帽回弹', duration: 15, ratio: '9:16' });
ok('AI 代写任务书带上引擎判定的形态', /【本次形态已由引擎判定】/.test(briefAuto), briefAuto.slice(0, 80));
ok('AI 代写任务书要求照这个形态写', /就按这个形态写/.test(briefAuto));
ok('AI 代写任务书带判定依据', /判定依据：/.test(briefAuto));
ok('AI 代写任务书把调性写死', /本片调性已定/.test(briefAuto) && /不要换成别的调性/.test(briefAuto));
ok('AI 代写任务书与本地同一个形态', briefAuto.includes(bp.meta.format.name));

const briefManual = P.buildDoubaoBrief({ name: '解压键盘钥匙扣', formatKey: 'myth', duration: 15, ratio: '9:16' });
ok('手动指定时 AI 任务书写明不许换', /【本次指定形态】/.test(briefManual) && /不要换别的形态/.test(briefManual));
ok('手动指定时首行要求形态名一字不差', /形态名必须一字不差/.test(briefManual));

console.log(`\n提示词/调性层回归：${pass + fail} 项`);
if (fail) {
  console.log(`  失败 ${fail} 项：`);
  for (const b of bad.slice(0, 30)) console.log('   ✗ ' + b);
  process.exit(1);
}
console.log('  全部通过（26 品类 / 6 新形态 / 调性 / 合规）');
