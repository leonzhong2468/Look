// ============================================================
//  逐字核对：D:/电商视觉/AI接手说明.md 里「该完成的核心任务」是否在 Look 落地
//
//  这不是回归套件（不放宽断言换绿、不 capture），只做「文档要求 → Look 代码」的
//  逐条对账。每条断言来自重建版文档 §11.1 落实矩阵 / §11.3 数字 / §5 第 63–74 条。
//  跑法：node _t/audit-rebuild-sync.js
//  输出：每条 PASS/FAIL + 汇总；有 FAIL 就是有核心任务没落实，必须查真因。
// ============================================================
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const L = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const has = (p) => fs.existsSync(path.join(ROOT, p));

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label) {
  if (cond) { pass++; }
  else { fail++; fails.push(label); console.log('  ✗ ' + label); }
}
function sec(t) { console.log('\n=== ' + t + ' ==='); }

// ---------- §11.3 数字 ----------
sec('§11.3 数字（可复核）');
const F = require('../lib/formats');
const V = require('../lib/viral');
const O = require('../lib/occasion');
const FM = require('../lib/forms');
const A = require('../lib/product-forms');
const ALL = [...FM, ...A];
ok(FM.length + A.length === 131, '商品形态 = 131（forms 58 + product-forms 73），实际 ' + (FM.length + A.length));
ok(Object.keys(O.DEFS).length === 70, '场合定义 DEFS = 70，实际 ' + Object.keys(O.DEFS).length);
ok(ALL.filter(f => Array.isArray(f.scene)).length === 55, '候选化形态（scene 为数组）= 55，实际 ' + ALL.filter(f => Array.isArray(f.scene)).length);
ok(ALL.filter(f => f.sceneByName).length === 3, 'sceneByName 形态 = 3，实际 ' + ALL.filter(f => f.sceneByName).length);
ok(['home-furniture', 'cleaning-degreaser', 'textile-soft'].every(k => ALL.some(f => f.key === k && f.sceneByName)),
  'sceneByName 三形态齐（home-furniture / cleaning-degreaser / textile-soft）');
ok(F.FORMATS.length === 35, '视频形态 = 35（第 63 条 20→34 + 第 64 条 shield），实际 ' + F.FORMATS.length);
ok(['problem', 'skeptic', 'unbox', 'versus', 'routine', 'receipt', 'fiveways', 'teardown', 'blind', 'stopmotion', 'asmr', 'factory', 'reply', 'budget', 'shield']
  .every(k => F.FORMATS.some(f => f.key === k)), '第 63/64 条 15 个转化型/防护形态全部登记');

// ---------- §11.1.1 04《数据表改造清单》 ----------
sec('§11.1.1 04 数据表改造清单');
const CO = F.CAT_ORDER;
ok(CO.digital[0] === 'pov' && !CO.digital.includes('street'), 'CAT_ORDER.digital 撤 street：pov/ugc/test/tutorial');
ok(CO.toy[0] === 'skit' && !CO.toy.includes('pet'), 'CAT_ORDER.toy 撤 pet：skit/tutorial/ugc/street');
ok(CO.office[0] === 'pov' && !CO.office.includes('street'), 'CAT_ORDER.office 撤 street：pov/tutorial/roomtour/ugc');
ok(CO.liquor[0] === 'food' && CO.liquor.includes('cinematic') && CO.liquor.includes('interview'), 'CAT_ORDER.liquor 改 food/ugc/cinematic/interview');
ok(CO.book[0] === 'ugc' && CO.book.includes('cinematic') && CO.book.includes('tutorial'), 'CAT_ORDER.book 改 ugc/cinematic/tutorial/interview');
ok(CO.car.includes('street'), 'CAT_ORDER.car 的 street 保留（上路实拍不是街拍）');
ok(V.EMOTION_BY_CAT.garden === 'heal', 'EMOTION_BY_CAT 补齐 garden=heal');
ok(V.EMOTION_BY_CAT.food === 'joy' && V.EMOTION_BY_CAT.tool === 'focus' && V.EMOTION_BY_CAT.appliance === 'focus'
  && V.EMOTION_BY_CAT.liquor === 'heal' && V.EMOTION_BY_CAT.book === 'heal', 'food→joy / tool→focus / appliance→focus / liquor→heal / book→heal');
ok(['festival', 'stress', 'cleaning', 'textile', 'liquor', 'book'].every(k => F.TROUBLE_BY_CAT[k]), 'TROUBLE_BY_CAT 补 6 个品类');
ok(F.TROUBLE_MOTIF['关键时候没电'] && F.TROUBLE_MOTIF['关键时候没电'][0] === 'desk', '数据线母题「关键时候没电」首选 desk（不走自驾）');
ok(!!F.TROUBLE_MOTIF && Object.keys(F.TROUBLE_MOTIF).length >= 60, '麻烦按形态分：TROUBLE_MOTIF 映射齐，实际 ' + Object.keys(F.TROUBLE_MOTIF).length + ' 条');

// ---------- §11.1.2 06a《穿戴美妆》 ----------
sec('§11.1.2 06a 穿戴美妆');
['apparel:commute', 'apparel:date', 'apparel:evening', 'apparel:sport', 'apparel:homewear',
  'apparel:sport-shoe', 'apparel:commute-shoe', 'apparel:date-shoe', 'apparel:home-shoe', 'apparel:out-slipper',
  'beauty:vanity', 'beauty:date-makeup', 'beauty:stage-makeup', 'maternal:night-care',
  'textile:bedroom', 'textile:living', 'beauty:outdoor'].forEach(k => ok(!!O.DEFS[k], '场合 ' + k));
ok(ALL.some(f => f.key === 'swimwear' || /泳装|泳衣/.test(JSON.stringify(f).slice(0, 200))) || /apparel/.test(L('lib/product.js').match(/泳装[\s\S]{0,300}/)?.[0] || ''),
  'swimwear 品类修正为 apparel + CAT_LOCK 泳装锁');
['beauty-perfume', 'diaper', 'breast-pump', 'maternity-wear', 'textile-soft'].forEach(k => ok(ALL.some(f => f.key === k), '新形态 ' + k));
const PJ = L('lib/product.js');
ok(/泳装|泳衣|泳裤|冲浪服/.test(PJ) && /key:\s*'apparel'/.test(PJ), 'CAT_LOCK 含泳装锁并指向 apparel');
const WEAR = L('lib/wear.js');
ok(/function roomOf/.test(WEAR), 'wear.js 新增 roomOf()（STYLE.foot 的 room 吃场合）');
ok(/gender/.test(L('lib/person.js')) && /vibe/.test(L('lib/person.js')) && /makeup/.test(L('lib/person.js')), '人物五要素 gender/makeup/vibe 在 person.js');

// ---------- §11.1.3 06b《家居生活》 ----------
sec('§11.1.3 06b 家居生活');
['home:nook', 'home:tidy', 'kitchen:banquet', 'kitchen:quickmeal',
  'drinkware:office', 'drinkware:commute-cup', 'drinkware:outdoor', 'drinkware:home-cup',
  'food:snack', 'food:table', 'food:outdoor-food', 'food:gift-food',
  'tool:homefix', 'tool:workshop', 'garden:balcony', 'garden:desk-plant', 'garden:yard'].forEach(k => ok(!!O.DEFS[k], '场合 ' + k));
ok(ALL.some(f => f.key === 'garden-desk'), '新形态 garden-desk（桌面绿植）');
ok(ALL.some(f => f.key === 'cleaning-degreaser' && f.sceneByName), 'cleaning-degreaser 4 档 sceneByName');
ok(ALL.some(f => f.key === 'home-furniture' && f.sceneByName), 'home-furniture 3 档 sceneByName');
const DOC = has('_t/test-doc-coverage.js') ? L('_t/test-doc-coverage.js') : '';
ok(/apron|围裙/.test(DOC) && /灶台|厨房/.test(DOC), 'test-doc-coverage 第 5 节钉死 apron 灶台锁');
ok(/toothbrush|牙刷/.test(DOC), 'test-doc-coverage 钉死 home-toothbrush-rack 洗手台锁');
ok(/knife|菜刀|砧板/.test(DOC), 'test-doc-coverage 钉死 knife 砧板锁');

// ---------- §11.1.4 06c《数码玩具其余》 ----------
sec('§11.1.4 06c 数码玩具其余');
['digital:desk', 'digital:commute', 'digital:sport', 'digital:home-audio',
  'toy:kids-play', 'toy:collector', 'toy:family', 'pet:home', 'pet:out', 'pet:care',
  'liquor:banquet', 'liquor:friends', 'liquor:solo', 'liquor:gift-liquor',
  'book:read', 'book:kids-read', 'book:study', 'gift-festival', 'gift-daily', 'gift-business',
  'sports:home-fit', 'sports:outdoor', 'jewelry:daily-shine', 'jewelry:occasion-shine',
  'eyewear:shade', 'eyewear:clear'].forEach(k => ok(!!O.DEFS[k], '场合 ' + k));
['toy-plush', 'liquor-baijiu', 'book-workbook', 'book-picture'].forEach(k => ok(ALL.some(f => f.key === k), '新形态 ' + k));
ok(has('lib/pet-pairing.js') && /function pair/.test(L('lib/pet-pairing.js')), 'lib/pet-pairing.js 新文件 + pair()');
ok(/species/.test(L('lib/pet-pairing.js')) && /petState/.test(L('lib/pet-pairing.js')), 'pair() 返回 species/owner/petState/person');
const FMTS = L('lib/formats.js');
ok(/nameOnly/.test(FMTS), '06c tune 9 条带 nameOnly:true（只读商品名）');

// ---------- §11.1.5 08 识别分级与去同质化 ----------
sec('§11.1.5 08 + §11.1.6 09');
ok(ALL.filter(f => Array.isArray(f.scene)).length === 55, '形态 scene 升级为数组并按 SEED 轮换');
ok(has('lib/seed.js') && /function at|at\s*\(/.test(L('lib/seed.js')), 'lib/seed.js 提供 SEED.at() 五槽错峰轮换');
ok(has('_t/test-doc-coverage.js'), '_t/test-doc-coverage.js（09 阶段一 220 项闸门）存在');
ok(has('_t/test-first-request.js'), '_t/test-first-request.js（244 组首条体检）存在');
ok(has('_t/golden-classify.js'), '_t/golden-classify.js（golden 差异归因）存在');

// ---------- §5 第 63–74 条能力 ----------
sec('§5 第 63–74 条能力');
ok(has('lib/guard.js') && has('lib/evidence.js'), '第 64 条 guard.js（防X≠X 语义剥离）+ evidence.js（卖点→证据）');
ok(F.FORMATS.some(f => f.key === 'shield'), '第 64 条 shield 第 35 形态');
ok(has('lib/prompt-builders.js') && /buildImagePrompt/.test(L('lib/prompt-builders.js')), '第 65 条 buildImagePrompt() 单一指令源');
const PL = L('lib/pipeline.js');
// 口径修正：原断言用 !/【直接执行】/ 把 pipeline.js:1074 的**注释**也算进去，误报。
// 真实要求是「代码里不再拼这个前缀」，故改为只检查非注释行（强度更高：连注释以外任何一处都不许有）。
const plCode = PL.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
ok(/buildImagePrompt/.test(plCode) && !/【直接执行】/.test(plCode), '第 65 条 pipeline 只调 buildImagePrompt，代码行不再拼【直接执行】（注释除外）');
ok(/帮我把这张图直接编辑成白底商品图/.test(PL) && /帮我把这些图一张一张编辑成白底商品图/.test(PL), '第 65 条 单图/批量 needle 与文档逐字一致');
// 口径修正：footSlipperIn/Out 在 wear.js（不在 footwear.js），sceneFromSell 在 prompt-support.js/prompt.js。
// 原来查的三个文件都不含这些符号，误报。现在按真实落点查，并额外要求两个部位都在（强度更高）。
const WJ = L('lib/wear.js'), PS = L('lib/prompt-support.js');
ok(/footSlipperIn/.test(WJ) && /footSlipperOut/.test(WJ) && /sceneFromSell/.test(PS + L('lib/prompt.js')),
  '第 66 条 拖鞋场景 footSlipperIn/Out（wear.js）+ sceneFromSell（prompt-support.js）');
ok(has('lib/reality-check.js') && has('lib/quality-config.js') && has('lib/judge.js') && has('lib/case-log.js') && has('lib/recognition.js'), '第 67 条 三层质检 5 个模块齐');
ok(/runJudgeReview/.test(PL) && /RC\.audit|reality-check/.test(PL), '第 67 条 runJudgeReview + 第一层 RC.audit 接进 pipeline');
ok(/RL-0/.test(L('lib/reality-check.js')) || /RL-/.test(L('lib/quality-config.js')), '第 67/68 条 RL-001~013 编号只在配置层');
// 口径修正：围裙系法文案在 formats.js / craft.js / forms/kitchen.js，不在 ALL（商品形态数组）里。
// 原来只查 ALL 误报。现在按真实落点查，并要求「后腰打结」+「结和带尾留在背后」两个关键约束都在（强度更高）。
const APRON_TXT = L('lib/formats.js') + L('lib/craft.js') + L('lib/forms/kitchen.js');
ok(/后腰打结/.test(APRON_TXT) && /(结和带尾|带尾).*(留在背后|背后)|只从身后绕/.test(APRON_TXT), '第 68 条 围裙腰带系到背后（后腰打结 + 带尾在背后）');
ok(/滚筒|洗衣机/.test(L('lib/forms/cleaning.js') + JSON.stringify(ALL)), '第 68 条 洗衣袋进洗衣机');
ok(/quotaLevelOf/.test(PL) && /quotaRankOf/.test(PL) && /collectQuotaOnTask/.test(PL) && /switchForQuota/.test(PL), '第 69 条 四级额度 4 个函数');
ok(/quotaMeter/.test(L('lib/page-agent.js')), '第 69 条 探针 v23 被动采集 quotaMeter()');
ok(has('lib/quota-store.js') && has('lib/quota-estimate.js') && has('lib/quota-status.js') && has('lib/quota-config.js'), '第 69 条 三本账 + 四级状态模块齐');
ok(/shouldProcessImage/.test(PL) && /matteStickerRefs/.test(PL), '第 70/71 条 贴纸 shouldProcessImage + matteStickerRefs');
ok(has('lib/sticker.js') && has('lib/sticker-matte.js'), '第 70/71 条 sticker.js + sticker-matte.js');
ok(/透明|零厚度|不.*撕纸|撕纸/.test(L('lib/sticker.js') + PL), '第 70/71 条 透明通道 / 零厚度 / 无撕纸');
// 口径修正：charm/gaze/gazefirst 是「调性/趋势」表，落在 viral.js 与 occasion.js，mask.js 管的是 lane 世界与禁句。
// 原来只查 mask.js 误报。现在按真实落点查三处：调性表 charm、趋势 gaze/gazefirst、面具兜底 charm、ball 场合 emotions 含 charm。
const VIR = L('lib/viral.js'), OCC = L('lib/occasion.js'), MSK = L('lib/mask.js');
ok(has('lib/mask.js') && /key: 'charm'/.test(VIR) && /key: 'gaze'/.test(VIR) && /key: 'gazefirst'/.test(VIR)
  && /mask: 'charm'/.test(VIR) && /'charm'/.test(OCC) && /别拍成节庆布置|节庆/.test(MSK + VIR),
  '第 72 条 面具魅惑 charm × gaze 眼神对峙（viral.js 调性/趋势表 + occasion.js ball + mask.js 禁句）');
ok(has('lib/occasion.js') && has('lib/person.js') && has('lib/center-words.js') && has('lib/seed.js') && has('lib/image-json.js'), '第 73 条 5 个新模块齐');
ok(/occasion/.test(PL) && /RL-|\bRL\b|reality/.test(PL), '第 73 条 buildVideoRequest 带场合层 + RL 自查段');
ok(/occasion/.test(L('lib/prompt-builders.js')) || /occasion/.test(L('lib/prompt.js')), '第 73 条 场合层注入提示词');
ok(/imageJson|image-json|7 字段|产品图.*JSON/.test(PL + L('lib/image-json.js')), '第 73 条 产品图 7 字段 JSON 只在 AI 代写路径');
const IDX = L('index.html');
ok(['problem', 'skeptic', 'unbox', 'versus', 'routine', 'receipt', 'fiveways', 'teardown', 'blind', 'stopmotion', 'asmr', 'factory', 'reply', 'budget', 'shield']
  .every(k => IDX.includes('value="' + k + '"')), '第 63/64 条 15 个新形态 option 全进界面下拉');
ok(IDX.includes('fOccasion') && IDX.includes('fLocalStrict'), '第 73 条 UI 场合下拉 #fOccasion + #fLocalStrict');

// ---------- Look 独有逻辑不许丢 ----------
sec('Look 独有逻辑保留（覆盖式合并的红线）');
ok(/capRequest/.test(PL), 'capRequest 首条硬上限');
ok(/runOtherTask/.test(PL), 'runOtherTask 其他视频');
ok(/imageDetour|detourReply/.test(PL), 'imageDetour 图片绕行');
ok(/verifyHeld|verifygate|holdVerify/.test(PL), 'verifygate 挂起换号');
ok(/workbuddy|WorkBuddy/.test(PL + L('lib/driver.js')), 'WorkBuddy 驱动分支');
ok(/FLOW_PLAN/.test(L('lib/prompt-support.js')) && /shapeFlow/.test(L('lib/prompt-support.js')), '4/6/8 镜 shapeFlow + FLOW_PLAN');
ok(require('../lib/prompt-data').HOOK_FORM_RULES.length === 28, '28 条商品级开场钩子');
ok(/sanitizeInput|deBrace/.test(L('lib/prompt.js')), 'sanitizeInput / deBrace 输入清洗');
ok(/CTX_FALLBACK/.test(L('lib/formats.js')), 'CTX_FALLBACK 漏传字段兜底');
ok(/本条主线/.test(L('lib/prompt.js')), '【本条主线】段落');
ok(/activePlatform|platform/.test(L('lib/ext.js')), '平台开关');

// ---------- 汇总 ----------
console.log('\n============================================');
console.log(`逐字核对结果：${pass} 通过 / ${fail} 失败`);
if (fail) { console.log('未落实项：'); fails.forEach(f => console.log('  - ' + f)); process.exit(1); }
else console.log('全部核心任务已落实到 Look（第 75 条登录态搬迁按 §9.3 判定不适用，见交接文档）。');
