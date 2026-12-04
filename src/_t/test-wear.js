// 穿戴引导 + 音频选项回归（第 50 / 51 条，2026-11-30）
// 用户原话：「一些鞋，袜，面具等，加入真人穿戴过程，腿部或面部，多去展示模特对应的产品位置（略微偏引导项）」
//          「只要音效，只要背景音乐的勾选选项，同时优化之前的，纳入到任务视频要求的生成环节」
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const WEAR = require(path.join(ROOT, 'lib/wear'));
const PR = require(path.join(ROOT, 'lib/prompt'));
const P = require(path.join(ROOT, 'lib/product'));
const PIPE_SRC = fs.readFileSync(path.join(ROOT, 'lib/pipeline.js'), 'utf-8');
const HTML_SRC = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf-8');
const UI_SRC = fs.readFileSync(path.join(ROOT, 'task-ui.js'), 'utf-8');
const EXT_SRC = fs.readFileSync(path.join(ROOT, 'lib/ext.js'), 'utf-8');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}

console.log('1) 部位判定：鞋→脚、袜→小腿、面具→面部 …');
{
  const cases = [
    ['运动鞋', 'foot'], ['马丁靴', 'foot'], ['人字拖', 'foot'], ['雪地靴', 'foot'],
    ['纯棉中筒袜', 'lowerleg'], ['压缩袜', 'lowerleg'], ['丝袜', 'lowerleg'],
    ['万圣节面具', 'face'], ['防晒面罩', 'face'], ['口罩', 'face'],
    ['棒球帽', 'head'], ['毛线帽', 'head'], ['发箍', 'head'],
    ['防蓝光眼镜', 'eyes'], ['猫眼墨镜', 'eyes'],
    ['珍珠耳环', 'ears'], ['耳钉', 'ears'],
    ['金项链', 'neck'], ['羊绒围巾', 'neck'],
    ['保暖手套', 'hand'], ['情侣戒指', 'hand'], ['手镯', 'hand'],
    ['智能手表', 'wrist'],
    ['牛皮腰带', 'waist'],
    ['厨房围裙', 'apron'], ['厨房袖套', 'forearm'], ['防水围兜', 'bib'], ['连衣裙', 'body'], ['雨衣', 'body'],
  ];
  let bad = [];
  for (const [name, want] of cases) {
    const w = WEAR.wearOf({ name });
    if (!w || w.key !== want) bad.push(`${name} → ${w ? w.key : 'null'}（期望 ${want}）`);
  }
  ok(`25 个穿戴商品全部落到正确部位`, bad.length === 0, bad.slice(0, 4).join('；'));

  // 不是「穿在身上」的东西，不能硬套部位
  const skip = ['压蒜器', '收纳箱', '数据线', '鞋垫', '鞋拔', '鞋撑', '被子', '猫抓柱'];
  const wrong = skip.filter(n => !!WEAR.wearOf({ name: n }));
  ok('8 个非穿戴商品不会被硬套部位（鞋垫/鞋拔/鞋撑也不算）', wrong.length === 0, wrong.join('、'));
}

console.log('2) 部位资料完整：动作 / 机位 / 位置 / 禁忌');
{
  const keys = Object.keys(WEAR.PARTS);
  // 第 64 条：11 个基础部位 + 拖鞋变体 + 围裙（前身）/ 围兜（胸前）/ 袖套（小臂）
  // 第 66 条：拖鞋再分居家（footSlipperIn）/ 外穿（footSlipperOut）两套，
  // key 仍是 foot，只多 styleKey 给形态模板换措辞。
  ok('定义 14 个部位 + 3 个拖鞋变体（footOpen/In/Out，无鞋带鞋舌）',
    keys.length === 17 && ['footOpen', 'footSlipperIn', 'footSlipperOut'].every(k => keys.indexOf(k) >= 0), keys.join(','));
  const miss = [];
  for (const k of keys) {
    const p = WEAR.PARTS[k];
    for (const f of ['label', 'zone']) if (!p[f]) miss.push(`${k}.${f}`);
    for (const f of ['wear', 'closeup', 'seat', 'frame', 'ban']) {
      if (!p[f] || String(p[f]).length < 6) miss.push(`${k}.${f}`);
    }
  }
  ok('每个部位的 7 个字段都写实了（没有占位）', miss.length === 0, miss.slice(0, 4).join('、'));
  ok('鞋的禁忌里明确「不要没穿就走路 / 不要穿反」',
    /没穿就走路/.test(WEAR.PARTS.foot.ban) && /穿反/.test(WEAR.PARTS.foot.ban));
  ok('面具的禁忌里明确「不要戴在后脑 / 不要涂面膜」',
    /后脑/.test(WEAR.PARTS.face.ban) && /面膜/.test(WEAR.PARTS.face.ban));

  const lines = WEAR.guideLines(WEAR.PARTS.foot, { goods: '运动鞋', cast: '真人模特' });
  ok('引导句 5 条，含「谁穿在哪 / 怎么穿 / 位置要对 / 怎么拍 / 不能错」',
    lines.length === 5 && /谁穿在哪/.test(lines[0]) && /怎么穿/.test(lines[1])
    && /位置要对/.test(lines[2]) && /怎么拍/.test(lines[3]) && /不能错/.test(lines[4]));
  ok('引导句写的是「真的穿在脚上，不是拿在手里」', /不是拿在手里展示/.test(lines[0]));
}

console.log('3) 形态标注：鞋 / 袜 / 面具 / 手套 / 帽 / 口罩 都有专属形态');
{
  const want = {
    '鞋子': 'foot', '纯棉中筒袜': 'lowerleg', '万圣节面具': 'face',
    '保暖手套': 'hand', '棒球帽': 'head', '防晒面罩': 'face',
    '厨房围裙': 'apron', '防蓝光眼镜': 'eyes', '金项链': 'neck',
  };
  const bad = [];
  for (const [name, part] of Object.entries(want)) {
    const a = P.analyze({ name });
    const w = WEAR.wearOf({ name, cat: a.cat, formLabel: a.formLabel, wear: a.wear });
    if (!w || w.key !== part) bad.push(`${name}: ${a.formLabel} / ${w ? w.key : 'null'}`);
  }
  ok('9 个穿戴商品都能落到带部位的形态上', bad.length === 0, bad.slice(0, 4).join('；'));
  ok('袜不再是「服饰」大形态', P.analyze({ name: '纯棉中筒袜' }).formLabel === '袜 / 打底袜',
    P.analyze({ name: '纯棉中筒袜' }).formLabel);
  ok('口罩走「口罩 / 防晒面罩」形态，不进穿搭', P.analyze({ name: '儿童口罩' }).formLabel === '口罩 / 防晒面罩',
    P.analyze({ name: '儿童口罩' }).formLabel);
}

console.log('4) 本地提示词：有穿戴段、分镜有部位引导');
{
  const r = PR.buildPrompt({ name: '纯棉中筒袜', sellingPoints: '加厚不透,防滑不掉跟', duration: 15 });
  ok('meta.wear = lowerleg', r.meta.wear === 'lowerleg', String(r.meta.wear));
  ok('有【穿戴引导：这件商品要真的穿在小腿上】', /【穿戴引导：这件商品要真的穿在小腿上】/.test(r.full));
  ok('写了「真的穿在小腿（膝盖到脚踝）上，不是拿在手里」',
    /穿在小腿（膝盖到脚踝）上/.test(r.full) && /不是拿在手里展示/.test(r.full));
  ok('分镜里带部位特写引导（不是只写在上面一段）',
    /镜头带一点小腿特写|把镜头压到小腿高度|给小腿一次近景/.test(r.full));
  ok('穿戴段落在【商品识别】之后、【参考素材】之前',
    r.full.indexOf('【穿戴引导') > r.full.indexOf('【商品识别】')
    && r.full.indexOf('【穿戴引导') < r.full.indexOf('【参考素材】'));

  const r2 = PR.buildPrompt({ name: '不锈钢压蒜器' });
  ok('非穿戴商品没有穿戴段（不硬套）', !/【穿戴引导/.test(r2.full) && r2.meta.wear === '');

  const r3 = PR.buildPrompt({ name: '万圣节面具' });
  ok('面具的穿戴段是「面部」', /【穿戴引导：这件商品要真的穿在面部上】/.test(r3.full));
}

console.log('5) 音频选项：只要音效 / 只要背景音乐');
{
  const sfx = PR.buildPrompt({ name: '保温杯', audio: 'sfx' });
  ok('meta.audio = sfx', sfx.meta.audio === 'sfx');
  ok('声音段写「全片不放背景音乐 … 只留现场真实音效」',
    /只要音效：全片不放背景音乐/.test(sfx.full) && /只留现场真实音效/.test(sfx.full));
  ok('音效模式下不再要求「必须有真实人声底噪」', !/必须有真实人声底噪/.test(sfx.full));

  const bgm = PR.buildPrompt({ name: '保温杯', audio: 'bgm' });
  ok('meta.audio = bgm', bgm.meta.audio === 'bgm');
  ok('声音段写「只要背景音乐 … 关掉现场环境声」',
    /只要背景音乐：铺一条干净/.test(bgm.full) && /关掉现场环境声/.test(bgm.full));

  const def = PR.buildPrompt({ name: '保温杯' });
  ok('不勾时 audio = default，且保留原有背景人声逻辑',
    def.meta.audio === 'default' && /背景人声要保留/.test(def.full));

  // 首条请求用的 brief
  const b1 = PR.buildVideoBrief({ name: '保暖手套', audio: 'sfx' });
  ok('brief.audio 是「只要音效」整句', /声音只要音效/.test(b1.audio));
  const b2 = PR.buildVideoBrief({ name: '保暖手套', audio: 'bgm' });
  ok('brief.audio 是「只要背景音乐」整句', /声音只要背景音乐/.test(b2.audio));
  const b3 = PR.buildVideoBrief({ name: '保暖手套' });
  ok('不勾时 brief.audio 为空（沿用原有写法）', b3.audio === '');
  // 第 52 条：brief.wear 只负责「穿哪 + 怎么穿 + 穿上后在哪 + 机位」，
  // 「至少两个镜头压到」统一放在首条约束区（否则同一句说两遍，首条多 30 字）
  ok('brief.wear 写清部位 / 怎么穿 / 穿上后的位置',
    /真的穿在手部/.test(b3.wear) && /手套五指到位/.test(b3.wear) && /只拍手部与前臂/.test(b3.wear));
  ok('brief.wear 不再重复「至少两个镜头压到」（交给首条约束区）', !/至少两个镜头/.test(b3.wear));

  // 人看的分镜脚本
  const sc = PR.buildScript({ name: '万圣节面具', audio: 'bgm' }).text;
  ok('分镜脚本有穿戴部位行', /穿戴部位：面部（额头到下巴）/.test(sc));
  ok('分镜脚本的台词栏写「只要背景音乐（无人声）」', /只要背景音乐（无人声）/.test(sc));
  ok('分镜脚本的声音行按勾选来', /声音：声音只要背景音乐/.test(sc));

  // AI 代写任务书
  const brief = PR.buildDoubaoBrief({ name: '纯棉中筒袜', audio: 'sfx' });
  ok('AI 任务书有【穿戴引导】段', /【穿戴引导：这件商品要穿在小腿上】/.test(brief));
  ok('AI 任务书要求「真的穿在腿上，不是拿在手里展示」', /不是拿在手里展示/.test(brief));
  ok('AI 任务书把音频写成硬要求', /只要音效/.test(brief) && /硬要求/.test(brief));
}

console.log('6) 首条视频请求（真正发给豆包的那条）也带上了');
{
  ok('brief 传了 audio', /audio: p\.audio \|\| ''/.test(PIPE_SRC));
  ok('首条里插入 brief.wear', /if \(brief\.wear\) L\.push\(brief\.wear\)/.test(PIPE_SRC));
  // 第 52 条：音频只由约束区发一次（brief.audio 仍给写盘脚本与豆包任务书用，
  // 但不再进首条，否则「声音只要音效」在首条里出现两遍、多 50 字）
  ok('首条里不再重复插 brief.audio（由约束区统一发）',
    !/if \(brief\.audio\) L\.push\(brief\.audio\)/.test(PIPE_SRC)
    && /audio: AUDIO\.line/.test(require('fs').readFileSync(require('path').join(__dirname,'../lib/prompt.js'),'utf-8')));
  ok('穿戴类不再写「前 4 个镜头只拍产品」（会跟穿戴自相矛盾）',
    /const wearMode = !!\(brief && brief\.wear\)/.test(PIPE_SRC)
    && /从第 1 个镜头起就有人体部位入画/.test(PIPE_SRC)
    && !/前 4 个镜头只拍产品本身[\s\S]{0,200}wearMode/.test(PIPE_SRC));
  ok('首条声音行按 audio 三档走', /if \(audioM === 'sfx'\)/.test(PIPE_SRC) && /if \(audioM2 === 'sfx'\)/.test(PIPE_SRC));
  ok('兜底 8 条里穿戴类改成「第 4 个镜头起有人体部位入画」',
    /从第 4 个镜头起有人体部位入画/.test(PIPE_SRC));
  ok('提示词入参两处都带上了 audio', (PIPE_SRC.match(/audio: t\.params\.audio \|\| ''/g) || []).length === 2);
}

console.log('7) 界面：两个勾选项 + 互斥 + 落库');
{
  ok('index.html 有「只要音效」勾选', /id="fSfxOnly"/.test(HTML_SRC));
  ok('index.html 有「只要背景音乐」勾选', /id="fBgmOnly"/.test(HTML_SRC));
  ok('task-ui 勾一个自动取消另一个', /if \(sfx\.checked\) bgm\.checked = false/.test(UI_SRC)
    && /if \(bgm\.checked\) sfx\.checked = false/.test(UI_SRC));
  ok('task-ui 把选项写进 params.audio', /audio: \(\$\('fSfxOnly'\)/.test(UI_SRC)
    || (/const audio = \(\$\('fSfxOnly'\)/.test(UI_SRC) && /noText, noVoice, noAmbient, audio/.test(UI_SRC)));
  ok('新建任务时两个勾选默认都不勾', /\$\('fSfxOnly'\)\) \$\('fSfxOnly'\)\.checked = false/.test(UI_SRC));
  // 后端 tasks:create 是逐字段白名单复制 params，漏一行前端勾了也等于没勾（差点漏掉）
  ok('后端 tasks:create 白名单接了 audio', /audio: \(params\.audio === 'sfx' \|\| params\.audio === 'bgm'\)/.test(EXT_SRC));
}

// ---------- 第 55 条：耳钉 / 耳环真人比例（用户实测成片耳饰过大） ----------
{
  const w = WEAR.wearOf({ name: '珍珠耳环' });
  ok('耳饰部位有真人比例约束', !!w && !!w.scale && /耳垂宽/.test(w.scale) && /下颌/.test(w.scale));
  ok('本地提示词写入尺寸比例', WEAR.guideLines(w).some(l => /尺寸比例/.test(l)));
  const brief = PR.buildVideoBrief({ name: '珍珠耳环' });
  ok('首条穿戴段写入尺寸比例', /耳钉直径约等于耳垂宽/.test(brief.wear || ''));
  const db = PR.buildDoubaoBrief({ name: '珍珠耳环' });
  ok('AI 任务书写入尺寸比例', /尺寸比例：耳钉直径约等于耳垂宽/.test(db));
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
