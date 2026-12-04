// 图片/参考图「有没有真的跟着消息发出去」闭环回归（11-28 第 45 条）
// 真机两次翻车：
//   ① 图片任务过完图像验证继续跑，消息只剩文字，豆包把「请编辑这张图」答成商品咨询；
//   ② 弹验证后点「继续」，图没有重新发一次（用户原话）。
// 而日志里明明写着「输入区缩略图 3 张」—— 宽松判据把页面里的商品小图也算成缩略图。
// 本回归覆盖：① 探针 lastMineHasImage（消息里到底有没有图）
//            ② 探针 composerThumbSrcs（只数输入框容器里的图，页面小图不算）
//            ③ 提交前 ensureAttachment（没挂上就重传一次）
//            ④ 提交后校验带图；没带就重开新对话重发（有次数上限，不会无限重排）
//            ⑤ 视频首条请求同样校验参考图
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const AGENT_SRC = fs.readFileSync(path.join(ROOT, 'lib/page-agent.js'), 'utf-8');
const DRV_SRC = fs.readFileSync(path.join(ROOT, 'lib/driver.js'), 'utf-8');
const PIPE_SRC = fs.readFileSync(path.join(ROOT, 'lib/pipeline.js'), 'utf-8');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}

function rect(o) { return Object.assign({ x: 0, y: 0, width: 400, height: 60, top: 0, bottom: 60, left: 0, right: 400 }, o || {}); }

// ---------- 假 DOM ----------
function makeDB({ msgs = null, mineText = '', mineImgs = null, noMine = false,
  composer = null, pageImgs = [], chatImgs = null } = {}) {
  const imgEl = (size) => ({
    currentSrc: 'blob:https://www.doubao.com/abc',
    src: 'blob:https://www.doubao.com/abc',
    getBoundingClientRect: () => rect({ width: size, height: size, right: size, bottom: size })
  });

  const mkSent = (text, imgs) => ({
    tagName: 'DIV', className: 'msg', innerText: text,
    getAttribute: () => null,
    querySelectorAll: (sel) => (/img/.test(sel) ? (imgs || []).map(s => imgEl(s)) : []),
    getBoundingClientRect: () => rect({ width: 400, height: 80 }),
    parentElement: null
  });

  // msgs：[用户消息, AI 回复] 这类顺序；不传就退回单条
  const list = msgs || (noMine ? [] : [mkSent(mineText, mineImgs)]);

  let editorEl = null;
  if (composer) {
    editorEl = {
      tagName: 'DIV', className: 'editor', innerText: '', childNodes: [],
      getAttribute: () => null, querySelectorAll: () => [], contains: () => false,
      getBoundingClientRect: () => rect({ x: 340, left: 340, right: 860, height: 60, width: 520, top: 780, bottom: 840 }),
      parentElement: null
    };
    // 输入框容器（缩略图挂在这一层）
    const boxEl = {
      tagName: 'DIV', className: 'composer', innerText: '', childNodes: [],
      getAttribute: () => null, contains: () => false,
      querySelectorAll: (sel) => (/img/.test(sel) ? (composer.imgs || []).map(s => imgEl(s)) : []),
      getBoundingClientRect: () => rect({ height: 160, width: 520, top: 680, bottom: 840 }),
      parentElement: null
    };
    // 对话区：比半屏高，`composerThumbSrcs` 爬到这一层就该停
    const column = {
      tagName: 'DIV', className: 'chat-column', innerText: '', childNodes: [],
      getAttribute: () => null, contains: () => false,
      querySelectorAll: (sel) => (/img/.test(sel) ? pageImgs.map(s => imgEl(s)) : []),
      getBoundingClientRect: () => rect({ height: 900, width: 700, top: 0, bottom: 900 }),
      parentElement: null
    };
    editorEl.parentElement = boxEl;
    boxEl.parentElement = column;
  }

  const sandbox = {
    console,
    innerWidth: 1400,
    innerHeight: 900,
    location: { href: 'https://www.doubao.com/chat/' },
    NodeFilter: { SHOW_TEXT: 4 },
    getComputedStyle: () => ({ visibility: 'visible', display: 'block', opacity: '1', pointerEvents: 'auto' }),
    getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
    document: {
      body: { innerText: '', querySelectorAll: () => [] },
      title: '豆包',
      activeElement: null,
      createTreeWalker: () => { let i = -1; return { nextNode: () => (++i < 0 ? null : null) }; },
      querySelectorAll: (sel) => {
        if (sel === '[data-testid="send_message"]') return list;
        if (sel === 'img') return (chatImgs || []).map(s => imgEl(s));
        if (sel === 'div,span,a,figure') return [];
        if (/contenteditable|textarea/.test(sel)) return editorEl ? [editorEl] : [];
        return [];
      },
      querySelector: () => null,
      createRange: () => ({ selectNodeContents() {}, collapse() {} })
    }
  };
  sandbox.window = sandbox;
  vm.runInNewContext(AGENT_SRC, sandbox, { timeout: 2000 });
  return sandbox.window.__DB;
}

// 口径变更（第 65 条）：图生图指令改为「一条正面口语请求」，唯一指令源是
// lib/prompt-builders.js 的 buildImagePrompt()，pipeline 只调用、不再拼【直接执行】前缀。
const INSTR = '帮我把这张图直接编辑成白底商品图，把编辑好的新图片发给我…';
const NEEDLE = '帮我把这张图直接编辑成白底商品图';

console.log('1) 探针 lastMineHasImage：认 needle，定位「我那条」而不是「最后一条」');
{
  const withImg = makeDB({ mineText: INSTR, mineImgs: [300] });
  const r = withImg.lastMineHasImage(NEEDLE);
  ok('消息里带图 → has=true', r && r.has === true, JSON.stringify(r));
  ok('顺带给出图片数量', r && r.n === 1, JSON.stringify(r));
  ok('带回消息文字，便于日志定位', r && /直接编辑成白底商品图/.test(r.text));
  ok('needle 命中 → matched=true', r && r.matched === true);

  ok('只有文字（图上丢了）→ has=false',
    makeDB({ mineText: INSTR, mineImgs: [] }).lastMineHasImage(NEEDLE).has === false);
  ok('8px 的小图标不算图（表情/头像）',
    makeDB({ mineText: INSTR, mineImgs: [8] }).lastMineHasImage(NEEDLE).has === false);
  ok('消息还没渲染出来 → null（不能误判成「没带图」）',
    makeDB({ noMine: true }).lastMineHasImage(NEEDLE) === null);

  // ★ 11-30 真机事故：提交后豆包的回复也在 send_message 里，
  //   老实现取「最后一条」→ 拿到 AI 回复 → 永远 has=false → 每单都被打成失败。
  const aiLast = makeDB({
    msgs: [
      { tagName: 'DIV', innerText: INSTR, getAttribute: () => null,
        querySelectorAll: (sel) => (/img/.test(sel) ? [1].map(() => ({
          currentSrc: 'blob:x', src: 'blob:x',
          getBoundingClientRect: () => rect({ width: 300, height: 300, right: 300, bottom: 300 })
        })) : []),
        getBoundingClientRect: () => rect({ width: 400, height: 80 }), parentElement: null },
      { tagName: 'DIV', innerText: '我会以你上传图中间的刷子产品为准，整理成干净方图产品主图。',
        getAttribute: () => null, querySelectorAll: () => [],
        getBoundingClientRect: () => rect({ width: 400, height: 80 }), parentElement: null }
    ]
  });
  const r2 = aiLast.lastMineHasImage(NEEDLE);
  ok('★ 最后一条是 AI 回复时，仍能认回「我那条带图的消息」', r2 && r2.has === true, JSON.stringify(r2));
  ok('★ 不传 needle 时不会假装认到了（matched=false，上层判 unknown 而不是失败）',
    aiLast.lastMineHasImage('').matched === false);
}

console.log('2) 探针 chatImages：数整个对话区的大图（图渲染在气泡外面也能数到）');
{
  const db = makeDB({ chatImgs: [300] });
  const r = db.chatImages();
  ok('对话区 1 张大图 → count=1', r && r.count === 1, JSON.stringify(r));
  ok('太小的图（头像/图标）不算', makeDB({ chatImgs: [20] }).chatImages().count === 0);
  ok('没有图 → count=0', makeDB({ chatImgs: [] }).chatImages().count === 0);
}

console.log('3) 探针 composerThumbSrcs：只数输入框容器里的图');
{
  const db = makeDB({ composer: { imgs: [48, 48] } });
  const r = db.composerThumbSrcs();
  ok('输入框容器里的 2 张缩略图 → 2', Array.isArray(r) && r.length === 2, JSON.stringify(r));

  // 页面里的小图（商品图/资料配图）挂在更高的对话区，不该被算进来
  const db2 = makeDB({ composer: { imgs: [] }, pageImgs: [60, 60, 60] });
  ok('页面里的商品小图 → 0（宽松判据会误报成 3 张）', (db2.composerThumbSrcs() || []).length === 0);

  const db3 = makeDB({});
  ok('找不到输入框 → null（上层退回宽松判据，不硬判失败）', db3.composerThumbSrcs() === null);
}

console.log('4) 静态检查：上传 → 过验证 → 重挂 → 提交 → 校验带图（有上限）');
{
  const single = PIPE_SRC.slice(PIPE_SRC.indexOf('async processOneImage'), PIPE_SRC.indexOf('async fitProcessed'));
  const batch = PIPE_SRC.slice(PIPE_SRC.indexOf('async processImagesBatch'));
  const video = PIPE_SRC.slice(PIPE_SRC.indexOf('async generateVideo'), PIPE_SRC.indexOf('async buildVideoRequest'));

  ok('探针到 v23（lastMineHasImage(needle) + chatImages + copyrightBlock）',
    /v: 23,/.test(AGENT_SRC) && /window\.__DB\.v >= 23/.test(AGENT_SRC));
  ok('driver 有 thumbsStrict / attachedCount / lastMineHasImage(needle) / chatImages',
    /async thumbsStrict\(\)/.test(DRV_SRC) && /async attachedCount\(\)/.test(DRV_SRC)
    && /async lastMineHasImage\(needle\)/.test(DRV_SRC) && /async chatImages\(\)/.test(DRV_SRC));

  ok('单图：上传后先等图像验证',
    /上传后页面弹出图像验证，先等你过验证再发图片请求/.test(single));
  ok('单图：过完验证用严格判据重挂（ensureAttachment）',
    /const attached = await this\.ensureAttachment\(drv, t, \[img\.src\], '原图'\)/.test(single));
  ok('单图：提交前先取「对话区大图」快照（图在气泡外也能靠差量判断）',
    /const imgBefore = await drv\.chatImages\(\)/.test(single));
  ok('单图：提交后校验消息带图（带 needle + 快照，20 秒窗口）',
    /const withImg = await this\.waitMineHasImage\(drv, 20000, \{ needle: '帮我把这张图直接编辑成白底商品图', before: imgBefore \}\)/.test(single));
  ok('单图：确认没带图才重发（requeue）',
    /图片没跟着消息发出去（第 /.test(single) && /e\.requeue = true/.test(single));
  ok('单图：重发有上限（最多 2 次），不会无限重排',
    /if \(n < 2\)/.test(single) && /已自动重试 2 次/.test(single));
  ok('★ 单图：「读不到结构」不再判失败，只记日志继续',
    /没能确认这条消息带图，按已发出继续等豆包回复/.test(single));

  ok('批量：验证闸门 + 严格重挂',
    /上传后页面弹出图像验证，先等你过验证再发批量请求/.test(batch)
    && /const attached = await this\.ensureAttachment\(drv, t, imgs\.map/.test(batch));
  ok('批量：同样带 needle + 快照校验',
    /this\.waitMineHasImage\(drv, 22000, \{ needle: '帮我把这些图一张一张编辑成白底商品图', before: imgBefore \}\)/.test(batch));
  ok('批量：确认没带图才重发（有上限）',
    /图片没跟着批量消息发出去（第 /.test(batch) && /已自动重试 2 次/.test(batch));
  ok('★ 批量：「读不到结构」不判失败',
    /没能确认批量消息带图，按已发出继续等豆包回复/.test(batch));

  ok('视频：过验证后用严格判据重挂参考图',
    /const refAttached = await this\.ensureAttachment\(drv, t, refList, '参考图'\)/.test(video));
  ok('视频：首条请求发出后校验带图（24 秒窗口 + 快照）',
    /const vidImg = await this\.waitMineHasImage\(drv, 24000, \{ needle: '画面参考我上传的图', before: imgBefore \}\)/.test(video)
    && /首条视频请求没带上参考图/.test(video));
  ok('视频：重发有上限（最多 1 次），之后带提示继续',
    /if \(n < 1\)/.test(video) && /若成片不像产品，点「重抽视频」/.test(video));

  ok('ensureAttachment 严格优先、读不到才用宽松',
    /async ensureAttachment\(drv, t, paths, label = '图片'\)/.test(PIPE_SRC)
    && /await drv\.thumbsStrict\(\)/.test(PIPE_SRC)
    && /若成片不像产品|先不重传（避免挂重）/.test(PIPE_SRC));
  ok('「说不准」时不重传（避免同一张图挂成两张）',
    /先不重传（避免挂重）/.test(PIPE_SRC));
  ok('waitMineHasImage：读不到结构 → unknown（不误判、不空转重排）',
    /if \(!last\) return 'unknown';/.test(PIPE_SRC) && /async waitMineHasImage/.test(PIPE_SRC));
  ok('waitMineHasImage：定位不到我那条消息也判 unknown',
    /if \(!last\.matched\) return 'unknown';/.test(PIPE_SRC));
  ok('waitMineHasImage：没有提交前快照时不下「没带图」结论',
    /if \(!before\) return last\.has \? 'yes' : 'unknown';/.test(PIPE_SRC));
  ok('★ waitMineHasImage：后台视图无布局（laidOut=false）时也判 unknown',
    /before\.laidOut === false\) return last\.has \? 'yes' : 'unknown'/.test(PIPE_SRC));
  ok('失败/存疑时把判据读数写进日志（便于下次看结构变没变）',
    /imgDbgText\(\)/.test(PIPE_SRC) && /定位到我的消息=/.test(PIPE_SRC));
}

console.log('5) 回归兜底：重排队不会无限循环');
{
  ok('requeue 后 startRun 会重新排队（原有逻辑未被改坏）',
    /e && e\.requeue && !run\.cancel/.test(PIPE_SRC));
  ok('attachRetry 成功后清零（不会把下一次任务也卡在上限）',
    (PIPE_SRC.match(/attachRetry: 0/g) || []).length >= 2);
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
