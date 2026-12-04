// ============================================================
//  第三层 · 独立评委（第 67 条，2026-12-02）
//  ------------------------------------------------------------
//  只审高危，控制成本：
//   触发条件（满足其一）：① 品类在配置的高危名单 / 商品名命中高危词；
//                        ② 识别 confidence=low（L4）；
//                        ③ 第一层本地检查出现 fail 后修正过的脚本（复审一次）。
//   评委走独立文字对话（由 pipeline 注入 runner），不占视频生成额度；
//   未触发的任务走完一、二层即出料，不被评委拖慢。
//
//  输出必须是结构化逐项判定：检查项编号 + pass/fail/unknown + 证据原文
//  + 修改建议。禁止「7.5 分」式总分。
//  fail 回填生成端，最多打回 2 轮；2 轮仍不过则放行并记判例。
// ============================================================
const CFG = require('./quality-config');
const RC = require('./reality-check');

/** 是否触发评委（三个条件任一成立） */
function shouldJudge(ctx = {}) {
  const cat = String(ctx.cat || '');
  const name = String(ctx.name || '');
  const conf = String(ctx.confidence || '').toLowerCase();
  if (CFG.JUDGE_CATS.indexOf(cat) >= 0) return { yes: true, why: `品类 ${cat} 属现实逻辑高危` };
  if (CFG.JUDGE_NAME_RE.test(name)) return { yes: true, why: '商品名命中穿戴/贴身高危词' };
  if (conf === 'low' || ctx.level === 'L4') return { yes: true, why: '识别 confidence=low（L4 未知）' };
  if (ctx.firstLayerFixed === true) return { yes: true, why: '第一层 fail 修正过，复审一次' };
  return { yes: false, why: '非高危且识别可信，跳过评委' };
}

/** 评委请求文案（一条文字消息，无【】标题，避免被当「写方案」回绝） */
function buildRequest(ctx = {}) {
  // 第 68 条：评委必须审全部检查项（原来写死 10 条，RL-011/RL-012 审不到）
  const items = RC.selfCheckList(RC.CHECKS.length);
  const list = items.map(i => `${i.id} ${i.text}`).join('\n');
  return [
    `请帮我检查下面这条「${ctx.name || '商品'}」带货视频脚本，逐条看这些点：`,
    list,
    '',
    '请按每一项这样回答（一行一项，不要打分、不要 totals）：',
    'RL-xxx pass|fail|unknown 证据：引用脚本原句 建议：怎么改（fail 时必填）',
    '',
    '只输出判定行，不要别的解释。脚本如下：',
    String(ctx.script || '').slice(0, 3000)
  ].join('\n');
}

/** 解析评委回复 → 结构化逐项判定；解析不出一律 unknown（放行） */
function parseReply(text, maxRounds = CFG.JUDGE_MAX_ROUNDS) {
  const out = [];
  const seen = new Set();
  for (const line of String(text || '').split(/\n/)) {
    const m = line.match(/(RL-\d{3})\s*[:：]?\s*(pass|fail|unknown)\b([\s\S]*)/i);
    if (!m) continue;
    const id = m[1].toUpperCase();
    if (seen.has(id)) continue;
    seen.add(id);
    const rest = m[3] || '';
    const ev = (rest.match(/证据[:：]\s*([^\n]+?)(?=\s*建议[:：]|$)/i) || [])[1] || '';
    const sug = (rest.match(/建议[:：]\s*([^\n]+)/i) || [])[1] || '';
    out.push({ id, state: m[2].toLowerCase(), evidence: ev.trim().slice(0, 200), suggestion: sug.trim().slice(0, 200) });
  }
  const fails = out.filter(x => x.state === 'fail');
  return { items: out, failCount: fails.length, fails, pass: fails.length === 0 && out.length > 0, roundLimit: maxRounds };
}

/** 打回决策：2 轮上限。超上限 → forcePass=true（放行 + 记判例） */
function decide(verdict, round) {
  const r = Number(round) || 1;
  if (!verdict || verdict.failCount === 0) return { action: 'pass', reason: '无 fail 项（或解析为 unknown，按三态放行）', forcePass: false };
  if (r >= CFG.JUDGE_MAX_ROUNDS) return { action: 'pass', reason: `已打回 ${r} 轮仍不过，按上限放行并记判例`, forcePass: true };
  return { action: 'reject', reason: `${verdict.failCount} 项 fail，回填生成端第 ${r + 1} 轮修正`, forcePass: false };
}

/** 把 fail 项拼成回填给生成端的修正要求（口语，不带【】元指令） */
function fixText(verdict) {
  if (!verdict || !verdict.fails.length) return '';
  return verdict.fails.map(f => `${f.id}：把脚本里「${f.evidence || '有问题的镜头'}」改成${f.suggestion || '符合现实逻辑的画面'}`).join('；');
}

module.exports = { shouldJudge, buildRequest, parseReply, decide, fixText };
