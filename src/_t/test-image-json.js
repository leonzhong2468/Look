#!/usr/bin/env node
// ============================================================
//  阶段三试点契约：产品图 7 字段结构化（第 73 条，2026-12-04）
//  ------------------------------------------------------------
//  08 §三的要求，逐条落成断言：
//   ① 7 个字段齐全，缺哪个都记「空」，不许瞎猜；
//   ② 字段风险分级：color / structure_notes 可采信，其余以本地判定为准；
//   ③ 结构化段不能混进出片提示词（必须能从正文里剥干净）；
//   ④ 一致性句的保持项要点名主色 / 结构，且**不比原通用句长**（首条 1250 不许被顶破）；
//   ⑤ 只在 AI 代写路径启用：本地模板路径一个字都不该出现这套契约。
// ============================================================
const fs = require('fs');
const path = require('path');
const Module = require('module');
const _load = Module._load;
Module._load = function (req) {
  if (req === 'electron') return { clipboard: { writeText() {}, readText() { return ''; } }, app: { getPath: () => '' } };
  return _load.apply(this, arguments);
};

const I = require('../lib/image-json');
const P = require('../lib/prompt');
const PL = require('../lib/pipeline');

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) pass++; else { fail++; console.log('  ✗ ' + m + (extra ? '\n      ' + String(extra).slice(0, 300) : '')); } };
const sec = s => console.log('\n' + s);

const SAMPLE = '先给结构化：\n```json\n{"item_type":"保温杯","color":"雾霾蓝，白色 logo","material":"304 不锈钢","style":"极简","audience_guess":"上班族","occasion_guess":"办公工位","structure_notes":"直筒、带盖、杯口有螺纹"}\n```\n【形态】第一人称实拍\n镜头 1：近景，手刚拿起杯子。';
const BARE = '{"item_type":"汽车贴纸","color":"白色","material":"","style":"","audience_guess":"","occasion_guess":"车尾","structure_notes":"方形、四角圆、图案在正中"}';
const GENERIC = '产品的外观、颜色、材质、比例和参考图严格一致，不换款、不换色、不增减细节，不穿模不穿帮。';

sec('1. 契约与字段');
{
  const c = I.contract();
  for (const f of I.FIELDS) ok(c.includes(`"${f}"`), `契约里点了 ${f}`, '');
  ok(I.FIELDS.length === 7, '正好七个字段', I.FIELDS.length);
  ok(/看不清的字段一律留空/.test(c), '允许留空，不许猜（防止它编材质）', '');
  ok(/先给这张图做结构化|先给.*结构化/.test(c), '要求先结构化再写提示词', '');
}

sec('2. 解析：围栏 / 裸 JSON / 垃圾输入');
{
  const a = I.parse(SAMPLE);
  ok(a && a._filled.length === 7, '围栏里的 JSON 能解析出 7 个字段', a && a._filled.join(','));
  ok(a.item_type === '保温杯' && a.color === '雾霾蓝，白色 logo', '字段值逐字保留', JSON.stringify(a).slice(0, 120));
  const b = I.parse(BARE);
  ok(b && b._filled.length === 4, '裸 JSON 也能解析，空的字段不计入有值', b && b._filled.length);
  ok(I.parse('豆包今天不想回 JSON') === null, '没有 JSON 时返回 null，不硬凑', '');
  ok(I.parse('') === null, '空输入返回 null', '');
  ok(I.parse('{"item_type":"杯"}') && I.parse('{"item_type":"杯"}')._filled.length === 1, '只有一个字段也算成功解析', '');
}

sec('3. 剥干净：结构化段不能混进出片提示词');
{
  const s = I.strip(SAMPLE);
  ok(!/item_type|```/.test(s), '剥掉 JSON 与围栏', s.slice(0, 120));
  ok(/【形态】/.test(s) && /镜头 1/.test(s), '提示词正文保留', s.slice(0, 120));
  ok(I.strip(BARE) === '', '只有 JSON 时剥完是空串', '');
}

sec('4. 字段风险分级');
{
  ok(I.AUTHORITY.color === 'json' && I.AUTHORITY.structure_notes === 'json', '颜色 / 结构可采信', JSON.stringify(I.AUTHORITY));
  for (const f of ['item_type', 'material', 'style', 'audience_guess', 'occasion_guess']) {
    ok(I.AUTHORITY[f] === 'local', `${f} 与本地判定冲突时以本地为准`, I.AUTHORITY[f]);
  }
}

sec('5. 保持项：点名主色/结构，且不比通用句长');
{
  const k = I.keepLine({ color: '雾霾蓝，白色 logo', structure_notes: '直筒、带盖、杯口有螺纹' });
  ok(/主色雾霾蓝/.test(k), '点名主色（去掉颜色后的修饰）', k);
  ok(/@图片1 一致/.test(k) && /不换款/.test(k) && /不穿模/.test(k), '保留「与参考图一致 + 不换款不穿模」', k);
  ok(k.length <= GENERIC.length, `不比通用一致性句长（${k.length} ≤ ${GENERIC.length}）`, k);
  ok(I.keepLine(null) === '', '没有 JSON 时不生成保持项', '');
  ok(I.keepLine({ color: '', structure_notes: '' }) === '', '全空时不生成（交给通用句）', '');
  ok(I.keepLine({ structure_notes: '一个非常非常长的结构描述超过十八个字符的描述' }) === '' ||
     I.keepLine({ structure_notes: '一个非常非常长的结构描述超过十八个字符的描述' }).length <= GENERIC.length,
     '过长的结构描述不硬塞进首条', '');
}

sec('6. 首条注入：有 JSON 时换保持项，长度不超 1250');
{
  const pl = new PL.Pipeline({ log() {}, emit() {}, accounts: [], view() {}, config: { chatUrl: 'https://x/' } });
  const base = { name: '保温杯', category: '', sellingPoints: '轻便耐用', audience: '上班族', scene: '', duration: 15, ratio: '9:16', noText: true, noVoice: true, variant: 0 };
  const prompt = P.buildPrompt(base).full;
  const plain = pl.buildVideoRequest({ params: { ...base }, prompt }, '保温杯', '9:16');
  const withJson = pl.buildVideoRequest({
    params: { ...base }, prompt,
    imageJson: { item_type: '保温杯', color: '雾霾蓝', material: '不锈钢', style: '极简', audience_guess: '上班族', occasion_guess: '办公工位', structure_notes: '直筒、带盖', _filled: I.FIELDS.slice() }
  }, '保温杯', '9:16');
  ok(plain.includes(GENERIC), '没有 JSON 时用通用一致性句', '');
  ok(withJson.includes('主色雾霾蓝'), '有 JSON 时换成具名保持项', withJson.slice(0, 200));
  ok(!withJson.includes(GENERIC), '不再重复通用句（两句话会白吃字数）', '');
  ok(withJson.length <= 1250, `注入后仍然 ≤1250（${withJson.length}）`, withJson.length);
  ok((withJson.match(/^\d+\. /gm) || []).length === 8, '仍然 8 镜', '');
}

sec('7. 只在 AI 代写路径：本地模板路径不出现这套契约');
{
  const src = fs.readFileSync(path.join(__dirname, '../lib/pipeline.js'), 'utf-8');
  ok(/promptByDoubao[\s\S]{0,600}IMGJSON\.contract\(\)/.test(src), '契约只加在 promptByDoubao（AI 代写）里', '');
  ok(!/buildPrompt[\s\S]{0,200}IMGJSON/.test(src), 'buildPrompt 不碰结构化（本地模板零改动）', '');
  const brief = String(P.buildDoubaoBrief({ name: '保温杯', sellingPoints: '', audience: '', scene: '', duration: 15, ratio: '9:16' }));
  ok(!/item_type/.test(brief), '本地任务书本身不带 JSON 契约（只有带图代写时才追加）', '');
}

sec('8. 试点台账：一行一条，能算准确率');
{
  const row = I.compare(
    { item_type: '保温杯', color: '雾霾蓝', material: '', style: '', audience_guess: '', occasion_guess: '办公工位', structure_notes: '直筒', _filled: ['item_type', 'color', 'occasion_guess', 'structure_notes'] },
    { name: '保温杯', cat: 'drinkware', catLabel: '杯壶', form: 'cup-lid', occasion: 'office', occasionLabel: '办公工位' }
  );
  ok(row && row.name === '保温杯' && row.filled === 4, '台账记录商品与有值字段数', JSON.stringify(row).slice(0, 160));
  ok(row.occasionHit === 1, '场合与本地一致记 1（可统计命中率）', row.occasionHit);
  ok(typeof row.typeHit === 'number', '品类也有命中位（人工抽检时对照）', row.typeHit);
  ok(!!row.at, '带时间戳，试点期能按批次统计', row.at);
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
