// 全链路自检（第 52 条）：商品名 → 品类 → 形态 → 穿戴 → 本地提示词 → 首条请求 → 豆包任务书
// 不联网、不启程序，纯函数串起来跑。任一段掉线都会在这里暴露（比如 audio 白名单漏字段、
// wear 只在提示词里生效却忘了进首条请求）。
// pipeline → driver 顶层引了 electron 的 clipboard；测试只要纯函数，直接塞个空实现
const Module = require('module');
const _load = Module._load;
Module._load = function (req) {
  if (req === 'electron') return { clipboard: { writeText() {}, readText() { return ''; } }, app: { getPath: () => '' } };
  return _load.apply(this, arguments);
};

const prompt = require('../lib/prompt');
const catalog = require('../lib/catalog');
const wear = require('../lib/wear');
const { Pipeline } = require('../lib/pipeline');

const P = Object.create(Pipeline.prototype); // 只借原型方法，不跑构造函数（不碰 host）

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) { pass++; } else { fail++; console.log('  ✗ ' + m + (extra ? '\n      ' + String(extra).slice(0, 300) : '')); } };
const sec = (s) => console.log('\n' + s);

// 用「本地模板」跑完整流程，返回 {look, full, brief, req}
function run(name, opts = {}) {
  const input = {
    name,
    category: opts.category || '',
    sellingPoints: opts.sellingPoints || '轻便耐用，日常好打理',
    audience: opts.audience || '上班族',
    scene: opts.scene || '',
    duration: 15, ratio: '9:16',
    noText: true, noVoice: true,
    audio: opts.audio || '',
    formatKey: opts.formatKey || '',
    variant: 0
  };
  const look = prompt.previewLook(input);
  const built = prompt.buildPrompt(input);
  const brief = prompt.buildVideoBrief(input);
  const t = { params: { ...input, duration: 15 }, prompt: built.full };
  const req = P.buildVideoRequest(t, name, '9:16');
  return { input, look, built, brief, req };
}

const CASES = [
  { n: '纯棉中筒袜', cat: 'apparel', wearPart: '小腿', audio: '' },
  { n: '万圣节面具', cat: 'festival', wearPart: '面部', audio: 'sfx' },
  // 口径变更（重建版第 64 条）：围裙是「前身系戴」，不再当连衣裙/全身；
  // 禁令也从「不许户外」改成「不当裙子穿出门」（后厨、摊位、阳台、打扫现场都合理）。
  { n: '厨房围裙', cat: 'kitchen', wearPart: '前身', audio: 'bgm', apronBan: true },
  { n: '拖把扫把收纳架', cat: 'home', wearPart: '', audio: '' },
  { n: '珍珠耳环', cat: 'jewelry', wearPart: '耳部', audio: 'bgm', earScale: true },
  { n: '蓝牙耳机', cat: 'digital', wearPart: '', audio: '' },
  { n: '某某牌神秘新物种', cat: '', wearPart: '', audio: '', unknown: true }
];

sec('1) 商品名 → 品类 → 形态 → 穿戴');
for (const c of CASES) {
  const r = run(c.n, { audio: c.audio });
  const got = r.look.cat || r.look.category || '';
  const fkey = (r.look.format && (r.look.format.key || r.look.format.name)) || '';
  console.log(`  ${c.n} → 品类 ${got} · 形态 ${fkey || r.look.formatKey || '?'} · 穿戴 ${r.built.meta.wear || '无'}`);
  if (c.cat) ok(got === c.cat, `「${c.n}」应判 ${c.cat}，实际 ${got}`);
  if (c.unknown) ok(!!r.look.unknownCat, '认不出的商品应标 unknownCat（用于自动转豆包当导演）');
  if (c.wearPart) {
    const w = wear.wearOf({ name: c.n, cat: got, form: fkey });
    ok(w && w.label && w.label.includes(c.wearPart), `「${c.n}」穿戴部位应含「${c.wearPart}」`, w && w.label);
    ok(r.built.meta.wear, `「${c.n}」本地提示词 meta.wear 应非空`);
    ok(/# 无|无$/.test('') || r.built.full.includes('穿戴引导'), `「${c.n}」提示词应有【穿戴引导】段`);
    ok(/穿戴[:：]/.test(r.req), `「${c.n}」首条请求应带「穿戴：」说明`, r.req.slice(0, 400));
    ok(/从第 1 个镜头起就有人体部位入画/.test(r.req), `「${c.n}」首条请求应要求第 1 镜就有人体部位`);
    ok(!/前 4 个镜头只拍产品本身/.test(r.req), `「${c.n}」首条请求不能同时写「前 4 镜只拍产品」（会自相矛盾）`);
  } else {
    ok(!/从第 1 个镜头起就有人体部位入画/.test(r.req) || c.n === '蓝牙耳机', `「${c.n}」非穿戴类不该强塞穿戴纪律`);
  }
  if (c.apronBan) ok(/裙子/.test(r.built.full) && /不要|禁止|避免/.test(r.built.full), '围裙提示词应有「不要当裙子穿出门」类约束（劳动场景仍允许）');
}

sec('2) 音频三档 → 本地提示词 / 首条请求 / 任务书 三处一致');
for (const [mode, label] of [['', '不勾（默认）'], ['sfx', '只要音效'], ['bgm', '只要背景音乐']]) {
  const r = run('纯棉中筒袜', { audio: mode });
  const full = r.built.full, req = r.req;
  if (mode === 'sfx') {
    ok(/只要音效/.test(full), 'sfx：提示词【声音设计】应写「只要音效」');
    ok(/声音只要音效/.test(req), 'sfx：首条请求应写「声音只要音效」');
    ok(!/必须有真实人声底噪/.test(full), 'sfx：不能同时要求「真实人声底噪」（自相矛盾）');
    ok(!/(铺一条|放一段|轻快)背景音乐/.test(full), 'sfx：不该再要求铺背景音乐（只允许「不放背景音乐」这种否定表述）');
  } else if (mode === 'bgm') {
    ok(/只要背景音乐|只有背景音乐/.test(full), 'bgm：提示词应写「只要背景音乐」');
    ok(/声音只要背景音乐/.test(req), 'bgm：首条请求应写「声音只要背景音乐」');
    ok(!/必须有真实人声底噪/.test(full), 'bgm：不能同时要求「真实人声底噪」');
  } else {
    ok(/背景音乐/.test(req), '默认：首条请求应有默认声音要求');
  }
  console.log(`  ${label}：提示词 ${/只要音效/.test(full) ? '音效' : (/只要背景音乐/.test(full) ? '纯音乐' : '默认')} / 首条 ${/声音只要音效/.test(req) ? '音效' : (/声音只要背景音乐/.test(req) ? '纯音乐' : '默认')}`);
}
// 白名单：ext.js 必须透传 audio，否则前端勾了等于没勾
const extSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'lib', 'ext.js'), 'utf-8');
ok(/audio:\s*\(params\.audio === 'sfx' \|\| params\.audio === 'bgm'\)/.test(extSrc), 'ext.js 的 tasks:create 白名单必须含 audio（否则勾选丢失）');
const uiSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'task-ui.js'), 'utf-8');
ok(/audio:\s*\(\$?\('fSfxOnly'\)/.test(uiSrc) || /audio:.*fSfxOnly/.test(uiSrc)
  || (/const audio = \(\$\('fSfxOnly'\)/.test(uiSrc) && /noText, noVoice, noAmbient, audio/.test(uiSrc)),
  'task-ui 必须把两个勾选收进 params.audio');
ok(/fSfxOnly/.test(uiSrc) && /fBgmOnly/.test(uiSrc), 'task-ui 必须有 sfx/bgm 互斥逻辑');

sec('3) 首条请求结构（出片成败的关键）');
const r1 = run('纯棉中筒袜');
ok(/^请生成一个 15 秒 9:16 竖屏的「纯棉中筒袜」带货 ai 视频/.test(r1.req), '首条第一句必须是「请生成一个 X 秒 9:16 竖屏的「商品」带货 ai 视频」');
const shotLines = r1.req.split('\n').filter(l => /^\d+\.\s/.test(l));
ok(shotLines.length >= 4, `首条必须带 ≥4 条逐镜正文（实际 ${shotLines.length} 条）`);
ok(/直接按下面这 \d+ 个镜头拍/.test(r1.req), '首条必须有「直接按下面这 N 个镜头拍」引导句');
ok(!/【[^】]+】/.test(r1.req), '首条不许出现【】结构化标题（会被当成写方案）');
ok(/严格一致/.test(r1.req) && /不穿模/.test(r1.req), '首条必须有参考图一致性约束');
ok(/最后一个镜头定格收尾/.test(r1.req), '首条必须有末镜定格');
ok(!/分镜表格/.test(r1.req.split('\n')[0]), '开头不能提「分镜表格」（除了禁止语）');
ok(r1.req.length <= 1250, `首条长度应 ≤1250 字（超过就该砍段，实际 ${r1.req.length}）`);
// 音频行不能在首条出现两次（第 52 条自检发现的重复）
ok((r1.req.match(/声音只要音效/g) || []).length <= 1, `「声音只要音效」在首条里只能出现一次（实际 ${(r1.req.match(/声音只要音效/g) || []).length} 次）`);
ok(/穿戴[:：]/.test(r1.req) && !/使用顺序：/.test(r1.req), '穿戴类首条：有「穿戴」段、不重复「使用顺序」段');
// 第 55 条：耳钉 / 耳环「太大」的真机反馈，首条必须有真人比例约束
const earR = run('珍珠耳环', { audio: 'bgm' });
ok(/耳钉直径约等于耳垂宽/.test(earR.req), '珍珠耳环首条必须写真人耳饰比例（用户实测太大）');

// 第 60 条：现实逻辑（穿袜 → 穿鞋 → 出门这类生活常识）必须进首条，
// 且不许退回第 59 条那种「全片只在 X 拍 / 场景纪律 / 最高优先级」的锁死措辞。
ok(/现实逻辑：/.test(r1.req), '首条必须带「现实逻辑：」（袜子出门要穿鞋这类生活常识）');
ok(/穿鞋/.test(r1.req) && /别光脚/.test(r1.req), '袜子首条必须写「出门要再穿鞋、别光脚或只穿袜踩地」');
ok(!/全片只在|以场景纪律为准|场景纪律|最高优先级/.test(r1.req), '首条不许出现锁死措辞（全片只在…拍 / 场景纪律 / 最高优先级）');

sec('4) 探针版本三处对齐');
const promptSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'lib', 'prompt.js'), 'utf-8');
const promptSupportSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'lib', 'prompt-support.js'), 'utf-8');
const paSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'lib', 'page-agent.js'), 'utf-8');
const dvSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'lib', 'driver.js'), 'utf-8');
const vNum = (paSrc.match(/v:\s*(\d+)/) || [])[1];
ok(vNum === '23', `探针版本应为 23，实际 ${vNum}`);
ok(paSrc.includes(`__DB.v >= ${vNum}`), `注入守卫必须与版本号一致（>= ${vNum}）`);
ok(dvSrc.includes('lastMineHasImage') && dvSrc.includes('chatImages'), 'driver 必须透传 lastMineHasImage / chatImages');
const plSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'lib', 'pipeline.js'), 'utf-8');
ok(/'yes'/.test(plSrc) && /'unknown'/.test(plSrc) && /'no'/.test(plSrc), 'pipeline 的图片判据必须是三态 yes/no/unknown');

sec('5) 词库规模与性能');
console.log(`  词库 ${catalog.size()} 条 · match 未知词耗时 ${(() => { const t0 = process.hrtime.bigint(); for (let i = 0; i < 1000; i++) catalog.match('完全不存在的商品名' + i); return (Number(process.hrtime.bigint() - t0) / 1e6 / 1000).toFixed(3); })()} ms/次`);
ok(catalog.size() >= 18000, `词库应 ≥18000 条（第 56 / 62 条补公开类目表与质量审计），实际 ${catalog.size()}`);
ok(catalog.match('蛛网发射器').cat === 'toy', '蛛网发射器 → 玩具');
ok(catalog.match('牙膏牙刷收纳盒').cat === 'home', '牙膏牙刷收纳盒 → 家居');
ok(catalog.duplicates().length === 0, `词库不应有跨类重复，实际 ${catalog.duplicates().length} 条`, JSON.stringify(catalog.duplicates().slice(0, 5)));

sec('6) Look 独有：按形态的开场钩子 + 其他视频也认音频');
// 第 41-52 条合并时，Look 更细的「按形态钩子表」一度被旧项目的通用表盖掉，
// 结果耳机/吸尘器/鞋都退回同一句通用钩子（不报错，只是变平庸）。这里钉死几条。
const hookOf = (n) => {
  const r = prompt.buildPrompt({ name: n, sellingPoints: '', duration: 15, ratio: '9:16' });
  return String(((r.meta.beats || [])[0] || {}).act || '');
};
ok(/抽走/.test(hookOf('蓝牙耳机')), '耳机开场钩子是「噪音被抽走」那条（不是通用钩子）');
ok(/吸走/.test(hookOf('吸尘器')), '吸尘器开场钩子是「碎屑被吸走」那条');
ok(/踩进去|鞋底/.test(hookOf('运动鞋')), '鞋开场钩子是「踩进去那一下」那条');
// 第 74 条合并后 Look 的提示词层按职责拆成 prompt-data/prompt-support；
// 断言改为语义口径：表里确实有 28 条形态钩子，且 pickHook 真的读它（不是只检查某一个文件里的字面写法）。
const hookRules = require('../lib/prompt-data').HOOK_FORM_RULES;
ok(Array.isArray(hookRules) && hookRules.length >= 28, '按形态的钩子表至少有 28 条（在 prompt-data 里，不再写死在 prompt.js）');
ok(/HOOK_FORM_RULES/.test(promptSupportSrc) && /pickHook/.test(promptSupportSrc), 'pickHook 仍从同一张表按形态取开场钩子');
// 「其他视频」的勾选在同一块表单里，也必须认 sfx / bgm，否则勾了等于没勾
const otherSfx = prompt.buildOtherRequest({ videoKind: 't2v', prompt: '一个杯子转圈', duration: 10, ratio: '9:16', audio: 'sfx' }).request;
const otherBgm = prompt.buildOtherRequest({ videoKind: 't2v', prompt: '一个杯子转圈', duration: 10, ratio: '9:16', audio: 'bgm' }).request;
ok(/只要音效/.test(otherSfx) && !/只要背景音乐/.test(otherSfx), '其他视频：只要音效要写进请求');
ok(/只要背景音乐/.test(otherBgm) && !/只要音效/.test(otherBgm), '其他视频：只要背景音乐要写进请求');

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
