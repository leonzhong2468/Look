// 三层质检 + 识别分级 + 判例回流回归（第 67 条，2026-12-02）
// 守的不是「某个模块自己跑通」，而是用户点名的四类硬断言：
//  1) L1/L2/L3/L4 四级各至少 1 例，禁止跳级硬猜；
//  2) RL-001~RL-010 每条至少 1 个 fail 例 + 1 个不误伤的 pass 例；
//  3) 评委打回 2 轮上限，第 2 轮 fail 也必须强制放行并记判例；
//  4) 自查段注入首条后，首条不超 1250 字，且编号来自同一张 RL 表。
const Module = require('module');
const _load = Module._load;
Module._load = function (r, p, i) { if (r === 'electron') return { clipboard: { readText: () => '', writeText: () => {} } }; return _load.call(this, r, p, i); };

const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const REC = require(path.join(ROOT, 'lib', 'recognition'));
const RC = require(path.join(ROOT, 'lib', 'reality-check'));
const JUDGE = require(path.join(ROOT, 'lib', 'judge'));
const CASE = require(path.join(ROOT, 'lib', 'case-log'));
const QC = require(path.join(ROOT, 'lib', 'quality-config'));
const PR = require(path.join(ROOT, 'lib', 'prompt'));
const S = require(path.join(ROOT, 'lib', 'prompt-support'));
const { Pipeline } = require(path.join(ROOT, 'lib', 'pipeline'));

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}

(async function main() {
  console.log('1) 识别四级：逐级降级，禁止跳级硬猜');
  {
    const l1 = await REC.classify({ name: '厨房围裙' });
    ok('L1 词库精确命中 = high', l1.level === 'L1' && l1.confidence === 'high' && l1.cat === 'kitchen',
      JSON.stringify(l1));
    ok('L1 依据写商品名与命中词', /词库/.test(l1.basis) && l1.source === 'name', l1.basis);

    const l2 = await REC.classify({ name: '软底防滑居家拖' });
    ok('L2 词根推断 = mid', l2.level === 'L2' && l2.confidence === 'mid' && l2.cat === 'apparel',
      JSON.stringify(l2));
    ok('L2 依据是词根不是硬编正则', /词根/.test(l2.basis) && l2.source === 'name', l2.basis);

    const l3 = await REC.classify({ name: '神秘新物种' }, {
      images: ['/fake/product.png'],
      identifyByImage: async () => ({ cat: 'kitchen', catLabel: '厨房用品', why: '图上是不粘炒锅' })
    });
    ok('L3 看图定品 = mid', l3.level === 'L3' && l3.confidence === 'mid' && l3.cat === 'kitchen',
      JSON.stringify(l3));
    ok('L3 日志注明依据是图不是名', l3.source === 'image' && /图，不是商品名/.test(REC.logLine(l3)),
      REC.logLine(l3));

    const l4 = await REC.classify({ name: '神秘新物种' });
    ok('L4 未知 = low / default / 待人工', l4.level === 'L4' && l4.confidence === 'low'
      && l4.cat === 'default' && l4.needHuman === true, JSON.stringify(l4));
    ok('L4 不硬编品类', l4.source === 'none' && !/品类专属/.test(REC.logLine(l4)), REC.logLine(l4));
    ok('识别日志字段齐全', ['产品名', '命中级别', '最终品类', 'confidence'].every(k => REC.logLine(l1).includes(k)),
      REC.logLine(l1));
  }

  console.log('2) 第一层 RL-001~RL-013：每条 fail + pass 各 1 例');
  {
    const ids = RC.CHECKS.map(c => c.id);
    ok('检查表恰好 13 项且编号连续', ids.length === 13 && ids[0] === 'RL-001' && ids[12] === 'RL-013', ids.join(','));
    const cases = [
      { id: 'RL-001', name: '棉拖鞋', cat: 'apparel', bad: 'S3 棉拖鞋走到街道上', good: 'S3 棉拖鞋放在客厅木地板上' },
      { id: 'RL-002', name: '纯棉中筒袜', cat: 'apparel', bad: '镜头 3：只穿袜子踩在户外地面', good: '镜头 3：穿好鞋踩在户外地面' },
      { id: 'RL-003', name: '厨房围裙', cat: 'kitchen', bad: '镜头 2：穿着围裙去逛街', good: '镜头 2：系着围裙在灶台前炒菜' },
      { id: 'RL-004', name: '凉拖', cat: 'apparel', bad: '2. 把凉拖摆在梳妆台上', good: '2. 把凉拖摆在门口地垫上' },
      { id: 'RL-005', name: '行李箱', cat: 'home', bad: '镜头 4：行李箱摆上餐桌', good: '镜头 4：行李箱放在玄关' },
      { id: 'RL-006', name: '耳环', cat: 'jewelry', bad: '镜头 2：把耳环戴在手腕上', good: '镜头 2：把耳环戴在耳垂上' },
      { id: 'RL-007', name: '鞋垫', cat: 'apparel', bad: '镜头 1：把鞋垫穿在脚上', good: '镜头 1：把鞋垫放进鞋柜里' },
      { id: 'RL-008', name: '睡衣', cat: 'apparel', bad: '镜头 1：穿着睡衣去上班', good: '镜头 1：穿着睡衣在客厅喝咖啡' },
      { id: 'RL-009', name: '泳衣', cat: 'apparel', bad: '镜头 1：穿着泳衣走在厨房', good: '镜头 1：穿着泳衣走在泳池边' },
      { id: 'RL-010', name: '餐具', cat: 'kitchen', bad: '镜头 1：把餐具放在卫生间洗手台上', good: '镜头 1：把餐具放在餐桌上' },
      { id: 'RL-011', name: '厨房围裙', cat: 'kitchen', bad: '镜头 3：把腰带绕回肚子前面系紧',
        good: '镜头 3：两条腰带绕到身后，在后腰打结' },
      { id: 'RL-012', name: '洗衣袋', cat: 'home', bad: '镜头 2：把洗衣袋当购物袋背着出门',
        good: '镜头 2：衣服装进洗衣袋，拉好拉链放进洗衣机滚筒' },
      // 第 70 条：贴纸的白边 / 底纸穿帮
      { id: 'RL-013', name: '汽车贴纸（贴纸）', cat: 'car', bad: '镜头 2：把整张贴纸连底纸一起贴到车尾',
        good: '镜头 2：把图案对准车尾按上去，指腹压平，边缘和车漆贴成一体' }
    ];
    for (const c of cases) {
      const ctx = { name: c.name, cat: c.cat };
      const bad = RC.audit(c.bad, ctx).results.find(r => r.id === c.id);
      ok(`${c.id} fail 例判 fail 且给镜号证据`, bad && bad.state === 'fail' && bad.shot && bad.evidence,
        JSON.stringify(bad));
      const good = RC.audit(c.good, ctx).results.find(r => r.id === c.id);
      ok(`${c.id} pass 例不误伤`, good && good.state === 'pass', JSON.stringify(good));
    }
    const unknown = RC.audit('通用脚本', { name: '神秘新物种', cat: 'default' });
    ok('拿不准的项判 unknown 并放行', unknown.unknownCount > 0 && unknown.failCount === 0,
      `fail=${unknown.failCount} unknown=${unknown.unknownCount}`);
  }

  console.log('3) 第三层评委：触发条件 / 结构化判定 / 2 轮上限');
  {
    ok('高危品类触发', JUDGE.shouldJudge({ cat: 'apparel', name: '棉拖鞋', confidence: 'high' }).yes === true);
    ok('非高危且 high 不触发', JUDGE.shouldJudge({ cat: 'digital', name: '充电宝', confidence: 'high' }).yes === false);
    ok('L4 low 触发', JUDGE.shouldJudge({ cat: 'default', name: '神秘物件', confidence: 'low', level: 'L4' }).yes === true);
    ok('第一层 fail 修正过触发复审', JUDGE.shouldJudge({ cat: 'digital', name: '充电宝', confidence: 'high', firstLayerFixed: true }).yes === true);

    const v = JUDGE.parseReply([
      'RL-001 fail 证据：S3 走到街道上 建议：改成客厅地面',
      'RL-002 pass 证据：镜头 3 穿好鞋',
      'RL-003 unknown 证据：看不清',
      '总分 7.5 分'
    ].join('\n'));
    ok('评委回复解析成逐项三态，不收总分', v.items.length === 3 && v.failCount === 1
      && !v.items.some(i => /总分/.test(i.id)), JSON.stringify(v.items));
    ok('评委建议被保留', /改成客厅/.test(v.fails[0].suggestion), v.fails[0].suggestion);
    ok('第 1 轮 fail → 打回', JUDGE.decide(v, 1).action === 'reject');
    const d2 = JUDGE.decide(v, 2);
    ok('第 2 轮仍 fail → 强制放行并说明上限', d2.action === 'pass' && d2.forcePass === true
      && /上限/.test(d2.reason), JSON.stringify(d2));
    ok('无 fail（含全 unknown）放行', JUDGE.decide({ failCount: 0 }, 1).action === 'pass');
    const jreq = JUDGE.buildRequest({ name: '棉拖鞋', script: '脚本' });
    ok('评委请求带全部 RL 编号且明确禁止总分', /RL-012/.test(jreq)
      && /不要打分/.test(jreq) && !/总分/.test(jreq));
  }

  console.log('4) 判例回流：固定字段 + 打回 2 轮上限 + fail 回填生成端');
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-case-'));
    try {
      const inst = Object.create(Pipeline.prototype);
      inst.host = { store: { file: path.join(tmp, 'tasks', 'tasks.json') }, emit() {} };
      inst.log = () => {};
      let calls = 0, regen = 0;
      const out = await inst.runJudgeReview({}, {
        name: '棉拖鞋', cat: 'apparel', level: 'L1', confidence: 'high',
        script: 'S3 棉拖鞋走到街道上',
        firstLayer: { results: [{ id: 'RL-001', state: 'fail', shot: 3, evidence: 'S3 棉拖鞋走到街道上' }] },
        runner: async (request) => {
          calls++;
          ok(`第 ${calls} 轮评委请求带 RL-001`, /RL-001/.test(request));
          return 'RL-001 fail 证据：街道 建议：改成客厅地面';
        },
        regenerate: async ({ fix }) => {
          regen++;
          ok('修正要求回填到生成端', /RL-001/.test(fix) && /客厅/.test(fix), fix);
          return 'S3 棉拖鞋放在客厅木地板上';
        }
      });
      ok('评委恰好跑 2 轮，不多打回', calls === QC.JUDGE_MAX_ROUNDS && calls === 2, String(calls));
      ok('每轮 fail 都回填生成端', regen === 1, String(regen));
      ok('第 2 轮强制放行', out.decision && out.decision.action === 'pass' && out.decision.forcePass === true,
        JSON.stringify(out.decision));
      const caseDir = path.join(tmp, 'userdata');
      const rows = CASE.all(caseDir);
      ok('判例落盘 2 条（两轮各一条）', rows.length === 2, String(rows.length));
      ok('判例字段固定且带镜号/证据', rows.length === 2
        && rows.every(r => CASE.FIELDS.every(k => Object.prototype.hasOwnProperty.call(r, k)))
        && rows[0].shot === 3 && /街道/.test(rows[0].evidence), JSON.stringify(rows[0]));
      ok('汇总统计可用', CASE.summary(caseDir).total === 2 && CASE.summary(caseDir).byCheck['RL-001'] === 2,
        JSON.stringify(CASE.summary(caseDir)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  console.log('5) 第二层自查段：编号同源，按商品挑相关项，首条不超 1250 字');
  {
    const list = RC.selfCheckList(10);
    ok('自查清单编号全部来自第一层表', list.length === 10
      && list.every(i => RC.CHECKS.some(c => c.id === i.id && c.selfCheck === i.text)),
      list.map(i => i.id).join(','));
    // 第 68 条：自查段必须挑这个商品真会踩到的项，而不是永远前 4 条
    const apronIds = RC.selfCheckList(4, { name: '厨房围裙', cat: 'kitchen' }).map(i => i.id);
    ok('围裙自查段带 RL-003 / RL-011', apronIds.indexOf('RL-003') >= 0 && apronIds.indexOf('RL-011') >= 0,
      apronIds.join(','));
    const bagIds = RC.selfCheckList(4, { name: '洗衣袋', cat: 'home' }).map(i => i.id);
    ok('洗衣袋自查段带 RL-012', bagIds.indexOf('RL-012') >= 0, bagIds.join(','));
    // 第 73 条：一条都不沾时不补无关项（以前会给蕾丝面具配「拖鞋别上街」）
    const maskIds = RC.selfCheckList(4, { name: '欧式蕾丝面具', cat: 'mask' }).map(i => i.id);
    ok('面具自查段为空（不拿拖鞋/袜子/围裙凑数）', maskIds.length === 0, maskIds.join(','));
    const unkIds = RC.selfCheckList(4, { name: '某神秘新物种', cat: 'default' }).map(i => i.id);
    ok('认不出的商品也不硬凑自查项', unkIds.length === 0, unkIds.join(','));
    // 有一条相关时就按相关的给，不再凑满 4 条无关的
    const oneIds = RC.selfCheckList(4, { name: '纯棉中筒袜', cat: 'apparel' }).map(i => i.id);
    ok('袜子只给袜子相关的项（有 RL-002，不再补拖鞋的 RL-001）', oneIds.indexOf('RL-002') >= 0 && oneIds.indexOf('RL-001') < 0, oneIds.join(','));
    ok('配置集中：首条上限仍是 1250', QC.REQUEST_CAP === 1250, String(QC.REQUEST_CAP));
    const pl = Object.create(Pipeline.prototype);
    const names = ['棉拖鞋', '充电宝', '厨房围裙', '防水围裙', '纯棉中筒袜', '人字拖', '行李箱', '耳钉', '餐具', '洗衣袋', '内衣洗衣袋'];
    for (const name of names) {
      const input = { name, category: '', sellingPoints: '', audience: '', duration: 15, ratio: '9:16', variant: 0 };
      const script = PR.buildScript(input, S.pickVariant(0)).text;
      const req = pl.buildVideoRequest({ params: { ...input, name }, prompt: script }, name, '9:16');
      const ids = (String(req).match(/RL-\d{3}/g) || []).filter((v, i, a) => a.indexOf(v) === i);
      ok(`${name} 首条 ≤1250 字`, req.length <= QC.REQUEST_CAP, String(req.length));
      // 自查段在极满的商品上可能被整段砍（裁剪第 ⑤ 步），但镜头/约束必须还在
      ok(`${name} 首条仍带逐镜正文`, /直接按下面这/.test(req));
      ok(`${name} 首条不出现【】结构化标题`, !/【固定参数】|【时间轴分镜】|【商品识别】/.test(req));
    }
  }

  console.log('6) 第 68 条：围裙腰带 / 洗衣袋用途必须进约束区');
  {
    const pl = Object.create(Pipeline.prototype);
    const build = (name) => {
      const input = { name, category: '', sellingPoints: '', audience: '', duration: 15, ratio: '9:16', variant: 0 };
      const script = PR.buildScript(input, S.pickVariant(0)).text;
      return pl.buildVideoRequest({ params: { ...input, name }, prompt: script }, name, '9:16');
    };
    for (const name of ['厨房围裙', '防水围裙', '围裙']) {
      const req = build(name);
      ok(`${name} 首条明确「只在后腰打结」`, /后腰打结/.test(req) && /绝不绕回肚子前面/.test(req));
    }
    for (const name of ['洗衣袋', '内衣洗衣袋', '洗衣网袋']) {
      const req = build(name);
      ok(`${name} 首条明确放进洗衣机滚筒`, /滚筒|放进洗衣机/.test(req));
      ok(`${name} 首条不写成穿在身上`, !/穿在(身上|前身)/.test(req));
    }
    ok('棉拖首条不出现围裙系带约束', !/后腰打结/.test(build('棉拖鞋')));
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('三层质检自检异常：' + (e && e.stack || e));
  process.exit(1);
});
