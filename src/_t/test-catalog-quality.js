// ============================================================
//  词库质量闸门（第 62 条，2026-12-01）
//
//  为什么要有这一份：
//  `test-catalog.js` 管的是「507 个常见商品判得对不对」，它管不了
//  **词库本身干不干净**。第 56 条把淘宝全类目表 42828 行并进来时，
//  混进了三类脏数据，测试照样全绿：
//    · 服务类目：「美容护肤购物金」「音响安装工时」「全国联保」
//    · 语料碎片：「渔市米面」「中餐火锅火锅锅底」「锅物锅物」
//    · 跨类错位：「火锅」归家电、「软盘」归厨具、「光猫」归宠物
//  这类词不会让 507 样本失败，但用户真输入时直接判错类，
//  串到形态/场景/提示词就是一条错片。
//
//  这份闸门的判定标准（任一条不满足就 exit 1）：
//    1) 词库里不许再有服务类目 / 语料碎片 / 游戏名 / 重复子串 / 泛词；
//    2) 不许跨品类重复（重复会让「最长命中」不确定）；
//    3) 明确错位的词必须已归位（火锅→food、光猫→digital、童鞋→apparel…）；
//    4) 归位不许误伤既有约定（电火锅仍是家电、自热火锅仍是食品、秀禾服仍是节庆）；
//    5) 271 个常见商品名不许掉进「通用商品」；
//    6) 组合词不许出现修饰语套娃（不锈钢不锈钢盆 / 猫咪猫咪零食）；
//    7) 规模只许涨（现在是 18.8k 量级）。
// ============================================================
const path = require('path');
const ROOT = path.join(__dirname, '..');
const CATALOG = require(path.join(ROOT, 'lib/catalog'));
const FIX = require(path.join(ROOT, 'lib/catalog-fix'));
const PRODUCT = require(path.join(ROOT, 'lib/product'));

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}

console.log('1) 脏数据：服务类目 / 语料碎片 / 游戏名 / 重复子串 / 泛词');
{
  const junk = CATALOG.LIST.filter(it => FIX.isJunk(it.w));
  ok('词库没有 FIX 认定的脏词', junk.length === 0,
    junk.slice(0, 10).map(x => x.w + '(' + x.cat + ')').join(' '));

  // 逐条独立复核（不依赖 FIX 本身，防止规则漏网）
  const BAD = [
    [/购物金|安装工时|全国联保|代练|帐号|点券/, '服务类目'],
    [/渔市/, '生鲜批发类目名'],
    [/中餐火锅|锅物锅物|锅物类|海鲜餐锅物/, '餐饮语料碎片'],
    [/^(猫咪|狗狗|宠物)(猫咪|狗狗|宠物)/, '修饰语套娃'],
    [/(.{3,4})\1/, '重复子串'],
  ];
  for (const [re, label] of BAD) {
    const hit = CATALOG.LIST.filter(it => re.test(it.w));
    ok(`没有「${label}」`, hit.length === 0, hit.slice(0, 8).map(x => x.w).join(' '));
  }

  const generic = CATALOG.LIST.filter(it => FIX.GENERIC.has(it.w));
  ok('泛词（运动/户外/工具/办公）没有单独成条', generic.length === 0,
    generic.map(x => x.w).join(' '));
}

console.log('\n2) 跨品类重复');
{
  const dup = CATALOG.duplicates();
  ok('词库没有跨类重复词', dup.length === 0, dup.slice(0, 6).join('；'));
}

console.log('\n3) 明确错位的词已归位（第 62 条审计结果）');
{
  const CASES = [
    // 食品当家电
    ['火锅', 'food'], ['锅贴', 'food'], ['香锅', 'food'], ['锅底', 'food'], ['豆浆', 'food'],
    // 电脑耗材当厨具
    ['软盘', 'digital'], ['刻录盘', 'digital'],
    // 文具当厨具
    ['算盘', 'office'], ['削笔刀', 'office'],
    // 网络设备当宠物
    ['光猫', 'digital'], ['电力猫', 'digital'], ['加密狗', 'digital'],
    // 穿的当母婴
    ['童鞋', 'apparel'], ['童装', 'apparel'], ['孕妇装', 'apparel'], ['月子服', 'apparel'],
    // 吃的当母婴
    ['奶粉', 'food'], ['辅食', 'food'], ['米糊', 'food'],
    // 一次性餐具当节庆
    ['纸杯', 'kitchen'], ['纸盘', 'kitchen'], ['蛋糕盘', 'kitchen'],
    // 节庆里能穿的
    ['唐装', 'apparel'], ['婚鞋', 'apparel'],
    // 鞋子配件当服饰（不是穿的）
    ['鞋垫', 'home'], ['鞋撑', 'home'], ['鞋拔', 'home'], ['鞋油', 'home'],
    // 机器当食品
    ['冰淇淋机', 'appliance'], ['雪糕机', 'appliance'],
    // 解压玩具当食品
    ['捏捏吐司', 'stress'],
    // 儿童玩具当办公
    ['儿童画板', 'toy'],
    // 清洁用品当服饰
    ['小白鞋清洗剂', 'cleaning'],
    // 中药当厨具
    ['炒白芍', 'health'], ['醋鳖甲', 'health'],
    // 裸钻当工具
    ['裸钻', 'jewelry'],
  ];
  const bad = [];
  for (const [name, want] of CASES) {
    const got = PRODUCT.analyze({ name }).cat;
    if (got !== want) bad.push(`${name}→${got}（应 ${want}）`);
  }
  ok(`31 条错位词全部归位`, bad.length === 0, bad.join('；'));
}

console.log('\n4) 归位不许误伤既有约定（第 39 条 / 既有样本钉死的）');
{
  const CASES = [
    ['电火锅', 'appliance'],   // 带电的是家电
    ['自热火锅', 'food'],      // 不插电的是食品
    ['电饼铛', 'appliance'],
    ['秀禾服', 'festival'],    // 婚庆仪式服，第 39 条定在节庆
    ['弹力袜', 'health'],      // 医用保健用品，定在健康
    ['灭蝇灯', 'home'],        // 家居日用
    ['U盘', 'digital'],        // 字母开头的真实商品，不许被当成脏词
    ['T恤', 'apparel'],
    ['PU面具', 'festival'],
    ['BJD娃娃', 'toy'],
    ['VR头盔', 'sports'],
    ['F夹', 'tool'],
    ['西餐刀具', 'kitchen'],   // 「西餐」不是语料碎片
    ['淘米箩', 'kitchen'],     // 「淘米」不是游戏名
    ['珠宝半成品', 'jewelry'], // 「半成品」不是垃圾
    ['麻辣烫', 'food'],
    ['番茄火锅底料', 'food'],
  ];
  const bad = [];
  for (const [name, want] of CASES) {
    const got = PRODUCT.analyze({ name }).cat;
    if (got !== want) bad.push(`${name}→${got}（应 ${want}）`);
  }
  ok('17 条边界商品没有被误伤', bad.length === 0, bad.join('；'));
}

console.log('\n5) 常见商品名覆盖（271 个，不许掉进「通用商品」）');
{
  const NAMES = `
空气炸锅垫纸 硅胶揉面垫 厨房置物架 洗碗海绵 锅盖架 调料瓶 油壶 保温饭盒 便当盒 密封罐 保鲜袋 烘焙纸 蛋糕模具 裱花嘴 打蛋盆 面粉筛 和面垫 饺子模具 寿司帘 垃圾处理器 水槽 水龙头 净水器 油烟机 燃气灶 集成灶 电压力锅 电炖锅 空气炸锅
收纳箱 收纳袋 置物架 挂钩 晾衣架 垃圾桶 垃圾袋 纸巾盒 香薰 加湿器 除湿机 空气净化器 取暖器 暖手宝 电热毯 被芯 枕芯 凉席 门帘 蚊帐 沙发套 桌布 浴帘 相框 挂钟 摆件
手机壳 钢化膜 充电器 数据线 充电宝 蓝牙耳机 音箱 显示器 摄像头 路由器 U盘 硬盘 内存卡 读卡器 自拍杆 云台 补光灯 麦克风 投影仪 游戏机 手柄 智能手表 手环 平板
衬衫 卫衣 毛衣 羽绒服 棉服 风衣 大衣 西装 马甲 背心 吊带 半身裙 牛仔裤 运动裤 短裤 内裤 围巾 手套 腰带 双肩包 行李箱
洗面奶 精华 面霜 眼霜 面膜 防晒 隔离 粉底 气垫 遮瑕 散粉 腮红 眼影 眼线 睫毛膏 眉笔 口红 唇釉 卸妆 香水 指甲油 美甲灯 化妆刷 美妆蛋 剃须刀 脱毛仪 卷发棒 直发夹 理发器 牙膏 漱口水 牙线 洗发水 护发素 发膜 沐浴露 身体乳 护手霜
坚果 果干 肉干 零食 饼干 蛋糕 面包 方便面 螺蛳粉 自热火锅 火锅底料 调味料 酱油 醋 杂粮 茶叶 咖啡 饮料 牛奶 酸奶 蜂蜜 燕窝 保健品
奶瓶 奶嘴 纸尿裤 湿巾 婴儿车 安全座椅 背带 腰凳 辅食机 温奶器 吸奶器 婴儿床 爬行垫 围栏 学步车 儿童餐椅
猫粮 狗粮 猫砂 猫砂盆 猫爬架 猫抓板 狗窝 牵引绳 项圈 宠物碗 饮水机 梳毛器 驱虫药 宠物零食 猫玩具
瑜伽垫 哑铃 壶铃 弹力带 跳绳 护膝 泳镜 篮球 足球 羽毛球拍 网球拍 睡袋 露营椅 登山杖 鱼竿 滑板 自行车 跑步机
电钻 螺丝刀 扳手 锤子 钳子 卷尺 水平仪 美工刀 梯子 胶枪 砂纸
脚垫 座套 方向盘套 车载支架 行车记录仪 车充 车载吸尘器 车蜡 雨刷 车衣
花盆 花架 营养土 肥料 种子 喷壶
气球 彩带 灯笼 春联 红包 圣诞树 装饰灯
笔记本 钢笔 中性笔 马克笔 文件夹 订书机 便签 计算器 台历
积木 拼图 盲盒 手办 遥控车 娃娃 桌游 魔方
按摩仪 筋膜枪 颈椎按摩器 艾灸 护腰 血压计 血糖仪 体温计 创可贴 口罩
  `.split(/\s+/).filter(Boolean);
  const def = NAMES.filter(n => PRODUCT.analyze({ name: n }).cat === 'default');
  ok(`${NAMES.length} 个常见词都能认出品类`, def.length === 0, def.join(' '));
}

console.log('\n6) 组合层没有套娃 / 荒谬拼串');
{
  const combos = CATALOG.LIST.filter(it => it.combo);
  // 只看「相邻重复」：「不锈钢不锈钢盆」「18k金k金首饰」这种是真荒谬；
  // 「汽车专车专用座套」只是啰嗦（车/专 隔着字重复），不算错，不许一刀切。
  const nest = combos.filter(it => /(.{2,4})\1/.test(it.w));
  ok('组合词没有相邻重复片段', nest.length === 0, nest.slice(0, 8).map(x => x.w).join(' '));

  // 宠物前缀套娃（猫咪宠物粮 / 狗狗宠物零食）
  const petNest = combos.filter(it => /^(猫咪|狗狗|宠物)(猫咪|狗狗|宠物)/.test(it.w));
  ok('宠物前缀没有套娃', petNest.length === 0, petNest.slice(0, 8).map(x => x.w).join(' '));

  // 材质修饰不许拼到吃的上（不锈钢火锅 / 陶瓷牛奶）
  const MAT = /^(不锈钢|陶瓷|玻璃|硅胶|高碳钢|925银|18k金)/;
  const wrongMat = combos.filter(it => MAT.test(it.w) && ['food', 'liquor', 'book', 'gift', 'maternal'].indexOf(it.cat) >= 0);
  ok('材质修饰没有拼到食品/酒水/图书上', wrongMat.length === 0,
    wrongMat.slice(0, 8).map(x => x.w + '(' + x.cat + ')').join(' '));
}

console.log('\n7) 规模与性能');
{
  const st = CATALOG.stats();
  ok(`词库 ≥ 18500 条（现 ${st.total}）`, st.total >= 18500, st.total);
  ok(`人工词 ≥ 7500 条（现 ${st.human}）`, st.human >= 7500, st.human);
  ok('每个品类不少于 400 条',
    Object.values(st.per).every(n => n >= 400),
    JSON.stringify(Object.entries(st.per).filter(([, n]) => n < 400)));
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 2000; i++) CATALOG.match('不锈钢保温杯大容量');
  const ms = Number(process.hrtime.bigint() - t0) / 1e6 / 2000;
  ok(`match 单次 < 3ms（现 ${ms.toFixed(3)}ms）`, ms < 3, ms);

  const r = FIX.rules();
  ok(`清洗规则齐备（junk ${r.junk} / generic ${r.generic} / move ${r.move}）`,
    r.junk >= 5 && r.generic >= 10 && r.move >= 20, JSON.stringify(r));
}

console.log('\n8) 用途判定：裸单字不许串品类（第 62 条）');
{
  const FMT = require(path.join(ROOT, 'lib/formats'));
  const purpose = (n) => { try { return FMT.purposeOf({ name: n }, PRODUCT.analyze({ name: n })) || ''; } catch (e) { return 'ERR:' + e.message; } };

  // 8.1 字面误判必须消失（这几条都是 12-01 实测出来的真错）
  const WRONG = [
    ['光猫', /宠物/], ['天猫精灵', /宠物/], ['热狗肠', /宠物/], ['猫爪杯', /宠物/],
    ['衣架', /穿在身上/], ['裤架', /穿在身上/], ['螺帽', /戴在身上/],
    ['鞋垫', /穿在脚上/], ['酒柜', /喝的饮品/], ['笔记本电脑', /写和记/], ['螺丝刀', /处理食材/],
  ];
  for (const [n, bad] of WRONG) {
    const v = purpose(n);
    ok(`「${n}」用途不再被字面带错`, !bad.test(v), n + ' → ' + v.slice(0, 30));
  }

  // 8.2 该命中的必须命中（修字面不能把正常商品一起修没）
  const RIGHT = [
    ['奖杯', /摆着看/], ['螺帽', /修东西/], ['天猫精灵', /出声/], ['热狗肠', /吃的零食/],
    ['猫爪杯', /容器/], ['衣架', /收纳/], ['裤架', /收纳/], ['纸杯', /容器/],
    ['跑鞋', /穿在脚上/], ['拖鞋', /踩在脚上/], ['连衣裙', /穿在身上/], ['帽子', /戴在身上/],
    ['背包', /装东西/], ['猫粮', /宠物/], ['茶叶', /喝的饮品/], ['水果刀', /处理食材/], ['钢笔', /写和记/],
  ];
  for (const [n, good] of RIGHT) {
    const v = purpose(n);
    ok(`「${n}」用途命中正确门类`, good.test(v), n + ' → ' + v.slice(0, 30));
  }

  // 8.3 闸门本身要存在：没有 cats 的规则就是下一颗地雷
  const gated = (FMT.PURPOSE_HINTS || []).filter(x => Array.isArray(x.cats) && x.cats.length);
  ok(`用途规则里带品类闸门的 ≥ 8 条（现 ${gated.length}）`, gated.length >= 8, gated.length);

  // 8.4 认不出品类（default）时不设闸：否则「没认出是什么」的商品连用途都拿不到
  const unknownPet = (() => { try { return FMT.purposeOf({ name: '猫砂盆' }, { name: '猫砂盆', cat: 'default' }) || ''; } catch (e) { return 'ERR'; } })();
  ok('品类未知时不做品类闸门（字面兜底仍然生效）', /宠物/.test(unknownPet), unknownPet.slice(0, 24));
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
