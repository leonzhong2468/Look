// ============================================================
//  场合层（第 73 条，2026-12-04）
//  ------------------------------------------------------------
//  病根：品类桶里没有「场合」这一维。面具被 CAT_LOCK 锁成 festival，
//  唯一形态的 scene 写死「节庆布置角」，调性兜底「仪式感」——
//  于是「舞会面具」也长成圣诞片。这不是某条规则写错，是缺一层。
//
//  本层的定位（红线，别越界）：
//   · 只给「候选组 + 按 variant 轮换」，不做新锁死（第 59 条教训）；
//   · 用户手填 scene 仍最高优先，本层不覆盖；
//   · 场合词只定场合，不改品类判定（CAT_LOCK 只吃商品名+品类）；
//   · 判不准落品类默认场合；品类默认是 daily 的，等于零侵入。
//
//  数据来源：04 §1（8 个基础场合）、06a（穿戴美妆/鞋）、
//  06b（家居/厨房/杯壶/食品）、06c（数码/玩具/宠物/酒水/图书/礼品/
//  运动/珠宝/眼镜）。三份表里标「可保留」的场景都放在候选组第 0 位，
//  所以默认那一版画面和改造前逐字一致，只有重抽（variant+1）才换景。
// ============================================================
const MASK = require('./mask');
const SEED = require('./seed');

// ---- 情绪 key 兼容：viral 里没有的 key 一律回落到语义最近的已有 key ----
// （satisfy/joy/warm 已存在；elegant/mystery 由第 73 条新增，见 viral.js）
const EMO_ALIAS = { satisfy: 'focus', '': '' };

/**
 * 场合定义。key 用 `品类:场合` 形式，同名场合在不同品类下场景不同
 * （apparel 的通勤是衣服，digital 的通勤是耳机）。
 * scenes[0] 是改造前的原句（可保留的条目），保证默认零变化。
 */
const DEFS = {
  // ================= 第一批：04 §1.2 的 8 个基础场合 =================
  'ball': {
    label: '舞会晚宴',
    scenes: [
      '昏暗的室内一角：一面旧镜子或一扇夜里的窗，背景是压暗的墙面和一点家具轮廓；远处有舞会的烛光与吊灯虚化',
      '化装舞会大厅的廊柱边，身后是缓慢走动的人群剪影与烛光吊灯，近处只有一盏壁灯照到脸上',
      '酒店宴会厅一侧的落地窗前，窗外是城市夜景，室内只留一盏暖灯，背景压到只剩轮廓'
    ],
    person: { gender: '女性', age: '22-32 岁', makeup: '精致眼妆，唇色偏红', dress: '晚礼服或修身连衣裙', vibe: '从容，带一点神秘感' },
    emotions: ['charm', 'mystery', 'elegant'],
    cameraPref: '慢推、环绕慢镜'
  },
  'halloween': {
    label: '万圣恐怖',
    scenes: [
      '万圣派对现场，紫橙色灯光，南瓜灯和主题布置，背景人群虚化',
      '暗色主题酒吧，干冰雾气贴着地面，霓虹灯牌在背景里虚化'
    ],
    person: { gender: '不限', age: '20-30 岁', makeup: '主题妆造', dress: '深色系服装', vibe: '玩心重，带点惊悚感' },
    emotions: ['surprise', 'charm'],
    cameraPref: '突然凑近、快推'
  },
  'christmas': {
    label: '圣诞新年',
    scenes: [
      '室内暖光下的节庆布置角，墙上有灯串和挂饰',
      '有节日布置的真实空间：灯串、松枝、礼物盒；暖光为主'
    ],
    person: { gender: '不限', age: '22-35 岁', makeup: '日常精致妆', dress: '节日感的毛衣或外套', vibe: '温暖、有仪式感' },
    emotions: ['ritual', 'elegant'],
    cameraPref: '慢推、暖光特写'
  },
  'birthday': {
    label: '生日派对',
    scenes: [
      '生日派对布置区，气球墙和蛋糕桌，朋友在背景里说笑',
      '餐厅包间，桌上摆着蛋糕和礼物'
    ],
    person: { gender: '女性为主', age: '20-30 岁', makeup: '日常精致妆', dress: '浅色连衣裙或日常好看穿搭', vibe: '开心、被围着庆祝' },
    emotions: ['joy', 'surprise'],
    cameraPref: '手持、环绕'
  },
  'kids': {
    label: '儿童场景',
    scenes: [
      '儿童生日派对现场，彩色气球和卡通布置',
      '幼儿园活动室，明亮自然光'
    ],
    person: { gender: '儿童或家长', age: '5-10 岁', makeup: '无', dress: '日常服装', vibe: '活泼' },
    emotions: ['joy', 'safe'],
    cameraPref: '低机位、跟随'
  },
  'stage': {
    label: '舞台 Cos',
    scenes: [
      '舞台侧幕边，追光扫过，背景全暗',
      '漫展现场展位前，人流在背景虚化'
    ],
    person: { gender: '不限', age: '18-28 岁', makeup: '角色妆造', dress: '与角色一致的服装', vibe: '还原、自信' },
    emotions: ['surprise', 'flex'],
    cameraPref: '推镜、定格'
  },
  'wedding': {
    label: '婚礼',
    scenes: [
      '婚礼宴会厅，鲜花与纱幔布置，暖白光',
      '户外草坪婚礼一角，午后阳光'
    ],
    person: { gender: '女性', age: '24-32 岁', makeup: '精致新娘妆或伴娘妆', dress: '礼服', vibe: '优雅、幸福' },
    emotions: ['elegant', 'charm'],
    cameraPref: '环绕慢镜'
  },
  'daily': { label: '日常', scenes: [], person: null, emotions: [], cameraPref: '' },

  // ================= 06a：服装 / 美妆 / 母婴 / 家纺 / 鞋 =================
  'apparel:commute': {
    label: '通勤',
    scenes: [
      '浅米色室内空间，背景干净留白',
      '写字楼电梯间与工位旁，背景是玻璃与走廊',
      '地铁站台与街口，人流在背景虚化'
    ],
    person: { gender: '女性为主', age: '25-35 岁', makeup: '通勤淡妆', dress: '商品本体 + 简洁配饰，不另加抢眼单品', vibe: '利落、赶时间但体面' },
    emotions: ['flex', 'focus'],
    cameraPref: '手持跟拍、快步运镜'
  },
  'apparel:date': {
    label: '约会',
    scenes: [
      '有自然光的室内（卧室/落地窗前）+ 街角，背景干净',
      '咖啡馆靠窗位，桌上有两只杯子',
      '城市街角与橱窗前，傍晚的光'
    ],
    person: { gender: '女性', age: '22-32 岁', makeup: '精致日常妆，唇色提气色', dress: '商品本体，头发自然披散或低马尾', vibe: '自信、带一点小得意' },
    emotions: ['social', 'flex'],
    cameraPref: '慢推、半身环绕'
  },
  'apparel:evening': {
    label: '宴会礼服',
    scenes: [
      '宴会厅入口与签到墙，暖光与花艺在背景',
      '酒店大堂旋转楼梯，吊灯在画面上方',
      '酒会人群边缘，背景是虚化的礼服与杯盏'
    ],
    person: { gender: '女性', age: '24-35 岁', makeup: '晚宴妆，眼妆与唇色都到位', dress: '商品本体 + 细高跟与小手包', vibe: '从容、是全场好看的那一挂' },
    emotions: ['elegant', 'flex'],
    cameraPref: '环绕慢镜、慢推'
  },
  'apparel:sport': {
    label: '运动穿着',
    scenes: [
      '健身房器械区，镜面与器械在背景',
      '小区跑道与公园步道，清晨的光',
      '瑜伽垫上的居家训练角，客厅一角'
    ],
    person: { gender: '不限', age: '22-35 岁', makeup: '素颜或运动淡妆，头发扎起', dress: '商品本体 + 运动鞋', vibe: '有力量感、呼吸感' },
    emotions: ['focus', 'safe'],
    cameraPref: '手持跟拍、动态运镜'
  },
  'apparel:homewear': {
    label: '家居服',
    scenes: [
      '卧室床边与衣柜前，晨光从窗帘缝进来',
      '客厅沙发窝着，毯子搭在扶手上',
      '清晨的洗手台前，镜子里有暖光'
    ],
    person: { gender: '女性为主', age: '24-35 岁', makeup: '素颜或刚卸完妆', dress: '商品本体，赤脚或穿居家拖', vibe: '放松、刚下班/刚起床的松弛' },
    emotions: ['heal'],
    cameraPref: '固定机位慢镜、生活流手持'
  },
  'beauty:vanity': {
    label: '日常梳妆',
    scenes: [
      '浅色大理石台面，配一支干花与玻璃托盘',
      '晨间浴室洗手台，台面有水渍与自然光',
      '睡前卧室床头柜旁，暖黄夜灯'
    ],
    person: { gender: '女性为主', age: '24-35 岁', makeup: '护肤段素颜、上妆段逐步完成', dress: '家居服或浴袍', vibe: '专注、享受这几分钟' },
    emotions: ['ritual', 'heal'],
    cameraPref: '固定机位、微距特写'
  },
  'beauty:date-makeup': {
    label: '约会晚妆',
    scenes: [
      '梳妆台前，灯光偏暖，镜前是出门前的最后一镜',
      '餐厅洗手间补妆一瞬，镜面反射',
      '车内副驾补妆，后视镜里是脸'
    ],
    person: { gender: '女性', age: '22-32 岁', makeup: '完整晚妆，眼妆唇色是重点', dress: '约会穿搭（连衣裙或精致上装）', vibe: '自信、期待、带一点魅惑' },
    emotions: ['social', 'flex'],
    cameraPref: '慢推、镜面反射镜头'
  },
  'beauty:outdoor': {
    label: '户外暴晒',
    scenes: [
      '夏日街面强光下，树荫与暴晒的交界',
      '骑行路上，头盔下只露出口罩',
      '海边或户外步道，阳光直射'
    ],
    person: { gender: '不限', age: '22-35 岁', makeup: '淡妆或无', dress: '防晒外套或通勤装', vibe: '赶路、怕晒' },
    emotions: ['safe', 'focus'],
    cameraPref: '手持、强光逆光'
  },
  'beauty:stage-makeup': {
    label: '舞台写真',
    scenes: [
      '化妆间镜前，灯泡镜一圈暖光',
      '摄影棚灰背景前，一盏柔光箱',
      '漫展现场补妆区，人流虚化'
    ],
    person: { gender: '不限', age: '18-30 岁', makeup: '舞台/角色妆造，妆感明确', dress: '演出服或角色服装', vibe: '表现欲强、对着镜头不怯' },
    emotions: ['flex', 'surprise'],
    cameraPref: '推镜、定格特写'
  },
  'maternal:night-care': {
    label: '夜间照护',
    scenes: [
      '卧室床边只开一盏小夜灯，暖暗光',
      '婴儿床旁，月光从窗帘缝进来',
      '床头小夜灯下冲奶，桌面只亮一小片'
    ],
    person: { gender: '妈妈为主', age: '26-35 岁', makeup: '素颜', dress: '睡衣家居服，头发随意扎起', vibe: '困但温柔，动作放到最轻' },
    emotions: ['heal', 'safe'],
    cameraPref: '固定机位、极慢推'
  },
  'textile:bedroom': {
    label: '卧室',
    scenes: [
      '卧室：一张铺好的床、木质床头、窗口自然光斜入',
      '学生宿舍上下铺，床帘半拉',
      '儿童房，床品配玩偶与小夜灯'
    ],
    person: { gender: '女性为主', age: '25-40 岁', makeup: '素颜', dress: '睡衣家居服', vibe: '放松、想躺平，像刚下班回到家' },
    emotions: ['heal'],
    cameraPref: '固定机位、慢推'
  },
  'textile:dark': {
    label: '遮光隔热',
    scenes: [
      '真实卧室或客厅窗前，白天有强光从窗外进入',
      '卧室窗边，窗外是正午的强光，室内一侧偏暗'
    ],
    person: { gender: '不限', age: '25-40 岁', makeup: '无', dress: '家居服', vibe: '想把光挡在外面，动作利落' },
    emotions: ['focus'],
    cameraPref: '固定机位、明暗对比'
  },
  'textile:living': {
    label: '客厅软装',
    scenes: [
      '客厅沙发一角，午后光，茶几上有书和水杯',
      '窗边单人沙发，毯子搭在扶手上'
    ],
    person: { gender: '女性为主', age: '25-40 岁', makeup: '素颜', dress: '睡衣家居服', vibe: '窝着不想动' },
    emotions: ['heal'],
    cameraPref: '慢推、浅景深'
  },
  'apparel:sport-shoe': {
    label: '运动场',
    scenes: [
      '小区跑道或公园步道，清晨光',
      '篮球场边，水泥地与球网虚化',
      '山间步道入口，碎石路面'
    ],
    person: { gender: '按鞋款', age: '20-35 岁', makeup: '素颜，头发扎起（女款）', dress: '运动服或速干 T恤 + 运动裤/短裤', vibe: '有劲、呼吸感、准备动起来' },
    emotions: ['focus', 'safe'],
    cameraPref: '低机位跟拍、动态运镜'
  },
  'apparel:commute-shoe': {
    label: '通勤街面',
    scenes: [
      '浅色木地板，背景留白',
      '写字楼门口台阶，人流虚化',
      '城市人行道，日常光'
    ],
    person: { gender: '按鞋款', age: '25-38 岁', makeup: '通勤淡妆（女款）/ 无（男款）', dress: '通勤正装或简约日常装', vibe: '利落、赶路中' },
    emotions: ['flex', 'focus'],
    cameraPref: '手持跟拍、低机位'
  },
  'apparel:date-shoe': {
    label: '女鞋造型',
    scenes: [
      '咖啡馆门口街角，地面干净',
      '商场橱窗前的地面与台阶',
      '餐厅包间外走廊，暖光地毯'
    ],
    person: { gender: '女性', age: '22-35 岁', makeup: '精致日常妆', dress: '裙装或修身裤装，与鞋同色系', vibe: '自信、步子放慢让人看见鞋' },
    emotions: ['social', 'flex'],
    cameraPref: '低机位、慢推'
  },
  'apparel:home-shoe': {
    label: '居家拖鞋',
    scenes: [
      '玄关地垫 / 客厅木地板 / 浴室门口，地面干净干燥',
      '卧室床边，脚一落地就踩到的位置'
    ],
    person: { gender: '不限', age: '22-35 岁', makeup: '无', dress: '居家短裤或宽松长裤', vibe: '刚回家/刚洗完澡的松弛' },
    emotions: ['heal'],
    cameraPref: '固定机位、低机位'
  },
  'apparel:out-slipper': {
    label: '外穿拖',
    scenes: [
      '玄关门口 / 夏日街边的阴凉处，地面干净',
      '小区门口与楼下街道，夏日光',
      '海边沙滩与冲脚的水龙头旁'
    ],
    person: { gender: '不限', age: '22-35 岁', makeup: '无', dress: '短裤或夏日日常装', vibe: '松弛、踩着就走' },
    emotions: ['heal', 'social'],
    cameraPref: '手持、低机位跟脚'
  },

  // ================= 06b：家居 / 厨房 / 杯壶 / 食品 =================
  'home:nook': {
    label: '氛围角落',
    scenes: [
      '卧室床头柜，旁边有一本翻开的书，窗边透进薄光',
      '客厅沙发边的边几上，晚间只开这一盏暖光',
      '玄关柜面上，进门第一眼的位置，旁边挂着钥匙'
    ],
    person: { gender: '女性为主', age: '26-36 岁', makeup: '居家淡妆或素颜', dress: '浅色针织家居服', vibe: '放松、享受独处' },
    emotions: ['heal', 'elegant'],
    cameraPref: '慢推、浅景深'
  },
  'home:tidy': {
    label: '收纳整理',
    scenes: [
      '浅色衣柜前，柜门打开，衣物按类叠放',
      '玄关换鞋凳旁，出门前的杂物都归了位',
      '儿童房玩具角，玩具从满地变成一筐'
    ],
    person: { gender: '不限', age: '28-40 岁', makeup: '无', dress: '家居服，袖子挽起', vibe: '利落、有掌控感' },
    emotions: ['focus'],
    cameraPref: '俯拍全景 → 手部特写'
  },
  'kitchen:banquet': {
    label: '上桌家宴',
    scenes: [
      '浅木餐桌，铺一块亚麻餐垫，窗光从侧面落进来',
      '中式圆桌家宴，菜一道道端上桌，热气在灯下升起',
      '周末朋友小聚的餐桌，菜摆满了，杯子碰在一起'
    ],
    person: { gender: '不限', age: '28-40 岁', makeup: '日常妆', dress: '素色衬衫，袖口挽起', vibe: '好客、把饭做漂亮的成就感' },
    emotions: ['elegant', 'heal'],
    cameraPref: '俯拍摆盘 → 侧面慢推'
  },
  'kitchen:quickmeal': {
    label: '一人食',
    scenes: [
      '出租屋的小厨房，灶台只够放一口锅',
      '宿舍书桌旁的小电锅，窗外是晚自习后的夜色',
      '加班回家后的厨房，只开了一盏灶台灯'
    ],
    person: { gender: '不限', age: '22-30 岁', makeup: '无', dress: '下班家居服', vibe: '疲惫但想吃口热的' },
    emotions: ['heal'],
    cameraPref: '手持 pov'
  },
  'drinkware:office': {
    label: '办公工位',
    scenes: [
      '原木桌面，旁有亚麻布与窗边自然光',
      '办公桌一角，电脑屏幕在背景虚化，杯子立在鼠标手边',
      '会议室长桌边，笔记本和杯子并排'
    ],
    person: { gender: '不限', age: '24-35 岁', makeup: '日常通勤妆或无', dress: '衬衫或针织衫', vibe: '忙碌里偷一口热水的松弛' },
    emotions: ['focus', 'heal'],
    cameraPref: 'pov 手持、桌面俯拍'
  },
  'drinkware:commute-cup': {
    label: '通勤车内',
    scenes: [
      '浅色书桌或车内杯架，光线明亮',
      '车内杯架里，杯子随着车身轻晃，窗外街景流动',
      '地铁站台等车时拎在手里，包挂在肩上'
    ],
    person: { gender: '不限', age: '22-35 岁', makeup: '通勤妆', dress: '通勤外套', vibe: '赶时间但稳当' },
    emotions: ['safe', 'focus'],
    cameraPref: '手持晃动感 pov'
  },
  'drinkware:outdoor': {
    label: '户外露营',
    scenes: [
      '露营桌上，帐篷在背景，杯子旁是刚煮好的水壶',
      '山间休息点，杯子立在石头上，远景是山路',
      '公园野餐垫边，杯子插在草地旁的包侧袋'
    ],
    person: { gender: '不限', age: '25-40 岁', makeup: '无', dress: '户外冲锋衣或休闲装', vibe: '松弛、晒着太阳' },
    emotions: ['heal', 'joy'],
    cameraPref: '自然光慢推'
  },
  'drinkware:home-cup': {
    label: '居家慢饮',
    scenes: [
      '原木桌面或咖啡馆木台，窗光斜入',
      '早餐桌边，杯子挨着刚烤好的面包',
      '睡前床头柜上，杯子旁是一本合上的书'
    ],
    person: { gender: '不限', age: '26-35 岁', makeup: '居家淡妆', dress: '浅色针织衫', vibe: '慢、享受这一口' },
    emotions: ['heal', 'elegant'],
    cameraPref: '慢推、热气特写'
  },
  'food:snack': {
    label: '追剧零食',
    scenes: [
      '浅木餐桌，配亚麻餐垫与一只素色盘子',
      '客厅沙发上，茶几摆着盘子，电视光在背景里闪',
      '办公室工位抽屉旁，下午茶时间，同事的手也伸过来'
    ],
    person: { gender: '不限', age: '20-35 岁', makeup: '日常妆', dress: '家居服或日常装', vibe: '馋、放松、愿意分享' },
    emotions: ['joy', 'heal'],
    cameraPref: '手持 ugc 感、质地微距'
  },
  'food:table': {
    label: '日常餐桌',
    scenes: [
      '浅木餐桌，配亚麻餐垫与一只素色盘子',
      '一家人吃饭的餐桌，菜摆满了，热气升腾',
      '一人食的小餐桌，简单一荤一素加这道点睛'
    ],
    person: { gender: '不限', age: '25-40 岁', makeup: '无或日常妆', dress: '浅色家居服', vibe: '满足、烟火气' },
    emotions: ['elegant', 'heal'],
    cameraPref: '俯拍 → 入口特写'
  },
  'food:outdoor-food': {
    label: '露营野餐',
    scenes: [
      '露营桌上，锅和杯子在旁，营地灯刚亮',
      '公园草坪的野餐垫上，食物摊开一片',
      '自驾后备箱打开当桌，路边风景在背景'
    ],
    person: { gender: '不限', age: '25-40 岁', makeup: '无', dress: '户外休闲装', vibe: '出门在外的松弛' },
    emotions: ['joy', 'heal'],
    cameraPref: '自然光、手持'
  },
  'food:gift-food': {
    label: '礼盒送人',
    scenes: [
      '茶几上拆开礼盒，内衬和卡片一起露出',
      '办公室里递到同事手上，对方双手接过',
      '节日餐桌旁，礼盒摆在果盘边上'
    ],
    person: { gender: '不限', age: '28-45 岁', makeup: '得体日常妆', dress: '素色衬衫', vibe: '体面、郑重' },
    emotions: ['ritual', 'elegant'],
    cameraPref: '慢推、开箱特写'
  },

  // ================= 06c：数码 / 玩具 / 宠物 / 酒水 / 图书 / 礼品 =================
  'digital:commute': {
    label: '通勤路上',
    scenes: [
      '通勤车厢靠窗座位，窗外是流动的街景',
      '地铁站台与车厢过道，行人虚化',
      '高铁小桌板前，窗外田野掠过'
    ],
    person: { gender: '不限', age: '25-35 岁', makeup: '', dress: '通勤外套或衬衫', vibe: '疲惫但想隔开噪音' },
    emotions: ['focus', 'heal'],
    cameraPref: 'pov、手持'
  },
  'digital:desk': {
    label: '办公桌面',
    scenes: [
      '深色桌面+显示器一角，屏幕光做主光源',
      '明亮书桌窗边，纸笔与杯子在旁',
      '电竞桌，屏幕光与灯带'
    ],
    person: { gender: '不限', age: '24-34 岁', makeup: '', dress: '衬衫或卫衣', vibe: '专注' },
    emotions: ['focus'],
    cameraPref: '桌面俯拍、微距'
  },
  'digital:sport': {
    label: '运动佩戴',
    scenes: [
      '清晨公园跑道，树影与晨光',
      '健身房器械区，镜面反射',
      '江边步道，黄昏的光'
    ],
    person: { gender: '不限', age: '25-35 岁', makeup: '', dress: '运动服', vibe: '有活力、微微出汗的真实感' },
    emotions: ['safe', 'joy'],
    cameraPref: '手持跟拍、动态'
  },
  'digital:home-audio': {
    label: '居家影音',
    scenes: [
      '客厅木质边几，沙发在背景',
      '沙发一角的落地灯旁，夜里只开这一盏',
      '书房桌面，书架在背景虚化'
    ],
    person: { gender: '不限', age: '26-36 岁', makeup: '', dress: '家居服', vibe: '放松' },
    emotions: ['heal', 'flex'],
    cameraPref: '慢推、环境全景'
  },
  'toy:kids-play': {
    label: '儿童自玩',
    scenes: [
      '家里客厅地板，沙发和玩具箱在背景',
      '儿童房地毯上，玩具收在筐里',
      '小区空地，午后光'
    ],
    person: { gender: '儿童', age: '5-12 岁', makeup: '无', dress: '日常卫衣运动裤', vibe: '投入、笑是玩出来的不是摆的' },
    emotions: ['surprise', 'joy'],
    cameraPref: '低机位、跟随'
  },
  'toy:collector': {
    label: '收藏展示',
    scenes: [
      '浅木书桌或展柜层板，暖色小射灯',
      '桌面一角的展示架前，背景压暗',
      '亚克力展示盒旁，台面干净'
    ],
    person: { gender: '不限', age: '20-32 岁', makeup: '无', dress: '日常休闲装，只露手部与侧身', vibe: '珍惜、慢慢端详' },
    emotions: ['flex', 'surprise'],
    cameraPref: '微距、慢推'
  },
  'toy:family': {
    label: '亲子共玩',
    scenes: [
      '客厅地毯上，茶几推到一边',
      '餐桌上摊开拼搭，碗筷收走了',
      '儿童房地板上，成人坐一旁'
    ],
    person: { gender: '成人与儿童同框（儿童 4-10 岁）', age: '28-40 岁', makeup: '无', dress: '日常家居服', vibe: '成人在「陪」，儿童是主角' },
    emotions: ['heal', 'joy'],
    cameraPref: '中景、双人同框'
  },
  'pet:home': {
    label: '居家日常',
    scenes: [
      '客厅窗边地毯，窗光落在地面',
      '阳台角落，晾着的衣物在背景',
      '宠物自己的角落，垫子和玩具靠着墙根'
    ],
    person: { gender: '不限', age: '25-40 岁', makeup: '无', dress: '家居服', vibe: '耐心、动作轻，不追赶不硬抱' },
    emotions: ['cute', 'heal'],
    cameraPref: '低机位、等待真实反应'
  },
  'pet:out': {
    label: '外出遛弯',
    scenes: [
      '小区步道傍晚，绿化虚化',
      '公园草地边，远处有人散步',
      '小区空地，夕阳低角度'
    ],
    person: { gender: '不限', age: '25-40 岁', makeup: '无', dress: '可出门的休闲装', vibe: '耐心、跟着宠物的节奏' },
    emotions: ['joy', 'safe'],
    cameraPref: '手持跟拍'
  },
  'pet:care': {
    label: '洗护护理',
    scenes: [
      '浴室地砖，旁边铺着毛巾',
      '客厅地毯上铺垫布，工具摊开',
      '阳台水池旁，水渍与毛巾'
    ],
    person: { gender: '不限', age: '25-40 岁', makeup: '无', dress: '袖子挽起的家居服', vibe: '双手操作、动作轻' },
    emotions: ['focus', 'cute'],
    cameraPref: '近景手部、固定机位'
  },
  'liquor:banquet': {
    label: '商务宴请',
    scenes: [
      '中式宴会包间，圆桌转盘，深色木质背景',
      '会所茶室一角，博古架虚化',
      '包厢圆桌，菜上齐了，杯盏在转盘上'
    ],
    person: { gender: '男性为主', age: '35-50 岁', makeup: '无', dress: '深色衬衫或商务休闲', vibe: '稳重、动作克制（倒酒七分满、双手递杯）' },
    emotions: ['ritual', 'flex'],
    cameraPref: '慢推、手部特写'
  },
  'liquor:friends': {
    label: '朋友小聚',
    scenes: [
      '木质吧台或户外露台，傍晚侧光',
      '家里餐桌，桌上有烧烤或火锅，朋友的手在画外碰杯',
      '露台夜风，灯串在背景虚化'
    ],
    person: { gender: '不限', age: '25-35 岁', makeup: '日常妆或无', dress: '休闲衬衫/T恤', vibe: '松弛、大笑但不夸张表演' },
    emotions: ['joy', 'heal'],
    cameraPref: '手持、碰杯特写'
  },
  'liquor:solo': {
    label: '独酌微醺',
    scenes: [
      '深色木桌或餐边柜，一支蜡烛或暖灯',
      '窗边小桌，夜景在窗外',
      '沙发一角，电影在背景里放着'
    ],
    person: { gender: '女性或男性', age: '26-38 岁', makeup: '淡妆或无', dress: '针织或衬衫袖口挽起', vibe: '安静、享受独处' },
    emotions: ['heal', 'elegant'],
    cameraPref: '慢推、浅景深'
  },
  'liquor:gift-liquor': {
    label: '酒礼送人',
    scenes: [
      '浅色台面，礼盒与酒瓶并置',
      '双手递出礼盒，对方接过',
      '玄关处交接，背景干净'
    ],
    person: { gender: '不限', age: '30-45 岁', makeup: '得体日常妆', dress: '着装整洁', vibe: '得体' },
    emotions: ['ritual', 'surprise'],
    cameraPref: '慢推、递接特写'
  },
  'book:read': {
    label: '成人阅读',
    scenes: [
      '靠窗书桌+一杯茶，窗光斜落',
      '沙发一角的落地灯下',
      '通勤车厢里捧读'
    ],
    person: { gender: '不限', age: '22-40 岁', makeup: '淡妆或无', dress: '浅色针织', vibe: '沉浸、不看镜头' },
    emotions: ['heal', 'focus'],
    cameraPref: '固定机位、翻页特写'
  },
  'book:kids-read': {
    label: '亲子绘本',
    scenes: [
      '儿童房床边，暖色小夜灯',
      '客厅地毯上靠着抱枕',
      '睡前床头，被子掀开一角'
    ],
    person: { gender: '成人与儿童同框（儿童 3-8 岁）', age: '28-40 岁', makeup: '无', dress: '睡衣或家居服', vibe: '成人读、孩子指着画面' },
    emotions: ['heal', 'safe'],
    cameraPref: '中景、翻页特写'
  },
  'book:study': {
    label: '练字学习',
    scenes: [
      '书桌台灯下，纸笔齐备',
      '自习室桌面一角，周围安静',
      '窗边书桌，光线干净'
    ],
    person: { gender: '不限', age: '16-30 岁', makeup: '无', dress: '日常装，只露手部与侧身', vibe: '认真' },
    emotions: ['focus'],
    cameraPref: '俯拍、手部特写'
  },
  'gift-festival': {
    label: '节日送礼',
    scenes: [
      '浅色桌面，背景有暖光与一点节日元素（丝带、卡片）',
      '玄关处递出，背景有节日装饰虚化',
      '节日餐桌旁，礼盒摆在果盘边'
    ],
    person: { gender: '不限', age: '25-38 岁', makeup: '得体日常妆', dress: '着装整洁', vibe: '得体、带一点期待' },
    emotions: ['surprise', 'ritual'],
    cameraPref: '慢推、递接与拆盒'
  },
  'gift-daily': {
    label: '日常人情',
    scenes: [
      '浅色桌面或沙发一角，暖光，旁边有丝带与贺卡',
      '朋友家玄关/餐桌旁，日常光线',
      '办公室工位旁递出（低调）'
    ],
    person: { gender: '不限', age: '25-40 岁', makeup: '日常妆', dress: '日常着装', vibe: '自然、不隆重' },
    emotions: ['surprise', 'elegant'],
    cameraPref: '手持、递接特写'
  },
  'gift-business': {
    label: '商务送礼',
    scenes: [
      '会议室桌边，背景是白板与窗',
      '公司前台或茶室，背景素净',
      '办公桌一角，礼盒与文件并置'
    ],
    person: { gender: '不限', age: '30-45 岁', makeup: '淡妆或无', dress: '商务休闲', vibe: '克制得体' },
    emotions: ['ritual', 'flex'],
    cameraPref: '固定机位、递接'
  },
  'sports:home-fit': {
    label: '居家健身',
    scenes: [
      '浅木地板落地窗边，瑜伽垫铺开',
      '家里训练角，哑铃与垫子在墙角',
      '客厅一角，茶几推到一边'
    ],
    person: { gender: '不限', age: '25-38 岁', makeup: '素颜', dress: '运动套装', vibe: '真实发力、不摆拍' },
    emotions: ['safe', 'focus'],
    cameraPref: '低机位、固定机位'
  },
  'beach': {
    label: '海边泳池',
    scenes: [
      '海边浅滩，浪打过来又退回去，阳光直射',
      '泳池边躺椅区，水面反光打在旁边',
      '沙滩上铺着浴巾，草帽和罩衫放在一边'
    ],
    person: { gender: '女性', age: '22-32 岁', makeup: '防水淡妆', dress: '商品本体 + 草帽或罩衫搭在臂弯', vibe: '放松、自信、健康自然' },
    emotions: ['heal', 'joy'],
    cameraPref: '低机位、逆光慢推'
  },
  'sports:outdoor': {
    label: '户外露营',
    scenes: [
      '草地营地黄昏，帐篷搭好了',
      '阳台或露台，露营椅的城市用法',
      '山野营地，天幕下拉着一盏灯'
    ],
    person: { gender: '不限', age: '28-40 岁', makeup: '无', dress: '户外装', vibe: '松弛' },
    emotions: ['heal', 'safe'],
    cameraPref: '广角、自然光'
  },
  'jewelry:daily-shine': {
    label: '日常点睛',
    scenes: [
      '梳妆台或浅色台面，一盏小射灯',
      '出门前玄关镜前，暖光',
      '浅色台面，旁边是钥匙与口红'
    ],
    person: { gender: '女性', age: '22-32 岁', makeup: '日常精致妆', dress: '通勤或日常装', vibe: '利落' },
    emotions: ['flex', 'joy'],
    cameraPref: '微距、慢推'
  },
  'jewelry:occasion-shine': {
    label: '场合佩戴',
    scenes: [
      '米色绒布台面+虚化浅墙',
      '晚宴桌边，暖光，人物着礼服只露锁骨与手',
      '人物锁骨与下巴下缘入画，背景虚化浅墙'
    ],
    person: { gender: '女性', age: '24-35 岁', makeup: '妆造精致一档', dress: '礼服或质感针织', vibe: '从容' },
    emotions: ['flex', 'elegant'],
    cameraPref: '环绕、微距'
  },
  'eyewear:shade': {
    label: '墨镜造型',
    scenes: [
      '窗边浅色桌面+虚化街景',
      '户外街景或海边，人物戴着走',
      '车内驾驶位，阳光从前挡进来'
    ],
    person: { gender: '不限', age: '25-35 岁', makeup: '淡妆', dress: '浅色衬衫', vibe: '利落、有造型感' },
    emotions: ['flex'],
    cameraPref: '推镜、反光特写'
  },
  'eyewear:clear': {
    label: '看清世界',
    scenes: [
      '书桌前看书/看屏幕，台灯暖光',
      '沙发上看手机，人物把眼镜推正',
      '窗边读报，光线干净'
    ],
    person: { gender: '不限', age: '35-55 岁（老花）或 22-35 岁（防蓝光）', makeup: '无', dress: '日常装', vibe: '「看清了」的一下放松' },
    emotions: ['focus', 'safe'],
    cameraPref: '近景、前后对比'
  },
  // ================= 第 73 条补：06b tool / garden 的场合 =================
  'tool:homefix': {
    label: '居家维修',
    scenes: [
      '新家的客厅地板上，摊着说明书和零件，工具在手边',
      '要修的家具或水管跟前，工具对着出问题的地方',
      '阳台或卫生间里，蹲在要修的设备旁'
    ],
    person: { gender: '男性为主或不限', age: '28-45 岁', makeup: '无', dress: '耐脏的旧 T 恤或工装', vibe: '动手能力强、利落' },
    emotions: ['focus', 'satisfy'],
    cameraPref: 'pov 手持、结果特写'
  },
  'tool:workshop': {
    label: '工作台',
    scenes: [
      '深灰工作台，背景简洁',
      '木工台面上，木料和量具摊开',
      '车库一角，工具墙在背景'
    ],
    person: { gender: '男性为主', age: '30-45 岁', makeup: '无', dress: '深色工装外套', vibe: '专业、稳' },
    emotions: ['focus', 'flex'],
    cameraPref: '稳定机位、金属特写'
  },
  'garden:balcony': {
    label: '阳台园艺',
    scenes: [
      '阳台一角，旁边有几盆绿植，午后自然光',
      '阳台花架前，盆栽分层摆着，洗衣机在远处虚化',
      '窗台上排着小盆栽，窗帘在旁轻轻动'
    ],
    person: { gender: '不限', age: '28-45 岁', makeup: '无', dress: '棉麻围裙或家居服', vibe: '不慌不忙、享受摆弄' },
    emotions: ['heal', 'satisfy'],
    cameraPref: '自然光慢推、叶面微距'
  },
  'garden:desk-plant': {
    label: '桌面绿植',
    scenes: [
      '书桌一角，多肉排成一排，电脑在背景虚化',
      '窗边的置物架上，小盆栽和书摆在一起',
      '茶几中央，一盆绿植是画面主体'
    ],
    person: { gender: '不限', age: '22-35 岁', makeup: '日常淡妆', dress: '浅色家居服或衬衫', vibe: '把角落养好看的用心' },
    emotions: ['heal', 'elegant'],
    cameraPref: '微距、浅景深'
  },
  'garden:yard': {
    label: '院子菜园',
    scenes: [
      '小院一角，菜畦和花盆沿墙排开，清晨的光',
      '露台上，大盆栽和躺椅在一起，傍晚光线',
      '屋顶花园一角，城市天际线在远景'
    ],
    person: { gender: '不限', age: '35-55 岁', makeup: '无', dress: '遮阳帽配棉麻衣物', vibe: '老练、享受劳动' },
    emotions: ['heal', 'warm'],
    cameraPref: '全景 → 手部特写'
  }
};

// ---- 场合判定：顺序 = 强词 → 品类默认；先命中先赢 ----
// cats 限定品类，避免「约会」把衣服和口红判成同一个场合。
const RULES = [
  // 面具专条（04 §1.1）：名字含面具且无任何节日词 → 舞会。
  { cats: ['festival', 'mask'], re: /面具|脸谱/, not: /圣诞|万圣|新年|春节|恐怖|鬼脸|惊悚|血浆|僵尸|骷髅/, key: 'ball', why: '面具的场合由 occasion 层细分：没有节日词的面具默认走舞会' },

  // 节日 / 恐怖（先于 ball，避免「万圣派对」被判成舞会）
  { re: /万圣|恐怖|鬼脸|惊悚|血浆|僵尸|骷髅/, key: 'halloween', why: '命中万圣/恐怖词' },
  { re: /圣诞|平安夜|跨年|元旦|新年|春节|年货/, key: 'christmas', why: '命中圣诞/新年词' },
  { re: /婚礼|结婚|伴娘|新娘/, key: 'wedding', why: '命中婚礼词' },
  { re: /生日|庆生|气球墙|蛋糕桌/, key: 'birthday', why: '命中生日词' },
  { re: /舞台|演出|漫展|cos(?!metic)|角色扮演|追光/i, key: 'stage', why: '命中舞台/Cos 词' },
  { re: /幼儿园|儿童节|小朋友/, key: 'kids', why: '命中儿童场景词' },

  // 酒水：礼盒词优先，其次宴请、啤酒、独酌（06c 判定顺序）
  { cats: ['liquor'], re: /礼盒|双支装|礼袋/, key: 'gift-liquor', why: '酒类礼盒 → 送礼场合' },
  { cats: ['liquor'], re: /白酒|酱香|浓香|清香型|宴请|商务|高端/, key: 'banquet', why: '白酒/宴请词 → 商务宴请' },
  { cats: ['liquor'], re: /啤酒|精酿|烧烤|火锅|聚会|轰趴|小聚/, key: 'friends', why: '啤酒/聚会词 → 朋友小聚' },
  { cats: ['liquor'], re: /果酒|清酒|起泡|低度|独酌|微醺|女生/, key: 'solo', why: '低度/独酌词 → 独酌' },

  // 礼品：商务 → 节日 → 日常（06c）
  { cats: ['gift'], re: /商务|客户|答谢|会议礼品|企业定制/, key: 'gift-business', why: '商务送礼' },
  { cats: ['gift'], re: /圣诞|春节|中秋|情人节|节礼|年货/, key: 'gift-festival', why: '节日送礼' },

  // 工具：专业向 → 工作台；其余（含无场合词）→ 居家维修（06b）
  { cats: ['tool'], re: /专业|工业|木工|汽修|车间|工厂/, key: 'workshop', why: '专业/工业词 → 工作台' },

  // 园艺：院子 → 桌面 → 阳台（默认）。顺序不能反：多肉名字里常带「阳台款」
  { cats: ['garden'], re: /菜园|种菜|果树|露台|院子|大型花盆|修剪/, key: 'yard', why: '菜园/露台词 → 院子' },
  { cats: ['garden'], re: /多肉|桌面盆栽|小盆栽|苔藓|微景观|桌面|办公/, key: 'desk-plant', why: '桌面/多肉词 → 桌面绿植' },


  // 泳装：先于一切（品类可能被判 apparel 也可能 sports，两个口径都要落海边）
  { re: /泳衣|泳装|比基尼|冲浪服/, key: 'beach', why: '泳装 → 海边/泳池场合' },

  // 鞋（按鞋型，不按品类）——必须排在服装词之前：
  // 「男士跑步鞋 缓震」里同时有「跑步」，先判服装就会落到「运动穿着」的室内训练角，
  // 而鞋的真实主场是跑道/球场/街面。
  { cats: ['apparel'], re: /跑鞋|跑步鞋|篮球鞋|训练鞋|登山鞋|徒步鞋|足球鞋/, key: 'sport-shoe', why: '运动鞋型 → 运动场' },
  { cats: ['apparel'], re: /高跟鞋|玛丽珍|芭蕾鞋|单鞋|穆勒/, key: 'date-shoe', why: '女鞋造型场合' },
  { cats: ['apparel'], re: /皮鞋|乐福鞋|商务鞋|通勤鞋/, key: 'commute-shoe', why: '通勤鞋场合' },
  { cats: ['apparel'], re: /棉拖|毛拖|浴室拖|居家拖|家居拖|室内拖|酒店拖/, key: 'home-shoe', why: '居家拖鞋' },
  { cats: ['apparel'], re: /凉拖|人字拖|洞洞鞋|沙滩拖|一脚蹬/, key: 'out-slipper', why: '外穿拖' },

  // 服装
  { cats: ['apparel'], re: /礼服|晚装|晚宴裙|年会|宴会|主持|演出服|婚礼宾客/, key: 'evening', why: '礼服/宴会词 → 宴会礼服场合' },
  { cats: ['apparel'], re: /睡衣|睡裙|睡袍|浴袍|家居服/, key: 'homewear', why: '睡衣家居服 → 家居场合' },
  { cats: ['apparel'], re: /瑜伽|跑步|健身|速干|紧身|骑行|运动/, key: 'sport', why: '运动词 → 运动穿着' },
  { cats: ['apparel'], re: /通勤|职场|西装|衬衫|ol\b|面试|正装/i, key: 'commute', why: '通勤/正装词' },
  { cats: ['apparel'], re: /约会|法式|温柔|显瘦|显高|气质|连衣裙|长裙|半身裙/, key: 'date', why: '约会/裙装词' },

  // 美妆
  { cats: ['beauty'], re: /香水|淡香|香氛|古龙水/, key: 'date-makeup', why: '香水 → 约会晚妆场景（不是浴室）' },
  { cats: ['beauty'], re: /防晒面罩|防晒帽|冰袖|遮阳/, key: 'outdoor', why: '防晒类 → 户外暴晒场合' },
  { cats: ['beauty'], re: /舞台妆|演出|写真|cos 妆|浓妆/, key: 'stage-makeup', why: '舞台妆场合' },
  { cats: ['beauty'], re: /约会|晚宴|派对|斩男|斩女|氛围妆|晚妆/, key: 'date-makeup', why: '约会晚妆场合' },

  // 母婴
  { cats: ['maternal'], re: /睡袋|抱被|襁褓|防踢被|夜奶|安抚|夜灯/, key: 'night-care', why: '夜间照护场合' },

  // 家纺
  { cats: ['textile'], re: /遮光帘|遮光窗帘|隔热帘|隔音帘/, key: 'dark', why: '遮光/隔热要「测」给人看 → 专注爽感' },
  { cats: ['textile'], re: /盖毯|沙发毯|靠垫|桌布|地毯/, key: 'living', why: '客厅软装场合' },

  // 家居
  { cats: ['home'], re: /香薰|蜡烛|氛围灯|花瓶|摆件/, key: 'nook', why: '氛围角落场合' },
  { cats: ['home'], re: /收纳|置物|整理|收纳筐|收纳箱/, key: 'tidy', why: '收纳整理场合' },

  // 厨房
  { cats: ['kitchen'], re: /一人食|快手|速食|宿舍|租房/, key: 'quickmeal', why: '一人食场合' },
  { cats: ['kitchen'], re: /餐具|餐盘|碗|锅|家宴|待客|摆盘|颜值/, key: 'banquet', why: '上桌/家宴场合' },

  // 杯壶
  { cats: ['drinkware'], re: /车载|通勤|防漏|便携|杯架/, key: 'commute-cup', why: '通勤/车内场合' },
  { cats: ['drinkware'], re: /露营|户外|登山|野餐|运动|健身|骑行/, key: 'outdoor', why: '户外/运动场合' },
  { cats: ['drinkware'], re: /办公|工位|会议/, key: 'office', why: '办公工位场合' },

  // 食品
  { cats: ['food'], re: /礼盒|送礼|伴手礼|燕窝|茶叶礼盒/, key: 'gift-food', why: '礼盒装食品' },
  { cats: ['food'], re: /露营|野餐|自热|户外/, key: 'outdoor-food', why: '户外食品场合' },
  { cats: ['food'], re: /下饭|家宴|全家|酱料|调味/, key: 'table', why: '餐桌场合' },

  // 数码
  { cats: ['digital'], re: /通勤|地铁|公交|出差|车载/, key: 'commute', why: '通勤场合' },
  { cats: ['digital'], re: /运动|跑步|健身|骨传导|防水/, key: 'sport', why: '运动佩戴场合' },
  { cats: ['digital'], re: /音箱|音响|家庭影院|客厅/, key: 'home-audio', why: '居家影音场合' },

  // 玩具
  { cats: ['toy'], re: /手办|盲盒|摆件|公仔|限量|收藏/, key: 'collector', why: '收藏展示场合（优先于年龄词）' },
  { cats: ['toy'], re: /亲子|桌游|陪玩|拼搭/, key: 'family', why: '亲子共玩场合' },

  // 宠物
  { cats: ['pet'], re: /牵引|胸背|项圈|外出包/, key: 'out', why: '外出遛弯场合' },
  { cats: ['pet'], re: /梳毛|洗护|指甲|清洁/, key: 'care', why: '洗护护理场合' },

  // 图书
  { cats: ['book'], re: /绘本|儿童读物|宝宝|睡前故事/, key: 'kids-read', why: '亲子绘本场合' },
  { cats: ['book'], re: /字帖|教辅|习题|考研|练习册/, key: 'study', why: '练字学习场合' },

  // 运动 / 珠宝 / 眼镜
  { cats: ['sports'], re: /帐篷|天幕|露营|睡袋|折叠椅/, key: 'outdoor', why: '户外露营场合' },
  { cats: ['jewelry'], re: /婚礼|晚宴|年会|礼服|求婚|纪念日/, key: 'occasion-shine', why: '场合佩戴' },
  { cats: ['eyewear'], re: /老花|防蓝光|近视|阅读镜|护目镜/, key: 'clear', why: '看清世界场合' },
  { cats: ['eyewear'], re: /墨镜|太阳镜|偏光/, key: 'shade', why: '墨镜造型场合' }
];

// ---- 品类默认场合（无场合词时）----
// 数组 = 按 variant 轮换的候选；字符串 = 固定。
const BY_CAT = {
  // 04 §1.3：面具等穿戴道具 → ball；装饰类自动落 daily（不在这里，靠形态决定）
  festival: 'ball',
  gift: 'gift-daily',
  liquor: 'solo',
  apparel: ['commute', 'date'],
  beauty: 'vanity',
  maternal: 'daily',
  textile: 'bedroom',
  home: 'daily',
  kitchen: 'daily',
  drinkware: 'home-cup',
  food: 'snack',
  digital: 'desk',
  toy: 'kids-play',
  pet: 'home',
  book: 'read',
  sports: 'home-fit',
  jewelry: 'daily-shine',
  eyewear: 'shade',
  stress: 'daily', appliance: 'daily', health: 'daily', office: 'daily',
  car: 'daily', cleaning: 'daily', tool: 'homefix', garden: 'balcony',
  drink: 'daily', mask: 'ball', default: 'daily'
};

// 形态级默认（比品类更准）：只有这些形态名/关键词才走场合
const BY_FORM = [
  { re: /^cloth-top$/, cat: 'apparel', key: ['commute', 'date'] },
  { re: /^slipper$/, cat: 'apparel', key: 'home-shoe' },
  { re: /^shoe$/, cat: 'apparel', key: 'commute-shoe' },
  { re: /^beauty-perfume$/, cat: 'beauty', key: 'date-makeup' },
  { re: /^beauty-spray$/, cat: 'beauty', key: 'vanity' },
  { re: /^beauty-lip$/, cat: 'beauty', key: 'vanity' },
  { re: /^cup-lid$/, cat: 'drinkware', key: ['office', 'commute-cup'] },
  { re: /^cup-straw$/, cat: 'drinkware', key: ['office', 'home-cup'] },
  { re: /^cup-open$/, cat: 'drinkware', key: ['home-cup', 'office'] },
  { re: /^liquor-baijiu$/, cat: 'liquor', key: 'banquet' },
  { re: /^swimwear$/, cat: 'sports', key: 'beach' },
  { re: /^food-pack$/, cat: 'food', key: 'snack' },
  { re: /^food-jar$/, cat: 'food', key: 'table' },
  { re: /^tableware|kitchen-tableware$/, cat: 'kitchen', key: 'banquet' }
];

function defOf(cat, key) {
  return DEFS[cat + ':' + key] || DEFS[key] || null;
}

/** 把场景/人物/情绪按种子轮换取一份（不改原表） */
function pick(key, cat, variant = 0, input = null) {
  const d = defOf(cat, key);
  if (!d) return null;
  const scenes = d.scenes || [];
  // 第 73 条：种子 = 商品身份 + variant。同一件商品恒定（可复现），
  // 同品类不同商品起点错开 —— 一批 5 个保温杯不会再共用同一个场景。
  const idx = scenes.length ? SEED.at(input || {}, variant, scenes.length, 1) : -1;
  return {
    key,
    label: d.label || key,
    scene: idx >= 0 ? scenes[idx] : '',
    scenes,
    person: d.person || null,
    emotions: (d.emotions || []).map(e => EMO_ALIAS[e] || e).filter(Boolean),
    cameraPref: d.cameraPref || '',
    sceneIndex: idx
  };
}

function textOf(input = {}, p = {}) {
  return [
    input.name, input.category, input.sellingPoints, input.extra,
    p && p.name, p && p.form, p && p.formLabel, p && p.cat
  ].filter(Boolean).join(' ');
}

/**
 * 判定场合（唯一入口）。
 * @param {object} input 任务参数 {name, category, sellingPoints, occasion, variant}
 * @param {object} p     analyze/refine 之后的商品理解
 * @returns {{key,label,scene,scenes,person,emotions,cameraPref,source,why}}
 */
function resolveBase(input = {}, p = {}) {
  const cat = (p && p.cat) || 'default';
  const variant = Number(input.variant) || 0;
  const text = textOf(input, p);

  // ① 用户手动指定场合（界面下拉）：最高优先
  if (input.occasion) {
    const hit = pick(String(input.occasion), cat, variant, input);
    if (hit) return Object.assign(hit, { source: 'manual', why: '用户在界面上指定了场合' });
  }

  // ② 场合词（强词优先，顺序即优先级）
  for (const r of RULES) {
    if (r.cats && r.cats.indexOf(cat) < 0) continue;
    if (r.not && r.not.test(text)) continue;
    if (!r.re.test(text)) continue;
    const hit = pick(r.key, cat, variant, input);
    if (hit) return Object.assign(hit, { source: 'word', why: r.why });
  }

  // ③ 形态级默认（比品类更准）
  const form = (p && p.form) || '';
  for (const f of BY_FORM) {
    if (f.cat !== cat || !f.re.test(form)) continue;
    const k = Array.isArray(f.key) ? f.key[SEED.at(input, variant, f.key.length, 2)] : f.key;
    const hit = pick(k, cat, variant, input);
    if (hit) return Object.assign(hit, { source: 'form', why: '按商品形态的默认场合' });
  }

  // ④ 品类默认（数组按 variant 轮换）
  let d = BY_CAT[cat];
  // 品类默认场合是一张候选表（06 三份表给的），同一品类不同商品按种子分散开，
  // 不是「所有杯都走第一个场合」——那正是同质化的源头。
  if (Array.isArray(d)) d = d[SEED.at(input, variant, d.length, 2)];
  d = d || 'daily';
  const hit = pick(d, cat, variant, input) || pick(d, 'default', variant, input);
  if (!hit) {
    return { key: 'daily', label: '日常', scene: '', scenes: [], person: null, emotions: [], cameraPref: '', source: 'default', why: '无场合词，走品类原有场景' };
  }
  return Object.assign(hit, { source: 'default', why: '无场合词，走品类默认场合' });
}

// 男士向商品（剃须、男装、男士护理）落到女性为主的场合时，人物性别要翻过来 ——
// 否则「剃须刀」会拿到「女性，24-35 岁，家居服或浴袍」这种自相矛盾的人物句。
// 只在文本明确是男士向时翻，不动场合本身（场景、情绪、运镜都是场合的事）。
const MALE_RE = /剃须|刮胡|胡须|须后|男士|男款|男装|男式/;
function resolve(input = {}, p = {}) {
  const o = resolveBase(input, p);
  try {
    if (o && o.person && MALE_RE.test(textOf(input, p))) {
      o.person = Object.assign({}, o.person, { gender: '男性', makeup: '素颜或清爽护肤' });
    }
  } catch (e) { /* 只做加法，出错就按原样返回 */ }
  return o;
}

/** 给界面看的一句摘要 */
function labelOf(o) {
  if (!o || !o.key || o.key === 'daily') return '日常';
  return o.label || o.key;
}

module.exports = {
  DEFS, RULES, BY_CAT, BY_FORM,
  resolve, pick, defOf, labelOf
};
