// 商品形态总入口（由 _t/_split-forms.js 生成）
// 一个品类一个文件；这里按原 product.js 的顺序拼回，保证形态优先级逐字不变。
// 新增形态两个动作：① 加到对应品类文件；② 在下面 ORDER 里登记 key。
const digital = require('./digital');
const drinkware = require('./drinkware');
const kitchen = require('./kitchen');
const maternal = require('./maternal');
const apparel = require('./apparel');
const beauty = require('./beauty');
const food = require('./food');
const home = require('./home');
const toy = require('./toy');
const tool = require('./tool');
const festival = require('./festival');
const cleaning = require('./cleaning');

const ALL = [
  ...digital,
  ...drinkware,
  ...kitchen,
  ...maternal,
  ...apparel,
  ...beauty,
  ...food,
  ...home,
  ...toy,
  ...tool,
  ...festival,
  ...cleaning,
];

const ORDER = [
  'headphone-over', // digital
  'earphone-tws', // digital
  'earphone-half', // digital
  'earphone-bone', // digital
  'earphone-clip', // digital
  'earphone-neck', // digital
  'earphone-wired', // digital
  'speaker', // digital
  'phone', // digital
  'powerbank', // digital
  'cable', // digital
  'keyboard', // digital
  'cup-lid', // drinkware
  'cup-straw', // drinkware
  'cup-open', // drinkware
  'kitchen-appliance', // kitchen
  'pan', // kitchen
  'knife', // kitchen
  'kitchen-gadget', // kitchen
  'waist-stool', // maternal
  'cloth-top', // apparel
  'slipper', // apparel
  'shoe', // apparel
  'bag', // apparel
  'socks', // apparel
  'gloves', // apparel
  'hat', // apparel
  'beauty-pump', // beauty
  'beauty-lip', // beauty
  'beauty-spray', // beauty
  'beauty-toothbrush', // beauty
  'beauty-dryer', // beauty
  'beauty-shaver', // beauty
  'beauty-maskwear', // beauty
  'beauty-sheet-mask', // beauty（第 64 条：片装面膜不该套用「瓶身/泵头」的预设）
  'pet-food', // food
  'food-pack', // food
  'food-jar', // food
  'home-lamp', // home
  'home-pillow', // home
  'home-storage', // home
  'home-toothbrush-rack', // home
  'toy-webshooter', // toy
  'tool-drill', // tool
  'tool-hand', // tool
  'outdoor-light', // tool
  'baby-bottle', // maternal
  'apron', // kitchen
  'sleeve', // kitchen（第 64 条：袖套只在小臂上，不能和围裙共用形态）
  'kitchen-lunchbox', // kitchen（第 64 条：饭盒不该套用「刀口/锅体」的厨具预设）
  'festival-mask', // festival
  'cleaning-brush', // cleaning
  'storage-basket', // home
  // ===== 第 73 条：形态缺口补齐（04 §1 / 06a §3 / 06c §四）=====
  'beauty-perfume', // beauty（香水）
  'diaper', // maternal（纸尿裤）
  'breast-pump', // maternal（吸奶器）
  'maternity-wear', // maternal（孕妇装）
  'toy-plush', // toy（玩偶/娃娃，06c 要求补的常用形态）
];

const BY_KEY = new Map(ALL.map(f => [f.key, f]));
const FORMS = ORDER.map(k => BY_KEY.get(k));

if (FORMS.length !== ORDER.length || FORMS.some(f => !f)) {
  throw new Error('形态顺序表 ORDER 有漏登或多登的 key，请检查 lib/forms/index.js');
}

module.exports = FORMS;
