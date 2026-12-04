#!/usr/bin/env node
// ============================================================
//  形态库闸门（第 63 条）
//
//  为什么要有这个文件：第 39 条加 6 个形态时，LOOKS 漏了 6 条、
//  形态数量只写在两处注释里，谁都不知道 —— 直到这次全量审计才发现
//  abstract / meme / twist / festival / stack / myth 一直在用兜底相机身份。
//  所以把「加一个形态必须同步哪些地方」写成断言：
//    FORMATS 字段 → LOOKS → 三张调性表 → CAT_ORDER → 界面下拉 → 首条长度 → 触发词
//  任何一处漏了，这里当场报错，不会再静默降级。
// ============================================================
const fs = require('fs');
const path = require('path');
const Module = require('module');
const _load = Module._load;
Module._load = function (req) {
  if (req === 'electron') return { clipboard: { writeText() {}, readText() { return ''; } }, app: { getPath: () => '' } };
  return _load.apply(this, arguments);
};
const F = require('../lib/formats');
const P = require('../lib/prompt');
const V = require('../lib/viral');
const { Pipeline } = require('../lib/pipeline');
const Pl = Object.create(Pipeline.prototype);

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) pass++; else { fail++; console.log('  ✗ ' + m + (extra ? '\n      ' + String(extra).slice(0, 400) : '')); } };
const sec = s => console.log('\n' + s);

const NEW14 = ['problem', 'skeptic', 'unbox', 'versus', 'routine', 'receipt', 'fiveways',
  'teardown', 'blind', 'stopmotion', 'asmr', 'factory', 'reply', 'budget'];
const ENERGY = ['fast', 'handheld', 'slow'];
const CATS = Object.keys(F.CAT_LABEL || {});
const CAP = 1250;

function input(name, extra = {}) {
  return {
    name, category: '', sellingPoints: '', audience: '', scene: '',
    duration: 15, ratio: '9:16', noText: true, noVoice: true, audio: '', formatKey: '', variant: 0,
    ...extra
  };
}

function reqOf(i) {
  const built = P.buildPrompt(i);
  return { built, req: Pl.buildVideoRequest({ params: { ...i, duration: 15 }, prompt: built.full }, i.name, '9:16') };
}

// 从源码里读三张调性表（viral.js 没有导出它们，这里按行解析，改结构会立刻被断言抓到）
function tableKeys(name) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'viral.js'), 'utf8');
  const i = src.indexOf('const ' + name + ' = {');
  if (i < 0) return null;
  const j = src.indexOf('\n};', i);
  const seg = src.slice(i, j);
  const out = {};
  for (const line of seg.split(/\r?\n/)) {
    const m = line.match(/^  (\w+): \[([^\]]*)\]/);
    if (m) out[m[1]] = m[2].split(',').map(x => x.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
  }
  return out;
}

// ------------------------------------------------------------
sec('1) 规模与字段完整性');
ok(F.FORMATS.length >= 35, '形态总数不少于 35 个', F.FORMATS.length);
const keys = F.FORMATS.map(f => f.key);
ok(new Set(keys).size === keys.length, '形态 key 不许重复', keys.join(','));
for (const k of NEW14) ok(keys.indexOf(k) >= 0, `第 63 条形态「${k}」必须在库里`);

for (const f of F.FORMATS) {
  const miss = ['name', 'tag', 'energy', 'why', 'world', 'sound', 'ban'].filter(x => !f[x]);
  if (miss.length) ok(false, `${f.key} 缺字段`, miss.join(','));
  if (!Array.isArray(f.reality) || f.reality.length < 4) ok(false, `${f.key} 的真实感清单少于 4 条`, (f.reality || []).length);
  if (!Array.isArray(f.acts) || f.acts.length !== 8) ok(false, `${f.key} 必须正好 8 个节拍`, (f.acts || []).length);
  if (ENERGY.indexOf(f.energy) < 0) ok(false, `${f.key} 的能量档位不合法（只能是 fast/handheld/slow）`, f.energy);
  if (!Array.isArray(f.cats) || !f.cats.length) ok(false, `${f.key} 没写适用品类`);
  const badCat = (f.cats || []).filter(c => CATS.indexOf(c) < 0);
  if (badCat.length) ok(false, `${f.key} 写了不存在的品类`, badCat.join(','));
  const shortAct = (f.acts || []).filter(a => String(a).length < 12);
  if (shortAct.length) ok(false, `${f.key} 有节拍太短，写了等于没写`, shortAct[0]);
  if (!(f.keywords instanceof RegExp)) ok(false, `${f.key} 的 keywords 不是正则`);
}

// ------------------------------------------------------------
sec('2) 相机身份（LOOKS）不许落兜底');
const DEF_LOOK = '手机 26mm 主摄直出，竖屏，自然光';
const noLook = F.FORMATS.filter(f => F.lookOf(f) === DEF_LOOK).map(f => f.key);
ok(noLook.length === 0, '每个形态都必须有自己的相机身份，不许用兜底（第 39 条漏过 6 个）', noLook.join(','));

// ------------------------------------------------------------
sec('3) 三张调性表必须覆盖全部形态');
const EMAP = tableKeys('FORMAT_EMOTION');
const VMAP = tableKeys('FORMAT_VHOOK');
const TMAP = tableKeys('FORMAT_TREND');
ok(!!EMAP && !!VMAP && !!TMAP, '三张调性表必须存在且结构可解析');
if (EMAP && VMAP && TMAP) {
  const eKeys = V.EMOTIONS.map(x => x.key);
  const tKeys = V.TRENDS.map(x => x.key);
  const vKeys = V.VHOOKS.map(x => x.key);
  for (const k of keys) {
    if (!EMAP[k]) ok(false, `${k} 没进 FORMAT_EMOTION（手动指定形态时调性会跑偏）`);
    if (!VMAP[k]) ok(false, `${k} 没进 FORMAT_VHOOK（第 1 镜会配到不搭的视觉钩子）`);
    if (!TMAP[k]) ok(false, `${k} 没进 FORMAT_TREND`);
  }
  for (const k of Object.keys(EMAP)) {
    if (eKeys.indexOf(EMAP[k][0]) < 0) ok(false, `${k} 的情绪映射不存在`, EMAP[k].join(','));
  }
  for (const k of Object.keys(TMAP)) {
    const bad = TMAP[k].filter(x => tKeys.indexOf(x) < 0);
    if (bad.length) ok(false, `${k} 的梗型映射不存在`, bad.join(','));
  }
  for (const k of Object.keys(VMAP)) {
    const bad = VMAP[k].filter(x => vKeys.indexOf(x) < 0);
    if (bad.length) ok(false, `${k} 的视觉钩子映射不存在`, bad.join(','));
  }
}

// ------------------------------------------------------------
sec('4) 品类优先级（CAT_ORDER）');
for (const cat of Object.keys(F.CAT_ORDER)) {
  const arr = F.CAT_ORDER[cat];
  if (!Array.isArray(arr) || arr.length < 6) ok(false, `${cat} 的候选形态少于 6 个`, (arr || []).length);
  const bad = arr.filter(k => keys.indexOf(k) < 0);
  if (bad.length) ok(false, `${cat} 引用了不存在的形态`, bad.join(','));
  const dup = arr.filter((k, i) => arr.indexOf(k) !== i);
  if (dup.length) ok(false, `${cat} 有重复形态`, dup.join(','));
}
const inOrder = new Set(Object.values(F.CAT_ORDER).flat());
const orphan = keys.filter(k => !inOrder.has(k));
ok(orphan.length === 0, '每个形态至少进一个品类的候选池，否则永远选不到', orphan.join(','));
ok((F.CAT_ORDER.default || []).length >= 6, 'default 兜底也要给足候选');

// ------------------------------------------------------------
sec('5) 8 个节拍全部可渲染（每个形态 × 两个真实商品）');
const SAMPLES = [
  { name: '不锈钢保温杯', sellingPoints: '保温 12 小时，杯盖不漏水' },
  { name: '纯棉中筒袜', sellingPoints: '纯棉透气，一包五双' }
];
for (const f of F.FORMATS) {
  for (const s of SAMPLES) {
    const i = input(s.name, { sellingPoints: s.sellingPoints, formatKey: f.key });
    let built;
    try { built = P.buildPrompt(i); } catch (e) { ok(false, `${f.key} × ${s.name} 生成提示词报错`, e.message); continue; }
    const tl = built.full.slice(built.full.indexOf('【时间轴分镜】'));
    const shots = (tl.match(/\d+%-\d+%（[^）]*）：/g) || []).length;
    if (shots !== 8) ok(false, `${f.key} × ${s.name} 分镜不是 8 段`, shots);
    if (/\{(goods|name|sell1|sell2|sell3|detail|hand|use|end|scene|light|cast|size|prop|endbit)\}/.test(built.full)) {
      ok(false, `${f.key} × ${s.name} 还有没替换的占位符`);
    }
    const dec = F.decide(i);
    if (dec.format.key !== f.key) ok(false, `${f.key} 手动指定后没有生效`, dec.format.key);
  }
}

// ------------------------------------------------------------
sec(`6) 首条请求长度（${F.FORMATS.length} 个形态 × 2 个商品，全都不许超 1250）`);
let maxLen = 0, maxWho = '';
for (const f of F.FORMATS) {
  for (const s of SAMPLES) {
    const i = input(s.name, { sellingPoints: s.sellingPoints, formatKey: f.key });
    let req = '';
    try { req = reqOf(i).req; } catch (e) { ok(false, `${f.key} × ${s.name} 首条构造报错`, e.message); continue; }
    if (req.length > maxLen) { maxLen = req.length; maxWho = `${f.key} × ${s.name}`; }
    if (req.length > CAP) ok(false, `${f.key} × ${s.name} 首条超限`, req.length);
    if (req.indexOf('直接按下面这') < 0) ok(false, `${f.key} × ${s.name} 首条没带逐镜引导句`);
  }
}
console.log(`  最长首条：${maxWho} ${maxLen} 字（硬上限 ${CAP}）`);

// ------------------------------------------------------------
sec('7) 新形态必须能被「用户真的写出来的卖点」触发');
const TRIGGER = [
  ['不锈钢保温杯', '我本来不信它能保温 12 小时', 'skeptic'],
  ['无线蓝牙耳机', '刚收到，开箱第一眼的质感很好', 'unbox'],
  ['洗衣凝珠', '和普通洗衣液对比，同样的量看谁洗得干净', 'versus'],
  ['电动牙刷', '每天早晚各刷一次，已经成了习惯', 'routine'],
  ['保湿面霜', '已经回购三次了，空瓶攒了一堆', 'receipt'],
  ['多功能切菜器', '一物多用，除了切丝还能切片切丁', 'fiveways'],
  ['筋膜枪', '拆开看内部电机和结构', 'teardown'],
  ['控油洗发水', '盲测，不看牌子猜哪只更好', 'blind'],
  ['盲盒摆件', '可爱的小玩意，摆一排在桌上', 'stopmotion'],
  ['机械键盘', '按键声音很脆，手感顺滑有阻尼', 'asmr'],
  ['纯棉中筒袜', '工厂源头直发，车间出货', 'factory'],
  ['家用美容仪', '有人问是不是智商税，正面回答一下', 'reply'],
  ['厨房净水器', '算下来一天不到一块钱', 'budget'],
  ['阳台晾衣杆', '每次晾被子都要搬凳子，特别费劲', 'problem']
];
for (const [n, s, want] of TRIGGER) {
  const got = F.decide(input(n, { sellingPoints: s })).format.key;
  ok(got === want, `「${n}」+「${s}」应走 ${want}`, got);
}

// ------------------------------------------------------------
sec('8) 触发词不许太泛：普通卖点不能被新形态抢走');
const GENERIC = [
  ['纯棉中筒袜', '轻便耐用，日常好打理', 'apparel 的袜子该走穿搭'],
  ['不锈钢保温杯', '容量大，容易清洗', '杯壶该走第一人称/居家'],
  ['四件套', '纯棉亲肤，柔软透气', '床品该走居家漫游/前后对比'],
  ['笔记本', '纸张厚实，写起来顺滑', '文具该走教程/第一人称']
];
for (const [n, s, why] of GENERIC) {
  const top = F.rankFormatsDetailed(input(n, { sellingPoints: s }))[0];
  ok(NEW14.indexOf(top.f.key) < 0, `泛卖点「${s}」不该把「${n}」推成 ${top.f.key}（${why}）`, top.f.key);
}

// ------------------------------------------------------------
sec('9) 结构与界面');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const missOpt = F.FORMATS.filter(f => html.indexOf(`value="${f.key}"`) < 0).map(f => f.key);
ok(missOpt.length === 0, '界面下拉必须列出全部形态（含 manual 指定）', missOpt.join(','));
const hooked = F.FORMATS.filter(f => f.hookInActs === true);
ok(hooked.length >= 20, '第一镜自带钩子的形态不少于 20 个', hooked.length);
const badHook = hooked.filter(f => String(f.acts[0] || '').length < 16);
ok(badHook.length === 0, 'hookInActs 的形态，第 1 镜必须写成具体画面（少于 16 字就是通用套话）', badHook.map(f => f.key).join(','));

// ------------------------------------------------------------
sec('10) 第 64 条：防护类商品（围裙 / 袖套 / 防尘罩）的拍法与穿戴');
{
  const PR = require('../lib/product');
  const WR = require('../lib/wear');
  const S = require('../lib/prompt-support');
  const sh = F.FORMATS.find(f => f.key === 'shield');
  ok(!!sh, '「防护实测」形态存在');
  ok(sh && sh.acts.length === 8, '防护实测也是 8 拍（不能少镜头）', sh && sh.acts.length);
  const actsTxt = sh ? sh.acts.join(' ') : '';
  ok(/外观/.test(actsTxt), '8 拍里必须有「站直看外观」这一镜', actsTxt.slice(0, 40));
  ok(/系|铺/.test(actsTxt), '8 拍里必须有「系上 / 铺好」这一镜');
  ok(/泼|撒/.test(actsTxt), '8 拍里必须有「泼 / 撒脏东西」这一镜（防污的证据）');
  ok(F.lookOf(sh).indexOf('主摄直出') < 0, '防护实测不能落兜底相机身份');
  ok(!!V.styleOf(sh, input('厨房防油污围裙', { sellingPoints: '防水防油' }), PR.analyze({ name: '厨房防油污围裙' })), '防护实测要有调性（情绪 × 梗型）');
  const pools = Object.keys(F.CAT_ORDER).filter(c => F.CAT_ORDER[c].indexOf('shield') >= 0);
  ok(pools.length >= 3, '防护实测至少要进 3 个品类的候选池', pools.join(','));

  // 有防护卖点 → 泼溅实测；没有 → 不硬做测试
  const withClaim = F.decide({ name: '厨房防油污围裙', sellingPoints: '防水防油，做饭不脏衣服', duration: 15, ratio: '9:16' }).format.key;
  ok(withClaim === 'shield', '写「防水防油」的围裙走防护实测', withClaim);
  const noClaim = F.decide({ name: '棉麻围裙', sellingPoints: '透气亲肤，系带宽不勒', duration: 15, ratio: '9:16' }).format.key;
  ok(noClaim !== 'shield', '没写防护卖点的围裙不该硬做泼溅测试', noClaim);

  // 穿戴部位：围裙在前身、袖套在小臂、洗衣液不是穿戴
  const partOf = (n) => { const a = PR.analyze({ name: n }); return WR.wearOf({ name: n, cat: a.cat, formLabel: a.formLabel, wear: a.wear }); };
  const apronW = partOf('厨房围裙');
  ok(apronW && apronW.key === 'apron', '围裙穿在「前身」（不是套袖子套腿的全身）', apronW && apronW.key);
  const sleeveW = partOf('厨房袖套');
  ok(sleeveW && sleeveW.key === 'forearm', '袖套只在小臂上', sleeveW && sleeveW.key);
  const bibW = partOf('防水围兜');
  ok(bibW && bibW.key === 'bib', '围兜在胸前（只有颈带，没有腰带）', bibW && bibW.key);
  const notWear = ['洗衣液', '洗衣机', '衣柜', '晾衣绳', '车衣', '键帽', '美甲', '鞋子收纳盒']
    .filter(n => { const a = PR.analyze({ name: n }); return WR.wearOf({ name: n, cat: a.cat, formLabel: a.formLabel, wear: a.wear }); });
  ok(notWear.length === 0, '名字里有穿戴字、但不是穿戴商品的不许套穿戴引导', notWear.join(','));

  // 场景跟着卖点走：围裙不只厨房（第 64 条，用户明确要求）
  const P0 = { duration: 15, ratio: '9:16' }, V0 = { lightSuffix: '', sceneSuffix: '' };
  const sceneOf = (sp) => S.buildPlan(Object.assign({ name: '厨房防油污围裙', sellingPoints: sp }, P0), V0).p;
  ok(/灶台/.test(sceneOf('防水防油，做饭不脏衣服').scene), '卖点写「防油」→ 灶台', sceneOf('防水防油').scene);
  ok(/打扫|客厅/.test(sceneOf('防尘挡灰，大扫除不呛').scene), '卖点写「防尘」→ 打扫现场', sceneOf('防尘挡灰').scene);
  ok(/水槽/.test(sceneOf('防水，洗碗不溅湿衣服').scene), '卖点写「防水洗碗」→ 水槽', sceneOf('防水洗碗').scene);

  // 洗衣类不能套用「喷头 + 泡沫」的厨房去污模板
  const lb = S.buildPlan(Object.assign({ name: '洗衣凝珠', sellingPoints: '一颗洗一桶' }, P0), V0).p;
  ok(!/喷头|泡沫/.test(String(lb.hand) + String(lb.use)), '洗衣凝珠不该写成「喷头对准油污、泡沫覆盖」', String(lb.hand).slice(0, 30));
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
