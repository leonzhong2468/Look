#!/usr/bin/env node
// ============================================================
//  阶段二回归：识别级联 / 置信度路由 / 去同质化五槽（第 73 条，2026-12-04）
//  ------------------------------------------------------------
//  对应 09 阶段二验收五条：
//   ① 生造组合名样本组（≥10 个）L2 判对品类；
//   ② low 置信样本走代写路径，任务书含候选品类清单 + 判断段要求；
//   ③ 同产品 variant 0/1/2 三套首条钩子两两不同；
//   ④ 同品类随机 5 个产品，首镜与场景雷同不得 ≥3；
//   ⑤ 全套件绿（由 run 全部套件覆盖，这里只做①–④ + 种子稳定性）。
// ============================================================
const Module = require('module');
const _load = Module._load;
Module._load = function (req) {
  if (req === 'electron') return { clipboard: { writeText() {}, readText() { return ''; } }, app: { getPath: () => '' } };
  return _load.apply(this, arguments);
};

const REC = require('../lib/recognition');
const CW = require('../lib/center-words');
const PROD = require('../lib/product');
const P = require('../lib/prompt');
const PL = require('../lib/pipeline');
const SEED = require('../lib/seed');
const FMT = require('../lib/formats');

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) pass++; else { fail++; console.log('  ✗ ' + m + (extra ? '\n      ' + String(extra).slice(0, 300) : '')); } };
const sec = s => console.log('\n' + s);
const inp = (name, extra = {}) => ({ name, category: '', sellingPoints: '', audience: '', scene: '', duration: 15, ratio: '9:16', noText: true, noVoice: true, audio: '', formatKey: '', variant: 0, ...extra });

const pl = new PL.Pipeline({ log() {}, emit() {}, accounts: [], view() {}, config: { chatUrl: 'https://x/' } });
const requestOf = (name, vendor = {}) => {
  const input = inp(name, vendor);
  return pl.buildVideoRequest({ params: { ...input }, prompt: P.buildPrompt(input).full, recognition: { cat: 'x' } }, name, '9:16');
};
const shot1 = req => (req.match(/^1\. (.+)$/m) || [])[1] || '';
const sceneOf = req => (req.match(/场景：([^。\n]*)/) || [])[1] || '';

(async () => {
  // ------------------------------------------------------------
  sec('1. 生造组合名 ≥10 个：L2 组合拆解判对品类（08 §一）');
  {
    // 中心词在词库里没有整词条目时才会走到 L2 —— 这批都是「词库没有、构词法能认」的名字
    const cases = [
      ['咔哇磁吸理线扣', 'digital'],
      ['小满陶瓷调味罐', 'kitchen'],
      ['哈奇折叠推车', 'maternal'],
      ['暖暖托腹裤', 'maternal'],
      ['柔光甲油', 'beauty'],
      ['轻食速食包', 'food'],
      ['原木桌子', 'home'],
      ['磁吸玩具', 'toy'],
      ['折叠工具箱', 'tool'],
      ['小夜露营灯', 'tool'],
      ['猫爪钥匙扣', 'stress'],
      ['新年礼袋', 'gift'],
      ['手写本子', 'office']
    ];
    let l2 = 0;
    for (const [name, cat] of cases) {
      const r = await REC.classify({ name });
      if (r.level === 'L2') l2++;
      ok(r.cat === cat, `「${name}」判作 ${cat}（实得 ${r.cat} / ${r.level}）`, r.basis);
      ok(r.confidence === 'mid', `「${name}」置信度 mid（L2 不该冒充 high）`, r.confidence);
    }
    ok(l2 >= 10, `至少 10 个真的走了 L2 拆解（实际 ${l2}）`, l2);
  }

  // ------------------------------------------------------------
  sec('2. 中心词表自洽 + 不越权（CENTER_WORDS 是词库的校验器）');
  {
    const cats = Object.keys(CW.CENTER_WORDS);
    ok(cats.length >= 24, `中心词表覆盖 ≥24 个品类（实际 ${cats.length}）`, cats.length);
    let bad = [];
    for (const cat of cats) {
      for (const w of CW.CENTER_WORDS[cat]) {
        const d = CW.decompose('咕噜咕噜' + w);
        // 一词多品类（睡袋 / 笔记本 / 手机支架 / 礼盒）允许归属其中任意一个
        const owners = cats.filter(c => CW.CENTER_WORDS[c].includes(w));
        if (!d || !owners.includes(d.cat)) bad.push(`${cat}/${w} → ${d && d.cat}`);
      }
    }
    ok(bad.length === 0, `每个中心词都拆回自己的品类（${bad.length} 个例外）`, bad.slice(0, 5).join(' + '));

    // 词库已有整词时以 L1 为准，中心词表不许抢判
    const r = await REC.classify({ name: '保温杯' });
    ok(r.level === 'L1' && r.cat === 'drinkware', '词库能认的走 L1，中心词表不抢判', `${r.level}/${r.cat}`);
    // 纯生造（一个中心词都没有）不允许硬猜品类
    const u = await REC.classify({ name: '哔哩哔哩未知小物件甲型' });
    ok(u.level === 'L4' && u.confidence === 'low' && u.cat === 'default', '认不出的落 L4/low，不硬猜', `${u.level}/${u.confidence}/${u.cat}`);
  }

  // ------------------------------------------------------------
  sec('3. 置信度路由：low → AI 代写，任务书给选择题 + 判断段（08 §二）');
  {
    const lowName = '哔哩哔哩未知小物件甲型';
    const low = await REC.classify({ name: lowName });
    ok(low.confidence === 'low', '样本确实是 low 置信', low.confidence);

    const look = P.previewLook(inp(lowName));
    ok(look.unknownCat === true, 'previewLook 标出 unknownCat（界面据此提示会转代写）', look.unknownCat);

    const brief = String(P.buildDoubaoBrief(inp(lowName)));
    const m = /候选品类（[^）]*）：([^\n]*)/.exec(brief);
    const line = m ? m[1] : '';
    const n = (line.match(/[A-Z]\) /g) || []).length;
    ok(!!line, '任务书必须有候选品类那一行', line);
    ok(n >= 2, `候选是选择题：至少 2 项 + 都不是（实际 ${n} 项）`, line);
    ok(/以上都不是/.test(line), '候选清单最后一档是「以上都不是」', line);
    ok(/请先在正文最前面回这五行结构化判断/.test(brief), '要求先回五行结构化判断段', '');
    for (const k of ['品类：', '用途：', '目标人群：', '使用场合：', '建议氛围：']) {
      ok(brief.includes(k), `判断段五项齐全：${k}`, '');
    }
    ok(brief.length < 6000, `任务书别失控（${brief.length} 字）`, brief.length);

    // 有信号时就用信号给的候选，而不是永远给兜底三件套
    const mid = String(P.buildDoubaoBrief(inp('哗啦哗啦磁吸理线扣九代')));
    const m2 = /候选品类（[^）]*）：([^\n]*)/.exec(mid);
    ok(m2 && /数码/.test(m2[1]), '有词根信号时候选要给到对应品类', m2 && m2[1]);
  }

  // ------------------------------------------------------------
  sec('4. 五槽变体：同产品 variant 0/1/2 首条钩子两两不同（08 §四 ①）');
  {
    for (const name of ['保温杯', '连衣裙', '机械键盘']) {
      const hooks = [0, 1, 2].map(v => shot1(requestOf(name, { variant: v })));
      ok(new Set(hooks).size === 3, `${name} 三版首镜互不相同`, hooks.join(' ｜ '));
      // 三版首镜里都必须带着视觉钩子（以前被 66 字截断吃掉）
      ok(hooks.every(h => /开场画面：/.test(h)), `${name} 首镜都带视觉钩子`, hooks.join(' ｜ '));
    }
    // 面具例外：钩子锁死「眼神开场」，但运镜仍要换
    const masks = [0, 1, 2].map(v => shot1(requestOf('欧式蕾丝面具', { variant: v })));
    ok(masks.every(h => /眼神|镂空处和一双眼睛/.test(h)), '面具三版都锁眼神开场（第 72 条不许回潮）', masks.join(' ｜ '));
    ok(new Set(masks).size >= 2, '面具三版首镜至少两种运镜', masks.join(' ｜ '));
  }

  // ------------------------------------------------------------
  sec('5. 去同质化抽查：同品类 5 个产品，首镜与场景雷同 < 3（08 §四 末段）');
  {
    const groups = {
      drinkware: ['保温杯', '马克杯', '真空保温壶', '吸管杯', '咖啡杯'],
      apparel: ['连衣裙', '衬衫', '卫衣', '针织开衫', '半身裙'],
      home: ['收纳箱', '置物架', '垃圾桶', '台灯', '抱枕']
    };
    for (const [cat, names] of Object.entries(groups)) {
      const rows = names.map(n => { const r = requestOf(n); return { n, s1: shot1(r), sc: sceneOf(r) }; });
      const dup = (arr) => {
        const m = new Map();
        arr.forEach(x => m.set(x, (m.get(x) || 0) + 1));
        return Math.max(...m.values());
      };
      // 首镜按「景别 + 运镜」比对（动作句里的商品名不同不算差异）
      const camKey = s1 => (s1.match(/^[^。；]{0,18}/) || [''])[0];
      const camDup = dup(rows.map(r => camKey(r.s1)));
      const scDup = dup(rows.map(r => r.sc.slice(0, 8)));
      ok(camDup < 3, `${cat} 首镜雷同 < 3（最多 ${camDup} 个一样）`, rows.map(r => r.s1.slice(0, 24)).join(' ｜ '));
      ok(scDup < 3, `${cat} 场景雷同 < 3（最多 ${scDup} 个一样）`, rows.map(r => r.sc.slice(0, 14)).join(' ｜ '));
    }
  }

  // ------------------------------------------------------------
  sec('6. 种子稳定性：可复现，且不同商品起点错开');
  {
    const a1 = requestOf('保温杯');
    const a2 = requestOf('保温杯');
    ok(a1 === a2, '同一件商品重跑逐字一致（golden 才有意义）', '');
    const s1 = SEED.seedOf({ name: '保温杯' });
    const s2 = SEED.seedOf({ name: '马克杯' });
    ok(s1 !== s2, '不同商品种子不同', `${s1}/${s2}`);
    ok(SEED.at({ name: '保温杯' }, 0, 3) === SEED.at({ name: '保温杯' }, 0, 3), '种子取值确定（无随机）', '');
    // 场景轮换真的换了场景，不是只换光
    const scenes = [0, 1, 2].map(v => /场景：([^。\n]*)/.exec(P.buildPrompt(inp('保温杯', { variant: v })).full)[1]);
    ok(new Set(scenes).size === 3, '重抽三版场景互不相同', scenes.join(' ｜ '));
  }


  // ------------------------------------------------------------
  sec('7. 开场运镜槽：只换第 1 镜，八镜的景别递进与末镜定格不许乱（08 §四 ②）');
  {
    const shotsOf = (name, variant = 0) =>
      P.buildPrompt(inp(name, { variant })).full
        .split('\n').filter(l => /^\d+%-\d+%（/.test(l))
        .map(l => { const m = /：([^｜]+)｜([^。]+)。/.exec(l); return m ? { shot: m[1], move: m[2] } : null; })
        .filter(Boolean);
    const openPool = new Set();
    for (const arr of Object.values(FMT.CAM_OPEN || {})) for (const c of arr) openPool.add(`${c.shot}｜${c.move}`);

    for (const name of ['保温杯', '连衣裙', '机械键盘', '欧式蕾丝面具']) {
      const ss = shotsOf(name);
      ok(ss.length === 8, `${name} 仍是 8 镜`, String(ss.length));
      ok(/定格/.test(ss[7].move), `${name} 末镜仍是定格（旋转整条会把定格转走）`, ss[7].move);
      // 三档运镜集的第 3 项都是「微距」，第 1 镜不在其中，正好用来验没被整体旋转
      ok(/微距|特写/.test(ss[2].shot), `${name} 第 3 镜仍是微距/特写（景别递进没被打散）`, ss[2].shot);
      ok(openPool.has(`${ss[0].shot}｜${ss[0].move}`), `${name} 第 1 镜取自开场机位池`, `${ss[0].shot}｜${ss[0].move}`);
    }
    const opens = [0, 1, 2, 3, 4, 5].map(v => { const s = shotsOf('保温杯', v); return `${s[0].shot}｜${s[0].move}`; });
    ok(new Set(opens).size >= 3, '同商品 6 个变体至少 3 种不同开场机位', opens.join(' ｜ '));
    // 同品类 5 品，开场机位也不许全撞
    const catOpens = ['保温杯', '马克杯', '真空保温壶', '吸管杯', '咖啡杯'].map(n => { const s = shotsOf(n); return `${s[0].shot}｜${s[0].move}`; });
    ok(new Set(catOpens).size >= 3, '同品类 5 品开场机位至少 3 种', catOpens.join(' ｜ '));
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})();
