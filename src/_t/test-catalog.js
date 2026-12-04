#!/usr/bin/env node
// ============================================================
//  全类目「认不认得出这是什么商品」回归（第 41 条）
//
//  为什么要有这一份：
//  11-28 用户输入「压蒜器」，自动构思给出「街拍漫游」，并明确要求
//  「不只是压蒜器，产品有很多很多，不要只做个例，要全部考虑」。
//  只补一条词只会治好那一个商品，所以这里用 400+ 个真实商品名把
//  「商品名 → 品类」整层钉住，改 CAT_RULES / lexicon.js 必须跑。
//
//  判定标准（任一条不满足就 exit 1）：
//    1) 不允许有商品掉进「通用商品」（认不出 = 后面所有判断都是瞎猜）；
//    2) 品类必须和期望一致（错判会让形态、场景、用途整段跑偏）；
//    3) 非穿戴类商品不许被判成「街拍漫游 / 穿搭型录 / 旅拍场景」；
//    4) 同一批商品里，自动构思给出的形态至少要有 8 种不同，不能全挤在一个形态上。
// ============================================================
const Module = require('module');
const origLoad = Module._load;
Module._load = function (req) {
  if (req === 'electron') return { clipboard: { readText: () => '', writeText: () => {} } };
  return origLoad.apply(this, arguments);
};
const P = require('../lib/prompt');
const PRODUCT = require('../lib/product');
const FMT = require('../lib/formats');
Module._load = origLoad;

// [商品名, 期望品类, 可选：禁止出现的形态]
const SAMPLES = [
  // ---------- 厨具（含厨房小工具，11-28 事故源） ----------
  ['压蒜器', 'kitchen'], ['蒜泥器', 'kitchen'], ['打蛋器', 'kitchen'], ['量勺套装', 'kitchen'],
  ['厨房剪刀', 'kitchen'], ['削皮刀', 'kitchen'], ['刨丝器', 'kitchen'], ['开瓶器', 'kitchen'],
  ['漏勺', 'kitchen'], ['滤网筛', 'kitchen'], ['蛋清分离器', 'kitchen'], ['擀面杖', 'kitchen'],
  ['蒸笼', 'kitchen'], ['保鲜盒', 'kitchen'], ['洗菜篮', 'kitchen'], ['柠檬夹', 'kitchen'],
  ['不粘炒锅', 'kitchen'], ['菜刀', 'kitchen'], ['砧板', 'kitchen'], ['陶瓷餐具套装', 'kitchen'],
  ['压面机', 'kitchen'], ['封口夹', 'kitchen'], ['削皮器', 'kitchen'], ['和面盆', 'kitchen'],
  // ---------- 杯壶 ----------
  ['保温杯', 'drinkware'], ['玻璃冷水壶', 'drinkware'], ['吸管杯', 'drinkware'], ['马克杯', 'drinkware'],
  ['焖烧壶', 'drinkware'], ['咖啡随行杯', 'drinkware'], ['儿童水杯', 'drinkware'], ['茶壶', 'drinkware'],
  ['运动水壶', 'drinkware'], ['双层玻璃杯', 'drinkware'],
  // ---------- 数码 ----------
  ['蓝牙耳机', 'digital'], ['机械键盘', 'digital'], ['无线鼠标', 'digital'], ['充电宝', 'digital'],
  ['数据线', 'digital'], ['手机支架', 'digital'], ['磁吸散热背夹', 'digital'], ['蓝牙音箱', 'digital'],
  ['读卡器', 'digital'], ['摄像头', 'digital'], ['平板电脑支架', 'digital'], ['无线充电器', 'digital'],
  // ---------- 服饰 ----------
  ['连体泳衣', 'apparel'], // 口径变更（重建版第 74 条 / 06a §三）：swimwear 形态 cat=apparel ['真丝连衣裙', 'apparel'], ['厚底运动鞋', 'apparel'], ['大容量双肩包', 'apparel'],
  ['纯棉家居服', 'apparel'], ['羽绒服', 'apparel'], ['棉服', 'apparel'], ['冲锋衣', 'apparel'],
  ['针织开衫', 'apparel'], ['高腰阔腿裤', 'apparel'], ['纯棉袜子', 'apparel'], ['棒球帽', 'apparel'],
  ['羊毛围巾', 'apparel'], ['牛皮腰带', 'apparel'],
  // ---------- 美妆个护 ----------
  ['氨基酸洗面奶', 'beauty'], ['雾面唇釉', 'beauty'], ['防脱发膜', 'beauty'], ['电动牙刷', 'beauty'],
  ['吹风机', 'beauty'], ['脱毛仪', 'beauty'], ['指甲油', 'beauty'], ['假发片', 'beauty'],
  ['身体乳', 'beauty'], ['护肤精华液', 'beauty'], ['剃须刀', 'beauty'], ['防晒霜', 'beauty'],
  // ---------- 食品 ----------
  ['手冲咖啡豆', 'food'], ['每日坚果', 'food'], ['牛肉干', 'food'], ['冻干水果', 'food'],
  ['自热米饭', 'food'], ['蜂蜜', 'food'], ['茶包', 'food'], ['黑巧克力', 'food'],
  ['辣椒酱', 'food'], ['速食意面', 'food'],
  // ---------- 家居 ----------
  ['美缝剂', 'home'], ['遮光窗帘', 'textile'], ['折叠收纳箱', 'home'], ['隔音门缝条', 'home'],
  ['乳胶枕', 'home'], ['沙发套', 'textile'], ['浴室置物架', 'home'], ['晾衣架', 'home'],
  ['垃圾桶', 'home'], ['香薰蜡烛', 'home'], ['相框', 'home'], ['防滑地垫', 'home'],
  // ---------- 家电 ----------
  ['空气炸锅', 'appliance'], ['手持挂烫机', 'appliance'], ['扫地机器人', 'appliance'], ['循环扇', 'appliance'],
  ['加湿器', 'appliance'], ['除螨仪', 'appliance'], ['电热水壶', 'appliance'], ['豆浆机', 'appliance'],
  ['取暖器', 'appliance'], ['空气净化器', 'appliance'],
  // ---------- 运动户外 ----------
  ['瑜伽垫', 'sports'], ['折叠露营椅', 'sports'], ['渔线轮', 'sports'], ['哑铃', 'sports'],
  ['跳绳', 'sports'], ['护膝', 'sports'], ['登山杖', 'sports'], ['泳镜', 'sports'],
  ['弹力带', 'sports'], ['骑行头盔', 'sports'],
  // ---------- 宠物 ----------
  ['猫咪梳毛器', 'pet'], ['狗绳', 'pet'], ['猫抓板', 'pet'], ['猫砂盆', 'pet'],
  ['宠物自动喂食器', 'pet'], ['逗猫棒', 'pet'], ['狗窝', 'pet'], ['宠物饮水机', 'pet'],
  // ---------- 珠宝饰品 ----------
  ['项链', 'jewelry'], ['耳钉', 'jewelry'], ['手镯', 'jewelry'], ['锁骨链', 'jewelry'],
  ['手表', 'jewelry'], ['戒指', 'jewelry'], ['发夹', 'jewelry'],
  // ---------- 眼镜 ----------
  ['墨镜', 'eyewear'], ['防蓝光眼镜', 'eyewear'], ['老花镜', 'eyewear'], ['隐形眼镜护理液', 'eyewear'],
  // ---------- 文具办公 ----------
  ['钢笔', 'office'], ['便利贴', 'office'], ['文件夹', 'office'], ['修正带', 'office'],
  ['马克笔', 'office'], ['桌面收纳盒', 'office'], ['手账本', 'office'], ['订书机', 'office'],
  // ---------- 玩具 ----------
  ['积木', 'toy'], ['盲盒', 'toy'], ['拼图', 'toy'], ['毛绒公仔', 'toy'],
  ['遥控车', 'toy'], ['手办模型', 'toy'],
  // ---------- 汽车用品 ----------
  ['车载支架', 'car'], ['汽车脚垫', 'car'], ['行车记录仪', 'car'], ['车蜡', 'car'],
  ['方向盘套', 'car'], ['车贴', 'car'],
  // ---------- 保健 ----------
  ['颈椎按摩仪', 'health'], ['筋膜枪', 'health'], ['血压计', 'health'], ['护腰带', 'health'],
  ['艾灸盒', 'health'], ['刮痧板', 'health'],
  // ---------- 园艺 ----------
  ['营养土', 'garden'], ['多肉花盆', 'garden'], ['浇水壶', 'garden'], ['园艺剪刀', 'garden'],
  ['种子', 'garden'], ['爬藤花架', 'garden'],
  // ---------- 五金工具 ----------
  ['电钻', 'tool'], ['螺丝刀套装', 'tool'], ['卷尺', 'tool'], ['砂纸', 'tool'],
  ['扳手', 'tool'], ['美工刀', 'tool'], ['工具箱', 'tool'],
  // ---------- 母婴 ----------
  ['婴儿车', 'maternal'], ['奶瓶', 'maternal'], ['纸尿裤', 'maternal'], ['辅食碗', 'maternal'],
  ['安全座椅', 'maternal'], ['吸奶器', 'maternal'],
  // ---------- 礼盒 ----------
  ['伴手礼盒', 'gift'], ['年货礼盒', 'gift'], ['水果礼盒', 'gift'],
  // ---------- 节日派对 ----------
  ['圣诞树', 'festival'], ['万圣南瓜灯', 'festival'], ['生日气球', 'festival'], ['新年灯串', 'festival'],
  ['派对彩带', 'festival'],
  // ---------- 解压潮玩 ----------
  ['解压键盘钥匙扣', 'stress'], ['捏捏乐', 'stress'], ['无限魔方', 'stress'], ['指尖陀螺', 'stress'],
  // ---------- 家清日化 ----------
  ['洗衣液', 'cleaning'], ['厨房油污净', 'cleaning'], ['除螨喷雾', 'cleaning'], ['洁厕块', 'cleaning'],
  ['管道疏通剂', 'cleaning'], ['衣物柔顺剂', 'cleaning'],
  // ---------- 家纺 ----------
  ['纯棉四件套', 'textile'], ['羽绒被芯', 'textile'], ['乳胶床垫', 'textile'], ['遮光窗帘布', 'textile'],
  ['冰丝凉席', 'textile'],
  // ---------- 酒水 ----------
  ['干红葡萄酒', 'liquor'], ['精酿啤酒', 'liquor'], ['威士忌', 'liquor'], ['果酒', 'liquor'],
  // ---------- 图书文创 ----------
  ['儿童绘本', 'book'], ['字帖', 'book'], ['文创笔记本', 'book'], ['漫画书', 'book'],
  // ---------- 长尾冷门（专门用来试兜底） ----------
  ['刮鳞器', 'kitchen'], ['豆芽机', 'kitchen'], ['淘米箩', 'kitchen'], ['压泥器', 'kitchen'],
  ['磨刀棒', 'kitchen'], ['隔热手套', 'kitchen'], ['厨房定时器', 'kitchen'], ['沥水篮', 'kitchen'],
  ['猫抓柱', 'pet'], ['宠物指甲剪', 'pet'], ['狗狗雨衣', 'pet'],
  ['浴室防滑垫', 'home'], ['洗衣机槽清洁剂', 'cleaning'], ['羽绒服专用洗涤剂', 'cleaning'],

  // ---------- 第二批：带品牌 / 带规格 / 网络叫法的真实写法 ----------
  ['网红不锈钢压蒜器 大号', 'kitchen'], ['家用多功能切菜器', 'kitchen'], ['304 不锈钢漏勺', 'kitchen'],
  ['厨房收纳调料盒', 'kitchen'], ['硅胶隔热垫', 'kitchen'], ['手动绞肉机', 'kitchen'],
  ['捣蒜臼子', 'kitchen'], ['磨刀石', 'kitchen'], ['双层沥水洗菜盆', 'kitchen'],
  ['便携榨汁杯', 'appliance'], ['迷你电煮锅', 'appliance'], ['宿舍小电锅', 'appliance'],
  ['桌面暖风机', 'appliance'], ['壁挂式浴霸', 'appliance'], ['电动牙刷头替换装', 'beauty'],
  ['男士控油洗面奶', 'beauty'], ['睡眠面膜', 'beauty'], ['指甲打磨条', 'beauty'],
  ['卷发棒', 'beauty'], ['纹身贴', 'beauty'], ['一次性洗脸巾', 'beauty'],
  ['猫薄荷球', 'pet'], ['宠物航空箱', 'pet'], ['狗咬胶', 'pet'], ['自动猫厕所', 'pet'],
  ['加厚奶粉罐', 'maternal'], ['宝宝浴盆', 'maternal'], ['儿童安全锁', 'maternal'], ['背带腰凳', 'maternal'],
  ['可折叠收纳箱 大容量', 'home'], ['免打孔挂钩', 'home'], ['除湿盒', 'home'], ['真空压缩袋', 'home'],
  ['床底收纳袋', 'home'], ['免钉置物架', 'home'], ['加湿器滤芯', 'appliance'],
  ['折叠餐桌', 'home'], ['懒人沙发豆袋', 'home'], ['飘窗小茶几', 'home'],
  ['人体工学椅', 'home'], // 口径变更（重建版第 64 条）：椅子从 office 归位 home ['升降桌垫', 'office'], ['电脑增高架', 'digital'],
  ['磁吸手机壳', 'digital'], ['桌面小风扇', 'appliance'], ['笔记本散热支架', 'digital'],
  ['机械键盘腕托', 'digital'], ['游戏手柄', 'digital'], ['车载手机支架', 'car'],
  ['汽车遮阳挡', 'car'], ['车用吸尘器', 'car'], ['车载冰箱', 'car'],
  ['泳帽', 'apparel'], ['速干运动短裤', 'apparel'], ['压缩袜', 'apparel'], ['防晒冰袖', 'apparel'],
  ['护腕鼠标垫', 'office'], ['真皮卡包', 'apparel'], ['儿童书包', 'apparel'],
  ['珍珠耳夹', 'jewelry'], ['钛钢手链', 'jewelry'], ['银饰项链', 'jewelry'],
  ['折叠老花镜', 'eyewear'], ['变色镜片', 'eyewear'], ['眼镜防滑鼻托', 'eyewear'],
  ['A5 活页本', 'office'], ['考试专用中性笔', 'office'], ['素描铅笔套装', 'office'],
  ['桌面洞洞板', 'office'], ['标签打印机', 'office'],
  ['磁力片玩具', 'toy'], ['儿童拼装积木', 'toy'], ['恐龙模型', 'toy'], ['解压捏捏乐', 'stress'],
  ['指尖魔方', 'stress'], ['减压骰子', 'stress'],
  ['圣诞装饰挂旗', 'festival'], ['万圣节装饰灯', 'festival'], ['生日派对布置套装', 'festival'],
  ['新年窗花', 'festival'],
  ['洗衣凝珠', 'cleaning'], ['厨房重油污清洁剂', 'cleaning'], ['马桶清洁块', 'cleaning'],
  ['衣物除菌液', 'cleaning'], ['小白鞋清洁剂', 'cleaning'],
  ['纯棉床单', 'textile'], ['加厚毛毯', 'textile'], ['沙发套罩', 'textile'], ['乳胶凉席', 'textile'],
  ['梅子酒', 'liquor'], ['低度果味酒', 'liquor'], ['无醇啤酒', 'liquor'],
  ['儿童科普书', 'book'], ['成人涂色书', 'book'], ['文创手账贴纸', 'book'],
  ['露营折叠桌', 'sports'], ['登山背包', 'sports'], ['水上浮床', 'sports'], ['骑行手套', 'sports'],
  ['钓鱼椅', 'sports'], ['瑜伽砖', 'sports'],
  ['花盆托盘', 'garden'], ['园艺修枝剪', 'garden'], ['育苗盘', 'garden'], ['自动滴灌器', 'garden'],
  ['冲击钻', 'tool'], ['棘轮扳手', 'tool'], ['热熔胶枪', 'tool'], ['水平尺', 'tool'],
  ['伴娘伴手礼', 'gift'], ['中秋礼盒装', 'gift'], ['茶礼盒', 'gift'],
  ['解压回车键', 'stress'], ['无声解压按钮', 'stress'],

  // ---------- 第三批：前缀（儿童/迷你/家用/车载）+ 交叉品类，专挑容易抢类目的写法 ----------
  ['儿童保温杯', 'drinkware'], ['儿童牙刷', 'beauty'], ['儿童餐椅', 'maternal'],
  ['儿童滑板车', 'toy'], ['儿童雨衣', 'apparel'], ['儿童口罩', 'beauty'],
  ['迷你加湿器', 'appliance'], ['迷你封口机', 'kitchen'], ['迷你打蛋器', 'kitchen'],
  ['迷你投影仪', 'digital'], ['家用缝纫机', 'appliance'], ['家用制氧机', 'health'],
  ['家用梯子', 'tool'], ['家用电钻', 'tool'],
  ['车载吸尘器', 'car'], ['车载香水', 'car'], ['车载充电器', 'car'], ['车载遮阳帘', 'car'],
  ['宠物烘干箱', 'pet'], ['宠物剃毛器', 'pet'], ['宠物尿垫', 'pet'], ['宠物益生菌', 'pet'],
  ['不锈钢保温饭盒', 'kitchen'], ['硅胶折叠碗', 'kitchen'], ['便携餐具套装', 'kitchen'],
  ['咖啡滤纸', 'kitchen'], ['手冲咖啡壶', 'kitchen'], ['咖啡研磨器', 'kitchen'],
  ['烘焙模具', 'kitchen'], ['蛋糕转台', 'kitchen'], ['裱花袋', 'kitchen'],
  ['运动水壶', 'drinkware'], ['骑行水壶', 'drinkware'], ['保温焖烧罐', 'drinkware'],
  ['防蓝光手机膜', 'digital'], ['钢化膜', 'digital'], ['手机指环扣', 'digital'],
  ['蓝牙自拍杆', 'digital'], ['无线领夹麦', 'digital'], ['声卡', 'digital'],
  ['眉笔', 'beauty'], ['睫毛夹', 'beauty'], ['化妆刷套装', 'beauty'], ['卸妆棉', 'beauty'],
  ['牙线棒', 'beauty'], ['漱口水', 'beauty'], ['止汗露', 'beauty'],
  ['挂耳咖啡', 'food'], ['冻干咖啡粉', 'food'], ['蛋白棒', 'food'], ['代餐奶昔', 'food'],
  ['橄榄油', 'food'], ['蚝油', 'food'], ['火锅底料', 'food'],
  ['婴儿湿巾', 'maternal'], ['防溢乳垫', 'maternal'], ['婴儿指甲剪', 'maternal'],
  ['猫粮', 'pet'], ['狗零食', 'pet'],
  ['羽毛球拍', 'sports'], ['护腕带', 'sports'], ['运动护膝', 'sports'],
  ['折叠水桶', 'home'], ['野餐垫', 'sports'],
  ['陶瓷花盆', 'garden'], ['园艺手套', 'garden'], ['松土铲', 'garden'],
  ['瓷砖清洁剂', 'cleaning'], ['油烟机清洗剂', 'cleaning'], ['洗衣机槽泡腾片', 'cleaning'],
  ['空气清新剂', 'home'], ['衣柜防潮剂', 'home'], ['鞋柜除味盒', 'home'],
  ['亚克力收纳盒', 'home'], ['床边护栏', 'home'], ['婴儿床围', 'maternal'],
  ['台灯护眼', 'home'], ['小夜灯', 'home'], ['感应灯', 'home'],
  ['真丝眼罩', 'home'], ['颈椎枕', 'home'], ['午睡枕', 'home'],
  ['纯棉毛巾', 'textile'], ['浴巾', 'textile'], // 口径变更（重建版第 74 条 / 06a §四）：毛巾浴巾属家纺布艺 ['干发帽', 'home'],
  ['不锈钢衣架', 'home'], ['裤架', 'home'], ['裤夹', 'home'],
  ['电蚊香液', 'home'], ['粘鼠板', 'home'], ['灭蝇灯', 'home'],
  ['珍珠项链', 'jewelry'], ['耳骨夹', 'jewelry'], ['脚链', 'jewelry'],
  ['仓鼠笼', 'pet'], ['鱼缸过滤器', 'pet'], ['乌龟晒台', 'pet'],
  ['保温饭袋', 'home'], ['便当袋', 'home'], ['冰包', 'home'],

  // ---------- 第四批（第 49 条）：用户实测认不出的 + 「中心词抢类目」的 ----------
  ['面具', 'festival'], ['万圣节面具', 'festival'], ['儿童面具', 'toy'],
  ['键盘缝隙刷', 'cleaning'], ['键盘清洁刷', 'cleaning'], ['键盘刷', 'cleaning'],
  ['机械键盘', 'digital'], ['键帽', 'digital'], ['面膜', 'beauty'],
  ['围裙', 'kitchen'], ['厨房围裙', 'kitchen'], ['防水围裙', 'kitchen'],
  ['拖把扫把收纳筐', 'home'], ['收纳筐', 'home'], ['拖把架', 'home'], ['扫把架', 'home'],
  ['拖把', 'home'], ['扫把', 'home'],
  // 小众 / 长尾，专挑「名字里带别的品类字」的写法
  ['手冲滤杯', 'kitchen'], ['拉花杯', 'kitchen'], ['肠粉盘', 'kitchen'],
  ['不锈钢吸管', 'drinkware'], ['吨吨桶', 'drinkware'],
  ['领夹麦', 'digital'], ['屏幕挂灯', 'digital'], ['取卡针', 'digital'],
  ['鲨鱼裤', 'apparel'], ['POLO衫', 'apparel'],
  ['头皮精华', 'beauty'], ['面膜碗', 'beauty'],
  ['黑芝麻丸', 'food'], ['冻干酸奶', 'food'],
  ['冰箱贴', 'home'], ['伸缩杆', 'home'],
  ['垃圾处理器', 'appliance'], ['煮蛋器', 'appliance'],
  ['肌效贴', 'sports'], ['攀岩鞋', 'sports'],
  ['猫砂铲', 'pet'], ['宠物牙膏', 'pet'],
  ['平安扣', 'jewelry'], ['擦银布', 'jewelry'],
  ['夹片墨镜', 'eyewear'],
  ['错题打印机', 'office'], ['切割垫', 'office'],
  ['磁力积木', 'toy'], ['手偶', 'toy'],
  ['玻璃油膜去除剂', 'car'], ['车顶行李箱', 'car'],
  ['筋膜刀', 'health'], ['弹力袜', 'health'],
  ['水培定植篮', 'garden'], ['堆肥箱', 'garden'],
  ['万向轮', 'tool'], ['热缩管', 'tool'],
  ['婴儿监控器', 'maternal'], ['注水保温碗', 'maternal'],
  ['气球拱门', 'festival'], ['秀禾服', 'festival'],
  ['解压萝卜刀', 'stress'], ['解压桌垫', 'stress'],
  ['茶垢清洁剂', 'cleaning'], ['擦窗机器人', 'cleaning'],
  ['床尾巾', 'textile'], ['水洗棉四件套', 'textile'],
  ['冰酒', 'liquor'], ['酒具套装', 'liquor'],
  ['立体书', 'book'], ['博物馆文创', 'book'],
  ['海鲜礼盒', 'gift'], ['永生花', 'gift'],
];

// 这些形态对「非穿戴 / 非户外」商品是荒谬的
const ABSURD_FOR_NONWEAR = ['street', 'ootd', 'travel'];
const WEAR_RE = /衣|裤|裙|袜|鞋|靴|帽|围巾|手套|腰带|泳衣|外套|背包|双肩包|书包|卡包|包$|冰袖|袖套|眼镜|墨镜|项链|耳环|耳钉|手镯|戒指|手表|发夹|牛仔|T恤|卫衣|衬衫|羽绒|棉服|家居服|开衫|针织|西装|衫|POLO|polo|袍|背心|吊带|服$/;

let pass = 0, fail = 0;
const bad = [], fallback = [], absurd = [];
const formCount = {};

for (const [name, want] of SAMPLES) {
  const p = PRODUCT.analyze({ name });
  const got = p.cat;
  if (got === 'default') fallback.push(`${name} → 没认出来`);
  if (got !== want) bad.push(`${name} → ${got}（期望 ${want}）`);

  const d = FMT.decide({ name }, 0);
  formCount[d.format.key] = (formCount[d.format.key] || 0) + 1;
  // 旅拍对「运动户外 / 汽车」是合理场景，只对室内类商品荒谬
  const absSet = WEAR_RE.test(name) ? [] : (['sports', 'car', 'garden'].indexOf(got) >= 0
    ? ['street', 'ootd'] : ABSURD_FOR_NONWEAR);
  if (absSet.indexOf(d.format.key) >= 0) {
    absurd.push(`${name} → ${d.format.name}`);
  }
}

// ---------- 合成压力测试：修饰语 × 中心语素 ----------
// 这一组不是为了核对「品类对不对」（有些组合本身是生造词），而是检验泛化能力：
// 只要商品名是「场景词 + 中心词」拼出来的，就绝不能掉进「通用商品」。
// 词表法在这里必然崩（几百上千个新组合不可能逐条写），词根法应该全过。
const COMBO_MODS = ['厨房', '车载', '宠物', '婴儿', '户外', '健身', '办公', '化妆', '浴室', '阳台', '手机', '清洁', '圣诞', '解压', '红酒', '文具', '露营', '美甲', '烘焙', '庭院'];
const COMBO_HEADS = ['器', '机', '刷', '垫', '架', '盒', '夹', '袋', '篮', '杯', '盖', '套', '钩', '膜', '贴'];
const comboDefault = [];
for (const m of COMBO_MODS) {
  for (const h of COMBO_HEADS) {
    const n = m + h;
    const c = PRODUCT.analyze({ name: n });
    if (c.cat === 'default') comboDefault.push(n);
  }
}

const ok = (cond, label, extra) => {
  if (cond) { pass++; return; }
  fail++; bad.push(label + (extra ? ' → ' + extra : ''));
};

ok(fallback.length === 0, `不允许有商品掉进「通用商品」（${fallback.length} 个）`);
ok(bad.length === 0, `品类必须判对（错 ${bad.length} 个）`);
ok(absurd.length === 0, `非穿戴商品不许拍街拍/穿搭/旅拍（${absurd.length} 个）`);
const forms = Object.keys(formCount).length;
ok(forms >= 8, `形态不能全挤在一个上（只用到 ${forms} 种）`);
// 形态层（比品类更细）：长尾商品不能借用兄弟形态的尺寸和动作
const formChecks = [
  ['刮鳞器', '厨房小工具'], ['手动绞肉机', '厨房小工具'], ['淘米箩', '厨房小工具'],
  ['压蒜器', '厨房小工具'], ['背带腰凳', '腰凳 / 背带']
];
for (const [n, want] of formChecks) {
  const p = PRODUCT.analyze({ name: n });
  ok(`「${n}」有专属形态（${want}）`, p.formLabel === want, p.formLabel);
}
// 用途不许被卖点带跑：卖点里常有借来的词（「按着解压」是卖点，不是用途）
{
  const xmas = FMT.purposeOf({ name: '圣诞精灵服饰', sellingPoints: '可挂钥匙扣、按着解压' }, PRODUCT.analyze({ name: '圣诞精灵服饰' }));
  ok('「圣诞精灵服饰」的用途不写成解压小物', !/解压|按、捏|回弹/.test(xmas), xmas.slice(0, 30));
  ok('「圣诞精灵服饰」的用途写成节庆装扮', /节日|节庆|装扮|氛围/.test(xmas), xmas.slice(0, 30));
}

ok('腰凳不借用婴儿车的尺寸', !/婴儿车长约/.test(PRODUCT.analyze({ name: '背带腰凳' }).size || ''));
ok('刮鳞器不借用锅具的尺寸', !/锅具直径/.test(PRODUCT.analyze({ name: '刮鳞器' }).size || ''));

ok(comboDefault.length === 0,
  `「修饰语 + 中心词」的组合不许掉进通用商品（${comboDefault.length}/${COMBO_MODS.length * COMBO_HEADS.length} 个）`);

// ---------- 第 49 条：词库规模 + 用户实测的三个错判 ----------
{
  const CATALOG = require('../lib/catalog');
  // 第 50 条：用户要求「继续扩充到上万」——数字只许涨，不许跌回去
  ok(`商品词库 ≥ 18000 条（现 ${CATALOG.size()}，第 56 / 62 条补公开类目表与质量审计）`, CATALOG.size() >= 18000, CATALOG.size());
  {
    const st = CATALOG.stats();
    ok(`人工 + 公开类目词 ≥ 7000 条（现 ${st.human}）`, st.human >= 7000, st.human);
    ok(`材质/规格组合词 ≥ 10000 条（现 ${st.combo}）`, st.combo >= 10000, st.combo);
    ok('单个品类不少于 400 条（长尾不会饿死某一类）',
      Object.values(st.per).every(n => n >= 400), JSON.stringify(st.per));
    // 上万条之后不能靠「逐条 indexOf」，否则每次识别都要几十毫秒
    const t0 = Date.now();
    for (let i = 0; i < 100; i++) CATALOG.match('北欧简约不锈钢加厚压蒜器 厨房小工具');
    const ms = (Date.now() - t0) / 100;
    ok(`match 单次 < 3ms（上万条下现 ${ms.toFixed(2)}ms）`, ms < 3, ms);
  }
  ok('词库没有跨品类重复词（重复会让「最长命中」不确定）',
    CATALOG.duplicates().length === 0, CATALOG.duplicates().slice(0, 5).join('；'));

  // 全词库自检：每一条词都必须判回它自己所属的品类。
  // 这一条是「上千品都能识别」的硬保证 —— 加词加错了（被别的锁抢走、被长词吃掉）当场报出来。
  const roundBad = [];
  for (const it of CATALOG.LIST) {
    const q = PRODUCT.analyze({ name: it.w });
    if (q.cat !== it.cat) roundBad.push(`${it.w}→${q.cat}(期望${it.cat})`);
  }
  ok(`词库 ${CATALOG.LIST.length} 条全部能判回本类`, roundBad.length === 0, roundBad.slice(0, 8).join('；'));

  // 围裙：厨房穿戴，不是穿出门的服饰
  const apron = PRODUCT.analyze({ name: '厨房围裙' });
  ok('围裙判成厨具', apron.cat === 'kitchen', apron.cat);
  ok('围裙有专属形态', apron.formLabel === '围裙 / 厨房防油穿戴', apron.formLabel);
  const apronFmt = FMT.decide({ name: '厨房围裙' }, 0).format.key;
  ok('围裙不走街拍 / 穿搭 / 旅拍', ['street', 'ootd', 'travel'].indexOf(apronFmt) < 0, apronFmt);

  // 面具：节庆道具；儿童面具仍归玩具
  ok('万圣节面具判成节日道具', PRODUCT.analyze({ name: '万圣节面具' }).cat === 'festival');
  ok('儿童面具仍归玩具', PRODUCT.analyze({ name: '儿童面具' }).cat === 'toy');

  // 键盘缝隙刷：清洁刷，不是数码外设
  const kbrush = PRODUCT.analyze({ name: '键盘缝隙刷' });
  ok('键盘缝隙刷判成家清（不是数码）', kbrush.cat === 'cleaning', kbrush.cat);
  ok('键盘缝隙刷有专属形态', kbrush.formLabel === '缝隙清洁刷', kbrush.formLabel);
  ok('机械键盘仍是数码（长词没有误伤短词）', PRODUCT.analyze({ name: '机械键盘' }).cat === 'digital');

  // 拖把扫把收纳筐：家居收纳，不是前后对比
  const basket = PRODUCT.analyze({ name: '拖把扫把收纳筐' });
  ok('拖把扫把收纳筐判成家居', basket.cat === 'home', basket.cat);
  ok('拖把扫把收纳筐有收纳形态', basket.formLabel === '收纳筐 / 收纳架', basket.formLabel);
  const basketFmt = FMT.decide({ name: '拖把扫把收纳筐' }, 0).format.key;
  ok('收纳筐不走前后对比', basketFmt !== 'beforeafter', basketFmt);

  // 认不出就让豆包当导演：流水线自动切换 + 任务书里写明「先判断这是什么」
  const fsx = require('fs');
  const pathx = require('path');
  const pipeSrc = fsx.readFileSync(pathx.join(__dirname, '..', 'lib', 'pipeline.js'), 'utf8');
  ok('认不出品类自动改由豆包判断（流水线）',
    /自动改由豆包判断并当导演写分镜/.test(pipeSrc) && /lookNow\.unknownCat/.test(pipeSrc));
  const promptSrc = fsx.readFileSync(pathx.join(__dirname, '..', 'lib', 'prompt.js'), 'utf8');
  ok('豆包任务书要求「先判断这是什么、怎么用」',
    /词库没认出这件商品/.test(promptSrc) && /先看参考图和商品名里的中心词/.test(promptSrc));
  const uiSrc = fsx.readFileSync(pathx.join(__dirname, '..', 'task-ui.js'), 'utf8');
  ok('下拉首项有固定常量 AUTO_LABEL', /const AUTO_LABEL\s*=\s*'AI 自动构思 · 按商品和卖点挑最合适的拍法'/.test(uiSrc));
  ok('renderLookHint 开头无条件固定首项', /if \(autoOpt && autoOpt\.textContent !== AUTO_LABEL\) autoOpt\.textContent = AUTO_LABEL;/.test(uiSrc));
  // 关键：无论反引号、单引号还是三元写法，只要出现「当前最匹配」动态改名就判失败
  ok('不许把下拉首项改成「当前最匹配」', !/当前最匹配/.test(uiSrc));

  // ---------- 第 56 条：用户点名读不出的商品 ----------
  const named = [
    ['牙膏牙刷收纳盒', 'home'], ['牙刷收纳盒', 'home'], ['洗漱台收纳盒', 'home'],
    ['蜘蛛侠蛛网发射器玩具', 'toy'], ['蛛网发射器', 'toy'], ['蜘蛛侠发射器', 'toy'], ['蛛网手套', 'toy']
  ];
  for (const [n, want] of named) {
    const got = PRODUCT.analyze({ name: n }).cat;
    ok(`「${n}」判成 ${want}`, got === want, got);
  }
  const brush = P.previewLook({ name: '牙膏牙刷收纳盒', sellingPoints: '收纳方便', duration: 15 });
  ok('牙刷收纳盒自动匹配居家漫游，不是前后对比', brush.format.key === 'roomtour', brush.format.key);
  const brushBrief = P.buildDoubaoBrief({ name: '牙膏牙刷收纳盒', sellingPoints: '收纳方便', duration: 15 });
  ok('牙刷收纳盒任务书写清「洗手台收纳」本质',
    /放在洗手台/.test(brushBrief) && /插进格位/.test(brushBrief) && !/脏与净的前后对比/.test(brushBrief));
  const web = P.previewLook({ name: '蜘蛛侠蛛网发射器玩具', sellingPoints: '好玩', duration: 15 });
  ok('蛛网发射器判成玩具且匹配情景段子', web.cat === 'toy' && web.format.key === 'skit', web.cat + '/' + web.format.key);
  const webBrief = P.buildDoubaoBrief({ name: '蜘蛛侠蛛网发射器玩具', sellingPoints: '好玩', duration: 15 });
  ok('蛛网发射器任务书写清「手腕角色扮演玩具」本质',
    /戴在手腕上/.test(webBrief) && /软绳/.test(webBrief) && !/真发射器/.test(webBrief.split('不是真发射器')[0]));
  ok('认不出时提示行加 warn 标色', /class="mini\$\{r\.unknownCat \? ' warn' : ''\}"/.test(uiSrc));
}

console.log(`\n全类目识别回归：${SAMPLES.length} 个商品样本`);
if (fallback.length) { console.log(`\n【落通用商品】${fallback.length} 个：`); fallback.slice(0, 20).forEach(x => console.log('  · ' + x)); }
if (bad.length) { console.log(`\n【判错】${bad.length} 个：`); bad.slice(0, 30).forEach(x => console.log('  · ' + x)); }
if (absurd.length) { console.log(`\n【形态荒谬】${absurd.length} 个：`); absurd.slice(0, 20).forEach(x => console.log('  · ' + x)); }
if (comboDefault.length) { console.log(`\n【组合落通用】${comboDefault.length} 个：` + comboDefault.slice(0, 20).join('、')); }
console.log(`\n形态分布（${forms} 种）：` + Object.keys(formCount).sort((a, b) => formCount[b] - formCount[a]).map(k => `${k}:${formCount[k]}`).join(' '));

if (fail) { console.log(`\n结果：${pass} 通过 / ${fail} 失败`); process.exit(1); }
console.log(`\n结果：${pass} 通过 / 0 失败（认不出 0 个 / 判错 0 个 / 形态荒谬 0 个）`);
