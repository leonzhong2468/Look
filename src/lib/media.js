// 任务产出归一化：把散落在 t.video / t.image / t.outputs / t.images[].processed /
// t.videos / t.promptFile / t.scriptFile / t.clipsFile 里的产出收成一份列表。
// 纯逻辑、不依赖 electron 或 DOM，_t 下可直接 require 真跑。
//
// 起因（2026-11-30 用户截图）：「只做图片 + 提示词、跳过视频」的任务已经
// 三步全绿、白底图和分镜脚本都落盘了，产出区却显示「还没有产出 · 点上面的
// 「开始执行」」——旧 mediaHtml 只认顶层 t.video/t.image/t.outputs，把
// 「没有视频」误判成「没有任何产出」，还写了一句只在草稿状态成立的引导语。
// 这里统一收口，渲染层只吃这份列表，不再各自判断。

/**
 * 收集一条任务的全部产出。
 * 顺序：doc → image → video，主展示取最后一个（有视频就一定展示视频）。
 * 按 path 去重，重抽多版本（t.videos）与 t.video 指向同一文件时只留一条。
 * @param {object} t tasks.json 里的原始任务（pubTask 投影前）
 * @returns {Array<{kind:'video'|'image'|'doc', path:string, label:string}>}
 */
function collectMedia(t) {
  const out = [];
  const seen = new Set();
  const add = (kind, p, label) => {
    if (!p) return;
    const key = String(p);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind, path: key, label: label || '' });
  };
  const task = t || {};

  // ① 文本产出：提示词 / 分镜脚本 / 分段素材（「跳过视频」任务的主要成果）
  add('doc', task.promptFile, '完整提示词');
  add('doc', task.scriptFile, '分镜脚本');
  add('doc', task.clipsFile, '分段素材提示词');

  // ② 白底主图：电商任务处理完写进 images[].processed；跳过图片环节时 processed = src
  (Array.isArray(task.images) ? task.images : []).forEach((im, i) => {
    if (!im) return;
    const p = im.processed || ((im.status === 'done' || im.status === 'skipped') ? im.src : null);
    add('image', p, i === 0 ? '白底主图' : ('参考图 ' + (i + 1)));
  });

  // ③ 其他视频任务的历史 outputs（kind 可能是 video/image/t2i/i2i…）
  (Array.isArray(task.outputs) ? task.outputs : []).forEach((o) => {
    if (!o || !o.path) return;
    const k = (o.kind === 'video' || o.kind === 'image') ? o.kind : 'doc';
    add(k, o.path, o.label || '');
  });

  // ④ 历次成片（重抽多版本，syncVideos 扫出来的）
  (Array.isArray(task.videos) ? task.videos : []).forEach((v) => {
    if (v && v.path) add('video', v.path, '成片 v' + (v.v || 1));
  });

  // ⑤ 主视频 / 主图片
  add('video', task.video, '视频成片');
  add('image', task.image, '生成图片');

  // 稳定排序：doc 在前、image 居中、video 在最后 → mediaHtml 取最后一项当主展示
  const rank = { doc: 0, image: 1, video: 2 };
  out.sort((a, b) => rank[a.kind] - rank[b.kind]);
  return out;
}

/**
 * 「产出」区没有可展示文件时的提示语：按状态说人话。
 * 绝不再对 review/done/failed/paused 写「点上面的「开始执行」」——
 * 这几种状态的操作栏里根本没有那个按钮，写了就是误导。
 * @param {object} t
 * @returns {string}（允许含 <br> 的 HTML 片段，由后端投影给渲染层直接用）
 */
function emptyHint(t) {
  const st = (t && t.status) || 'draft';
  if (st === 'running' || st === 'queued') return '正在生成，出片后自动出现在这里';
  if (st === 'failed') return '这一步没跑完，暂时没有产出<br>看下面的运行日志找原因';
  if (st === 'paused') return '任务已暂停，暂时没有产出';
  if (st === 'review' || st === 'done') return '本次没有可预览的媒体文件<br>提示词与任务参数在下面';
  if (st === 'draft') return '还没有产出<br>点上面的「开始执行」';
  return '还没有产出';
}

/**
 * 读文本文档内容，给产出区直接铺明文（不必点进文件夹）。
 * 纯逻辑：fs 可注入，便于 _t 真跑；读取失败/过大返回占位提示，不抛错。
 * @param {string} p 文件绝对路径
 * @param {object} [fsImpl] 默认 require('fs')
 * @param {number} [maxBytes] 上限，默认 200KB
 * @returns {string}
 */
function readDocText(p, fsImpl, maxBytes) {
  if (!p) return '';
  try {
    const fsx = fsImpl || require('fs');
    const buf = fsx.readFileSync(p);
    const cap = maxBytes || 200 * 1024;
    if (buf.length > cap) return '[文件较大，请点「文件夹」查看全文]';
    return buf.toString('utf8');
  } catch (e) { return ''; }
}

module.exports = { collectMedia, emptyHint, readDocText };
