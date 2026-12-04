// 链路一致性回归（第 66 条，2026-12-02）
// 守的是「前一条修好的东西被后一条覆盖」这类跨层退化：
//  · 第 61 条的 slipper 商品形态被 REFINE 的 /鞋/ 覆盖成 shoes → 拖鞋跑街；
//  · 第 64 条的 sceneBySell（围裙按卖点切场景）被 scene.js 的死厨房 where 覆盖；
//  · 穿戴 seat 写「脚踩在鞋面上」、形态模板按衣服写「全身镜穿搭」。
// 这些单看某一层测试都是绿的，必须把整条链串起来才抓得到。
const Module = require('module');
const _load = Module._load;
Module._load = function (r, p, i) { if (r === 'electron') return { clipboard: { readText: () => '', writeText: () => {} } }; return _load.call(this, r, p, i); };

const path = require('path');
const ROOT = path.join(__dirname, '..');
const P = require(path.join(ROOT, 'lib/product'));
const F = require(path.join(ROOT, 'lib/formats'));
const WEAR = require(path.join(ROOT, 'lib/wear'));
const PR = require(path.join(ROOT, 'lib/prompt'));
const S = require(path.join(ROOT, 'lib/prompt-support'));
const { Pipeline } = require(path.join(ROOT, 'lib/pipeline'));
const inst = Object.create(Pipeline.prototype);

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}
function plan(input) { return S.buildPlan(input, S.pickVariant(0)); }

console.log('1) 拖鞋：商品形态 / 场景 / 动作链不许退回通用「鞋」');
{
  const indoor = ['棉拖鞋', '浴室拖鞋', '家居拖鞋', '加绒拖鞋', '酒店拖鞋'];
  const outdoor = ['凉拖', '人字拖', '洞洞鞋', '沙滩拖鞋'];
  for (const name of indoor.concat(outdoor)) {
    const a = P.analyze({ name });
    const r = F.refineProduct(a, { name });
    ok(`${name} 仍是 slipper 形态`, r.form === 'slipper', String(r.form));
    ok(`${name} 场景不含户外路面/人行道`,
      !/户外路面|人行道|石板路/.test(String(r.scene || '')), String(r.scene));
    ok(`${name} 动作链没有系鞋带/上下台阶/踮脚`,
      !/鞋带|上下台阶|踮脚/.test([r.use, r.hand, r.steps].join(' ')),
      String(r.use || ''));
    ok(`${name} 明确禁止跑步`, /不要跑步|不要穿到街道|不要跑/.test(String(r.ban || '')), String(r.ban));
  }
}

console.log('2) 名字里有鞋但不是穿的：不许被 refine 覆盖成 shoes');
{
  for (const name of ['鞋垫', '鞋柜', '拖鞋架', '鞋带']) {
    const a = P.analyze({ name });
    const r = F.refineProduct(a, { name });
    ok(`${name} 不被 refine 成 shoes`, r.form !== 'shoes', String(r.form));
    ok(`${name} 没有穿戴部位`, !WEAR.wearOf({ name, cat: r.cat, form: r.form, formLabel: r.formLabel }), '');
  }
}

console.log('3) 拖鞋穿戴文案：脚踩鞋床，不踩鞋面；带子不许写成鞋带');
{
  const base = WEAR.PARTS.footOpen;
  ok('通用拖鞋 seat 不含「踩在鞋面上」', !/踩在鞋面上/.test(base.seat), base.seat);
  const inn = WEAR.wearOf({ name: '棉拖鞋', cat: 'apparel', form: 'slipper', formLabel: '拖鞋' });
  const out = WEAR.wearOf({ name: '人字拖', cat: 'apparel', form: 'slipper', formLabel: '拖鞋' });
  ok('棉拖走居家档（footSlipperIn）', inn && inn.styleKey === 'footSlipperIn', inn && inn.styleKey);
  ok('人字拖走外穿档（footSlipperOut）', out && out.styleKey === 'footSlipperOut', out && out.styleKey);
  ok('居家档正向画面不含户外路面，禁忌里明确排除',
    !/户外路面/.test(inn.seat + inn.frame) && /街道|户外路面/.test(inn.ban), inn.ban);
  ok('外穿档承认夹趾带, 不写「不加任何束带」', /夹趾带|宽幅带/.test(out.seat) && !/不加任何束带/.test(out.seat), out.seat);
  ok('两档 key 仍是 foot（不破坏形态模板适配）', inn.key === 'foot' && out.key === 'foot', '');
}

console.log('4) 围裙场景按卖点走，不再被首条拽回厨房');
{
  const mk = (sellingPoints) => ({ name: '厨房围裙', category: '', sellingPoints, audience: '', duration: 15, ratio: '9:16', variant: 0 });
  const dust = plan(mk('室内防尘，打扫卫生'));
  const water = plan(mk('防水防污，洗涮'));
  const oil = plan(mk('厨房防油污'));
  ok('防尘卖点 → 客厅/打扫场景', /客厅|打扫|防尘/.test(String(dust.p.scene || '')), String(dust.p.scene));
  ok('防水卖点 → 水槽/洗涮场景', /水槽|洗涮|清洗/.test(String(water.p.scene || '')), String(water.p.scene));
  ok('防油卖点 → 灶台场景', /灶台|厨房/.test(String(oil.p.scene || '')), String(oil.p.scene));
  const dustBrief = PR.buildVideoBrief(mk('室内防尘，打扫卫生'));
  ok('防尘卖点进首条场景（不再被死厨房 where 覆盖）',
    /客厅|打扫|防尘/.test(String(dustBrief.scene || '')) && !/厨房灶台 \/ 料理台前$/.test(String(dustBrief.scene || '')),
    String(dustBrief.scene));
}

console.log('5) 首条和写盘脚本场景对得上，首条仍 ≤1250 字');
{
  const V = S.pickVariant(0);
  for (const name of ['棉拖鞋', '浴室拖鞋', '凉拖', '人字拖', '洞洞鞋']) {
    const input = { name, category: '', sellingPoints: '', audience: '', duration: 15, ratio: '9:16', variant: 0 };
    const pl = plan(input);
    const brief = PR.buildVideoBrief(input);
    const script = PR.buildScript(input, V).text;
    const req = inst.buildVideoRequest({ params: { ...input, name }, prompt: script }, name, '9:16');
    ok(`${name} 首条 ≤1250 字`, req.length <= 1250, String(req.length));
    // 第 73 条：场合层接管了场景之后，两处仍然必须指向**同一个地方**，
    // 但具体地点不再写死「玄关/门口」——棉拖落在卧室床边同样是室内，同样合格。
    // 红线保留：棉拖/浴室拖鞋不能被挪到街道、路面这类户外场景。
    const scBrief = String(brief.scene).replace(/^场景：/, '').split('。人物')[0];
    const scPlan = String(pl.sceneFull || '');
    ok(`${name} 首条与写盘场景指向同一处`,
      !!scBrief && (scPlan.startsWith(scBrief) || scBrief.startsWith(scPlan.split('，')[0])),
      `brief=${scBrief} / plan=${scPlan}`);
    if (/棉拖|浴室/.test(name)) {
      ok(`${name} 场景必须是室内，不能被挪到街上`,
        !/街道|马路|路面|户外|街边|人行道/.test(scBrief + scPlan),
        scBrief);
    }
    ok(`${name} 首条带现实逻辑`, /现实逻辑：/.test(req), '');
  }
}

console.log('6) 用途层与形态模板：非穿戴不误写，场景列举不误伤');
{
  for (const name of ['拖鞋架', '鞋垫', '鞋柜']) {
    const p = P.analyze({ name });
    const use = F.purposeOf({ name }, p);
    ok(`${name} 用途不写成「踩在脚上的拖鞋」`,
      !/踩在脚上|光脚踩进去|系带的鞋/.test(String(use)), String(use));
  }
  const first = (name) => {
    const input = { name, category: '', sellingPoints: '', audience: '', duration: 15, ratio: '9:16', variant: 0 };
    return inst.buildVideoRequest({ params: { ...input, name }, prompt: PR.buildScript(input, S.pickVariant(0)).text }, name, '9:16');
  };
  ok('车载挂饰的场景列举收敛到车内，不列厨房',
    !/桌面 \/ 厨房 \/ 车里/.test(first('车载挂饰')), '');
  ok('通勤耳机的「车厢」不误判成汽车内',
    /桌面 \/ 厨房 \/ 车里/.test(first('头戴式耳机')), '场景被误收敛到车内');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
