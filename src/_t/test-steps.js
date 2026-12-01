// 环节开关回归（旧项目第 29 条，11-30 移植）
// 用户场景：「不用处理图片，直接开始做提示词和视频」——要能主动选做 / 不做哪一步。
// 双保险：界面勾选 + 「补充要求」自然语言识别；后端那份才是真正生效的（防绕过界面调 IPC）。
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf-8').replace(/\r\n/g, '\n');
const HTML = read('index.html');
const UI = read('task-ui.js');
const EXT = read('lib/ext.js');
const PIPE = read('lib/pipeline.js');
const CSS = read('style.css');
const { briefPrompt } = require('../lib/brief');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}
function sec(t) { console.log('\n' + t); }

// 从源码里抠出三个正则字面量，用来比对前后端是否一致
function grabRegex(src, key, tail) {
  const m = new RegExp(key + ':\\s*(/[^\\n]*?/)\\.test\\(' + tail + '\\)').exec(src);
  return m ? m[1] : '';
}

sec('1) 界面');
ok('新建任务有 ①图片 ②提示词 ③视频 三个勾选', ['fDoImage', 'fDoPrompt', 'fDoVideo'].every((id) => HTML.includes('id="' + id + '"')));
ok('三个勾选默认全开（老任务行为不变）', /resetCreate[\s\S]{0,900}fDoImage[\s\S]{0,120}fDoPrompt[\s\S]{0,120}fDoVideo/.test(UI));
ok('提交时把三个开关写进参数', /doImage: \$\('fDoImage'\)\.checked/.test(UI) && /doVideo: \$\('fDoVideo'\)\.checked/.test(UI));
ok('三个全取消会被拦住（至少留一个）', /三个环节全取消了|至少留一个/.test(UI) && /return;/.test(UI));
ok('跳过时 toast 说清跳了哪几步', /本次跳过：/.test(UI));
ok('「补充要求」里写跳过会自动取消勾选', /syncSkippedFromExtra/.test(UI) && /addEventListener\('input', syncSkippedFromExtra\)/.test(UI));
ok('详情页把跳过的环节标出来', /step skip/.test(UI) && /本次环节/.test(UI));
ok('有 .step.skip 样式（灰 + 删除线）', /\.step\.skip/.test(CSS));

sec('2) 前后端正则必须一字不差（否则界面取消了、后端照跑）');
for (const key of ['image', 'prompt', 'video']) {
  const a = grabRegex(UI, key, 'x');
  const b = grabRegex(EXT, key, 'extraText');
  ok('「' + key + '」识别正则一致', !!a && a === b, a ? (a.slice(0, 40) + ' vs ' + b.slice(0, 40)) : '没抓到');
}

sec('3) 后端落库与兜底');
ok('tasks:create 放行并落盘三个开关', /doImage,/.test(EXT) && /doPrompt,/.test(EXT) && /doVideo,/.test(EXT));
ok('后端也识别「补充要求」（防绕过界面）', /const skipHint = \{/.test(EXT));
ok('三个全跳过直接报错，不创建任务', /三个环节全被跳过了/.test(EXT));

sec('4) 流水线三处闭环');
ok('跳过图片：原图直接当参考图（processed = src）', /params\.doImage === false/.test(PIPE) && /img\.processed = img\.src/.test(PIPE));
ok('跳过图片仍校验是真图片', /跳过图片处理，但这些原图不是有效图片/.test(PIPE));
ok('跳过提示词：走 briefPrompt，不调 AI', /params\.doPrompt === false/.test(PIPE) && /briefLib\.briefPrompt/.test(PIPE) && /by: 'brief'/.test(PIPE));
ok('跳过提示词：不写分镜脚本 / 分段素材', /if \(skipPrompt\) \{[\s\S]{0,300}promptMeta: built\.meta \}\);[\s\S]{0,40}\} else \{/.test(PIPE));
ok('跳过视频：直接进 review，不出片', /params\.doVideo === false/.test(PIPE) && /本次未生成视频/.test(PIPE));
ok('重抽视频强制打开提示词与视频两步', /doVideo: true, doPrompt: true/.test(PIPE));

sec('5) 简版提示词内容（真跑 briefPrompt）');
{
  const txt = briefPrompt({
    name: '纯棉中筒袜', category: '袜类', sellingPoints: '不臭脚', audience: '上班族',
    scene: '家里玄关', ratio: '9:16', duration: 15, noText: true, noVoice: true,
    audio: 'bgm', extra: '不要出现人物'
  });
  ok('带商品名与品类', /纯棉中筒袜/.test(txt) && /袜类/.test(txt));
  ok('带卖点 / 人群 / 场景', /不臭脚/.test(txt) && /上班族/.test(txt) && /家里玄关/.test(txt));
  ok('带尺寸与时长', /9:16/.test(txt) && /15 秒/.test(txt));
  ok('带字幕 / 台词取向', /不放字幕/.test(txt) && /不要口播/.test(txt));
  ok('带音效取向', /只要背景音乐/.test(txt));
  ok('带补充要求', /不要出现人物/.test(txt));
  ok('标明是简版（不会当成完整分镜）', /简版/.test(txt) && /跳过/.test(txt));
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
