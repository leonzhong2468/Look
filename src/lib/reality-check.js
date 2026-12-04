// ============================================================
//  第一层 · 本地清单检查（第 67 条，2026-12-02）
//  ------------------------------------------------------------
//  零调用成本：只扫「生成后的脚本文本」，不联网、不占用账号。
//  · 检查项全部数据化成 CHECKS 表：编号 RL-001 起 / 适用品类 /
//    触发模式 / 判定口径 / 来源判例日期。
//  · 三态：确凿错误 = fail（附镜号 + 原文证据）；拿不准 = unknown
//    放行（continue），符合既有「unknown 一律放行」铁律。
//  · 绝不新增场景白名单：本表只拦「物理上不成立 / 明显不合身份」
//    的错，不把没列到的场景判错；scene.js 仍是柔性协同唯一口径。
//
//  单一口径：鞋 / 拖鞋只问 lib/footwear.js；穿戴部位只问 lib/wear.js；
//  品类判定只问 lib/catalog.js + recognition。这里不复制任何正则。
// ============================================================
const FW = require('./footwear');
const WEAR = require('./wear');
const CFG = require('./quality-config');
const STK = require('./sticker');

// 每条：id / cats(空=全品类) / trigger(先粗筛商品名或场景) /
// match(text, ctx) → {shot, evidence} 或 null（确凿才返回）/ selfCheck(进第二层清单的短句) / since(来源判例日期)
const CHECKS = [
  {
    id: 'RL-001', cats: ['apparel'], nameRe: FW.SLIPPER_IN,
    rule: '居家拖鞋（棉拖/浴室拖/酒店一次性拖）不许出现在户外、街道、商场',
    match: (text, ctx) => {
      if (!FW.kindOf || FW.kindOf(ctx.name || '') !== 'slipper-in') return null;
      const m = shotWith(text, /街道|人行道|马路|街边|户外路面|商场|公园|柏油|石板路/);
      return m && { ...m, rule: '居家拖鞋只在家门口/室内，不能走到街道或户外路面' };
    },
    selfCheck: '拖鞋如果只适合室内，就不能出现在街道/户外路面', since: '2026-12-01（凉拖跑街坑 59/61）'
  },
  {
    id: 'RL-002', cats: ['apparel'], nameRe: /袜/i,
    rule: '只穿袜子站在户外地面（同镜没有鞋）是错的',
    match: (text, ctx) => {
      if (!/袜/.test(ctx.name || '')) return null;
      if (!/户外|街道|人行道|马路|地面/.test(text)) return null;
      // 同镜有「穿好鞋 / 穿上鞋 / 踩进鞋」就算成立，不能判错
      const hasShoe = /穿好鞋|穿上鞋|踩进鞋|把鞋穿|鞋子?已经穿/.test(text);
      if (hasShoe) return null;
      const m = shotWith(text, /光脚|只穿袜|袜子踩|脚上只有袜/);
      return m && { ...m, rule: '穿袜是出门前一步，户外镜头脚上必须还有鞋' };
    },
    selfCheck: '袜子出现在户外时，脚上要同时有鞋，不能只穿袜子踩地', since: '2026-12-01（第 60 条柔性现实逻辑）'
  },
  {
    id: 'RL-003', cats: ['kitchen', 'home', 'apparel'], nameRe: /围裙|袖套|围兜/,
    rule: '围裙/袖套不能穿着逛街、约会、当连衣裙走秀',
    match: (text, ctx) => {
      if (!/围裙|袖套|围兜/.test(ctx.name || '')) return null;
      // 否定式（ban 块里的「不要穿去逛街」）不算命中：只看有没有正面描写这类动作
      const m = shotWith(text, /穿着?围裙(去|走出|逛|约会)|围裙当(连衣裙|裙子)|穿着?围裙走秀/);
      return m && { ...m, rule: '围裙是干活时系的，不能当日常穿搭出门' };
    },
    selfCheck: '围裙/袖套只能出现在家务劳作里，不能当裙子穿出门', since: '2026-12-02（第 64 条坑 88）'
  },
  {
    id: 'RL-004', cats: ['apparel'], nameRe: FW.SLIPPER,
    rule: '拖鞋不能出现在梳妆台/化妆台等与鞋无关的家具场景',
    match: (text, ctx) => {
      if (!FW.isSlipper(ctx.name || '')) return null;
      const m = shotWith(text, /梳妆台|化妆台|妆台/);
      return m && { ...m, rule: '拖鞋的落点是门口地垫/浴室/客厅地面，不是梳妆台' };
    },
    selfCheck: '拖鞋要放在门口/浴室/客厅地面，不能摆到梳妆台上', since: '2026-12-02（第 67 条新增）'
  },
  {
    id: 'RL-005', cats: ['home', 'tool', 'travel'], nameRe: /行李箱|拉杆箱|旅行箱/,
    rule: '行李箱不能出现在餐桌/餐饮场景',
    match: (text, ctx) => {
      if (!/行李箱|拉杆箱|旅行箱/.test(ctx.name || '')) return null;
      const m = shotWith(text, /餐桌上|餐桌前|饭桌上|摆上餐桌|餐盘旁边/);
      return m && { ...m, rule: '行李箱落点是玄关/床边/后备箱，不是餐桌' };
    },
    selfCheck: '行李箱不要摆在餐桌上或餐饮场景', since: '2026-12-02（第 67 条新增）'
  },
  {
    id: 'RL-006', cats: ['jewelry', 'beauty'], nameRe: /耳环|耳钉|耳饰/,
    rule: '耳饰只能戴在耳朵上，不能戴到手腕/脖子等错误部位',
    match: (text, ctx) => {
      if (!/耳环|耳钉|耳饰/.test(ctx.name || '')) return null;
      const m = shotWith(text, /戴在手腕|套在手腕|戴到手腕|挂在脖子(上)?的?耳(环|钉)|别在衣领/);
      return m && { ...m, rule: '耳饰部位是耳垂，与 wear.js 的 ears 部位口径一致' };
    },
    selfCheck: '耳环耳钉要戴在耳垂上，不能戴到手腕', since: '2026-12-02（第 67 条新增，联动 wear 部位）'
  },
  {
    id: 'RL-007', cats: ['apparel', 'home'], nameRe: FW.NOT_SLIPPER,
    rule: '鞋类与鞋架/鞋垫/鞋拔/收纳用品不能互相误判（口径只从 footwear 取）',
    match: (text, ctx) => {
      const n = String(ctx.name || '');
      if (!FW.NOT_SLIPPER.test(n)) return null;
      // 这些「不是鞋」的商品不该出现「穿在脚上/踩进去」这种穿戴动作
      const m = shotWith(text, /穿在脚上|光脚踩进去|脚趾顶到鞋头|系好鞋带/);
      return m && { ...m, rule: `${n} 是收纳/配件，不是穿的鞋（footwear 唯一口径）` };
    },
    selfCheck: '鞋垫/鞋架/拖鞋收纳不是穿的东西，别写成踩在脚上', since: '2026-12-01（第 61 条坑 73）'
  },
  {
    id: 'RL-008', cats: ['apparel'], nameRe: /睡衣|家居服/,
    rule: '睡衣/家居服不能出现在正式外出场合（除非搭好外衣）',
    match: (text, ctx) => {
      if (!/睡衣|家居服/.test(ctx.name || '')) return null;
      if (/外衣|外套|出门穿搭/.test(text)) return null;
      const m = shotWith(text, /穿着?睡衣(去|走进|逛街|上班|约会)|睡衣走红毯|家居服出席正式/);
      return m && { ...m, rule: '睡衣是居家穿着，正式外出必须搭外衣' };
    },
    selfCheck: '睡衣/家居服不要在正式外出场合单穿', since: '2026-12-02（第 67 条新增）'
  },
  {
    id: 'RL-009', cats: ['apparel', 'sports'], nameRe: /泳装|泳衣|比基尼/,
    rule: '泳装不能出现在非水域/非泳池场景',
    match: (text, ctx) => {
      if (!/泳装|泳衣|比基尼/.test(ctx.name || '')) return null;
      if (/泳池|海边|海滩|水里|泳池边|下水/.test(text)) return null;
      const m = shotWith(text, /穿着?泳(装|衣)(走在|逛街|上班|会议室|厨房)/);
      return m && { ...m, rule: '泳装的落点是泳池/海边，不是日常室内' };
    },
    selfCheck: '泳装要在泳池或海边拍，别出现在厨房/办公室', since: '2026-12-02（第 67 条新增）'
  },
  {
    id: 'RL-010', cats: ['kitchen', 'home'], nameRe: /餐具|碗|盘子|筷子|勺/,
    rule: '餐具不能出现在卫生间等卫生不合的场景',
    match: (text, ctx) => {
      if (!/餐具|碗|盘子|筷子|勺/.test(ctx.name || '')) return null;
      const m = shotWith(text, /卫生间|洗手间|马桶|浴室里(用|摆)|放在洗手台/);
      return m && { ...m, rule: '餐具落点是餐桌/灶台/水槽，不是卫生间' };
    },
    selfCheck: '餐具不要出现在卫生间/马桶旁边', since: '2026-12-02（第 67 条新增）'
  },
  {
    // 第 68 条：用户实测围裙成片「腰带总被系到身前」，正面看像系了个前腰封。
    // 正确写法是「腰带只从身后绕、在后腰打结」，所以只认「身前/腹前/腰前」的确凿描写，
    // 「绕到身后 / 后腰打结」这类正确句必须判 pass，不能误伤。
    id: 'RL-011', cats: ['kitchen', 'home', 'apparel'], nameRe: /围裙|厨师裙|烘焙裙/,
    rule: '围裙腰带必须绕到身后、在后腰打结，不能系到肚子前面',
    match: (text, ctx) => {
      if (!/围裙|厨师裙|烘焙裙/.test(ctx.name || '')) return null;
      const m = shotWith(text,
        /(腰带|系带|带子).{0,8}(绕回|拉回|系到|系在|绕到|拉到|交叉).{0,6}(身前|腹前|胸前|腰前|肚子前面?|前面系)|(身前|腹前|胸前|腰前|肚子前面?).{0,6}(打结|系紧|交叉|系带)|前腰封/);
      return m && { ...m, rule: '围裙腰带只在后腰打结，结和带尾留在背后，腹部正面看不到带子' };
    },
    selfCheck: '围裙腰带只从身后绕、在后腰打结，不能系在肚子前面', since: '2026-12-02（第 68 条用户实测）'
  },
  {
    // 第 68 条：洗衣袋的用法只有一个 —— 衣服装进去、拉好拉链、放进洗衣机滚筒。
    // 只拦「明确当别的袋子用」的句子；脚本没写洗衣机不算错（三态 unknown 放行）。
    id: 'RL-012', cats: ['home', 'cleaning', 'textile'], nameRe: /洗衣袋|洗衣网袋|护洗袋|洗护袋/,
    rule: '洗衣袋是装衣物放进洗衣机的，不能当购物袋 / 收纳袋用',
    match: (text, ctx) => {
      if (!/洗衣袋|洗衣网袋|护洗袋|洗护袋/.test(ctx.name || '')) return null;
      const m = shotWith(text,
        /(背|挎|提)着?洗衣袋(出门|上街|逛街|去超市|去菜场)|洗衣袋当(购物袋|收纳袋|手提袋|环保袋)|洗衣袋.{0,8}(装水果|装零食|装菜|装杂物|当背包)/);
      return m && { ...m, rule: '洗衣袋只在洗衣机里用：装衣物 → 拉好拉链 → 放进滚筒' };
    },
    selfCheck: '洗衣袋是把衣服装进去放进洗衣机的，不能当购物袋背出门', since: '2026-12-02（第 68 条新增）'
  },
  {
    // 第 70 条：用户实测 —— 图案四周带一圈白底，像把整张方形贴纸连底纸一起糊在车身上。
    // 第 71 条续（12-03 11:44 用户实测）：允许「撕背纸」之后，模型直接画一只手捏着
    // 一大张白纸贴/糊在车门上，纸边和车漆融在一起 —— 比白边更严重。所以现在
    // 「撕纸 / 整张白纸 / 离型纸 / 转移膜入画」也一并算穿帮。
    // 判定前必须先把我们自己的否定约束剔掉（「不出现离型纸」「不拍撕纸动作」「没有白边」），
    // 否则提示词里的禁令会被当成画面描述，反过来判自己穿帮。
    id: 'RL-013', cats: ['car', 'home', 'office', 'beauty'], nameRe: STK.MARK,
    rule: '贴纸只有图案本体，画面里不能出现白底、方形纸边、整版底纸，也不能拍撕纸/拿纸的动作',
    match: (text, ctx) => {
      if (!STK.isSticker({ name: ctx.name })) return null;
      const m = shotWith(positiveOnly(text),
        /白底|白色底(?!纸)|方形(的)?(贴纸|纸片|底板|纸板)|白(色)?(边|框|描边).{0,6}贴纸|贴纸.{0,8}(白边|白框|白底|描边)|(留|带着|露出一?圈|四周是|外圈).{0,6}白(色)?(边|框)|(连|带着|连着).{0,4}(底纸|背纸|纸边).{0,6}(贴|粘|糊)|(整张|整版).{0,6}(纸|贴纸).{0,6}(贴|糊)(?=上去|上车|到)|(手里|手上|捏着|举着|拿着|抽走)[^，。；\n]{0,10}(白纸|离型纸|转移膜|底纸|背纸|一大张)|撕(下|开|掉|起)[^，。；\n]{0,8}(白纸|离型纸|转移膜|底纸|背纸|膜|纸)/);
      return m && { ...m, rule: '贴纸只贴图案本体：没有白色底纸、方形纸边，也不整版连纸一起贴，不拍撕纸/拿纸' };
    },
    selfCheck: '贴纸只贴图案本体，不能带白底、方形白边或整版底纸，也不出现撕纸/整张白纸', since: '2026-12-03（第 70 条用户实测，第 71 条补撕纸穿模）'
  }
];

/**
 * 只保留「正向描写」的小句：按行 → 按标点切，丢掉含否定字的小句。
 * 我们自己写的约束（「不出现离型纸」「不拍撕纸动作」「边缘没有白边」）不是画面描述，
 * 不能被 RL-013 判成穿帮。宁可漏判，也不许误判。
 */
function positiveOnly(text) {
  return String(text || '').split(/\n/).map(line =>
    line.split(/([，。；,;])/).reduce((acc, seg, i, arr) => {
      if (i % 2 === 1) { acc.push(seg); return acc; }        // 标点原样保留
      if (/[不没无别禁勿]/.test(seg)) return acc;             // 否定小句整段丢弃
      acc.push(seg); return acc;
    }, []).join('')
  ).join('\n');
}

/** 找到第一段「镜号 + 原文证据」：文本按镜头行切，返回最早命中的镜号 */
function shotWith(text, re) {
  const lines = String(text || '').split(/\n/);
  let cur = 0;
  for (const line of lines) {
    const sm = line.match(/(?:镜头\s*|S)\s*(\d+)|(\d+)%\s*-|^\s*(\d+)\.\s/);
    if (sm) cur = Number(sm[1] || sm[2] || sm[3]) || cur;
    if (re.test(line)) return { shot: cur || null, evidence: line.trim().slice(0, 120) };
  }
  return null;
}

/**
 * 跑第一层检查（三态）。
 * @returns {object} {results:[{id,rule,state:'pass'|'fail'|'unknown',shot,evidence}], failCount, unknownCount}
 *   fail = 确凿错误（要回填修正）；unknown = 拿不准，一律放行。
 */
function audit(text, ctx = {}) {
  const results = [];
  for (const c of CHECKS) {
    if (c.cats && c.cats.length && ctx.cat && c.cats.indexOf(ctx.cat) < 0) {
      results.push({ id: c.id, rule: c.rule, state: 'unknown', why: '品类不适用，放行' });
      continue;
    }
    if (c.nameRe && !c.nameRe.test(ctx.name || '')) {
      results.push({ id: c.id, rule: c.rule, state: 'unknown', why: '商品名不触发，放行' });
      continue;
    }
    let hit = null;
    try { hit = c.match(text, ctx); } catch (e) { hit = null; }
    if (hit) {
      results.push({ id: c.id, rule: c.rule, state: 'fail', ...hit });
    } else {
      results.push({ id: c.id, rule: c.rule, state: 'pass', why: '扫描脚本未发现确凿错误' });
    }
  }
  const failCount = results.filter(r => r.state === 'fail').length;
  const unknownCount = results.filter(r => r.state === 'unknown').length;
  return { results, failCount, unknownCount };
}

/**
 * 第二层自查段用的清单（编号与第一层完全一致，从同一张表抽取，禁止另写）。
 * 第 68 条：传入 ctx 时优先挑「这个商品真会踩到」的项（品类适用 + 商品名触发），
 * 再补通用项。以前固定取前 4 条，围裙的自查段永远是拖鞋/袜子，等于白占字数。
 */
function selfCheckList(max = CFG.SELF_CHECK_MAX_ITEMS, ctx = {}) {
  const all = CHECKS.filter(c => c.selfCheck);
  const hasCtx = !!(ctx.name || ctx.cat);
  if (!hasCtx) return all.slice(0, max).map(c => ({ id: c.id, text: c.selfCheck }));
  // ctx.cat 只有是已知品类 key 时才参与过滤（界面里的中文品类名不该把所有项排掉）
  const knownCat = !!ctx.cat && all.some(c => (c.cats || []).indexOf(ctx.cat) >= 0);
  const rel = all.filter(c => {
    if (knownCat && c.cats && c.cats.length && c.cats.indexOf(ctx.cat) < 0) return false;
    if (c.nameRe && !c.nameRe.test(ctx.name || '')) return false;
    return true;
  });
  // 第 70 条：贴纸的拍法只有一条（只贴图案本体），别用「拖鞋/袜子/围裙」补满 4 条 ——
  // 那三条对一张车贴毫无关系，白占首条字数，还会把模型往无关方向带。
  if (rel.some(c => c.id === 'RL-013')) return rel.slice(0, max).map(c => ({ id: c.id, text: c.selfCheck }));
  // 第 73 条：一条都不沾（面具、生造名、纯数码小件…）时**不要补**。
  // 以前这里会拿 all 里剩下的补满 4 条，结果一件蕾丝面具的首条上写着
  // 「RL-001 拖鞋如果只适合室内，就不能出现在街道」—— 模型只能当噪声，还白占字数。
  // 第 73 条：只给真沾得上的项，**不再拿 rest 补满 max**。
  // 以前会补，结果一件蕾丝面具的首条上写着「RL-001 拖鞋如果只适合室内，就不能出现在街道」，
  // 一双袜子的首条上写着「拖鞋要放在门口」—— 模型只能当噪声，还白占首条字数（首条上限只有 1250 字）。
  return rel.slice(0, max).map(c => ({ id: c.id, text: c.selfCheck }));
}

module.exports = { CHECKS, audit, selfCheckList, shotWith };
