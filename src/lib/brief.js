// 跳过「提示词」环节时用的简版描述（旧项目第 29 条「环节开关」的第 ② 项）
//
// 为什么单独一个文件：这段文本要能被自检直接 require 跑（pipeline.js 依赖 driver，
// driver 依赖 electron，纯 node 起不来）。放这里 pipeline 调它，`_t/test-steps.js`
// 也能真跑它的输出，而不是只做源码字符串断言。
function briefPrompt(ip) {
  const p = ip || {};
  const L = [];
  L.push('【简版提示词 · 本次跳过「提示词生成」环节】');
  L.push('商品：' + (p.name || '未命名商品') + (p.category ? '（' + p.category + '）' : ''));
  if (p.sellingPoints) L.push('卖点：' + p.sellingPoints);
  if (p.audience) L.push('人群：' + p.audience);
  if (p.scene) L.push('场景：' + p.scene);
  L.push('尺寸：' + (p.ratio || '9:16') + ' 竖屏 · 时长：' + (p.duration || 15) + ' 秒');
  L.push('画面：真实拍摄质感，产品外观与参考图严格一致，不穿模、不出现可读文字');
  L.push('文字：' + (p.noText === false ? '允许极少量字幕，但不遮挡主体' : '画面内不放字幕、不放可读文字'));
  L.push('声音：' + (p.noVoice === false ? '可有人声，但自然、短句' : '不要口播、不要旁白'));
  if (p.audio === 'sfx') L.push('音频：只要音效（只留现场动作声与材质声），不要背景音乐');
  else if (p.audio === 'bgm') L.push('音频：只要背景音乐，不要人声与环境噪音');
  if (p.extra) L.push('补充要求：' + p.extra);
  L.push('（这是「跳过提示词」产生的简版，按上面几条直接出片即可；要完整分镜请点「重抽视频」。）');
  return L.join('\n');
}

module.exports = { briefPrompt };
