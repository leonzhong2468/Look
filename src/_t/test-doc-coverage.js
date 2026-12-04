#!/usr/bin/env node
// ============================================================
//  文档逐条覆盖体检（第 73 条，2026-12-04）
//  ------------------------------------------------------------
//  01–09 七份文档里「必须落实」的条目，逐条在这里断言一次：
//    · 04  §1 场合层 / §4 数据表 / §5 情绪 / §10 八组断言
//    · 06a 穿戴美妆（5 场合 + 鞋类 5 场合 + 10 条断言）
//    · 06b 家居生活（tool/garden 场合 + 故意锁不许动 + 情绪兜底）
//    · 06c 数码玩具其余（CAT_ORDER 改序 + 9 条 tune + 10 条断言）
//    · 08 识别分级 / 五槽变体（形态候选化、宠物搭配）
//
//  这里只验「表与行为」，不重复 test-occasion / test-recognition 已有的深链断言。
// ============================================================
const Module = require('module');
const _load = Module._load;
Module._load = function (req) {
  if (req === 'electron') return { clipboard: { writeText() {}, readText() { return ''; } }, app: { getPath: () => '' } };
  return _load.apply(this, arguments);
};

const F = require('../lib/formats');
const V = require('../lib/viral');
const O = require('../lib/occasion');
const PROD = require('../lib/product');
const PET = require('../lib/pet-pairing');
const PS = require('../lib/prompt-support');
const FORMS = require('../lib/forms').concat(require('../lib/product-forms'));

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) pass++; else { fail++; console.log('  ✗ ' + m + (extra !== undefined ? '\n      ' + String(extra).slice(0, 260) : '')); } };
const sec = s => console.log('\n' + s);

const CATS26 = ['apparel', 'beauty', 'maternal', 'textile', 'home', 'kitchen', 'cleaning', 'drinkware',
  'food', 'tool', 'garden', 'digital', 'toy', 'pet', 'liquor', 'book', 'gift', 'stress',
  'appliance', 'sports', 'jewelry', 'eyewear', 'health', 'office', 'car', 'festival'];

const input = (name, extra = {}) => ({ name, category: '', sellingPoints: '', audience: '', scene: '',
  duration: 15, ratio: '9:16', noText: true, noVoice: true, audio: '', formatKey: '', variant: 0, ...extra });
const formOf = k => FORMS.find(f => f.key === k);
const topN = (name, n = 3, extra = {}) => F.rankFormatsDetailed(input(name, extra)).slice(0, n).map(x => x.f.key);

// ------------------------------------------------------------
sec('1. 表覆盖：26 品类一张不许少（04 §5.4 / 06c 第 8 条）');
{
  for (const c of CATS26) {
    ok(!!V.EMOTION_BY_CAT[c], `EMOTION_BY_CAT 覆盖 ${c}`, V.EMOTION_BY_CAT[c]);
    ok(!!F.TROUBLE_BY_CAT[c], `TROUBLE_BY_CAT 覆盖 ${c}`, F.TROUBLE_BY_CAT[c]);
    ok(!!F.CAT_ORDER[c] && F.CAT_ORDER[c].length >= 4, `CAT_ORDER 覆盖 ${c}`, JSON.stringify(F.CAT_ORDER[c]));
    ok(!!F.CAT_LABEL[c], `CAT_LABEL 覆盖 ${c}`, F.CAT_LABEL[c]);
  }
  ok(!!V.EMOTION_BY_CAT.garden, 'garden 情绪显式补齐（04 §5 / 06b 反复点名）', V.EMOTION_BY_CAT.garden);
  // 06c 第 8 条：key 集合必须正好是这 26 个品类（第 72 条另加 mask 一类，属独立类，放行）
  {
    const extra = Object.keys(V.EMOTION_BY_CAT).filter(k => CATS26.indexOf(k) < 0 && k !== 'mask');
    ok(extra.length === 0, 'EMOTION_BY_CAT 没有野生 key', extra.join(','));
  }
  ok(V.EMOTION_BY_CAT.food === 'joy', 'food 兜底改 joy（06b §food）', V.EMOTION_BY_CAT.food);
  ok(V.EMOTION_BY_CAT.tool === 'focus', 'tool 兜底改 focus（06b §tool）', V.EMOTION_BY_CAT.tool);
  ok(V.EMOTION_BY_CAT.liquor === 'heal', 'liquor 兜底改 heal（06c §liquor）', V.EMOTION_BY_CAT.liquor);
  ok(V.EMOTION_BY_CAT.book === 'heal', 'book 兜底改 heal（06c §book）', V.EMOTION_BY_CAT.book);
  ok(V.EMOTION_BY_CAT.appliance === 'focus', 'appliance 兜底改 focus（06c §appliance）', V.EMOTION_BY_CAT.appliance);
}

// ------------------------------------------------------------
sec('2. 形态缺口：文档点名的 10 条必须存在（04 §1 / 06a §3 / 06c §五）');
{
  const need = {
    'swimwear': 'apparel', 'beauty-perfume': 'beauty', 'beauty-sheet-mask': 'beauty',
    'liquor-baijiu': 'liquor', 'garden-desk': 'garden',
    'diaper': 'maternal', 'breast-pump': 'maternal', 'maternity-wear': 'maternal',
    'toy-plush': 'toy', 'textile-soft': 'textile'
  };
  for (const [k, cat] of Object.entries(need)) {
    const f = formOf(k);
    ok(!!f, `形态 ${k} 存在`, '');
    if (f) {
      ok(f.cat === cat, `形态 ${k} 品类是 ${cat}`, f.cat);
      ok(!!f.match && !!f.scene && !!f.use, `形态 ${k} 有 match / scene / use`, '');
    }
  }
  const maskBall = formOf('mask-ball');
  ok(!maskBall, '面具不新增 mask-ball（第 73 条按预案由 occasion 覆盖，避免与 mask.js 抢）', '');
}

// ------------------------------------------------------------
sec('3. 场合层：文档点名的场合 key 全在（04 §1.2 / 06a §2 / 06b §2 / 06c）');
{
  const need = [
    'ball', 'halloween', 'christmas', 'birthday', 'kids', 'stage', 'wedding',
    'apparel:commute', 'apparel:date', 'apparel:evening', 'apparel:sport', 'apparel:homewear',
    'apparel:sport-shoe', 'apparel:commute-shoe', 'apparel:date-shoe', 'apparel:home-shoe', 'apparel:out-slipper',
    'beauty:vanity', 'beauty:date-makeup', 'beauty:stage-makeup',
    'maternal:night-care', 'textile:bedroom', 'textile:living',
    'home:nook', 'home:tidy', 'kitchen:banquet', 'kitchen:quickmeal',
    'drinkware:office', 'drinkware:home-cup', 'drinkware:outdoor',
    'food:snack', 'food:table', 'food:outdoor-food', 'food:gift-food',
    'tool:homefix', 'tool:workshop',
    'garden:balcony', 'garden:desk-plant', 'garden:yard',
    'digital:commute', 'digital:desk', 'digital:sport', 'digital:home-audio',
    'toy:kids-play', 'toy:collector', 'toy:family',
    'pet:home', 'pet:out', 'pet:care',
    'liquor:banquet', 'liquor:friends', 'liquor:solo', 'liquor:gift-liquor',
    'book:read', 'book:kids-read', 'book:study',
    'gift-festival', 'gift-daily', 'gift-business',
    'sports:home-fit', 'sports:outdoor',
    'jewelry:daily-shine', 'jewelry:occasion-shine',
    'eyewear:shade', 'eyewear:clear'
  ];
  const miss = need.filter(k => !O.DEFS[k]);
  ok(miss.length === 0, '场合定义无缺口', miss.join(', '));
  // 每个场合至少 2 个场景候选（04 §2.3「场景候选 ≥2，按 variant 轮换」）
  const thin = need.filter(k => O.DEFS[k] && (O.DEFS[k].scenes || []).length < 2);
  ok(thin.length === 0, '每个场合的场景候选 ≥2', thin.join(', '));
}

// ------------------------------------------------------------
sec('4. CAT_ORDER 改序（06b / 06c 逐条）');
{
  ok(F.CAT_ORDER.digital.indexOf('street') < 0, 'digital 序里没有 street（06c）', F.CAT_ORDER.digital.join('>'));
  ok(F.CAT_ORDER.toy.indexOf('pet') < 0, 'toy 序里没有 pet（06c）', F.CAT_ORDER.toy.join('>'));
  ok(F.CAT_ORDER.office.indexOf('street') < 0, 'office 序里没有 street（06c）', F.CAT_ORDER.office.join('>'));
  ok(F.CAT_ORDER.liquor[0] === 'food', 'liquor 首位是 food（06c，cinematic 一刀切撤下）', F.CAT_ORDER.liquor.join('>'));
  ok(F.CAT_ORDER.book[0] === 'ugc', 'book 首位是 ugc（06c，tutorial 不再一刀切）', F.CAT_ORDER.book.join('>'));
  ok(F.CAT_ORDER.gift[0] !== 'festival', 'gift 首位不是 festival（04 §4）', F.CAT_ORDER.gift.join('>'));
  ok(F.CAT_ORDER.car.indexOf('street') >= 0, 'car 保留 street（06c 明确：车品的 street 是上路实拍）', F.CAT_ORDER.car.join('>'));
  ok(F.CAT_ORDER.appliance[0] === 'pov', 'appliance 序不动（06c §appliance 可保留）', F.CAT_ORDER.appliance.join('>'));
  ok(F.CAT_ORDER.stress[0] === 'abstract', 'stress 序不动（06c §stress 可保留）', F.CAT_ORDER.stress.join('>'));
}

// ------------------------------------------------------------
sec('5. 06b「故意锁不许动」：三处专属场景不许被候选化放宽');
{
  const apron = formOf('apron');
  ok(typeof apron.scene === 'string' && /灶台前/.test(apron.scene), 'apron 仍是厨房灶台前专属句（实测钉死）', JSON.stringify(apron.scene).slice(0, 60));
  const rack = formOf('home-toothbrush-rack');
  ok(typeof rack.scene === 'string' && /洗手台|镜前/.test(rack.scene), '牙刷收纳仍是洗手台专属句（实测钉死）', JSON.stringify(rack.scene).slice(0, 60));
  const knife = formOf('knife');
  ok(typeof knife.scene === 'string' && /砧板/.test(knife.scene), '刀具仍是砧板场景（06b 明确可保留）', knife.scene);
  const bedding = formOf('home-bedding');
  ok(typeof bedding.scene === 'string', 'home-bedding 保持单场景（06b 可保留）', '');
  const petFood = formOf('pet-food');
  ok(typeof petFood.scene === 'string' && /食盆/.test(petFood.scene), '宠物食品场景不动（06b 可保留）', petFood.scene);
  const cupOpen = formOf('cup-open');
  ok(!!cupOpen.scene, 'cup-open 保留（06b 基本可用）', '');
}

// ------------------------------------------------------------
sec('6. 06b/06c 单场景锁死点：该候选化的都候选化了');
{
  const arrNeed = ['home-lamp', 'home-pillow', 'storage-basket', 'home-rug', 'home-vase', 'home-clean',
    'home-curtain', 'home-furniture', 'kitchen-appliance', 'pan', 'kitchen-gadget',
    'cleaning-brush', 'cleaning-laundry', 'cleaning-mite', 'food-jar', 'food-drink',
    'outdoor-light', 'cup-straw', 'cloth-top', 'shoe', 'bag', 'socks', 'gloves', 'hat',
    'beauty-pump', 'beauty-lip', 'beauty-maskwear', 'beauty-perfume',
    'earphone-tws', 'phone', 'powerbank', 'cable', 'digital-laptop',
    'jewelry-necklace', 'textile-bedding', 'eyewear', 'baby-bottle', 'garden-pot'];
  const bad = arrNeed.filter(k => { const f = formOf(k); return !f || !Array.isArray(f.scene) || f.scene.length < 2; });
  ok(bad.length === 0, '文档点名的单场景锁死点都有 ≥2 候选', bad.join(', '));
  const n = FORMS.filter(f => Array.isArray(f.scene) && f.scene.length >= 2).length;
  ok(n >= 35, '候选化形态总数 ≥35', n);
  const dg = formOf('cleaning-degreaser');
  ok(!!dg.sceneByName && dg.sceneByName.length >= 4, '油污净按子类分场景（洁厕/除霉/玻璃/管道）', dg.sceneByName && dg.sceneByName.length);
  const soft = formOf('textile-soft');
  ok(!!soft.sceneByName && soft.sceneByName.length >= 4, '毛巾/桌布/靠垫套按子类分场景', soft.sceneByName && soft.sceneByName.length);
}

// ------------------------------------------------------------
sec('7. 06c 十条断言（本文件兜住 test-occasion 没覆盖的几条）');
{
  // 第 2 条：积木（儿童向）→ family/kids-play 口径，不得成人独自出镜
  {
    const i = input('儿童积木', { sellingPoints: '益智 3岁+' });
    const p = F.refineProduct(PROD.analyze(i), i);
    const o = O.resolve(i, p);
    ok(['kids-play', 'family'].indexOf(o.key) >= 0, '积木 → 儿童自玩/亲子共玩', o.key);
    const person = (o.person && (o.person.gender || '')) + (o.person && (o.person.age || ''));
    ok(/儿童|孩子|亲子|岁/.test(person), '积木人物是儿童或亲子口径', person);
  }
  // 第 3 条：手办/盲盒 → 首选不得为 skit / pet
  {
    const t = topN('手办盲盒摆件', 2);
    ok(t.indexOf('skit') < 0 && t.indexOf('pet') < 0, '手办首二不是 skit/pet', t.join('>'));
  }
  // 第 1 条：数据线 / 充电宝（无场合词）→ street 不得进 top3（CAT_ORDER.digital 改序）
  {
    for (const nm of ['数据线', '充电宝']) {
      const t = topN(nm, 3);
      ok(t.indexOf('street') < 0, nm + ' 的 top3 不含 street', t.join('>'));
    }
  }
  // 第 9 条：耳环命中 earring 不命中 ring；猫爬架命中 pet-tree 不命中 pet-bed
  {
    const a = PROD.analyze(input('珍珠耳环'));
    ok(a.form === 'jewelry-earring', '耳环 → jewelry-earring（ring 的 match 已删耳钉耳环）', a.form);
    const b = PROD.analyze(input('猫爬架'));
    ok(b.form === 'pet-tree', '猫爬架 → pet-tree（pet-bed 的 match 已删猫爬架）', b.form);
  }
  // 第 4 条：红酒无场合词 → solo；白酒 → banquet
  {
    ok(O.resolve(input('干红葡萄酒'), PROD.analyze(input('干红葡萄酒'))).key === 'solo', '普通红酒 → 独酌（06c 关键判断）', '');
    ok(O.resolve(input('酱香白酒'), PROD.analyze(input('酱香白酒'))).key === 'banquet', '白酒 → 商务宴请', '');
  }
  // 第 5 条：精酿 → friends，情绪候选含 joy
  {
    const o = O.resolve(input('精酿啤酒'), PROD.analyze(input('精酿啤酒')));
    ok(o.key === 'friends', '精酿 → 朋友小聚', o.key);
    ok((o.emotions || []).indexOf('joy') >= 0, '精酿场合情绪含 joy', (o.emotions || []).join(','));
  }
  // 第 6 条：伴手礼 → gift-daily；商务礼盒 skit 不进 top2
  {
    const o = O.resolve(input('伴手礼礼盒'), PROD.analyze(input('伴手礼礼盒')));
    ok(o.key === 'gift-daily', '伴手礼 → 日常人情', o.key);
    const t = topN('商务答谢礼盒', 2);
    ok(t.indexOf('skit') < 0, '商务礼盒 skit 不进 top2', t.join('>'));
  }
  // 第 7 条：老花镜 age 覆盖 40+；墨镜 → shade
  {
    const o = O.resolve(input('老花镜'), PROD.analyze(input('老花镜')));
    ok(/4[0-9]|5[0-9]/.test(String(o.person && o.person.age)), '老花镜人物年龄覆盖 40+', o.person && o.person.age);
    ok(O.resolve(input('偏光墨镜'), PROD.analyze(input('偏光墨镜'))).key === 'shade', '墨镜 → 墨镜造型', '');
  }
  // 第 10 条：慢回弹 heal，普通解压钥匙扣 crazy
  {
    const soft = V.styleOf(input('慢回弹捏捏乐', { sellingPoints: '软糯' }), PROD.analyze(input('慢回弹捏捏乐', { sellingPoints: '软糯' })), F.decide(input('慢回弹捏捏乐'), 0).format);
    ok(soft.emotion.key === 'heal', '慢回弹 → heal（06c 第 10 条）', soft.emotion && soft.emotion.key);
    const hard = V.styleOf(input('解压钥匙扣'), PROD.analyze(input('解压钥匙扣')), F.decide(input('解压钥匙扣'), 0).format);
    ok(hard.emotion.key === 'crazy', '普通解压钥匙扣 → crazy', hard.emotion && hard.emotion.key);
  }
}

// ------------------------------------------------------------
sec('8. 06c 九条 PRODUCT_TUNE 生效（按商品名，不被 formLabel 误伤）');
{
  ok(topN('主动降噪耳机', 2).indexOf('street') < 0, '降噪：street 不进 top2', topN('主动降噪耳机', 3).join('>'));
  ok(topN('儿童绘本', 3).indexOf('tutorial') < 0, '绘本：tutorial 不进 top3（不做教程）', topN('儿童绘本', 3).join('>'));
  ok(topN('硬笔字帖', 1)[0] === 'tutorial', '字帖：tutorial 首位', topN('硬笔字帖', 3).join('>'));
  ok(topN('猫抓板', 3).indexOf('street') < 0, '猫抓板：street 压掉', topN('猫抓板', 3).join('>'));
  ok(topN('酱香白酒', 1)[0] === 'food', '白酒：food 首位', topN('酱香白酒', 3).join('>'));
  ok(topN('青梅果酒', 3).indexOf('interview') < 0, '果酒：interview 压掉', topN('青梅果酒', 3).join('>'));
  // 绘本条不许误伤所有图书
  ok(topN('长篇小说', 3).join('>') !== topN('儿童绘本', 3).join('>'), '绘本 tune 只吃绘本，不吃所有图书', topN('长篇小说', 3).join('>'));
}

// ------------------------------------------------------------
sec('9. 宠物搭配表（06c §pet 明确要求的新增表）');
{
  ok(!!PET && typeof PET.pair === 'function', 'PET_PAIRING 存在', '');
  const cat = PET.pair({ name: '猫窝', variant: 0 }, null, 'pet-home');
  ok(/猫/.test(cat.species), '猫向产品认出物种', cat.species);
  ok(/不强迫|等它自己来/.test(cat.person.vibe), '猫向主人 vibe 是「等它自己来」', cat.person.vibe);
  const dog = PET.pair({ name: '狗牵引绳', variant: 0 }, null, 'pet-out');
  ok(/互动多/.test(dog.person.vibe), '狗向主人 vibe 是「互动多」', dog.person.vibe);
  ok(/全程在画面里/.test(dog.owner), '外出场合主人全程在画面', dog.owner);
  ok(/自己|懒腰|小跑|耳朵|舔|蹭|抖|抬头|凑|趴|蹦|翻/.test(cat.petState), '宠物状态是自发动作', cat.petState);
  ok(!/主人(把|将)|人(把|将)|抱起来放/.test(cat.petState), '宠物状态不写成主人替它动', cat.petState);
  const unknown = PET.pair({ name: '宠物窝', variant: 0 }, null, 'pet-home');
  ok(unknown.species === '猫或狗', '判不准物种用中性写法（不许同框猫狗两只）', unknown.species);
}

// ------------------------------------------------------------
sec('10. 04 §10 收尾两条：跑鞋不命中「带不出去」、数据线母题不走自驾');
{
  const free = F.buildFree ? null : null; // 只为占位，真实校验走 conceive
  // 跑鞋：卖点含「超轻」不该被「带不出去」命中
  {
    const r = F.conceive ? F.conceive(input('跑步鞋', { sellingPoints: '超轻 透气 缓震' })) : null;
    const txt = r && (r.trouble || r.name || JSON.stringify(r));
    ok(!/带不出去/.test(String(txt)), '跑鞋「超轻」不再命中「带不出去」', String(txt).slice(0, 80));
  }
  // 数据线：没电母题首选不是 roadtrip
  {
    const m = F.TROUBLE_MOTIF && F.TROUBLE_MOTIF['关键时候没电'];
    ok(Array.isArray(m) && m[0] !== 'roadtrip', '「关键时候没电」母题首选不是自驾', JSON.stringify(m));
  }
  ok(F.TROUBLE_BY_CAT.digital === '线缠成一团', 'digital 兜底麻烦改「线缠成一团」', F.TROUBLE_BY_CAT.digital);
}

// ------------------------------------------------------------
sec('11. 06a 十条断言（穿戴美妆：场合 / 形态 / 人物 / 情绪 / tune）');
{
  // 走真实链路：buildPlan 才会把 occasion 挂到 p 上，情绪/人物才看得到场合覆盖
  const VV = { lightSuffix: '', sceneSuffix: '', dress: '' };
  const plan = (name, ex = {}) => PS.buildPlan(input(name, ex), VV);
  const emoOf = (name, ex = {}) => {
    const i = input(name, ex);
    const pl = PS.buildPlan(i, VV);
    const st = V.styleOf(i, pl.p, F.decide(i, 0).format);
    return (st.emotion && st.emotion.key) || '';
  };

  // 第 1 条：碎花连衣裙（无场合词）→ date，场景不得只有米色室内
  {
    const pl = plan('法式碎花连衣裙');
    ok(pl.occasion && pl.occasion.key === 'date', '连衣裙 → 约会场合', pl.occasion && pl.occasion.key);
    ok(!/^浅米色室内空间，背景干净留白$/.test(String(pl.sceneFull)), '连衣裙不再只有米色棚拍一间屋', pl.sceneFull);
  }

  // 第 2 条：睡衣 → homewear、heal，street 分数为负（新 tune 生效）
  {
    const pl = plan('女士睡衣套装');
    ok(pl.occasion && pl.occasion.key === 'homewear', '睡衣 → 家居场合', pl.occasion && pl.occasion.key);
    ok(emoOf('女士睡衣套装') === 'heal', '睡衣情绪 heal（不是优越感）', emoOf('女士睡衣套装'));
    const st = F.rankFormatsDetailed(input('女士睡衣套装')).find(x => x.f.key === 'street');
    ok(!!st && st.s < 0, '睡衣的 street 分数为负（tune -20）', st && st.s);
  }

  // 第 3 条：香水 → beauty-perfume 专条，场景是梳妆台/玄关/夜色，不是浴室
  {
    const pl = plan('男士香水 淡香');
    ok(pl.p && pl.p.form === 'beauty-perfume', '香水命中专条形态', pl.p && pl.p.form);
    ok(/梳妆台|玄关|夜色|晚宴|餐厅外/.test(String(pl.sceneFull)), '香水场景是梳妆台暖光/玄关镜前/夜色之一', pl.sceneFull);
    ok(!/浴室/.test(String(pl.sceneFull)), '香水不被塞进浴室', pl.sceneFull);
  }

  // 第 4 条：剃须刀 person.gender 显式男性（不靠 dress 推断）
  {
    const pl = plan('电动剃须刀');
    ok(/男/.test(String(pl.person && pl.person.gender)), '剃须刀人物性别显式男性', pl.person && pl.person.gender);
  }

  // 第 5 条：婴儿睡袋 → night-care，场景含夜灯/暖暗光
  {
    const pl = plan('婴儿睡袋');
    ok(pl.occasion && pl.occasion.key === 'night-care', '睡袋 → 夜间照护', pl.occasion && pl.occasion.key);
    ok(/夜灯|暖暗|小夜灯|暖黄/.test(String(pl.sceneFull)), '睡袋场景有夜灯/暖暗光', pl.sceneFull);
  }

  // 第 6 条：孕妇托腹裤 → maternal tune 生效，skit 不进 top2
  {
    const t = topN('孕妇托腹裤', 2);
    ok(t.indexOf('skit') < 0, '孕产类 skit 不进 top2（tune -12）', t.join('>'));
  }

  // 第 7 条：跑鞋 → sport-shoe，场景是跑道/步道/球场
  {
    const pl = plan('男士跑步鞋', { sellingPoints: '缓震 透气' });
    ok(pl.occasion && pl.occasion.key === 'sport-shoe', '跑鞋 → 运动场场合', pl.occasion && pl.occasion.key);
    ok(/跑道|步道|球场|操场|碎石/.test(String(pl.sceneFull)), '跑鞋场景在跑道/步道/球场', pl.sceneFull);
    ok(!/浅色木地板/.test(String(pl.sceneFull)), '跑鞋不再钉在浅色木地板上', pl.sceneFull);
  }

  // 第 8 条：棉拖 → home-shoe（无街面）；凉拖 → out-slipper（有街边/沙滩）
  {
    const home = plan('棉拖鞋');
    ok(home.occasion && home.occasion.key === 'home-shoe', '棉拖 → 居家场合', home.occasion && home.occasion.key);
    const cands = String(JSON.stringify((formOf('slipper') || {}).scene) || '');
    ok(!/街道|街面/.test(String(home.sceneFull)), '棉拖场景不含街面/街道', home.sceneFull);
    const out = plan('凉拖');
    ok(out.occasion && out.occasion.key === 'out-slipper', '凉拖 → 外穿拖场合', out.occasion && out.occasion.key);
    ok(/小区|街|沙滩|海边|夜市/.test(String(out.sceneFull)) || /沙滩/.test(cands), '凉拖场景含街边/沙滩之一', out.sceneFull);
  }

  // 第 9 条：遮光窗帘 → 情绪 focus；普通四件套 → 仍 heal
  {
    ok(emoOf('遮光窗帘', { sellingPoints: '遮光 隔热' }) === 'focus', '遮光窗帘情绪 focus（拉上那一下的爽感）', emoOf('遮光窗帘', { sellingPoints: '遮光 隔热' }));
    ok(emoOf('纯棉四件套') === 'heal', '四件套情绪仍 heal', emoOf('纯棉四件套'));
  }

  // 第 10 条：防晒面罩 → 场景含户外强光，不再只有玄关镜前
  {
    const pl = plan('防晒面罩');
    ok(/强光|树荫|暴晒|骑行|海边/.test(String(pl.sceneFull)), '防晒面罩有户外强光/骑行候选', pl.sceneFull);
  }
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exitCode = 1;
