// ============================================================
//  爆款内容层（viral）—— 「凭什么让人看完、记住、转发」
//
//  formats.js 是导演层：这条片子「怎么拍」（形态 / 机位 / 世界 / 声音）。
//  这一层是调料层：同一种形态，可以拍成治愈的、发疯的、优越感的、仪式感的。
//  缺了它，26 个品类会全部收敛成「干净好看的展示片」——完播和转化都吃亏。
//
//  素材来源（公开方法论，全部重写成可执行字段，不照抄文案）：
//   · TikTok Shop HPPC 框架 + 10 条出单公式（Problem/Solution、ASMR、Challenge、
//     Myth Busting、Before/After、Routine、Unboxing、Us vs Them、Micro-Story、FAQ）
//   · 抖音黄金 3 秒 / 五段式（钩子→痛点→方案→证据→行动）
//   · S-A-C-S-C 分镜卡（主体 / 动作时序 / 场景光影 / 镜头语言 / 色调情绪）
//   · 抽象营销四特征（人设降维 / 语言解构 / 行为反逻辑 / 情绪真实）
//   · 广告法合规红线（绝对化用语、疗效断言、虚假承诺、版权形象）
//
//  这一层不 require 业务模块，纯数据 + 纯函数，方便单测。
//  唯一例外：mask.js 也是纯数据（第 72 条面具的品类 / 调性口径），require 它不会引入副作用。
// ============================================================
const MASK = require('./mask');
const SEED = require('./seed');

// ------------------------------------------------------------
//  一、情绪价值：观众到底在为什么买单
//  卖点解决「它有什么用」，情绪解决「我为什么现在就要」。
//  trigger 是卖点/商品名里的关键词，用来把商品映射到情绪。
// ------------------------------------------------------------
const EMOTIONS = [
  {
    key: 'heal', label: '松弛治愈',
    want: '日子可以慢一点、干净一点',
    trigger: /治愈|放松|助眠|香薰|暖|柔软|亲肤|棉|家居服|睡前|周末|阳台|绿植|猫|狗/i,
    act: '动作慢、敢留白、手部动作轻，画面里保留生活痕迹（半杯水、搭在椅背的毛毯）',
    sound: '环境声为主（翻书、水声、鸟叫）+ 极轻的钢琴或吉他，没有鼓点',
    risk: '不能快剪、不能高饱和、不能有夸张表情，一快就不治愈了'
  },
  {
    key: 'crazy', label: '发疯解压',
    want: '在安全的地方合理地疯一下',
    trigger: /解压|减压|捏捏|捏着|按按|按下去|按着爽|抖|fidget|整活|沙雕|抽象|搞怪|无限|循环|咔哒|键帽|陀螺|魔方/i,
    act: '一本正经地做荒谬的事：面无表情地狂按、把商品当法器举起来、突然加速三连、动作重复到鬼畜',
    sound: '干脆的机械声/按键声当节拍，配鬼畜循环音效，越认真越好笑',
    risk: '荒诞要有边界：不变形商品、不危险动作、不嘲弄具体人群；笑点落在动作上不落在人身上'
  },
  {
    key: 'flex', label: '优越感',
    want: '我用的这个，比你的高级',
    trigger: /轻奢|高端|质感|真皮|金属|实木|手工|限量|设计师|高级感|小众|高级/i,
    act: '慢镜、低角度、金属或玻璃反光扫过；旁人一个侧目或伸手想摸被轻轻挡开',
    sound: '低频铺底 + 一声清脆的材质声（扣合、放下的那一下）',
    risk: '不能堆 logo、不能出现可读的品牌名，优越感靠光和动作，不靠字幕'
  },
  {
    key: 'ritual', label: '仪式感',
    want: '把普通的一天过成节日',
    trigger: /圣诞|万圣|新年|春节|生日|节日|派对|布置|礼盒|礼物|送礼|伴手礼|仪式|装饰|灯串/i,
    act: '铺开→摆好→点亮→退后一步看成果；手部动作有停顿、有讲究，最后留一个「完成」的定格',
    sound: '轻快的铃声/纸盒摩擦声/打火声，配节日感 BGM',
    risk: '不做具体版权角色复刻（迪士尼/动漫 IP），只做泛化的节日氛围形象'
  },
  {
    key: 'money', label: '省钱爽',
    want: '这一单我又赚到了',
    trigger: /平价|学生|宿舍|性价比|大容量|一物多用|替代|省钱|批发|囤|装得多|耐用/i,
    act: '同类摊开对比、一把抓起一大把、把东西塞满再拉上拉链、旧物与新品同框',
    sound: '干脆的拉链声、倒出来的哗啦声，节奏快',
    risk: '不能贬低具体竞品品牌、不能编造原价与折扣数字'
  },
  {
    key: 'safe', label: '安全感',
    want: '有它在，我就不用担心',
    trigger: /防|护|稳固|承重|安全|婴儿|宝宝|孕妇|食品级|无异味|耐用|耐摔|锁|密封/i,
    act: '极限一点的使用：整个人压上去、装满水提着走、从桌上碰落、宝宝/宠物直接用',
    sound: '沉稳的落地声、扣合声；不做夸张音效',
    risk: '测试要真实可复现，不能演示危险动作（火、电、高处坠落、婴幼儿独处）'
  },
  {
    key: 'cute', label: '陪伴可爱',
    want: '它好像在等我',
    trigger: /猫|狗|宠物|玩偶|毛绒|公仔|萌|可爱|宝宝|婴儿|娃/i,
    act: '商品被「当成人」对待：给它摆正、跟它说话、它被蹭一下；镜头高度降到它所在的高度',
    sound: '细碎的爪子声、织物摩擦声，配轻快小调',
    risk: '不摆拍动物受惊、不做拟人配音台词（无人声时只靠动作和构图）'
  },
  {
    key: 'rebel', label: '审丑叛逆',
    want: '就爱这口怪，别管我',
    trigger: /丑萌|搞怪|怪|沙雕|土味|魔性|鬼畜|抽象|离谱|反向/i,
    act: '故意不精致：怼脸、广角畸变、打光故意打歪、把商品摆在最不该出现的地方',
    sound: '粗糙的现场声 + 一段跑调的哼唱或土味 BGM',
    risk: '丑是设计出来的丑，商品本身不能拍脏、拍坏；不能低俗、不能恶俗'
  },
  {
    key: 'social', label: '社交货币',
    want: '发出去有人笑、有人接话',
    trigger: /同款|爆款|网红|挑战|整活|梗|表情|拍照|出片|打卡/i,
    act: '留一个可模仿的标志性动作或构图（3 秒内能学会），结尾停在「最想截图的那一帧」',
    sound: '有记忆点的一小段循环旋律或音效',
    risk: '不复刻受版权保护的具体梗视频（分镜、台词、音乐），只借结构'
  },
  {
    key: 'nostalgia', label: '怀旧',
    want: '小时候就是这个味',
    trigger: /复古|怀旧|老式|经典|童年|小时候|国潮|胶片|旧/i,
    act: '胶片颗粒、暖黄色调、旧木桌与旧道具；动作慢、构图方正，像老照片',
    sound: '老电视底噪、磁带感的音乐',
    risk: '不出现真实老品牌 logo、不用他人影像素材'
  },
  {
    key: 'surprise', label: '惊喜',
    want: '没想到还能这样',
    trigger: /变形|折叠|多功能|机关|隐藏|翻盖|秒变|一物多用|黑科技|自动/i,
    act: '先给一个「看不懂」的状态，再一个动作解开：展开、翻出、弹出、变形成另一种东西',
    sound: '一声干脆的「咔」或「啪」，其余留白',
    risk: '变形过程必须真实连续，不能跳帧魔术；不能承诺功能之外的效果'
  },
  {
    // 第 72 条：面具 / 脸谱的专属调性。用户原话「偏氛围感、魅惑感去走」——
    // 这类商品卖的不是功能，是「看不全、想再看一眼」的那口气。
    key: 'charm', label: '魅惑氛围',
    want: '看不全，才想再看一眼',
    // trigger 只写商品名级别的词：卖点里出现「氛围感」不该把别的商品也拉成魅惑片
    trigger: /面具|脸谱/i,
    act: '半张脸留在暗部，眼神从面具的镂空处看过来；动作慢、幅度小，只有转头、抬眼、指腹掠过边缘',
    sound: '极轻的环境底噪 + 一声布料或皮革摩擦；不要节日铃铛、不要欢快 BGM',
    risk: '不做低俗暗示、不做恐怖惊悚、不露肤过度；画面里不出现节日布置'
  },
  {
    key: 'focus', label: '专注爽感',
    want: '看着就舒服，别停',
    trigger: /整齐|收纳|对齐|贴合|无缝|干净|擦|洗|去污|除|静音|顺滑|丝滑/i,
    act: '微距 + 完美对称：一排对齐、一擦到底、一贴无缝、一拉到底；动作只做一次但做得极准',
    sound: '干净的摩擦声、贴合声、水流声，音量偏大（ASMR）',
    risk: '不能靠加速剪辑伪造效果；脏→净的转变必须一镜内完成才可信'
  },
  // ===== 第 73 条：场合层要用的 4 个情绪（04 §5 / 06 三份表反复点名）=====
  // 以前这些语义只能借 flex/heal 顶替，导致「晚宴」「家宴」「小聚」全被拍成同一种慢镜。
  // trigger 刻意收窄到只认明确场合词，避免把「质感」这类泛词从 flex 抢走。
  {
    key: 'elegant', label: '优雅体面',
    want: '不用说话，站在那儿就对了',
    trigger: /晚宴|礼服|婚礼|优雅|体面|宴会/i,
    act: '姿态舒展、肩背打开，动作慢而稳；镜头从侧后方绕到正面，衣服与饰品的线条在光里走一遍',
    sound: '弦乐或钢琴单音铺底，环境声很轻，没有鼓点',
    risk: '不做夸张表情与大幅动作，不堆奢侈品 logo，不出现可读品牌名'
  },
  {
    key: 'joy', label: '欢乐',
    want: '这东西让今天变好玩了',
    trigger: /聚会|小聚|碰杯|庆生|派对|欢乐|零食/i,
    act: '多人同框的真实反应：笑出声、伸手抢、碰杯；镜头跟着动作轻微晃动，保留一点失焦',
    sound: '真实人声底噪 + 轻快节奏，笑声不修饰',
    risk: '不演、不喊口号；不出现酒桌劝酒与未成年人饮酒'
  },
  {
    key: 'warm', label: '温暖',
    want: '有人一起吃、一起用，才叫好',
    trigger: /家宴|年夜饭|一家人|全家|热腾腾|待客/i,
    act: '热气、递碗、夹菜、添饭这些「有人在照顾你」的动作；镜头停在家人的手和桌面的热气上',
    sound: '碗筷轻碰、汤在锅里咕嘟，配很轻的暖调音乐',
    risk: '不做煽情表演、不摆拍全家福；不出现可读文字与品牌'
  },
  {
    key: 'mystery', label: '神秘',
    want: '看不清，所以想靠近',
    trigger: /神秘|半张脸|暗部|若隐若现/i,
    act: '半侧脸与局部先入画，主体藏在暗部或遮挡后；一次缓慢的揭示，只露一半就停住',
    sound: '低频铺底 + 一次呼吸声，留白多',
    risk: '不做恐怖惊悚、不做低俗暗示；不把商品拍得看不清结构'
  }
];

// ------------------------------------------------------------
//  二、梗型库：热梗的「结构」而不是「某条视频」
//  直接复刻具体梗（角色、台词、音乐、分镜）有版权与时效风险，
//  这里只保留可长期复用的结构，让 AI 自己填内容。
// ------------------------------------------------------------
const TRENDS = [
  {
    key: 'timeslip', label: '时空错位',
    how: '用一套严肃、古装、纪录片式的视听语言，去讲一件特别日常甚至荒谬的小事；质感越正经，反差越好笑',
    act: '缓慢推镜 + 庄重配乐 + 一本正经的旁白腔（无人声时用构图与节奏代替），拍的却是商品被随手一按',
    fit: ['festival', 'stress', 'food', 'drinkware', 'toy', 'home', 'liquor', 'book'],
    ban: '不复刻具体影视片段与台词，不使用真实历史人物形象'
  },
  {
    key: 'identity', label: '身份反差',
    how: '让商品出现在和它身份完全不符的场景里：西装革履在菜市场、围裙在会议室、睡衣在发布会',
    act: '先给身份符号（西装袖口/工牌/围裙），再揭示手里拿的其实是这件商品',
    fit: ['apparel', 'office', 'digital', 'beauty', 'kitchen', 'car'],
    ban: '不嘲弄具体职业群体，不涉及制服与执法形象'
  },
  {
    key: 'deadpan', label: '一本正经胡说',
    how: '面无表情地做一个离谱结论，然后用画面「证明」它；全程不笑、不解释',
    act: '人物直视前方、表情零波动，手上动作极其认真；结尾停在一个毫无表情的定格',
    fit: ['stress', 'toy', 'office', 'digital', 'home', 'book'],
    ban: '不涉及医疗、安全、功效的虚假结论'
  },
  {
    key: 'loop', label: '循环鬼畜',
    how: '同一个动作三连、加速、再循环，形成洗脑节奏；第 3 次给一个变化打破循环',
    act: '动作 1 正常速度 → 动作 2 加速 → 动作 3 极快 → 第 4 次突然停住或变形',
    fit: ['stress', 'toy', 'digital', 'kitchen', 'beauty'],
    ban: '不做无意义的抖动糊屏，循环次数不超过 4 次'
  },
  {
    key: 'personify', label: '拟人控诉',
    how: '把商品当成有委屈的一方：它被冷落、被误用、被嫌弃，然后被重新发现',
    act: '低角度仰拍商品（像在看你）、给它一个被推到角落的构图，再被一只手郑重拿回来',
    fit: ['home', 'kitchen', 'beauty', 'pet', 'office', 'textile'],
    ban: '不加拟人台词（无人声时靠构图与动作），不做恐怖化处理'
  },
  {
    key: 'workplace', label: '打工人共鸣',
    how: '深夜、加班、通勤、被消息轰炸的瞬间，商品是那个「救我一下」的东西',
    act: '时间感先给足（深夜的窗、亮着的屏幕、凉掉的咖啡），商品出现的那一刻节奏突然变顺',
    fit: ['digital', 'office', 'drinkware', 'health', 'apparel', 'food'],
    ban: '不渲染极端负面情绪、不出现具体公司标识'
  },
  {
    key: 'mimic', label: '腔调模仿',
    how: '模仿一种大家熟悉的「腔调」：电视购物、纪录片、测评博主、老广告；越像越好笑',
    act: '固定机位 + 正面半身 + 手部夸张演示；动作节奏模仿被模仿对象的经典节拍',
    fit: ['appliance', 'kitchen', 'cleaning', 'beauty', 'health'],
    ban: '不模仿具体真实人物的相貌与声音，不使用他人节目片段'
  },
  {
    key: 'counter', label: '反常识挑战',
    how: '先立一个「大家都这么说」的规矩，再用画面打破它；破的那一下要干净利落',
    act: '先给「规矩」的画面（正常的错误做法），再一个动作换成正确做法，结果立刻不同',
    fit: ['cleaning', 'kitchen', 'beauty', 'apparel', 'tool', 'car'],
    ban: '不否定安全常识；不做伪科学对比'
  },
  {
    key: 'overpolite', label: '过度礼貌',
    how: '对一件物品使用过度礼貌的对待方式：请、让、谢、道歉，形成荒诞的郑重感',
    act: '双手递、轻轻放、微微躬身、给它让路；全程认真不笑',
    fit: ['stress', 'toy', 'jewelry', 'book', 'gift', 'drinkware'],
    ban: '不做宗教、仪式性冒犯的表达'
  },
  {
    key: 'everything', label: '万物皆可',
    how: '把同一件商品套进一串完全不相干的场景（通勤/露营/办公室/厨房），每 2 秒切一个',
    act: '固定构图、只换背景与手部动作；商品位置与姿态在每一格都一致',
    fit: ['digital', 'home', 'tool', 'sports', 'car', 'office'],
    ban: '场景切换不超过 5 个，否则变成产品目录'
  },
  {
    key: 'scale', label: '尺寸错位',
    how: '用微缩或巨物视角制造错位：把商品拍得像建筑，或把人拍得像玩具',
    act: '极低机位 + 前景遮挡 + 参照物对比（手指/硬币/整只手），让尺寸感一瞬间失衡',
    fit: ['jewelry', 'digital', 'stress', 'toy', 'office'],
    ban: '不改变商品真实比例做虚假宣传（画面可以玩视角，但要能看出真实大小）'
  },
  {
    key: 'caption', label: '字幕暴击',
    how: '画面平平无奇，信息全压在字幕上：一句离谱的话 + 一个正经画面',
    act: '固定机位、稳画面，让字幕（如果允许）承担全部笑点',
    fit: ['office', 'digital', 'food', 'beauty'],
    ban: '仅在允许字幕时使用；默认无字幕的片子里禁止依赖这条'
  },
  {
    // 第 72 条：面具的梗型。不借搞笑结构，借「眼神叙事」——
    // 先用暗部藏住大半张脸，只留眼睛，让观众自己盯下去。
    // 必须排在数组最后：`hits[0]` 是「没有更合适就选它」的兜底，
    // 放前面会把耳钉、口红这类商品也带成「眼神对峙」（golden 抓到的）。
    key: 'gaze', label: '眼神对峙',
    how: '不急着给全貌：先用暗部和遮挡藏住大半张脸，只留一双眼睛，让观众自己盯着看下去',
    act: '镜头从背光的一面慢慢转到光里，眼神从镂空处抬起来看过来；中途一次轻微停顿，停在观众以为要眨眼的地方',
    fit: ['mask', 'festival', 'beauty', 'apparel', 'jewelry'],
    ban: '不做跳吓惊悚、不做低俗暗示；单次直视镜头不超过 2 秒'
  }
];

// ------------------------------------------------------------
//  三、视觉钩子：前 1.6 秒靠画面抓人（默认无字幕，所以这一层最关键）
// ------------------------------------------------------------
const VHOOKS = [
  {
    key: 'squish', label: '按压回弹',
    text: '一只手掌把它整块按下去、压出明显凹陷，松手后瞬间弹回原状，纹理回到一模一样',
    fit: /soft|mat|rug|pillow|squishy|stress|textile|home|apparel|pet/i
  },
  {
    key: 'burst', label: '瞬间爆发',
    text: '一个动作触发，效果立刻炸开：吸走、吹散、喷出、点亮、变红，画面只拍这个变化本身',
    fit: /appliance|vacuum|fan|humidifier|heater|digital|cleaning|tool/i
  },
  {
    key: 'split', label: '一半脏一半净',
    text: '同框对比：一半脏、一半干净，中间一条锋利的分界线；手一抹过去，脏的那半边立刻消失',
    fit: /cleaning|kitchen|beauty|car|home/i
  },
  {
    key: 'macro', label: '极近质感',
    text: '镜头贴到最近，只看到一个局部：绒毛、纹理、金属反光、水珠，先不给全貌',
    fit: /jewelry|eyewear|liquor|beauty|drinkware|book|textile/i
  },
  {
    key: 'ritual', label: '布置仪式',
    text: '从一个"还没弄好"的状态开始：铺、摆、挂、穿上，动作有讲究也有一点笨拙；最后一个动作让整体亮起来，退后半步看成果',
    fit: /festival|gift|textile|liquor|home|food/i
  },
  {
    key: 'stack', label: '堆量暴击',
    text: '一整堆同款同时入画：一把抓起来、整排摆开、装满一整箱，视觉上先给「量」',
    fit: /office|toy|gift|food|beauty|apparel/i
  },
  {
    key: 'absurd', label: '荒诞动作',
    text: '一个完全不该出现在这个场景里的动作：把商品举起来端详、给它鞠躬、用放大镜看它、把它供起来',
    fit: /stress|toy|book/i
  },
  {
    key: 'loop3', label: '三连加速',
    text: '同一个动作连做三次，第二次加速、第三次极快，形成洗脑节奏，第四次突然停住',
    fit: /stress|digital|kitchen|toy|beauty/i
  },
  {
    key: 'before', label: '前后一瞬',
    text: '先给「惨状」半秒（皱、脏、乱、塌），紧接着一个动作变成「完好」，中间不加转场',
    fit: /cleaning|apparel|appliance|home|beauty/i
  },
  {
    key: 'handonly', label: '只见手',
    text: '画面里只有一双手和商品局部，人不出镜；手的动作极准、极慢或极快，制造悬念',
    fit: /jewelry|office|digital|drinkware|book|gift/i
  },
  {
    key: 'human', label: '先人后物',
    text: '第一帧先给人物一个真实状态（累、冷、热、饿、痒），商品第二帧才出现',
    fit: /health|apparel|food|drinkware|beauty|digital/i
  },
  {
    // 第 72 条：面具的开场钩子。它不能靠「极近质感」那套（绒毛、水珠、金属反光），
    // 也不能靠「一半脏一半净」——面具的钩子只有一样东西：一双还没抬眼就看过来的眼睛。
    key: 'gazefirst', label: '眼神开场',
    text: '第一帧不给全脸：只给面具的镂空处和一双眼睛，其余全暗，还没来得及看清是谁；第二帧灯才慢慢亮起来',
    fit: /面具|脸谱/,
    // 注：fit 是正则，直接匹配商品名 / 卖点，不会误伤别的品类
    ban: '不做跳吓、不把眼睛拍成恐怖片特写'
  },
  {
    key: 'push', label: '迎镜推近',
    text: '商品被人直接怼向镜头，占满画面到失焦，再一下拉开看清它是什么',
    fit: /food|drinkware|beauty|toy|stress/i
  },
  {
    key: 'point', label: '点亮一瞬',
    text: '先给一个平淡甚至有点糟的状态，再让一个动作把整体「点亮」：灯光亮起、铺开、穿好、摆正，明暗与色彩在一秒内完全不同',
    fit: /festival|textile|home|beauty|drinkware/i
  }
];

// ------------------------------------------------------------
//  四、文案钩子（仅在允许字幕/口播时使用；默认画面优先）
//  六类：痛点 / 反常识 / 利益 / 悬念 / 身份 / 数据
// ------------------------------------------------------------
const HOOK_LINES = [
  { key: 'pain', label: '痛点直击', lines: ['还在为{pain}折腾？', '每次{pain}，我都想摔东西', '{pain}这件事，真的能耗掉一整天', '别再忍了，{pain}有解'] },
  { key: 'counter', label: '反常识', lines: ['{goods}一直被用错了', '你以为是{pain}，其实是方法不对', '这个用法，99% 的人没试过', '先别买贵的，先看这个'] },
  { key: 'benefit', label: '利益前置', lines: ['这一步，我省了{num}', '同样的钱，能多买一倍', '一个顶三个，柜子终于空了', '买之前先看这条，能少踩坑'] },
  { key: 'suspense', label: '悬念', lines: ['这个东西第一次见的人都猜错', '我先不说它是什么', '拆开之前，你绝对猜不到', '它到底能装多少？'] },
  { key: 'identity', label: '身份代入', lines: ['如果你是{crowd}，这条一定要看完', '{crowd}的痛，只有{crowd}懂', '给{crowd}的一个小建议', '{crowd}别再买错第二次'] },
  { key: 'data', label: '数据锚点', lines: ['{num}，我用了一个月才敢说', '实测{num}，不是嘴上说说', '同样的价格，它能做到{num}', '{num}之后，我再没换过'] }
];

// ------------------------------------------------------------
//  四之二、叙事角度（08 §四 第 ③ 槽）
//  锚点决定池：痛点锚走「问题解决 / 对比实测 / 日常记录」，
//  欲望锚走「变身揭示 / 氛围漫游 / 他人视角」。
//  这是「同一条商品换一版，讲法就不一样」的那一层——只换光换景不换讲法，
//  三版出来还是同一条片子。slot 里给的是「这一镜怎么拍」的具体指示，
//  不是禁令，允许模型自己发挥得更好。
// ------------------------------------------------------------
const ANCHORS = {
  pain: {
    label: '痛点锚',
    why: '这类商品先解决一个具体麻烦，观众是被「我也这样」拽住的',
    pool: ['fix', 'compare', 'diary']
  },
  desire: {
    label: '欲望锚',
    why: '这类商品卖的是「用了之后我是谁」，观众是被画面里的状态吸引的',
    pool: ['reveal', 'roam', 'others']
  }
};

const ANGLES = [
  {
    key: 'fix', anchor: 'pain', label: '问题解决',
    how: '先把那个让人烦的瞬间摆足（脏、乱、塌、不够用），再让商品把它按下去；解决过程要占满两镜，不要一句话带过',
    land: '把「还没解决时多狼狈」拍足，商品下一镜才动手'
  },
  {
    key: 'compare', anchor: 'pain', label: '对比实测',
    how: '同一个动作做两遍：不用它一遍、用它一遍，两遍机位和构图对齐，差别让画面自己说；不靠字幕对比',
    land: '先给「不用它的那一遍」，动作与下一镜严格对齐'
  },
  {
    key: 'diary', anchor: 'pain', label: '日常记录',
    how: '像手机随手拍的：镜头跟着手走，允许一点抖、一点遮挡，画面里有生活杂物，不追求构图完美',
    land: '这一拍把动作一次拍完，像自己拍给自己看'
  },
  {
    key: 'reveal', anchor: 'desire', label: '变身揭示',
    how: '先藏后亮：前一秒只给局部、背影或暗处，一个动作之后整体亮出来，中间不加转场',
    land: '这一拍压住不给全貌，亮出来留给下一镜'
  },
  {
    key: 'roam', anchor: 'desire', label: '氛围漫游',
    how: '镜头像路过：从环境慢慢移到商品，光比动作更重要，人物可以只出现半身或背影',
    land: '这一拍让环境先进来，商品是被遇到的'
  },
  {
    key: 'others', anchor: 'desire', label: '他人视角',
    how: '镜头是「别人在看」：隔着桌角、门口、肩膀拍过去，带一点旁观的距离感',
    land: '这一拍从旁观者位置拍，边缘带点前景遮挡'
  }
];

// ------------------------------------------------------------
//  五、节奏模型
// ------------------------------------------------------------
const RHYTHMS = [
  { key: 'fsf', label: '快—慢—快', how: '前 2 秒快切抓人，中段放慢给一个能看清的细节，最后 3 秒提速收尾', fit: ['fast', 'handheld'] },
  { key: 'ramp', label: '渐进加速', how: '从平缓叙事一路加速到高潮，最后一镜突然停住定格', fit: ['slow', 'handheld'] },
  { key: 'pulse', label: '脉冲式', how: '每 4-6 秒安排一个小高潮（反转/变形/结果/表情），不让节奏平掉', fit: ['fast', 'handheld', 'slow'] }
];

// ------------------------------------------------------------
//  六、合规红线（每条片子都要带，广告法 + 平台规则）
// ------------------------------------------------------------
const COMPLIANCE = [
  '不出现绝对化用语：最好、第一、最强、唯一、顶级、100%、永久、根治——一律改成具体、可验证的描述',
  '不做医疗与功效断言：不说治疗、治愈、消炎、杀菌率、减肥、增高、降血压；只描述「用起来怎么样」',
  '不编造价格、折扣、销量、库存：不出现原价划线、倒计时、虚假紧迫感',
  '不贬低具体竞品品牌，不出现其他品牌的 logo 与可读包装文字',
  '不复刻受版权保护的角色与作品形象（影视/动漫/游戏 IP、他人视频分镜与音乐）',
  '不出现危险动作：明火、高处坠落、婴幼儿独处、宠物受惊、带电操作',
  '不出现可读的文字、二维码、联系方式；屏幕与包装文字一律用景深或角度避开',
  '人物形象健康自然：不做身体局部特写、不做挑逗姿态、不涉及未成年人身体展示'
];

// ------------------------------------------------------------
//  七、商品特征 → 情绪 / 梗型 的判定规则
//  这就是「让 AI 理解这件商品该出什么风格」的那张表。
// ------------------------------------------------------------
const STYLE_RULES = [
  // 第 72 条：面具必须先命中这条，否则会落到下面「节日类商品卖的是氛围和仪式」，
  // 提示词里就会写「先给场景被点亮的瞬间」——那正是用户要取消的圣诞感。
  {
    re: /面具|脸谱/i, gate: 'mask',
    emotion: 'charm', trend: 'gaze',
    why: '面具卖的是「戴上之后这个人变了」：遮住半张脸、只留眼神，靠光和暗部做氛围，不是节庆布置'
  },
  {
    // 第 73 条（06c §玩具）：慢回弹是「解压」里的另一路 —— 慢慢鼓回来是治愈感，
    // 用 crazy 的快节奏梗型会把它拍成发疯片。必须排在下面「解压总规则」之前，
    // 因为 STYLE_RULES 是 find() 首命中（06c 原话「排在解压总规则之后」是按打分机制写的，
    // 本程序是首命中，所以按机制放前面才真的生效）。
    re: /慢回弹|捏捏乐|squishy|软糯|糯叽叽/i,
    emotion: 'heal', trend: 'loop',
    why: '慢回弹卖的是「它会自己慢慢鼓回来」那口气：看着它恢复比捏它更治愈，节奏要慢放'
  },
  {
    re: /解压|减压|捏捏|按压|抖|fidget|指尖陀螺|无限魔方|按按乐|键盘钥匙扣|键帽|机械轴|咔哒/i,
    emotion: 'crazy', trend: 'loop', why: '解压类商品卖的不是功能，是「按下去那一下的爽」——必须先让人听到/看到这个爽点'
  },
  {
    // 第 73 条：舞会 / 晚宴这条必须排在节日规则之前。
    // 以前「舞会面具」里没有节日词，却因为品类锁落到「节日仪式」的 why，整条片子讲成了圣诞。
    re: /舞会|晚宴|酒会|魅惑|礼服|派对裙|年会/i,
    emotion: 'charm', trend: 'gaze',
    why: '卖的是变身感与吸引力：先把「这个人不一样了」拍出来，再给商品细节'
  },
  {
    // 第 73 条：节日规则收窄（04 §5）——只认明确的节日词。
    // 原来带「装扮 / 套装 / 装饰 / 派对」这类泛词，玩具套装、装饰画、派对用品
    // 全被拉成「仪式感 × 时间流转」，这是同质化的一个来源。
    re: /圣诞|万圣|春节|新年|元宵|中秋|生日|情人节|年货|灯串|圣诞树/i,
    emotion: 'ritual', trend: 'timeslip', why: '节日类商品卖的是氛围和仪式，先给「场景被点亮」的瞬间，再给商品细节'
  },
  {
    re: /礼盒|礼物|送礼|伴手礼|节礼|生日礼物|情人节/i,
    emotion: 'surprise', trend: 'overpolite', why: '送礼场景的决策者是「送的人」，要拍出「对方收到时的反应」，不是拍商品参数'
  },
  {
    re: /猫|狗|宠物|逗猫|猫抓|狗咬|牵引/i,
    emotion: 'cute', trend: 'personify', why: '宠物用品的主角是宠物不是商品，先让宠物出反应，商品只是那个「引起反应的东西」'
  },
  {
    re: /婴儿|宝宝|孕妇|儿童|新生儿|辅食|尿裤/i,
    emotion: 'safe', trend: 'personify', why: '母婴品类的第一诉求是安全感，动作必须轻、慢、稳，任何危险暗示都会直接劝退'
  },
  {
    re: /轻奢|高端|质感|真皮|实木|手工|限量|设计师|小众|珠宝|金|银|珍珠|钻/i,
    emotion: 'flex', trend: 'scale', why: '高单价商品靠「质感证据」说服：光泽、重量、细节，而不是靠参数和功能罗列'
  },
  {
    re: /平价|学生|宿舍|性价比|大容量|装得多|一物多用|替代|囤|批发|家用/i,
    emotion: 'money', trend: 'everything', why: '性价比商品要让人「看见量」：一把抓、装满、同框对比，比任何形容词都有效'
  },
  {
    re: /清洁|去污|除|洗|擦|拖|油污|除螨|除菌|美缝|疏通/i,
    emotion: 'focus', trend: 'counter', why: '清洁类只信「一镜内脏变净」，加速剪辑和切镜都会让人怀疑造假'
  },
  {
    re: /收纳|整齐|贴合|对齐|无缝|静音|顺滑|丝滑|密封|不粘/i,
    emotion: 'focus', trend: 'deadpan', why: '整齐与顺滑本身就是爽点，动作做准一次就够，越少剪辑越可信'
  },
  {
    re: /助眠|香薰|暖|柔软|亲肤|棉|家居服|睡前|周末|阳台|绿植|治愈|放松/i,
    emotion: 'heal', trend: 'personify', why: '治愈类要敢留白、敢慢，画面里要有生活痕迹，不能像样板间'
  },
  {
    re: /健身|减脂|运动|瑜伽|跑步|露营|登山|户外|骑行/i,
    emotion: 'safe', trend: 'counter', why: '运动户外卖的是「可靠」：受力、承重、防滑、耐脏，必须真做出来'
  },
  {
    // 06a §四.5：窗帘的遮光 / 隔热 / 隔音卖点走 heal 时「拉上瞬间变暗变静」的爽感出不来，覆盖为 focus。
    re: /遮光|隔热|隔音|防噪/i,
    emotion: 'focus', trend: 'beforeafter', why: '遮光隔热的卖点是同一扇窗拉上前后的差别，要让观众看到那一下变暗变静'
  },
  {
    re: /黑科技|自动|扫地机器人|扫拖|机器人|变形|折叠|多功能|秒变|隐藏|机关|磁吸/i,
    // 06c §八.5：appliance 兜底改 focus 后，扫地机器人这类「它自己会动」靠关键词保住 surprise。
    emotion: 'surprise', trend: 'deadpan', why: '多功能商品的核心是「没想到还能这样」，先给一个看不懂的状态再解开'
  },
  {
    re: /复古|怀旧|老式|经典|童年|国潮|胶片/i,
    emotion: 'nostalgia', trend: 'timeslip', why: '怀旧类靠色调、道具与节奏建立年代感，动作要慢、构图要方正'
  },
  {
    re: /办公|学生|通勤|打工人|加班|桌面|键盘|显示器|台灯/i,
    emotion: 'heal', trend: 'workplace', why: '办公场景的共鸣点是「累」，先给一个真实的疲惫瞬间，再给商品带来的顺'
  },
  {
    re: /搞怪|沙雕|抽象|整活|魔性|丑萌|土味|鬼畜/i,
    emotion: 'rebel', trend: 'deadpan', why: '这类商品靠「怪」出圈，动作要一本正经地荒谬，不能自己先笑'
  }
];

// ------------------------------------------------------------
//  八、纯函数：选情绪 / 选梗型 / 选视觉钩子 / 选节奏
// ------------------------------------------------------------
function textOf(input, p) {
  return [
    input && input.name, input && input.category, input && input.sellingPoints,
    input && input.audience, input && input.extra,
    p && p.name, p && p.cat, p && p.catLabel, p && p.formLabel, (p && p.core) || ''
  ].filter(Boolean).join(' ');
}

// 关键词一个都没命中时的品类兜底：这一张表保证「26 个品类没有一个是盲区」。
// 没有它，没命中关键词的商品会统一落到情绪表第一条（治愈），
// 结果遥控车、红酒、绘本全被拍成同一种慢镜头——这就是最典型的「一套模板套所有」。
const EMOTION_BY_CAT = {
  stress: 'crazy', toy: 'surprise', festival: 'ritual', gift: 'surprise',
  cleaning: 'focus', textile: 'heal',
  // 第 73 条（06c liquor）：仪式感只对宴请/送礼成立，朋友小聚要欢乐、独酌要治愈。
  // 兜底改成 heal（覆盖 solo + friends 两大主力），宴请由场合层覆盖回 ritual。
  liquor: 'heal',
  // 第 73 条（06c book）：没人冲着「专注」买小说。兜底 heal，练字/教辅由场合覆盖 focus。
  book: 'heal',
  jewelry: 'flex', eyewear: 'flex', pet: 'cute', maternal: 'safe',
  health: 'safe', sports: 'safe',
  // 第 73 条（06b tool）：safe 是母婴/保健的语义，被借来当工具兜底 ——
  // 电钻落「安全感」会拍成温吞的说明书片，丢掉利落与成就感。
  tool: 'focus',
  car: 'safe',
  // 第 73 条（06c appliance）：surprise 只对「自己会动」的扫地机成立，
  // 家电真正的爽点是「脏变净、乱变齐」的专注看效果。
  appliance: 'focus',
  digital: 'focus', office: 'focus', kitchen: 'focus',
  // 第 73 条（06b food）：heal 会把零食拍成慢悠悠的治愈片，食品出单靠的是馋与欢乐。
  food: 'joy', beauty: 'flex', apparel: 'flex', home: 'heal', drinkware: 'heal',
  mask: 'charm',  // 第 72 条：面具的兜底调性
  // 第 73 条：04 §4 要求显式补 garden（06c 定死 heal，显式化现状、零行为变化）
  garden: 'heal'
};

// ------------------------------------------------------------
//  形态 × 调性适配（第 40 条）
//
//  「形态」决定怎么拍，「调性」决定凭什么让人看完，两者必须兼容：
//  选了「电影感广告」还配「发疯解压」，提示词自己就会打架，模型只能二选一。
//  这里给每种形态排两个最搭的情绪 + 一组最搭的梗型，手动指定形态时也能自动适配。
// ------------------------------------------------------------
const FORMAT_EMOTION = {
  street: ['flex', 'heal'],
  pov: ['focus', 'surprise'],
  ugc: ['safe', 'heal'],
  skit: ['surprise', 'heal'],
  interview: ['social', 'surprise'],
  ootd: ['flex', 'social', 'charm', 'elegant'],
  food: ['focus', 'heal'],
  test: ['safe', 'surprise'],
  beforeafter: ['focus', 'money'],
  roomtour: ['heal', 'flex'],
  cinematic: ['flex', 'nostalgia', 'charm', 'mystery'],
  pet: ['cute', 'heal'],
  travel: ['heal', 'flex'],
  tutorial: ['focus', 'money'],
  abstract: ['crazy', 'rebel'],
  meme: ['social', 'rebel'],
  twist: ['surprise', 'heal'],
  festival: ['ritual', 'surprise'],
  stack: ['money', 'social'],
  myth: ['safe', 'focus'],
  problem: ['safe', 'surprise'],
  skeptic: ['safe', 'surprise'],
  unbox: ['surprise', 'cute'],
  versus: ['focus', 'money'],
  routine: ['heal', 'focus'],
  receipt: ['money', 'safe'],
  fiveways: ['surprise', 'money'],
  teardown: ['focus', 'safe'],
  blind: ['surprise', 'social'],
  stopmotion: ['cute', 'crazy'],
  asmr: ['focus', 'heal'],
  factory: ['safe', 'money'],
  reply: ['safe', 'social'],
  budget: ['money', 'focus'],
  shield: ['safe', 'surprise'],
};

// 视觉钩子也要跟形态合拍：电影感广告给「极近质感/点亮一瞬」，堆量给「堆量暴击」，
// 否则第一镜会出现「电影感光影 + 手掌按压回弹」这种两套语言。
const FORMAT_VHOOK = {
  street: ['human', 'push'],
  pov: ['handonly', 'push'],
  ugc: ['handonly', 'macro'],
  skit: ['human', 'burst'],
  interview: ['human', 'handonly'],
  ootd: ['macro', 'human'],
  food: ['macro', 'burst'],
  test: ['burst', 'split'],
  beforeafter: ['split', 'before'],
  roomtour: ['point', 'human'],
  cinematic: ['macro', 'point'],
  pet: ['handonly', 'human'],
  travel: ['human', 'macro'],
  tutorial: ['handonly', 'macro'],
  abstract: ['absurd', 'squish'],
  meme: ['loop3', 'absurd'],
  twist: ['before', 'burst'],
  festival: ['ritual', 'point'],
  stack: ['stack', 'macro'],
  myth: ['split', 'before'],
  problem: ['before', 'handonly'],
  skeptic: ['handonly', 'macro'],
  unbox: ['macro', 'push'],
  versus: ['split', 'before'],
  routine: ['human', 'point'],
  receipt: ['stack', 'macro'],
  fiveways: ['burst', 'point'],
  teardown: ['macro', 'split'],
  blind: ['before', 'split'],
  stopmotion: ['absurd', 'loop3'],
  asmr: ['macro', 'squish'],
  factory: ['macro', 'human'],
  reply: ['handonly', 'human'],
  budget: ['stack', 'split'],
  shield: ['burst', 'macro'],
};

const FORMAT_TREND = {
  street: ['identity', 'timeslip'],
  pov: ['counter', 'scale'],
  ugc: ['workplace', 'mimic'],
  skit: ['identity', 'scale'],
  interview: ['counter', 'mimic'],
  ootd: ['scale', 'identity'],
  food: ['scale', 'personify'],
  test: ['counter', 'scale'],
  beforeafter: ['counter', 'deadpan'],
  roomtour: ['personify', 'timeslip'],
  cinematic: ['timeslip', 'scale'],
  pet: ['personify', 'overpolite'],
  travel: ['timeslip', 'identity'],
  tutorial: ['counter', 'everything'],
  abstract: ['deadpan', 'loop'],
  meme: ['mimic', 'timeslip'],
  twist: ['counter', 'identity'],
  festival: ['timeslip', 'overpolite'],
  stack: ['everything', 'scale'],
  myth: ['counter', 'mimic'],
  problem: ['counter', 'workplace'],
  skeptic: ['counter', 'deadpan'],
  unbox: ['counter', 'timeslip'],
  versus: ['counter', 'scale'],
  routine: ['timeslip', 'identity'],
  receipt: ['counter', 'timeslip'],
  fiveways: ['everything', 'counter'],
  teardown: ['counter', 'scale'],
  blind: ['counter', 'mimic'],
  stopmotion: ['loop', 'personify'],
  asmr: ['deadpan', 'personify'],
  factory: ['counter', 'workplace'],
  reply: ['counter', 'mimic'],
  budget: ['counter', 'scale'],
  shield: ['counter', 'workplace'],
};

// 与形态天然冲突的梗型：强拧在一起会让画面变成两套逻辑
const FORMAT_TREND_AVOID = {
  cinematic: ['loop', 'deadpan', 'overpolite', 'everything'],
  food: ['workplace', 'personify'],
  test: ['personify', 'overpolite'],
  myth: ['loop', 'everything'],
  festival: ['loop', 'caption'],
  travel: ['workplace'],
  ootd: ['personify'],
  stopmotion: ['workplace', 'mimic'],
  asmr: ['everything', 'mimic'],
  factory: ['loop', 'personify'],
  budget: ['loop', 'deadpan'],
};

function affinityOf(format, key) {
  const list = (key === 'trend' ? FORMAT_TREND : FORMAT_EMOTION)[(format && format.key) || ''] || [];
  // 手动指定形态时，调性必须跟着形态走：权重给到 12，压得过卖点里的强触发词
  return list.map((k, i) => ({ k, w: i === 0 ? 12 : 5 }));
}

function pickEmotion(input, p, variant = 0, format = null) {
  // 第 72 条：面具的调性就是「魅惑氛围」，不走卖点关键词打分 ——
  // 否则「手工彩绘」会被优越感抢走、「羽毛」会被治愈抢走，又变回一条干净的展示片。
  if (MASK.isMask(input)) {
    const charm = EMOTIONS.find(e => e.key === 'charm');
    if (charm) return charm;
  }
  // 第 73 条：场合层的情绪候选优先于关键词打分（舞会→魅惑/神秘/优雅，家宴→温暖…）。
  // 手动指定了形态时听用户的（形态决定调性），这里只在自动/自由形态下生效。
  const occ = p && p.occasion;
  if (occ && occ.emotions && occ.emotions.length && (!input.formatKey || input.formatKey === 'free')) {
    const list = occ.emotions.map(k => EMOTIONS.find(e => e.key === k)).filter(Boolean);
    if (list.length) return list[(Math.abs(parseInt(variant, 10) || 0)) % list.length];
  }
  const text = textOf(input, p);
  // 第 73 条（06c §玩具 · 第 10 条断言）：慢回弹类偏 heal —— 看着它自己慢慢鼓回来是治愈，
  // 用 crazy 的快节奏梗型会把它拍成发疯片。只在自动 / 自由形态下生效（手动选形态时听用户的）。
  // 「软糯」单独出现多半在说吃的，必须同时有玩具/解压语境才算，避免把糯米糕判成治愈玩具。
  if (!input.formatKey || input.formatKey === 'free') {
    const nm = `${String(input.name || '')} ${String((p && p.name) || '')}`;
    const softHit = /慢回弹|捏捏乐|squishy|糯叽叽/i.test(text)
      || (/软糯/.test(nm) && /玩具|解压|捏|摆件|手办/.test(text));
    if (softHit) {
      const soft = EMOTIONS.find(e => e.key === 'heal');
      if (soft) return soft;
    }
  }
  const aff = affinityOf(format, 'emotion');
  let best = null;
  for (const e of EMOTIONS) {
    let score = 0;
    if (e.trigger.test(text)) {
      // 商品/卖点命中的词越多越优先；一个命中词 = 6 分，两个 = 7 分……
      score += 6 + (e.trigger.source.match(/\|/g) || []).length * 0.5;
    }
    const a = aff.find(x => x.k === e.key);
    if (a) score += a.w;
    // 形态已定时，不在适配表里的情绪要扣分：否则「电影感广告」会被卖点里的
    // 「解压」强行拉成发疯片，画面语言和调性互相打架。
    else if (aff.length) score -= 6;
    if (!score) continue;
    if (!best || score > best.score) best = { e, score };
  }
  if (best) return best.e;
  const catKey = EMOTION_BY_CAT[(p && p.cat) || ''];
  const catEmo = EMOTIONS.find(e => e.key === catKey);
  // 兜底也要让位于形态：手动选了电影感广告，就不该因为品类是解压玩具而发疯
  if (aff.length) {
    const hit = catEmo && aff.some(x => x.k === catEmo.key);
    if (hit) return catEmo;
    return EMOTIONS.find(e => e.key === aff[0].k) || catEmo || EMOTIONS[0];
  }
  return catEmo || EMOTIONS[0];
}

function pickTrend(input, p, emotion, variant = 0, format = null) {
  const text = textOf(input, p);
  const cat = (p && p.cat) || '';
  const avoid = FORMAT_TREND_AVOID[(format && format.key) || ''] || [];
  let hits = TRENDS.filter(t => t.fit.includes(cat) && avoid.indexOf(t.key) < 0);
  if (!hits.length) hits = TRENDS.filter(t => avoid.indexOf(t.key) < 0);
  if (hits.length) {
    // 先看形态：形态自带的梗型优先，画面才和拍法一致
    const fAff = affinityOf(format, 'trend');
    for (const a of fAff) {
      const hit = hits.find(t => t.key === a.k);
      if (hit) return hit;
    }
    // 情绪本身有倾向时优先它
    const prefer = {
      crazy: ['loop', 'deadpan', 'everything'],
      rebel: ['deadpan', 'overpolite', 'loop'],
      ritual: ['timeslip', 'overpolite', 'personify'],
      flex: ['scale', 'timeslip', 'deadpan'],
      money: ['everything', 'counter', 'identity'],
      focus: ['counter', 'deadpan', 'loop'],
      heal: ['personify', 'workplace', 'timeslip'],
      cute: ['personify', 'overpolite', 'deadpan'],
      surprise: ['deadpan', 'scale', 'counter'],
      nostalgia: ['timeslip', 'mimic', 'personify'],
      charm: ['gaze', 'counter'],   // 第 72 条：面具走眼神叙事
      social: ['loop', 'everything', 'scale'],
      safe: ['counter', 'mimic', 'deadpan']
    }[emotion && emotion.key] || [];
    for (const k of prefer) {
      const hit = hits.find(t => t.key === k);
      if (hit) return hit;
    }
    // 第 73 条：重抽（variant>0）时在可用梗型池里错峰轮换，
    // 否则同一产品连跑三版会拿到同一个梗型，「换了一版」只是换了光。
    const n = Math.abs(parseInt(variant, 10) || 0);
    return hits[n % hits.length] || hits[0];
  }
  // 品类没覆盖到：允许「万物皆可」这种通用梗型
  const any = TRENDS.find(t => t.key === 'everything');
  return any || TRENDS[0];
}

function pickVHook(input, p, emotion, format = null, variant = 0) {
  // 第 72 条：面具固定用「眼神开场」，不跟着形态走 ——
  // 电影感形态配的「极近质感」会写成绒毛 / 水珠 / 金属反光，和半张脸在暗处完全不是一件事。
  if (MASK.isMask(input)) {
    const g = VHOOKS.find(v => v.key === 'gazefirst');
    if (g) return g;
  }
  // 第 73 条（08 §四 第 ① 槽）：钩子按 variant 轮换，但**不许跳出「这条片子拍得出来」的范围**。
  // 池子按优先级堆：形态指定 → 关键词命中 → 情绪兜底；去重后按 variant 取第 n 个。
  // variant 0 取 pool[0]，与改造前完全一致（回归基线不动）。
  const pool = [];
  const push = (v) => { if (v && !pool.some(x => x.key === v.key)) pool.push(v); };
  for (const k of (FORMAT_VHOOK[(format && format.key) || ''] || [])) push(VHOOKS.find(v => v.key === k));
  const text = textOf(input, p);
  for (const v of VHOOKS.filter(x => x.fit.test(text))) push(v);
  const byEmotion = {
    crazy: 'absurd', rebel: 'absurd', ritual: 'ritual', flex: 'macro',
    money: 'stack', focus: 'split', heal: 'squish', cute: 'handonly', charm: 'handonly',
    surprise: 'burst', nostalgia: 'macro', social: 'loop3', safe: 'burst',
    elegant: 'macro', joy: 'loop3', warm: 'human', mystery: 'gazefirst'
  }[emotion && emotion.key];
  push(VHOOKS.find(v => v.key === byEmotion));
  if (!pool.length) return VHOOKS[0];
  // 同品类不同商品的起点错开，一批出片才不会五条同一个开场；同一件商品重跑恒定。
  return pool[SEED.at(input, variant, pool.length, 1)];
}

/**
 * 叙事角度（08 §四 第 ③ 槽）：锚点定池，池内按 variant 轮换。
 * 锚点跟情绪走 —— 解决麻烦的情绪走痛点锚，其余走欲望锚。
 */
function pickAngle(input, p, emotion, variant = 0) {
  const PAIN = ['heal', 'safe', 'focus', 'money'];
  const anchorKey = PAIN.includes(emotion && emotion.key) ? 'pain' : 'desire';
  const anchor = ANCHORS[anchorKey];
  const list = anchor.pool.map(k => ANGLES.find(a => a.key === k)).filter(Boolean);
  if (!list.length) return ANGLES[0];
  return list[SEED.at(input, variant, list.length, 3)];
}

function pickRhythm(format, emotion) {
  const energy = (format && format.energy) || 'fast';
  const hits = RHYTHMS.filter(r => r.fit.includes(energy));
  if (!hits.length) return RHYTHMS[0];
  // 治愈/专注类不要「渐进加速」，其它都可以
  // 第 72 条：魅惑氛围也是慢的 —— 走脉冲式（每 4-6 秒一个小高潮），不要一路加速到高潮。
  if (emotion && emotion.key === 'charm') {
    return RHYTHMS.find(r => r.key === 'pulse') || hits[0];
  }
  if (emotion && (emotion.key === 'heal' || emotion.key === 'focus')) {
    const calm = hits.find(r => r.key === 'pulse') || hits[0];
    return calm;
  }
  return hits[0];
}

function pickHookLine(input, p) {
  const text = textOf(input, p);
  const map = [
    { re: /清洁|去污|除螨|油污|擦|洗/, key: 'pain' },
    { re: /解压|搞怪|抽象|沙雕|玩具/, key: 'suspense' },
    { re: /平价|性价比|学生|宿舍|大容量/, key: 'benefit' },
    { re: /婴儿|宝宝|孕妇|安全|防/, key: 'identity' },
    { re: /轻奢|高端|质感|珠宝|手工/, key: 'counter' },
    { re: /续航|容量|小时|天|kg|倍|%/, key: 'data' }
  ];
  let key = 'pain';
  for (const m of map) { if (m.re.test(text)) { key = m.key; break; } }
  const group = HOOK_LINES.find(g => g.key === key) || HOOK_LINES[0];
  return { kind: group.label, line: group.lines[0] };
}

/**
 * 组装一条片子的内容调性
 * @returns {{emotion,trend,vhook,rhythm,hook,reason}}
 */
function styleOf(input = {}, p = {}, format = null) {
  const emotion = pickEmotion(input, p, input.variant, format);
  const trend = pickTrend(input, p, emotion, input.variant, format);
  const vhook = pickVHook(input, p, emotion, format, input.variant);
  const angle = pickAngle(input, p, emotion, input.variant);
  const rhythm = pickRhythm(format, emotion);
  const hook = pickHookLine(input, p);
  // 为什么是这套调性：优先用命中规则的说明；手动指定形态时，说清「形态决定调性」
  const text = textOf(input, p);
  const rule = STYLE_RULES.find(r => (!r.gate || (r.gate === 'mask' && MASK.isMask(input))) && r.re.test(text));
  const manual = !!(format && (format.key === 'free' || (input && input.formatKey)));
  let reason = (rule && rule.why) || `这类商品的决策动机是「${emotion.want}」`;
  if (manual && format && format.name) {
    reason = `形态「${format.name}」决定了这条片子的调性走「${emotion.label}」——${emotion.want}`;
  }
  return { emotion, trend, vhook, rhythm, hook, reason, angle };
}

/** 提示词里的【内容调性】整段 */
function styleLines(style, ctx = {}) {
  const goods = ctx.goods || '商品';
  const L = [];
  L.push(`这条片子的调性：${style.emotion.label} × ${style.trend.label}（${style.vhook.label}开场）`);
  L.push(`为什么这么定：${style.reason}`);
  L.push(`观众要的情绪：${style.emotion.want}`);
  L.push(`情绪怎么演出来：${style.emotion.act}`);
  L.push(`梗型怎么用：${style.trend.how}`);
  L.push(`落到画面：${style.trend.act}`);
  if (style.angle) L.push(`叙事角度：${style.angle.label}——${style.angle.how}`);
  L.push(`前 1.6 秒的视觉钩子：${style.vhook.text}`);
  L.push(`节奏：${style.rhythm.label}——${style.rhythm.how}`);
  L.push(`声音：${style.emotion.sound}`);
  L.push(`这一条的忌讳：${style.emotion.risk}；${style.trend.ban}`);
  return L;
}

/** 给豆包「写脚本」用的调性简报（不出现【】标题，都是自然句） */
function briefLines(style) {
  return [
    `内容调性要走「${style.emotion.label}」这一路：${style.emotion.want}。`,
    `${style.emotion.act}。`,
    `结构上借「${style.trend.label}」：${style.trend.how}。`,
    `开场第一个画面必须有视觉钩子：${style.vhook.text}。`,
    `节奏按「${style.rhythm.label}」走：${style.rhythm.how}。`,
    `声音：${style.emotion.sound}。`,
    `不要碰这些：${style.emotion.risk}；${style.trend.ban}。`
  ];
}

function complianceLines() {
  return COMPLIANCE.slice();
}

module.exports = {
  EMOTION_BY_CAT,
  EMOTIONS, TRENDS, VHOOKS, HOOK_LINES, RHYTHMS, COMPLIANCE, STYLE_RULES,
  ANCHORS, ANGLES,
  pickEmotion, pickTrend, pickVHook, pickAngle, pickRhythm, pickHookLine,
  styleOf, styleLines, briefLines, complianceLines
};
