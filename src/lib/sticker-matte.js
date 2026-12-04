// ============================================================
//  贴纸参考图去背（第 70 条续，2026-12-03 11:3x）
//  ------------------------------------------------------------
//  为什么必须做这一步：
//    贴纸的商品原图是「白底 + 尺寸标注 + 图案边缘墨点渐隐到白」。视频模型拿到这张图，
//    只要提示词里说「参考这张图」，它就会连着白底一起抠一块贴到车上 —— 出片边缘一圈
//    实心白纸边、还有厚度和投影，看起来像一块硬纸片。
//    12-03 11:22 那条真机成片就是铁证：提示词里已经写了「不许带白边」，照样带。
//  所以这里在**上传前**把图换掉：
//    ① 找最大前景连通块（= 图案本体）的包围盒，裁掉尺寸标注与说明文字；
//    ② 从四边 flood fill 去掉连通的白色背景（图案内部的白色高光/白毛不会被吃）；
//    ③ 剔掉「细线段」：商品图上的虚线裁切框、尺寸标注线都是 1-2px 的细线，
//       它们不是商品，但 flood 删不掉（不连白底、也不是纯白），必须按形状排掉；
//    ④ 贴着背景的一圈像素按「有多白」做 alpha 渐变，把白雾/白边收干净；
//    ⑤ 输出**真透明通道**（alpha=0），图案以外什么都没有。
//
//  ⚠️ 这一步的底色选择被真机否过两次，别再改回去：
//    · 输出白底 → 模型连着白纸边一起贴（11:22 成片，用户第一次否掉）；
//    · 输出纯黑底 → 模型把黑底当成图案自带的黑色色块贴上去，
//      车漆上出现一圈跟虚线框走的黑边（12:04 成片，用户第二次否掉）。
//    · 用户原话：「我要的是透明通道的那种」。所以只能是透明。
// ============================================================
const fs = require('fs');
const path = require('path');

// 去背算法版本：产物文件名带它，改算法就改版本，旧缓存自动失效（别让黑底版继续命中）
// v3（12-03 12:5x）：新增「去背到底成没成功」的合格判据 + 裁剪留边按图案尺寸给，
// 旧产物是在没有判据的情况下生成的，可能本身就是坏图，必须重算。
const VER = 'v3';

const WHITE_MIN = 236;   // 三通道都不低于它才算「白」
const WHITE_SPREAD = 22; // 白底允许的轻微偏色（JPG 噪点、暖白）
const EDGE_LUM = 232;    // 挨着背景、亮度高于它的像素按白边处理
const EDGE_FADE = 26;    // 从 EDGE_LUM 到 EDGE_LUM-EDGE_FADE 做 alpha 渐变

const isWhite = (r, g, b) => {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  return mx >= WHITE_MIN && (mx - mn) <= WHITE_SPREAD;
};
const lumOf = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

/** 从四边把「连通的白色」标出来（图案内部的白不连通，因此不会被吃） */
function floodBg(rgba, w, h) {
  const bg = new Uint8Array(w * h);
  const stack = [];
  const push = (x, y) => {
    const i = y * w + x;
    if (bg[i]) return;
    const o = i * 4;
    if (!isWhite(rgba[o], rgba[o + 1], rgba[o + 2])) return;
    bg[i] = 1;
    stack.push(i);
  };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  while (stack.length) {
    const i = stack.pop();
    const x = i % w;
    const y = (i - x) / w;
    if (x > 0) push(x - 1, y);
    if (x < w - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < h - 1) push(x, y + 1);
  }
  return bg;
}

/** 前景里最大的连通块（图案本体）的包围盒；找不到返回 null */
function largestBox(rgba, w, h, bg) {
  const seen = new Uint8Array(w * h);
  let best = null, bestAny = null;
  const stack = [];
  for (let start = 0; start < w * h; start++) {
    if (bg[start] || seen[start]) continue;
    seen[start] = 1;
    stack.length = 0;
    stack.push(start);
    let n = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
    while (stack.length) {
      const i = stack.pop();
      const x = i % w;
      const y = (i - x) / w;
      n++;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const j of nb) {
        if (j < 0 || seen[j] || bg[j]) continue;
        seen[j] = 1;
        stack.push(j);
      }
    }
    const cur = { n, x0, y0, x1, y1 };
    if (!bestAny || n > bestAny.n) bestAny = cur;
    // 尺寸标注是「细长线」：一条横线/竖线，像素数可能比图案还多（全宽 1px 就有 w 个点），
    // 但它不是商品。宽度或高度 <=3 且另一个方向超过画面 30% 的块直接排除。
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const thinLong = (bh <= 3 && bw >= w * 0.3) || (bw <= 3 && bh >= h * 0.3);
    if (thinLong) continue;
    if (!best || n > best.n) best = cur;
  }
  return best || bestAny;
}

/** 裁一块出来（RGBA） */
function crop(rgba, w, x0, y0, cw, ch) {
  const out = new Uint8ClampedArray(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    const src = ((y0 + y) * w + x0) * 4;
    out.set(rgba.subarray(src, src + cw * 4), y * cw * 4);
  }
  return out;
}

/**
 * 标出「细线段」：虚线裁切框、尺寸标注线、边框线。
 * 它们不连白底（夹在图案和底纸之间），也不是纯白，flood fill 删不掉，
 * 只看形状：连通块的包围盒最小边 ≤ 2px（1-2px 粗的线），或整块只有 1-2 个像素。
 * 飞溅的墨点最小边一般 ≥3px，不会被误删；真被删了也只是少几个墨点，不会带框。
 */
function thinMarks(rgba, w, h, bg) {
  const seen = new Uint8Array(w * h);
  const drop = new Uint8Array(w * h);
  const stack = [];
  for (let start = 0; start < w * h; start++) {
    if (bg[start] || seen[start]) continue;
    seen[start] = 1;
    stack.length = 0;
    stack.push(start);
    const cells = [];
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    while (stack.length) {
      const i = stack.pop();
      const x = i % w;
      const y = (i - x) / w;
      cells.push(i);
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const j of nb) {
        if (j < 0 || seen[j] || bg[j]) continue;
        seen[j] = 1;
        stack.push(j);
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (Math.min(bw, bh) <= 2 || cells.length <= 2) {
      for (const c of cells) drop[c] = 1;
    }
  }
  return drop;
}

/**
 * 纯算法去背：白底 → 透明。输出带 alpha 通道的 RGBA（背景 alpha=0）。
 * @returns {{rgba: Uint8ClampedArray, w:number, h:number, box:object|null, removed:number, cropped:boolean, thinned:number}}
 */
function cutout(rgba, w, h, opts = {}) {
  // ① 先整图找最大前景块，裁到它的包围盒（顺带裁掉尺寸标注、说明文字）
  const bgAll = floodBg(rgba, w, h);
  const box = largestBox(rgba, w, h, bgAll);
  let src = rgba, cw = w, ch = h, cropped = false;
  if (box && box.n >= Math.max(16, Math.floor(w * h * 0.01))) {
    // 留边按图案尺寸给（2% 起，4~24px），太贴边模型会把边缘当成「被切断的图案」。
    const bw = box.x1 - box.x0 + 1, bh = box.y1 - box.y0 + 1;
    const pad = Math.max(4, Math.min(24, Math.round(Math.min(bw, bh) * 0.02)));
    const x0 = Math.max(0, box.x0 - pad);
    const y0 = Math.max(0, box.y0 - pad);
    const x1 = Math.min(w - 1, box.x1 + pad);
    const y1 = Math.min(h - 1, box.y1 + pad);
    src = crop(rgba, w, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
    cw = x1 - x0 + 1; ch = y1 - y0 + 1; cropped = true;
  }

  // ② 在裁好的图上重新 flood（边界变了，必须重算）
  const bg = floodBg(src, cw, ch);
  // ③ 虚线框 / 标注线：形状是细线，flood 删不掉，这里按形状补删
  const thin = thinMarks(src, cw, ch, bg);
  let thinned = 0;
  for (let i = 0; i < thin.length; i++) {
    if (thin[i]) { bg[i] = 1; thinned++; }
  }
  const out = new Uint8ClampedArray(cw * ch * 4);
  let cleared = 0;

  // ④ 贴着背景的前景像素：按「有多白」给 alpha，把白雾/白边收掉
  const nearBg = (x, y) => {
    if (x > 0 && bg[y * cw + x - 1]) return true;
    if (x < cw - 1 && bg[y * cw + x + 1]) return true;
    if (y > 0 && bg[(y - 1) * cw + x]) return true;
    if (y < ch - 1 && bg[(y + 1) * cw + x]) return true;
    return false;
  };

  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const i = y * cw + x;
      const o = i * 4;
      const r = src[o], g = src[o + 1], b = src[o + 2];
      let a = 1;
      if (bg[i]) a = 0;
      else if (nearBg(x, y)) {
        const l = lumOf(r, g, b);
        if (l >= EDGE_LUM) a = 0;
        else if (l > EDGE_LUM - EDGE_FADE) a = (EDGE_LUM - l) / EDGE_FADE;
      }
      if (a <= 0) cleared++;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      // ⑤ 真透明：图案以外 alpha=0，不合成任何底色（黑底会被模型当成图案的黑色块贴上去）
      out[o + 3] = Math.round(a * 255);
    }
  }
  return {
    rgba: out, w: cw, h: ch, box, removed: cleared / (cw * ch), cropped, thinned,
    // 第 71 条续：两个「去背有没有真的成功」的判据（调用方据此决定要不要退回原图）。
    // removed 太低 = 这张图不是白底，flood 没进去，硬传上去等于原图；
    // kept 太低 = 图案本身接近白色，连图案一起被吃掉了，传上去是一张空图。
    fgRatio: (cw * ch - cleared) / (cw * ch)
  };
}

/** BGRA(Buffer) → RGBA(Uint8ClampedArray) */
function bgraToRgba(buf, n) {
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    out[o] = buf[o + 2];
    out[o + 1] = buf[o + 1];
    out[o + 2] = buf[o];
    out[o + 3] = buf[o + 3];
  }
  return out;
}

/** RGBA(Uint8ClampedArray) → BGRA(Buffer)，给 nativeImage.createFromBitmap 用 */
function rgbaToBgra(rgba, w, h) {
  const buf = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    buf[o] = rgba[o + 2];
    buf[o + 1] = rgba[o + 1];
    buf[o + 2] = rgba[o];
    buf[o + 3] = rgba[o + 3];
  }
  return buf;
}

/**
 * 去背结果的合格判据（第 71 条续，纯函数，便于自检）。
 * 去背只在「白底 + 图案」这种图上成立。喂进来别的图，硬着头皮输出会更糟：
 *   · 灰底 / 实拍背景：flood 进不去，alpha 全 1，等于把原图原样传上去；
 *   · 图案本身就是白色：连图案一起被吃掉，输出一张几乎空白的图。
 * 这两种情况一律判失败，让调用方退回原图（退回去最差也就是老行为，不会更坏）。
 */
function verdict(cut = {}) {
  const removed = Number(cut.removed) || 0;
  const fg = Number(cut.fgRatio);
  if (!cut.cropped || removed < 0.05) {
    return { ok: false, err: `这张图不是白底（只清掉 ${Math.round(removed * 100)}%），去背没生效` };
  }
  if (!(fg >= 0.01)) {
    return { ok: false, err: `图案几乎被清空（只剩 ${(fg * 100 || 0).toFixed(1)}%），图案本身可能是白色` };
  }
  return { ok: true, err: '' };
}

/**
 * 把一张贴纸原图做成「只有图案、透明背景」的参考图。
 * 依赖 Electron 的 nativeImage 编解码（JPEG 进、带 alpha 的 PNG 出），所以在函数里才 require。
 * @returns {{ok:boolean, path?:string, removed?:number, thinned?:number, box?:object, w?:number, h?:number, err?:string}}
 */
function matteFile(srcPath, outPath, opts = {}) {
  const maxSide = Number(opts.maxSide) || 1600;
  try {
    const { nativeImage } = require('electron');
    let img = nativeImage.createFromPath(srcPath);
    if (!img || img.isEmpty()) return { ok: false, err: '图片读不出来' };
    const sz0 = img.getSize();
    if (Math.max(sz0.width, sz0.height) > maxSide) {
      const k = maxSide / Math.max(sz0.width, sz0.height);
      img = img.resize({ width: Math.round(sz0.width * k), height: Math.round(sz0.height * k), quality: 'best' });
    }
    const { width: w, height: h } = img.getSize();
    const bmp = img.toBitmap();
    if (!bmp || bmp.length < w * h * 4) return { ok: false, err: '位图数据不完整' };
    const rgba = bgraToRgba(bmp, w * h);
    const cut = cutout(rgba, w, h, opts);
    // 先把「这次去背到底成没成功」判掉（见 verdict），不合格就退回原图，不发坏图上去。
    const v = verdict(cut);
    if (!v.ok) return { ok: false, err: v.err };
    const outImg = nativeImage.createFromBitmap(rgbaToBgra(cut.rgba, cut.w, cut.h), { width: cut.w, height: cut.h });
    const png = outImg.toPNG();
    if (!png || !png.length) return { ok: false, err: 'PNG 编码失败' };
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, png);
    return {
      ok: true, path: outPath, removed: cut.removed, thinned: cut.thinned,
      box: cut.box, w: cut.w, h: cut.h, cropped: cut.cropped, fgRatio: cut.fgRatio,
      // 裁完太小（<200px）说明图案在原图里本来就占比很低，提醒一句，不阻断
      small: Math.max(cut.w, cut.h) < 200
    };
  } catch (e) {
    return { ok: false, err: String((e && e.message) || e) };
  }
}

module.exports = {
  VER, WHITE_MIN, WHITE_SPREAD, EDGE_LUM, EDGE_FADE,
  isWhite, floodBg, largestBox, crop, thinMarks, cutout, verdict,
  bgraToRgba, rgbaToBgra, matteFile
};
