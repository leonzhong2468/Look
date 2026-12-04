// 品类预设总入口：按原 PRESETS 数组顺序汇总（顺序会影响兜底匹配）
const p_drinkware = require('./drinkware');
const p_kitchen = require('./kitchen');
const p_digital = require('./digital');
const p_apparel = require('./apparel');
const p_beauty = require('./beauty');
const p_food = require('./food');
const p_home = require('./home');
const p_tool = require('./tool');
const p_maternal = require('./maternal');
const p_default = require('./default');

const ALL = [p_drinkware, p_kitchen, p_digital, p_apparel, p_beauty, p_food, p_home, p_tool, p_maternal, p_default];
const ORDER = [
  'drinkware',
  'kitchen',
  'digital',
  'apparel',
  'beauty',
  'food',
  'home',
  'tool',
  'maternal',
  'default',
];
const BY_KEY = new Map(ALL.map(p => [p.key, p]));
const PRESETS = ORDER.map(k => BY_KEY.get(k));
if (PRESETS.some(p => !p)) throw new Error('PRESETS 顺序表有漏登的 key');
module.exports = PRESETS;
