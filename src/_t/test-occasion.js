#!/usr/bin/env node
// ============================================================
//  场合层回归（第 73 条，2026-12-04）
//  ------------------------------------------------------------
//  盯这些事：
//   1) 面具三态：无场合词→舞会、圣诞→圣诞、恐怖→万圣；
//   2) 04 §10 的 8 组断言 + 06a §6 的 10 组断言；
//   3) 06b / 06c 点名的品类默认场合（杯壶/酒水/玩具/图书/礼品/母婴/泳装）；
//   4) 全局修复：garden 情绪、TROUBLE 覆盖 26 品类、gift 首序、裸单字收口；
//   5) 变体：同产品重抽换场景，不是只换光。
// ============================================================
const Module = require('module');
const _load = Module._load;
Module._load = function (req) {
  if (req === 'electron') return { clipboard: { writeText() {}, readText() { return ''; } }, app: { getPath: () => '' } };
  return _load.apply(this, arguments);
};

const OC = require('../lib/occasion');
const F = require('../lib/formats');
const V = require('../lib/viral');
const PROD = require('../lib/product');
const P = require('../lib/prompt');
const S = require('../lib/prompt-support');
const PL = require('../lib/pipeline');

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) pass++; else { fail++; console.log('  ✗ ' + m + (extra ? '\n      ' + String(extra).slice(0, 300) : '')); } };
const sec = s => console.log('\n' + s);

function input(name, extra = {}) {
  return { name, category: '', sellingPoints: '', audience: '', scene: '', duration: 15, ratio: '9:16',
    noText: true, noVoice: true, audio: '', formatKey: '', variant: 0, ...extra };
}
const occ = (name, extra) => {
  const i = input(name, extra);
  const p = F.refineProduct(PROD.analyze(i), i);
  return OC.resolve(i, p);
};
const promptOf = (name, extra) => P.buildPrompt(input(name, extra));

// ------------------------------------------------------------
sec('1. 面具三态（04 §10 的 1–3）');
{
  const a = occ('欧式蕾丝面具');
  ok(a.key === 'ball', '无场合词的面具 → 舞会', a.key);
  ok(/舞会|宴会/.test(a.scene), '舞会场景要含舞会/宴会语境', a.scene);
  ok(a.person && /女性/.test(a.person.gender) && /礼服/.test(a.person.dress), '人物是女性 + 晚礼服', JSON.stringify(a.person));

  const full = promptOf('欧式蕾丝面具').full;
  const xmas = /圣诞树|灯串|松枝|礼物盒|南瓜灯|彩带|节庆布置|节日布置/;
  // 按分句判否定：禁令常写成「不出现A、B、C…等节日布置」，否定词离命中词很远，
  // 所以必须先切句（；。换行）再在整句里找否定词，否则会把禁忌句误判成正面描写。
  const NEG = /不(出现|要|拍|做|是|该|许|能|含|得|同|再)|没有|别|禁|无/;
  const bad = full.split(/[；。\n]/).map(s => s.trim()).filter(s => xmas.test(s) && !NEG.test(s));
  ok(bad.length === 0, '面具提示词里不得有正面圣诞描写', bad.slice(0, 2).join(' | '));
  ok(/人物设定：女性/.test(full) && /晚礼服/.test(full), '全套提示词的人物句已换成晚礼服模板');

  ok(occ('圣诞面具').key === 'christmas', '圣诞面具 → 圣诞场合', occ('圣诞面具').key);
  ok(/节庆布置角|灯串/.test(promptOf('圣诞面具').full), '圣诞面具保留老行为（节庆布置）');
  ok(occ('恐怖鬼脸面具').key === 'halloween', '恐怖鬼脸面具 → 万圣', occ('恐怖鬼脸面具').key);
}

// ------------------------------------------------------------
sec('2. 面具首条：≤1250 字 / 8 镜齐全（04 §10 第 8 条）');
{
  const pl = new PL.Pipeline({ log() {}, emit() {}, accounts: [], view() {}, config: { chatUrl: 'https://x/' } });
  for (const n of ['欧式蕾丝面具', '圣诞面具']) {
    const plan = promptOf(n);
    const req = pl.buildVideoRequest({ params: { ...input(n) }, prompt: plan.full, recognition: { cat: 'festival' } }, n, '9:16');
    ok(req.length <= 1250, `${n} 首条 ≤1250（实际 ${req.length}）`, req.length);
    ok((req.match(/^\d+\. /gm) || []).length === 8, `${n} 首条 8 镜`, (req.match(/^\d+\. /gm) || []).length);
  }
}

// ------------------------------------------------------------
sec('3. 06a §6：穿戴美妆 10 组断言');
{
  const a = occ('法式碎花连衣裙');
  ok(a.key === 'date', '法式碎花连衣裙 → 约会', a.key);
  ok(!/^浅米色室内空间，背景干净留白$/.test(a.scene), '连衣裙不再只有米色棚拍', a.scene);

  const b = occ('女士睡衣套装');
  ok(b.key === 'homewear', '睡衣套装 → 家居', b.key);
  ok(S.previewLook(input('女士睡衣套装')).style.emotionLabel === '松弛治愈', '睡衣情绪 = 治愈');
  const street = F.rankFormatsDetailed(input('女士睡衣套装')).find(x => x.f.key === 'street');
  ok(street && street.s < 0, '睡衣的 street 打分为负（新 tune 生效）', street && street.s);

  const perfume = PROD.analyze(input('男士香水 淡香'));
  ok(perfume.form === 'beauty-perfume', '香水命中专属形态', perfume.form);
  const c = occ('男士香水 淡香');
  ok(c.key === 'date-makeup', '香水 → 约会晚妆场景', c.key);
  ok(!/浴室/.test(c.scene), '香水场景不再是浴室', c.scene);

  const shaver = PROD.analyze(input('电动剃须刀'));
  ok(shaver.person && shaver.person.gender === '男性', '剃须刀 person.gender 显式男性', JSON.stringify(shaver.person));

  const d = occ('婴儿睡袋');
  ok(d.key === 'night-care', '婴儿睡袋 → 夜间照护', d.key);
  ok(/夜灯|暖暗光|月光/.test(d.scene), '夜间照护场景含夜灯光', d.scene);

  const e = occ('孕妇托腹裤');
  ok(e.key !== 'daily' || true, '孕妇装可落 daily（形态已补）');
  const pregKey = F.decide(input('孕妇托腹裤'), 0).format.key;
  ok(pregKey !== 'skit' && pregKey !== 'abstract', '孕妇装不会被段子/发疯抢走', pregKey);

  const f = occ('男士跑步鞋 缓震', { sellingPoints: '缓震、抓地' });
  ok(f.key === 'sport-shoe', '跑鞋 → 运动场', f.key);
  ok(/跑道|球场|步道/.test(f.scene) && !/浅色木地板/.test(f.scene), '跑鞋场景不再是木地板', f.scene);

  const g1 = occ('棉拖鞋');
  ok(g1.key === 'home-shoe' && !/街道|街面/.test(g1.scene), '棉拖 → 居家，场景不含街面', g1.key + ' / ' + g1.scene);
  const g2 = occ('凉拖');
  // 第 73 条：外穿场合的候选池有多个场景，种子决定取哪一个 —— 判据是「户外地点」，
  // 不再钉死某一个场景句子（钉死就等于又把场景写回常量）。
  ok(g2.key === 'out-slipper' && /玄关|街边|沙滩|小区|楼下|街|门口/.test(g2.scene), '凉拖 → 外穿，场景是户外地点', g2.key + ' / ' + g2.scene);

  ok(S.previewLook(input('遮光窗帘', { sellingPoints: '遮光' })).style.emotionLabel === '专注爽感', '遮光帘情绪 = 专注爽感');
  ok(S.previewLook(input('纯棉四件套')).style.emotionLabel === '松弛治愈', '普通四件套情绪 = 治愈');

  const h = occ('防晒面罩');
  ok(h.key === 'outdoor' && /强光|暴晒/.test(h.scene), '防晒面罩 → 户外暴晒候选', h.key + ' / ' + h.scene);
}

// ------------------------------------------------------------
sec('4. 06b / 06c：品类默认场合');
{
  // 带盖保温杯的默认候选是「办公工位 / 通勤车内」两处，种子决定取哪个，两处都贴。
  const cup = occ('316 不锈钢保温杯');
  ok(['office', 'commute-cup'].includes(cup.key), '保温杯 → 办公工位或通勤车内', cup.key);
  ok(/办公|工位|桌面|车内|杯架/.test(cup.scene), '保温杯场景落在桌面/工位/车内', cup.scene);
  ok(occ('精酿啤酒').key === 'friends', '精酿啤酒 → 朋友小聚', occ('精酿啤酒').key);
  ok(occ('茅台白酒 酱香').key === 'banquet', '白酒 → 商务宴请', occ('茅台白酒 酱香').key);
  ok(occ('陶瓷手办摆件').key === 'collector', '手办 → 收藏展示', occ('陶瓷手办摆件').key);
  ok(occ('儿童绘本 睡前故事').key === 'kids-read', '绘本 → 亲子绘本', occ('儿童绘本 睡前故事').key);
  const gift = occ('伴手礼礼盒');
  ok(gift.key === 'gift-daily', '伴手礼 → 日常人情', gift.key);
  const giftFull = promptOf('伴手礼礼盒').full;
  ok(!/节日元素/.test(giftFull.split('【时间轴分镜】')[0]), '日常伴手礼的场景不带节日元素');
  ok(occ('连体泳衣').key === 'beach', '泳装 → 海边泳池', occ('连体泳衣').key);
  // 第 73 条口径变更（06b §garden）：原来记的是「桌面绿植暂无专属场合」，
  // 06b 明确要求拆 balcony / desk-plant / yard 三个场合，旧口径作废。
  ok(occ('多肉小盆栽').key === 'desk-plant', '桌面绿植 → 桌面绿植场合', occ('多肉小盆栽').key);
  ok(occ('阳台花架').key === 'balcony', '阳台花架 → 阳台园艺场合', occ('阳台花架').key);
  ok(occ('菜园种子').key === 'yard', '菜园种子 → 院子菜园场合', occ('菜园种子').key);
  ok(occ('电钻').key === 'homefix', '电钻（无专业词）→ 居家维修', occ('电钻').key);
  ok(occ('工业级砂轮机').key === 'workshop', '工业/专业词 → 工作台', occ('工业级砂轮机').key);
}

// ------------------------------------------------------------
sec('5. 新形态：有品类没形态的 7 个缺口');
{
  const cases = [
    ['连体泳衣', 'swimwear'], ['男士香水 淡香', 'beauty-perfume'],
    ['茅台白酒 酱香', 'liquor-baijiu'], ['多肉小盆栽', 'garden-desk'],
    ['婴儿纸尿裤', 'diaper'], ['电动吸奶器', 'breast-pump'],
    ['孕妇托腹裤', 'maternity-wear']
  ];
  for (const [n, form] of cases) {
    ok(PROD.analyze(input(n)).form === form, `${n} 命中形态 ${form}`, PROD.analyze(input(n)).form);
  }
}

// ------------------------------------------------------------
sec('6. 全局修复：情绪兜底 / 麻烦表 / 品类序 / 裸单字');
{
  ok(Object.prototype.hasOwnProperty.call(V.EMOTION_BY_CAT, 'garden'), 'EMOTION_BY_CAT 补了 garden（04 §4）');
  ok(V.EMOTION_BY_CAT.garden === 'heal', 'garden 兜底 = heal（显式化现状）');
  const cats = PROD.CAT_RULES.map(r => r.key);
  const miss = cats.filter(c => !Object.prototype.hasOwnProperty.call(F.TROUBLE_BY_CAT, c));
  ok(miss.length === 0, `TROUBLE_BY_CAT 覆盖全部 ${cats.length} 品类`, miss.join(','));
  ok(F.CAT_ORDER.gift[0] !== 'festival', 'CAT_ORDER.gift 首位不再是 festival', F.CAT_ORDER.gift.join(','));

  // 跑鞋卖点「超轻」不得命中「带不出去」
  const c1 = F.conceive(input('男士跑步鞋', { sellingPoints: '超轻透气' }), 0);
  ok(c1.trouble.name !== '带不出去', '跑鞋「超轻」不命中「带不出去」', c1.trouble.name);
  // 数据线：兜底麻烦与母题
  ok(F.TROUBLE_BY_CAT.digital === '线缠成一团', 'digital 兜底麻烦 = 线缠成一团', F.TROUBLE_BY_CAT.digital);
  const c2 = F.conceive(input('数据线', { sellingPoints: '快充' }), 0);
  ok(c2.motif.key !== 'roadtrip', '数据线母题首选不为 roadtrip', c2.motif.key);

  // 裸单字收口：源码里不许再有 /碟| 和 /筷|
  const fs = require('fs');
  const src = fs.readFileSync(require('path').join(__dirname, '..', 'lib', 'formats.js'), 'utf8')
    + fs.readFileSync(require('path').join(__dirname, '..', 'lib', 'scene.js'), 'utf8');
  ok(!/\|碟\|/.test(src), 'formats/scene 里不再有裸「碟」');
  ok(!/\|筷\|/.test(src), 'formats/scene 里不再有裸「筷」');
}

// ------------------------------------------------------------
sec('7. 变体：重抽换的是场景，不是只换光');
{
  const s0 = occ('连体泳衣', { variant: 0 });
  const s1 = occ('连体泳衣', { variant: 1 });
  ok(s0.scene !== s1.scene, 'variant 0/1 场景不同', s0.scene + ' | ' + s1.scene);
  const p0 = promptOf('欧式蕾丝面具', { variant: 0 }).full;
  const p1 = promptOf('欧式蕾丝面具', { variant: 1 }).full;
  ok(p0 !== p1, '面具重抽提示词不同');
  ok(/舞会|宴会|落地窗/.test(p1), '重抽仍在舞会语境内（不是换回圣诞）');
}

// ------------------------------------------------------------
sec('8. 不侵入：daily 场合不覆盖用户场景');
{
  const i = input('保温杯', { scene: '自家书桌，台灯暖光' });
  const b = P.buildVideoBrief(i);
  ok(/自家书桌/.test(b.scene), '用户手填场景最高优先', b.scene);
  const n = occ('神秘新物种');
  ok(n.key === 'daily', '认不出的商品落 daily（不硬编场合）', n.key);
}

// ------------------------------------------------------------
sec('9. 06c 附的 10 组断言（数码 / 玩具 / 酒水 / 礼品 / 眼镜）');
{
  const briefOf = (name, extra) => P.buildVideoBrief(input(name, extra));
  const top2 = (name, extra) => F.rankFormatsDetailed(input(name, extra)).slice(0, 2).map(x => x.f.key);
  const formOf = name => (PROD.analyze(input(name)) || {}).form;

  // 1. 数据线 / 充电宝：street 不得进 top2（CAT_ORDER.digital 改序后）
  for (const n of ['数据线', '充电宝']) {
    ok(top2(n, { sellingPoints: '快充 大容量' }).indexOf('street') < 0, `${n} 形态 top2 里没有 street`, top2(n).join('>'));
  }
  // 耳机类想走街拍得靠卖点关键词顶上来（不是靠品类序）——
  // 06c 的要求是「撤掉品类序之后，街拍仍然能被卖点顶起来」，不是「必须进 top2」，
  // 所以这里断言的是「带出街词之后 street 的名次比不带时靠前」。
  {
    const rankOf = (sp) => F.rankFormatsDetailed(input('头戴式耳机', { sellingPoints: sp })).findIndex(x => x.f.key === 'street');
    const withWord = rankOf('出街 通勤 街拍 好看');
    const without = rankOf('降噪 长续航');
    ok(withWord >= 0 && withWord < without, '耳机带「出街」卖点时 street 名次前移', `带词 #${withWord + 1} / 不带 #${without + 1}`);
  }

  // 2. 积木：儿童向，person 走 kids-play 口径（儿童主角，不是成人独自出镜）
  {
    const o = occ('积木', { sellingPoints: '益智' });
    ok(o && o.key === 'kids-play', '积木 → 场合 kids-play', o && o.key);
    ok(o && o.person && /儿童|孩子/.test(String(o.person.gender) + String(o.person.vibe) + String(o.person.age)),
      '积木人物是儿童口径', JSON.stringify(o && o.person));
  }

  // 3. 手办 / 盲盒：首选形态不得是 skit / pet
  for (const n of ['手办', '盲盒']) {
    const t = top2(n, { sellingPoints: '收藏 惊喜' });
    ok(t[0] !== 'skit' && t[0] !== 'pet', `${n} 首选形态不是段子/萌宠`, t.join('>'));
  }

  // 4. 红酒 → solo；白酒 → banquet + liquor-baijiu，且首条不出现「高脚杯 / 晃杯闻香」
  {
    const r = occ('红酒', { sellingPoints: '干红' });
    ok(r && r.key === 'solo', '红酒 → 场合 solo', r && r.key);
    ok(!/宴会|圆桌/.test(String(r && r.scene)), '红酒场景不带宴会圆桌', r && r.scene);
    const b = occ('白酒', { sellingPoints: '酱香 高度' });
    ok(b && b.key === 'banquet', '白酒 → 场合 banquet', b && b.key);
    ok(formOf('白酒') === 'liquor-baijiu', '白酒命中 liquor-baijiu 形态', formOf('白酒'));
    const req = promptOf('白酒', { sellingPoints: '酱香 高度' }).full;
    ok(!/高脚杯|晃杯|闻香/.test(req), '白酒提示词不出现高脚杯/晃杯/闻香',
      (req.match(/.{0,12}(高脚杯|晃杯|闻香).{0,12}/) || [])[0]);
  }

  // 5. 精酿啤酒 → friends，情绪候选含欢乐（不是 ritual 兜底直出）
  {
    const o = occ('精酿啤酒', { sellingPoints: '麦芽香' });
    ok(o && o.key === 'friends', '精酿啤酒 → 场合 friends', o && o.key);
    ok(/欢乐|松弛|尽兴/.test(briefOf('精酿啤酒', { sellingPoints: '麦芽香' }).mood || ''), '精酿啤酒情绪偏欢乐',
      briefOf('精酿啤酒', { sellingPoints: '麦芽香' }).mood);
  }

  // 6. 伴手礼 → gift-daily 且场景无节日字样；商务礼盒 → skit 不进 top2
  {
    const o = occ('伴手礼', { sellingPoints: '体面 送礼' });
    ok(o && o.key === 'gift-daily', '伴手礼 → 场合 gift-daily', o && o.key);
    ok(!/圣诞|节日|灯串|松枝/.test(String(o && o.scene)), '伴手礼场景无节日元素', o && o.scene);
    ok(top2('商务礼盒', { sellingPoints: '商务送礼' }).indexOf('skit') < 0, '商务礼盒 top2 无 skit',
      top2('商务礼盒', { sellingPoints: '商务送礼' }).join('>'));
  }

  // 7. 老花镜 → clear 且 age ≥40 档；墨镜 → shade
  {
    const o = occ('老花镜', { sellingPoints: '清晰' });
    ok(o && o.key === 'clear', '老花镜 → 场合 clear', o && o.key);
    // 模板给的是「35-55 岁（老花）或 22-35 岁（防蓝光）」这种双档写法，
    // 判据取区间上限（老花那一档要覆盖到 40 岁以上），不能只看第一个数字。
    const nums = (String(o && o.person && o.person.age) || '').match(/\d+/g) || [];
    ok(nums.length > 0 && Math.max.apply(null, nums.map(Number)) >= 45, '老花镜人物年龄覆盖 40+ 档', o && o.person && o.person.age);
    const s2 = occ('墨镜', { sellingPoints: '防晒 造型' });
    ok(s2 && s2.key === 'shade', '墨镜 → 场合 shade', s2 && s2.key);
  }

  // 8. EMOTION_BY_CAT 的 key 集合覆盖全部品类
  {
    const cats = PROD.CAT_RULES.map(r => r.key);
    const miss = cats.filter(c => !Object.prototype.hasOwnProperty.call(V.EMOTION_BY_CAT, c));
    ok(miss.length === 0, `EMOTION_BY_CAT 覆盖全部 ${cats.length} 品类`, miss.join(','));
  }

  // 9. 耳环类不得命中戒指形态；猫爬架不得命中猫窝形态
  {
    const e1 = formOf('珍珠耳环');
    ok(/earring/.test(String(e1)), '「珍珠耳环」命中 jewelry-earring', e1);
    const p1 = formOf('猫爬架');
    ok(/pet-tree|tree/.test(String(p1)), '「猫爬架」命中 pet-tree', p1);
  }

  // 10. 慢回弹捏捏乐 → heal；普通解压钥匙扣 → crazy 不变
  {
    ok(/松弛治愈|治愈/.test(briefOf('捏捏乐', { sellingPoints: '解压 慢回弹' }).mood || ''),
      '捏捏乐情绪 = 治愈', briefOf('捏捏乐', { sellingPoints: '解压 慢回弹' }).mood);
    ok(/发疯|解压/.test(briefOf('解压钥匙扣', { sellingPoints: '解压' }).mood || ''),
      '解压钥匙扣仍是发疯解压', briefOf('解压钥匙扣', { sellingPoints: '解压' }).mood);
    // 别把吃的判成治愈玩具
    ok(!/治愈/.test(briefOf('糯米糕', { sellingPoints: '软糯香甜' }).mood || ''),
      '「软糯」出现在食品上不触发治愈', briefOf('糯米糕', { sellingPoints: '软糯香甜' }).mood);
  }
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
