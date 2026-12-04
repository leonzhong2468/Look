// ============================================================
//  质检体系集中配置（三层质检 + 识别分级 + 判例回流）
//  ------------------------------------------------------------
//  第 67 条（2026-12-02）：单一配置源。评委触发品类、打回上限、
//  自查开关、日志路径、识别分级阈值全部只在本文件定义，其余模块
//  require 这里读取，禁止在别处硬编码数字/名单。
//
//  命名/编号口径（全项目统一，不得自创）：
//   · 识别级别 L1 词库精确 / L2 词根推断 / L3 看图定品 / L4 未知
//   · 检查项编号 RL-001 起
//   · 判例字段见 lib/case-log.js 的 FIELDS
// ============================================================

/** 评委触发：这些品类是「现实逻辑高危」（穿戴 / 鞋袜 / 贴身 / 系戴） */
const JUDGE_CATS = [
  'apparel',   // 服饰鞋袜
  'beauty',    // 贴身护肤 / 口罩 / 隐形眼镜
  'maternal',  // 婴儿贴身
  'jewelry',   // 首饰
  'eyewear',   // 眼镜
  'festival',  // 节庆装扮
  'mask',      // 面具 / 脸谱（第 72 条独立门类：戴在脸上，属于高危）
  'home',      // 家纺布艺（床品落点）/ 围裙袖套归这里也有
  'kitchen'    // 围裙 / 袖套 / 围兜
];

/** 关键词兜底：品类没在上面名单里、但商品名命中这些词也触发评委 */
const JUDGE_NAME_RE = /围裙|袖套|围兜|拖鞋|凉拖|人字拖|棉拖|袜|鞋|帽|手套|口罩|面罩|内衣|泳装|睡衣|家居服|耳环|耳钉|项链|戒指|眼镜|面具|发箍|背带|腰凳/i;

/** 评委打回上限（含最后一轮：2 轮仍不过就放行并记判例） */
const JUDGE_MAX_ROUNDS = 2;

/** 评委单次文字对话超时（毫秒）——不占视频额度、不阻塞主产线 */
const JUDGE_TIMEOUT_MS = 120000;

/** 自查段开关：首条里的生成方自查提示（清单编号从 RL 表抽取） */
const SELF_CHECK_ENABLED = true;

/** 自检/清单条目最多进首条几条（控制 1250 字） */
const SELF_CHECK_MAX_ITEMS = 4;

/** 首条硬上限（第 60 条：既有常量，这里给出单一值，pipeline 读它） */
const REQUEST_CAP = 1250;

/** 判例日志路径（相对 userdata） */
const CASE_LOG_FILE = 'quality/cases.jsonl';

/** 识别分级：低于该分不认为词库/词根「命中」，走 L3/L4 */
const L1_MIN_LEN = 2;   // 词库命中至少 2 字（与 product.js 口径一致）
const L2_MIN_SCORE = 3; // 词根命中至少 3 分（与 lexicon.guess 口径一致）

module.exports = {
  JUDGE_CATS,
  JUDGE_NAME_RE,
  JUDGE_MAX_ROUNDS,
  JUDGE_TIMEOUT_MS,
  SELF_CHECK_ENABLED,
  SELF_CHECK_MAX_ITEMS,
  REQUEST_CAP,
  CASE_LOG_FILE,
  L1_MIN_LEN,
  L2_MIN_SCORE
};
