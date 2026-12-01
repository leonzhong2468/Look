// 鞋履细分口径回归（第 61 条，2026-12-01）
//
// 起因：用户输入「凉拖」，界面回「没认出「凉拖」是什么品类」，出来的是通用拍法。
// 追下去发现不是缺一个词，而是同一套鞋类判断被抄了五遍（词表 / 形态 / 穿戴 / 场景 / 用途），
// 补了词库，另外四处照样认不出，链路就断。
//
// 这一套守的就是「严谨归纳 + 各环节一致」：
//  1) 分类表：凉拖 / 人字拖 / 穆勒 / 洞洞鞋 = 拖鞋（可外穿）；棉拖 / 浴室拖 = 拖鞋（居家）；
//     凉鞋 / 运动鞋 / 靴 = 鞋；拖把 / 鞋垫 / 拖鞋收纳架 = 根本不是穿在脚上的；
//  2) 五层一致：同一个商品名，品类 / 形态 / 穿戴部位 / 场景 / 用途 必须指向同一件事；
//  3) 措辞：拖鞋不许出现「系鞋带 / 拉鞋舌」，鞋袜耳饰不许出现「从衣架上抽出 / 衣摆随步伐」；
//  4) 首条 ≤ 1250 字。
//
// 跑法：node _t/test-footwear.js
const Module = require('module');
const _load = Module._load;
Module._load = function (req) {
  if (req === 'electron') return { clipboard: { writeText() {}, readText() { return ''; } }, app: { getPath: () => '' } };
  return _load.apply(this, arguments);
};

const FW = require('../lib/footwear');
const P = require('../lib/prompt');
const F = require('../lib/formats');
const S = require('../lib/scene');
const W = require('../lib/wear');
const B = require('../lib/prompt');
const prod = require('../lib/product');
const { Pipeline } = require('../lib/pipeline');
const Pl = Object.create(Pipeline.prototype);

let pass = 0, fail = 0;
const ok = (c, m, extra) => {
  if (c) pass++;
  else { fail++; console.log('  ✗ ' + m + (extra ? '\n      ' + String(extra).slice(0, 320) : '')); }
};
const sec = s => console.log('\n' + s);

const input = (name, extra = {}) => ({
  name, category: '', sellingPoints: '防滑耐磨，踩着软', audience: '', scene: '',
  duration: 15, ratio: '9:16', noText: true, noVoice: true, audio: '', formatKey: '', variant: 0,
  ...extra
});

function run(name) {
  const i = input(name);
  const p = prod.analyze(i);
  const built = P.buildPrompt(i);
  const brief = P.buildVideoBrief(i);
  const db = P.buildDoubaoBrief(i);
  const dbTxt = typeof db === 'string' ? db : JSON.stringify(db);
  const script = B.buildScript(i);
  const clips = JSON.stringify(B.buildClips(i));
  const req = Pl.buildVideoRequest({ params: { ...i, duration: 15 }, prompt: built.full }, name, '9:16');
  return { i, p, built, brief, dbTxt, script: script.text, clips, req, scene: S.sceneOf(i, p), wear: W.wearOf(p) };
}

// ------------------------------------------------------------
sec('1) 分类表：名字 → 归类（严谨归纳，不按名字长度凑）');
const TABLE = [
  ['凉拖', 'slipper-out'], ['凉拖鞋', 'slipper-out'], ['厚底凉拖', 'slipper-out'],
  ['人字拖', 'slipper-out'], ['一字拖', 'slipper-out'], ['夹趾拖', 'slipper-out'],
  ['穆勒鞋', 'slipper-out'], ['洞洞鞋', 'slipper-out'], ['沙滩拖鞋', 'slipper-out'],
  ['棉拖', 'slipper-in'], ['棉拖鞋', 'slipper-in'], ['浴室拖鞋', 'slipper-in'],
  ['居家拖鞋', 'slipper-in'], ['毛绒拖鞋', 'slipper-in'], ['一次性拖鞋', 'slipper-in'],
  ['拖鞋', 'slipper'],
  ['凉鞋', 'shoe'], ['运动跑鞋', 'shoe'], ['帆布鞋', 'shoe'], ['马丁靴', 'shoe'], ['雪地靴', 'shoe'],
  ['拖把', ''], ['拖布', ''], ['拖车', ''], ['拖线板', ''], ['鞋垫', ''], ['鞋拔', ''],
  ['拖鞋收纳架', ''], ['鞋柜', '']
];
for (const [name, want] of TABLE) {
  ok(FW.kindOf(name) === want, `${name} 应归 ${want || '非鞋类'}，实际 ${FW.kindOf(name) || '非鞋类'}`);
}

// ------------------------------------------------------------
sec('2) 五层一致：品类 / 形态 / 穿戴 / 场景 / 用途 说的是同一件事');
const GOODS = [
  ['凉拖', 'slipper', 'slipper-out'], ['厚底凉拖', 'slipper', 'slipper-out'],
  ['人字拖', 'slipper', 'slipper-out'], ['洞洞鞋', 'slipper', 'slipper-out'],
  ['棉拖', 'slipper', 'slipper'], ['浴室拖鞋', 'slipper', 'slipper'],
  ['拖鞋', 'slipper', 'slipper'],
  ['凉鞋', 'shoe', 'shoes'], ['运动跑鞋', 'shoe', 'shoes'], ['马丁靴', 'shoe', 'shoes']
];
for (const [name, formKey, sceneKey] of GOODS) {
  const r = run(name);
  // 品类允许 apparel / sports（运动跑鞋、攀岩鞋被「运动」带进 sports 是合理的），
  // 但形态 / 穿戴 / 场景必须都说「这是穿在脚上的鞋」。
  ok(r.p.cat === 'apparel' || r.p.cat === 'sports', `${name} 品类应是鞋履或运动，实际 ${r.p.cat}`);
  ok(r.p.form === formKey, `${name} 形态应是 ${formKey}，实际 ${r.p.form || '空'}`);
  ok(r.wear && r.wear.key === 'foot', `${name} 穿戴部位应是脚部，实际 ${(r.wear && r.wear.key) || '空'}`);
  ok(r.scene.key === sceneKey, `${name} 场景口径应是 ${sceneKey}，实际 ${r.scene.key}`);
  if (formKey === 'slipper') {
    ok(/拖鞋|光脚/.test(r.built.full), `${name} 本地提示词要写清它是踩进去就走的（拖鞋类）`);
  } else {
    ok(/穿上|穿进|系/.test(r.built.full), `${name} 本地提示词要写清它是穿在脚上的（鞋类）`);
  }
  ok(/防滑|踩|走/.test(r.req), `${name} 首条要带「踩进去 / 走」这类真实用法`);
}

// ------------------------------------------------------------
sec('3) 措辞：拖鞋不许出现鞋带鞋舌，穿戴类不许出现服装专用句');
const LACE = /系好鞋带|拉一下鞋舌|鞋带或魔术贴|系上鞋带/;
for (const name of ['凉拖', '拖鞋', '棉拖', '人字拖', '洞洞鞋']) {
  const r = run(name);
  const all = [r.req, r.built.full, r.dbTxt, r.script, r.clips].join(' ');
  ok(!LACE.test(all), `${name} 五处输出不许出现「系鞋带 / 拉鞋舌」`, all.match(LACE) && all.match(LACE)[0]);
}
const CLOTH = /从衣架上抽出|衣摆随步伐|跟着衣服甩到身上|直接上身|整套造型/;
for (const name of ['凉拖', '人字拖', '纯棉中筒袜', '珍珠耳钉', '防蓝光眼镜']) {
  const r = run(name);
  const all = [r.req, r.built.full, r.dbTxt, r.script, r.clips].join(' ');
  ok(!CLOTH.test(all), `${name} 不许出现服装专用措辞（衣架 / 衣摆 / 上身）`, all.match(CLOTH) && all.match(CLOTH)[0]);
}
// 衣服本身仍然要保留「上身」语义，别为了改鞋把衣服改坏
{
  const r = run('连衣裙');
  ok(/从衣架上抽出|直接上身/.test(r.built.full + r.req), '连衣裙仍按衣服写（衣架 / 上身），没有被鞋的改写误伤');
}

// ------------------------------------------------------------
sec('4) 反例：名字里带「拖 / 鞋」但不是穿在脚上的，不许被卷进鞋类');
for (const name of ['拖把', '拖布', '拖车', '拖把桶', '平板拖把', '拖鞋收纳架', '鞋垫', '鞋柜']) {
  const r = run(name);
  ok(r.p.form !== 'slipper' && r.p.form !== 'shoe', `${name} 不许判成拖鞋/鞋形态，实际 ${r.p.form || '空'}`);
  ok(!(r.wear && r.wear.key === 'foot'), `${name} 不许判成穿在脚上，实际 ${(r.wear && r.wear.key) || '空'}`);
}

// ------------------------------------------------------------
sec('5) 首条字数 ≤ 1250（第 52 条硬上限）');
let maxLen = 0, maxName = '';
for (const name of ['凉拖', '厚底凉拖', '人字拖', '一字拖', '穆勒鞋', '洞洞鞋', '棉拖', '浴室拖鞋', '居家拖鞋', '凉鞋', '运动跑鞋', '马丁靴']) {
  const r = run(name);
  if (r.req.length > maxLen) { maxLen = r.req.length; maxName = name; }
  ok(r.req.length <= 1250, `${name} 首条 ${r.req.length} 字超上限`, r.req.length);
}
console.log(`  最长首条：${maxName} ${maxLen} 字（硬上限 1250）`);

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
