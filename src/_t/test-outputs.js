// 产出区回归（2026-11-30 用户截图：跳过视频的任务「产出」区空白 + 误导文案）
// 真跑 lib/media.js 纯函数 + 源码静态断言（渲染层 / 投影层 / 账号定位接线）。
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf-8').replace(/\r\n/g, '\n');
const { collectMedia, emptyHint } = require('../lib/media');

const UI = read('task-ui.js');
const EXT = read('lib/ext.js');
const CSS = read('style.css');
const RENDER = read('renderer.js');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}
function sec(t) { console.log('\n' + t); }

sec('1) collectMedia 真跑：跳过视频任务（用户截图那条）');
{
  const t = {
    id: 't1', status: 'review', step: 'review',
    stepText: '图片/提示词已就绪（本次未生成视频）',
    params: { doImage: true, doPrompt: true, doVideo: false },
    images: [{ src: 'D:\\in\\01.png', status: 'done', processed: 'D:\\out\\白底.png' }],
    video: '', promptFile: 'D:\\out\\提示词.txt',
    scriptFile: 'D:\\out\\分镜.txt', clipsFile: 'D:\\out\\分段.txt'
  };
  const m = collectMedia(t);
  ok('收出 4 项产出（1 图 + 3 文档）', m.length === 4, JSON.stringify(m.map(x => x.kind)));
  ok('白底图来自 images[].processed，不是原图 src', m.some(x => x.kind === 'image' && x.path === 'D:\\out\\白底.png'));
  ok('白底图标注为「白底主图」', m.some(x => x.kind === 'image' && x.label === '白底主图'));
  ok('三个脚本文档都在，且是 doc 类型', m.filter(x => x.kind === 'doc').length === 3);
  ok('主展示（最后一项）是图片，不是文档', m[m.length - 1].kind === 'image');
  ok('没有把 video 空串当成产出', !m.some(x => x.kind === 'video'));
}

sec('2) collectMedia 真跑：完整出片 + 重抽多版本');
{
  const t = {
    status: 'review', video: 'D:\\out\\a_视频_2.mp4',
    videos: [{ path: 'D:\\out\\a_视频_1.mp4', v: 1 }, { path: 'D:\\out\\a_视频_2.mp4', v: 2 }],
    images: [{ status: 'done', processed: 'D:\\out\\白底.png' }],
    promptFile: 'D:\\out\\提示词.txt'
  };
  const m = collectMedia(t);
  ok('同一路径去重（v2 与 t.video 不重复）', m.filter(x => x.kind === 'video').length === 2, JSON.stringify(m.filter(x => x.kind === 'video')));
  ok('主展示是视频', m[m.length - 1].kind === 'video');
  ok('白底图与提示词仍在', m.some(x => x.kind === 'image') && m.some(x => x.kind === 'doc'));
  ok('顺序 doc → image → video', (() => {
    const rank = { doc: 0, image: 1, video: 2 };
    return m.every((x, i) => i === 0 || rank[m[i - 1].kind] <= rank[x.kind]);
  })());
}

sec('3) collectMedia 真跑：跳过图片环节 / 其他视频任务 / 空任务');
{
  const skipImg = collectMedia({
    status: 'review', params: { doImage: false },
    images: [{ src: 'D:\\in\\01.png', status: 'done', processed: 'D:\\in\\01.png' }]
  });
  ok('跳过图片时 processed=src 仍算产出', skipImg.length === 1 && skipImg[0].kind === 'image');
  const other = collectMedia({
    status: 'done', image: 'D:\\out\\t2i.png',
    outputs: [{ path: 'D:\\out\\t2i.png', kind: 'image', label: '文生图' }]
  });
  ok('其他视频任务 outputs 与 t.image 去重', other.length === 1 && other[0].kind === 'image');
  ok('空任务返回空数组', collectMedia({}).length === 0 && collectMedia(null).length === 0);
  ok('status 非 done 的未处理图不算产出',
    collectMedia({ images: [{ src: 'D:\\in\\x.png', status: 'pending' }] }).length === 0);
}

sec('4) emptyHint 真跑：不再对已完成状态写「开始执行」');
{
  ok('draft 才提示「开始执行」', /开始执行/.test(emptyHint({ status: 'draft' })));
  for (const st of ['review', 'done', 'failed', 'paused', 'running', 'queued']) {
    ok(st + ' 不含「开始执行」', !/开始执行/.test(emptyHint({ status: st })));
  }
  ok('running 说「正在生成」', /正在生成/.test(emptyHint({ status: 'running' })));
  ok('failed 指去看运行日志', /运行日志/.test(emptyHint({ status: 'failed' })));
  ok('review 指去看下面的提示词/参数', /任务参数|提示词/.test(emptyHint({ status: 'review' })));
}

sec('5) 投影层接线（ext.js pubTask）');
ok('require ./media', /require\('\.\/media'\)/.test(EXT));
ok('pubTask 投影 media（带 url）', /media:\s*collectMedia\(t\)\.map\(o\s*=>\s*\(\{\s*\.\.\.o,\s*url:\s*fileUrl\(o\.path\)/.test(EXT));
ok('pubTask 投影 mediaHint', /mediaHint:\s*emptyHint\(t\)/.test(EXT));
ok('原有 videoUrl/imageUrl/outputs 保留（不破坏老链路）',
  /videoUrl:\s*t\.video/.test(EXT) && /imageUrl:\s*t\.image/.test(EXT) && /outputs:\s*\(t\.outputs/.test(EXT));

sec('6) 渲染层接线（task-ui.js）');
ok('mediaHtml 读 t.media', /Array\.isArray\(t\.media\)/.test(UI));
ok('空态用 t.mediaHint', /t\.mediaHint/.test(UI));
ok('不再写死「还没有产出…开始执行」', !/还没有产出<br>点上面的/.test(UI));
ok('FILES 计数用 mediaItems.length', /mediaItems\.length \+ ' FILES/.test(UI));
ok('产出项支持 doc 卡片', /ocard-media.*doc|kind === 'doc'/.test(UI));
ok('主展示支持 doc（不会塞进 img src）', /media-doc-main/.test(UI));
ok('看页面按钮条件改为 t.accountId', /if \(t\.accountId\) \{[\s\S]{0,120}add\('看页面'/.test(UI));
ok('打开文件夹始终可用（不再被 video/image 卡住）', /add\('打开文件夹'[\s\S]{0,80}api\.taskOpenFolder/.test(UI));
ok('看页面仍调 taskShowPage(t.id) 带任务 id', /api\.taskShowPage\(t\.id\)/.test(UI));

sec('7) 「任务和账号对应上」（后端定位 + 焦点锁，防回退）');
ok('tasks:showPage 用 t.accountId 定位', /const accId = t\.accountId/.test(EXT));
ok('showPage 上焦点锁 focusAccountId', /focusAccountId = accId/.test(EXT));
ok('showPage 推 view:focus 同步侧栏高亮', /pushToRenderer\('view:focus'/.test(EXT));
ok('togglePage 优先当前任务绑的账号', /const id = \(t && t\.accountId\) \|\| state\.accountId/.test(RENDER));
ok('togglePage 带任务 id 调 taskShowPage', /api\.taskShowPage\(t && t\.id \? t\.id : ''\)/.test(RENDER));

sec('8) 视频首帧显示 / 加载失败兜底（2026-11-30 16:56 用户怀疑 VPN）');
ok('videoPosterUrl helper 存在', /function videoPosterUrl\(u\)/.test(UI));
ok('首帧用 #t=0.08 fragment', /#t=0\.08/.test(UI));
ok('已有 fragment 不重复加', /s\.indexOf\('#'\) >= 0/.test(UI));
ok('主视频 preload=auto + playsinline', /controls preload="auto" playsinline/.test(UI));
ok('缩略卡片视频也 preload=auto', /muted preload="auto" playsinline/.test(UI));
ok('不再用 preload=metadata（黑框根因，注释不算）', UI.split(String.fromCharCode(10)).every(function(l){var s=l.trim(); return s.indexOf('preload="metadata"')<0 || s.indexOf('//')===0;}));
ok('加载失败兜底函数存在', /function bindMediaVideoFallback/.test(UI));
ok('renderTaskDetail 调用兜底绑定', /bindMediaVideoFallback\(box, t\)/.test(UI));
ok('兜底用 addEventListener 不用内联 onerror（CSP）', /v\.addEventListener\('error'/.test(UI) && !/onerror=/.test(UI));
ok('兜底含文件名提示', /视频无法在此预览/.test(UI));

sec('8) 样式');
ok('.ocard-media.doc 存在', /\.ocard-media\.doc/.test(CSS));
ok('.media-doc-main 存在', /\.media-doc-main/.test(CSS));

// 文档明文铺开（2026-11-30 17:09 用户要求：直观看见，不必点进文件夹）
sec('9) 文本文档明文铺开');
const MEDIA = require('../lib/media');
ok('media.js 导出 readDocText', typeof MEDIA.readDocText === 'function');
// 注入假 fs 真跑：正常 / 过大 / 读取抛错
const fakeFs = {
  readFileSync: function (p) {
    if (/big/.test(p)) return Buffer.alloc(210 * 1024, 0x61);
    if (/throw/.test(p)) throw new Error('EACCES');
    return Buffer.from('【固定参数】\n15 秒 / 8 个镜头', 'utf8');
  }
};
ok('readDocText 真读文本', MEDIA.readDocText('x.txt', fakeFs).indexOf('固定参数') >= 0);
ok('readDocText 多行保留', MEDIA.readDocText('x.txt', fakeFs).indexOf('\n') >= 0);
ok('readDocText 过大返回占位', /文件较大/.test(MEDIA.readDocText('big.txt', fakeFs)));
ok('readDocText 读失败不抛错', MEDIA.readDocText('throw.txt', fakeFs) === '');
ok('readDocText 空路径返回空串', MEDIA.readDocText('', fakeFs) === '');
ok('ext.js pubTask 给 doc 项附加 text', /text: o\.kind === 'doc' \? readDocText\(o\.path\)/.test(EXT));
ok('docCardHtml 存在', /function docCardHtml\(o, idx\)/.test(UI));
ok('明文用 pre.doc-plain 承载', /<pre class="doc-plain"/.test(UI));
ok('明文经过 esc 转义（防 XSS）', /esc\(text\)/.test(UI));
ok('有复制按钮 data-copy-doc', /data-copy-doc/.test(UI));
ok('有展开按钮 data-expand-doc', /data-expand-doc/.test(UI));
ok('复制走 navigator.clipboard（无内联事件）', /navigator\.clipboard\.writeText\(txt\)/.test(UI) && !/onclick=/.test(UI));
ok('others 里 doc 走 docCardHtml', /o\.kind === 'doc'\s*\? docCardHtml/.test(UI));
ok('纯文档任务铺满 doc-stack', /class="doc-stack"/.test(UI));
ok('CSS 有 doc-plain 可滚动样式', /\.doc-plain[^}]*overflow-y: auto/.test(CSS));
ok('CSS 有展开态 max-height:none', /\.doc-plain\.expanded[^}]*max-height: none/.test(CSS));

// 图片/视频尺寸适配（2026-11-30 17:28 用户截图：白底主图竖版太大，缩略卡只露出一条）
sec('10) 产出媒体尺寸自适应');
ok('others 缩略卡改用 ocard-media pic', /class="ocard-media pic"/.test(UI));
ok('不再固定 96px 高把竖图裁成条', !/class="ocard-media" style="height:96px"/.test(UI));
ok('缩略卡只占小块（96px 高）', /\.ocard-media\.pic[^}]*height: 96px/.test(CSS));
ok('缩略卡图片/视频用 contain 完整显示', /\.ocard-media\.pic img, \.ocard-media\.pic video[^}]*object-fit: contain/.test(CSS));
ok('主预览媒体限高避免撑出屏幕', /\.media-box video, \.media-box img[^}]*max-height: 420px/.test(CSS));
ok('主预览媒体 contain 保持比例不裁切', /\.media-box video, \.media-box img[^}]*object-fit: contain/.test(CSS));
ok('others 网格不再写死 1fr 1fr', !/grid-template-columns:1fr 1fr/.test(UI));
ok('others 用 media-others 小卡网格', /class="pgrid media-others"/.test(UI));
ok('.media-others 覆盖 .pgrid 的 flex column（否则撑满整行）', /\.media-others[^}]*flex-direction: row/.test(CSS) && CSS.indexOf('.media-others {') > CSS.indexOf('.pgrid {'));
ok('图片/视频卡固定 120px 宽', /\.media-others \.ocard[^}]*flex: 0 0 120px/.test(CSS));
ok('文档卡占满整行（明文不被挤窄）', /\.media-others \.doc-card[^}]*flex: 0 0 100%/.test(CSS));

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
