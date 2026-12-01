// 现实生活逻辑层回归（第 60 条，2026-12-01）
//
// 这一套守的是「柔性协同」，不是「锁死」：
//  1) 规则命中正确（含排除词：袜子收纳盒 ≠ 袜子、连帽卫衣 ≠ 帽子、笔记本电脑 ≠ 纸质本）；
//  2) 形态选择完全自由 —— formPenalty 恒 0、不同商品形态多样、不被场景锁成同一个；
//  3) 现实逻辑五处贯通（首条 / 本地提示词 / AI 任务书 / 写盘脚本 / 分镜卡）；
//  4) 措辞必须是协同（一起满足 / 不是换掉场景），不许出现「全片只在…拍 / 场景纪律 / 最高优先级」；
//  5) 首条 ≤ 1250 字（第 52 条硬上限），超了由 pipeline.capRequest 砍重复信息；
//  6) 全品类兜底四字段齐全，不许有品类落到「什么都没说」。
//
// 跑法：node _t/test-scene.js
const Module = require('module');
const _load = Module._load;
Module._load = function (req) {
  if (req === 'electron') return { clipboard: { writeText() {}, readText() { return ''; } }, app: { getPath: () => '' } };
  return _load.apply(this, arguments);
};

const P = require('../lib/prompt');
const F = require('../lib/formats');
const S = require('../lib/scene');
const B = require('../lib/prompt');
const prod = require('../lib/product');
const { Pipeline } = require('../lib/pipeline');
const Pl = Object.create(Pipeline.prototype);   // 只借原型方法，不跑构造函数

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) pass++; else { fail++; console.log('  ✗ ' + m + (extra ? '\n      ' + String(extra).slice(0, 320) : '')); } };
const sec = s => console.log('\n' + s);

function input(name, extra = {}) {
  return {
    name, category: '', sellingPoints: '轻便耐用，日常好打理', audience: '上班族', scene: '',
    duration: 15, ratio: '9:16', noText: true, noVoice: true, audio: '', formatKey: '', variant: 0,
    ...extra
  };
}

function run(name, extra) {
  const i = input(name, extra);
  const p = prod.analyze(i);
  const sc = S.sceneOf(i, p);
  const built = P.buildPrompt(i);
  const brief = P.buildVideoBrief(i);
  const db = P.buildDoubaoBrief(i);
  const script = B.buildScript(i);
  const clips = B.buildClips(i);
  const req = Pl.buildVideoRequest({ params: { ...i, duration: 15 }, prompt: built.full }, name, '9:16');
  const dbTxt = typeof db === 'string' ? db : JSON.stringify(db);
  return { i, p, sc, built, brief, dbTxt, script, clipsTxt: JSON.stringify(clips), req };
}

// 锁死措辞：出现任何一个都说明「又退回第 59 条了」
const LOCK = /全片只在|以场景纪律为准|场景纪律|最高优先级|比下面形态自带[^。]*优先|只能在[^，。；]*(拍|出现)/;

// ------------------------------------------------------------
sec('1) 商品 → 现实逻辑规则命中（含排除词）');
const HIT = [
  ['纯棉中筒袜', 'socks'], ['红绿条纹长筒袜', 'socks'],
  ['厨房围裙', 'apron'], ['四件套', 'bedding'],
  ['不粘炒锅', 'kitchen'], ['车载手机支架', 'car'], ['帐篷', 'outdoor'],
  ['中性笔', 'stationery'], ['猫爬架', 'pet'], ['台灯', 'lighting'],
  ['拖把', 'cleaning'], ['手机壳', 'phoneacc'], ['珍珠耳钉', 'jewelry'],
  ['万圣节面具', 'headwear'], ['香薰蜡烛', 'fragrance'], ['口红', 'beauty'],
  ['坚果零食', 'food'], ['保温杯', 'drink'], ['红酒', 'drink'], ['绘本', 'book'],
  ['圣诞礼盒', 'gift'], ['蜘蛛侠蛛网发射器玩具', 'toy'], ['婴儿背带', 'maternal'],
  ['瑜伽垫', 'sports'], ['电钻', 'tool'], ['蓝牙耳机', 'digital'], ['窗帘', 'textile'],
  ['花盆', 'garden'], ['纯棉睡衣', 'underwear'], ['运动跑鞋', 'shoes'],
  ['扫地机器人', 'cat:appliance'], ['按摩仪', 'cat:health'], ['某某牌神秘新物种', 'cat:default']
];
for (const [n, key] of HIT) {
  const sc = run(n).sc;
  ok(sc.key === key, `「${n}」应命中 ${key}，实际 ${sc.key}`, JSON.stringify({ where: sc.where, logic: sc.logic }).slice(0, 200));
}
// 排除词：这几个是最容易被字面带跑的
ok(run('袜子收纳盒').sc.key === 'storage', '袜子收纳盒是收纳，不是袜子（「收纳」排除优先）');
ok(run('牙刷收纳盒').sc.key === 'storage', '牙刷收纳盒是收纳，不是洗漱用品');
ok(run('连帽卫衣').sc.key === 'apparel', '连帽卫衣是服饰，不是帽子（product 会把它的 form 标成 hat）');
ok(run('键盘缝隙刷').sc.key === 'cleaning', '键盘缝隙刷是清洁，不是厨具/文具（「刷」不带跑）');
ok(run('笔记本电脑').sc.key === 'digital', '笔记本电脑是数码，不是纸质本（「笔记本」不带跑）');

// ------------------------------------------------------------
sec('2) 形态选择完全自由（不许再锁死）');
ok(S.formPenalty('street', { places: ['home'] }) === 0, 'formPenalty 必须恒为 0：形态不因「商品该在哪」扣分');
ok(S.formPenalty('test', { places: ['bedroom'] }) === 0, 'formPenalty 对任何形态都不扣分（含硬核实测）');
ok(S.formPenalty('cinematic', {}) === 0, 'formPenalty 对空场景也不扣分');
const keys = ['纯棉中筒袜', '纯棉睡衣', '运动跑鞋', '万圣节面具', '解压捏捏乐', '珍珠耳钉']
  .map(n => F.decide(input(n)).format.key);
ok(new Set(keys).size >= 3, '不同商品的形态应有多样性（不被场景锁成同一个）', keys.join(', '));
ok(keys.includes('ootd') || keys.includes('skit') || keys.includes('ugc'), '袜子/睡衣这类仍可走生活化形态（不被强行改成室内试穿模板）', keys.join(', '));

// ------------------------------------------------------------
sec('3) 现实逻辑五处贯通 + 无锁死措辞 + 首条 ≤1250');
const WIRE = [
  '纯棉中筒袜', '厨房围裙', '四件套', '车载手机支架', '帐篷', '珍珠耳钉',
  '蜘蛛侠蛛网发射器玩具', '扫地机器人', '按摩仪', '某某牌神秘新物种'
];
for (const n of WIRE) {
  const r = run(n);
  const all = [r.req, r.built.full, r.dbTxt, r.script.text, r.clipsTxt].join(' ');
  ok(r.req.includes('现实逻辑'), `「${n}」首条请求要带现实逻辑`);
  ok(r.built.full.includes('现实逻辑'), `「${n}」本地提示词要带现实逻辑`);
  ok(r.dbTxt.includes('现实逻辑'), `「${n}」AI 任务书要带现实逻辑`);
  ok(r.script.text.includes('现实逻辑'), `「${n}」写盘脚本要带现实逻辑`);
  ok(r.clipsTxt.includes('现实逻辑'), `「${n}」分镜卡要带现实逻辑`);
  ok(!LOCK.test(all), `「${n}」不许出现「全片只在…拍 / 场景纪律 / 最高优先级」这类锁死措辞`, all.match(LOCK));
  ok(r.req.length <= 1250, `「${n}」首条应 ≤1250 字（实际 ${r.req.length}）`);
}

// ------------------------------------------------------------
sec('4) 关键现实逻辑：袜子出门穿鞋 / 围裙灶台 / 床品在床上 / 车载在车里 / 耳饰真人比例');
const sock = run('纯棉中筒袜');
ok(/穿鞋/.test(sock.req), '袜子首条必须说「出门要再穿鞋」', sock.brief.reality);
ok(/别光脚|不要光脚/.test(sock.req), '袜子首条必须说「别光脚 / 别只穿袜踩地」', sock.brief.reality);
ok(/穿好鞋|穿鞋/.test(sock.built.full) && /户外/.test(sock.built.full), '袜子本地提示词要写「户外镜头脚上有鞋」');
const apron = run('厨房围裙');
ok(/灶台|下厨|做饭/.test(apron.req), '围裙首条必须落在灶台 / 下厨', apron.brief.reality);
ok(/别当裙子|不要穿出门|别穿.*出门/.test(apron.req + apron.built.full), '围裙要写「别当裙子穿出门」（状态级常识）');
const bed = run('四件套');
ok(/床/.test(bed.req), '床品首条必须落在床上', bed.brief.reality);
const car = run('车载手机支架');
ok(/车里|车内/.test(car.req), '车载首条必须在车里', car.brief.reality);
const ear = run('珍珠耳钉');
ok(/真人比例/.test(ear.req), '耳饰首条必须写真人比例', ear.brief.reality);
const toy = run('蜘蛛侠蛛网发射器玩具');
ok(/真实尺寸|巨物/.test(toy.req), '玩具首条必须写真实尺寸 / 别当巨物', toy.brief.reality);

// ------------------------------------------------------------
sec('5) 协同措辞：一起满足，不是覆盖、不是换场景');
ok(/一起满足/.test(sock.built.full) || /一起满足/.test(sock.dbTxt), '现实逻辑段要写「一起满足」');
ok(/不是让你换掉场景/.test(sock.built.full) || /不是让你换掉场景/.test(sock.dbTxt), '现实逻辑段要明确「不是让你换掉场景」');
ok(!/优先/.test(sock.brief.reality), '首条现实逻辑短句里不许出现「优先」');
const userScene = run('纯棉中筒袜', { scene: '城市街道漫步' });
ok(/城市街道漫步/.test(userScene.built.full), '用户指定场景必须保留（不能被现实逻辑覆盖）');
ok(userScene.req.includes('现实逻辑') && /穿鞋/.test(userScene.req), '用户指定户外场景时，现实逻辑（出门穿鞋）仍要协同进去');
ok(!LOCK.test(userScene.req), '用户指定场景时也不能退回锁死措辞');

// ------------------------------------------------------------
sec('6) 全品类兜底完整（四字段齐全 + 首条短句够短）');
for (const k of Object.keys(S.CAT_RULE)) {
  const c = S.CAT_RULE[k];
  ok(!!(c.where && c.logic && c.reality && c.short), `品类兜底「${k}」四字段必须齐全`);
  ok(String(c.short).length <= 30, `品类兜底「${k}」首条短句 ≤30 字（实际 ${String(c.short).length}）`, c.short);
}
for (const r of S.RULES) {
  ok(!!(r.key && r.re && r.where && r.logic && r.reality && r.short), `专属规则「${r && r.key}」六字段必须齐全`);
  ok(String(r.short).length <= 40, `专属规则「${r.key}」首条短句 ≤40 字（实际 ${String(r.short).length}）`, r.short);
}

// ------------------------------------------------------------
sec('7) 全量首条字数（38 个真实商品名，一个都不许超 1250）');
const ALL = [
  '纯棉中筒袜', '连帽卫衣', '连衣裙', '牛仔裤', '运动跑鞋', '纯棉睡衣', '珍珠耳钉', '防蓝光眼镜',
  '万圣节面具', '圣诞礼盒', '口红', '坚果零食', '螺蛳粉', '保温杯', '红酒', '不粘炒锅', '空气炸锅',
  '四件套', '窗帘', '扫地机器人', '蓝牙耳机', '手机壳', '机械键盘', '瑜伽垫', '猫爬架', '狗牵引绳',
  '中性笔', '蜘蛛侠蛛网发射器玩具', '车载手机支架', '按摩仪', '花盆', '电钻', '婴儿背带', '拖把',
  '键盘缝隙刷', '绘本', '解压捏捏乐', '某某牌神秘新物种'
];
let maxLen = 0, maxName = '';
for (const n of ALL) {
  const r = run(n);
  if (r.req.length > maxLen) { maxLen = r.req.length; maxName = n; }
  ok(r.req.length <= 1250, `「${n}」首条 ≤1250（实际 ${r.req.length}）`);
  ok(r.req.includes('现实逻辑'), `「${n}」首条必须带现实逻辑（全品类覆盖）`);
}
console.log(`  最长首条：${maxName} ${maxLen} 字（硬上限 1250）`);

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
