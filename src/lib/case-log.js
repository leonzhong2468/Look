// ============================================================
//  判例日志（第 67 条，2026-12-02）
//  ------------------------------------------------------------
//  固定字段（全项目统一，不得自创）：
//   date / product / recognition{level,category} / errorType /
//   checkId / shot / evidence / handling / fixedText
//
//  errorType 只允许：识别误判 | 现实逻辑 | 其他
//  handling  只允许：自动修正 | 打回修正 | 放行 | 待人工
//
//  文件落在 userdata/quality/cases.jsonl（JSONL 追加，一行一判例），
//  不进 git、不随三处部署复制（运行数据）。
// ============================================================
const fs = require('fs');
const path = require('path');
const CFG = require('./quality-config');

const FIELDS = ['date', 'product', 'recognition', 'errorType', 'checkId', 'shot', 'evidence', 'handling', 'fixedText'];
const ERROR_TYPES = ['识别误判', '现实逻辑', '其他'];
const HANDLINGS = ['自动修正', '打回修正', '放行', '待人工'];

function fileOf(userdataDir) {
  return path.join(userdataDir || path.join(__dirname, '..', 'userdata'), CFG.CASE_LOG_FILE);
}

/** 写一条判例；字段缺失自动补默认值，非法 errorType/handing 归「其他 / 放行」 */
function append(rec, userdataDir) {
  const row = {
    date: rec.date || new Date().toISOString(),
    product: String(rec.product || ''),
    recognition: {
      level: (rec.recognition && rec.recognition.level) || '',
      category: (rec.recognition && rec.recognition.category) || ''
    },
    errorType: ERROR_TYPES.indexOf(rec.errorType) >= 0 ? rec.errorType : '其他',
    checkId: String(rec.checkId || ''),
    shot: rec.shot == null ? null : Number(rec.shot),
    evidence: String(rec.evidence || '').slice(0, 400),
    handling: HANDLINGS.indexOf(rec.handling) >= 0 ? rec.handling : '放行',
    fixedText: String(rec.fixedText || '').slice(0, 400)
  };
  const file = fileOf(userdataDir);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify(row) + '\n', 'utf-8');
  } catch (e) { /* 判例日志写失败不影响主流程 */ }
  return row;
}

/** 读全部判例（文件不存在返回空） */
function all(userdataDir) {
  try {
    const txt = fs.readFileSync(fileOf(userdataDir), 'utf-8');
    return txt.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
  } catch (e) { return []; }
}

/** 按错误类型统计（给周期性「全量质量审计」用） */
function summary(userdataDir) {
  const rows = all(userdataDir);
  const byType = {}, byCheck = {}, byHandling = {};
  for (const r of rows) {
    byType[r.errorType] = (byType[r.errorType] || 0) + 1;
    byCheck[r.checkId || '(空)'] = (byCheck[r.checkId || '(空)'] || 0) + 1;
    byHandling[r.handling] = (byHandling[r.handling] || 0) + 1;
  }
  return { total: rows.length, byType, byCheck, byHandling };
}

module.exports = { FIELDS, ERROR_TYPES, HANDLINGS, append, all, summary, fileOf };
