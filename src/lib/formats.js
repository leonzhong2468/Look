// ============================================================
//  视频形态引擎（导演层）
//
//  背景：早期的提示词只有一种写法 —— 白底/桌面 + 产品展示 + 卖点特写，
//  出来每条片子都像同一个模子，完播和转化都吃亏。
//
//  这一层解决的是「这条片子到底怎么拍」：
//    1) 先读懂商品（品类 / 形态 / 卖点 / 人群），给 14 种视频形态打分；
//    2) 取分数最高的 3 种做轮换池，第 0 版用最匹配的，重抽自动换下一种；
//    3) 每种形态自带 8 个节拍的画面动作、机位语言、声音方案、真实感清单和禁忌。
//
//  形态全部来自公开的短视频方法论（TikTok Shop 出单素材拆解、
//  Seedance 提示词模板里的 handheld UGC / POV / 反转段子 / 街拍型录等），
//  这里做的是把它们工程化：可打分、可轮换、可逐镜落到提示词。
// ============================================================
const productLib = require('./product');
const WEAR = require('./wear');
const FW = require('./footwear');

// ---------- 机位语言：按形态的能量档位给 8 个节拍配镜头 ----------
const CAMERA_SETS = {
  // 电商快节奏：硬切、跟焦、速度感
  fast: [
    { shot: '极端特写', move: '0.3 秒快推到位' },
    { shot: '中景', move: '快速拉出（0.4 秒完成）' },
    { shot: '微距', move: '跟焦快切，焦点由虚到实' },
    { shot: '近景', move: '固定机位，动作驱动画面' },
    { shot: '中景', move: '低角度快速跟随' },
    { shot: '近景 / 中景', move: '两个机位硬切' },
    { shot: '中景', move: '轻微推近' },
    { shot: '中景', move: '稳定定格 0.8 秒' }
  ],
  // 真实手持：允许抖、允许对焦慢，用瑕疵换可信度
  handheld: [
    { shot: '近景', move: '手持怼近，画面轻微晃' },
    { shot: '中景', move: '手持拉出，露出环境' },
    { shot: '微距', move: '手动凑近，焦点慢半拍才对上' },
    { shot: '近景', move: '手持跟手，动作带一点拖影' },
    { shot: '中景', move: '边走边拍，呼吸感晃动' },
    { shot: '中景', move: '跟拍硬切，不追求平稳' },
    { shot: '近景', move: '手持停住，轻轻调整构图' },
    { shot: '中景', move: '手持定格 0.8 秒' }
  ],
  // 电影感：慢、稳、留白
  slow: [
    { shot: '特写', move: '缓慢推近' },
    { shot: '中景', move: '横移拉出' },
    { shot: '微距', move: '滑轨横移，光在材质上流动' },
    { shot: '近景', move: '固定机位，人物动作缓慢' },
    { shot: '中景', move: '缓慢环绕约 30°' },
    { shot: '全景', move: '缓慢升降' },
    { shot: '中景', move: '缓推至主体' },
    { shot: '中景', move: '静止定格 1 秒' }
  ]
};

// ---------- 14 种视频形态 ----------
// acts：8 个节拍的画面动作（0-10% / 10-25% / 25-60% 三段 / 60-90% 两段 / 90-100%）
// 占位符：{goods} {name} {sell1} {sell2} {sell3} {detail} {hand} {use} {end} {scene} {light} {cast} {size} {prop}
const FORMATS = [
  {
    key: 'street',
    name: '街拍漫游',
    tag: '街拍版',
    energy: 'handheld',
    voice: false,
    cats: ['apparel', 'beauty', 'jewelry', 'eyewear', 'digital', 'office'],
    keywords: /街|穿搭|出街|通勤|city|walk|walking|look|包|鞋|墨镜|项链|耳环/i,
    why: '街拍把商品放进真实城市生活里，路人视角比棚拍更可信，也更容易让人代入"我也想这样出门"',
    world: '真实城市街区：人行道、店门口、斑马线、咖啡店外摆；自然日光，允许树影和逆光造成的明暗不均；手机手持竖拍，走路时有轻微起伏',
    reality: ['背景里要有真实行人、车流、风吹动的树叶，不是空街', '光线随走动变化，允许短暂逆光过曝再恢复', '镜头会轻微失焦、重新对上，像朋友随手拍的', '环境音连续：车流、脚步、门铃、远处人声（听不清内容）'],
    sound: '现场环境声为主（车流、脚步、风声、门铃）+ 轻节奏 BGM，全片无对白',
    ban: '招牌、包装、海报上的文字必须用景深虚化或角度避开，画面内不出现可读文字；不摆拍走秀、不凹造型定格；路人不得盯着镜头看',
    acts: [
      '城市人行道上，镜头从低角度跟着一双走过的脚推进到 {goods} 的局部；第一帧就有"街头偶遇"的抓拍感，背景是真实的行人和车流',
      '手持跟拍主角走进画面（{cast}），{goods} 自然地在她身上/手里出现；路人从前景掠过，镜头轻微晃动',
      '贴近抓拍：{detail}；阳光扫过表面，背景虚化成街道光斑',
      '{hand}；动作要日常（抬手、转身、拉包带、扶墨镜），{goods} 跟着动，材质和版型在运动里显出来',
      '走到街角停下，侧身回头，{sell1} 通过一个具体姿态被看见，不是摆拍',
      '过马路 / 推开咖啡店门 / 上台阶，镜头跟在后面，路人真实入镜，环境音连续',
      '在橱窗玻璃的反射里看到 {goods} 的样子，主角低头看一眼，自然笑一下',
      '镜头停在 {goods} 的清晰近景上 0.8 秒，背景人流继续走动，画面自然收住'
    ]
  },
  {
    key: 'pov',
    name: '第一人称实拍',
    tag: 'POV 版',
    energy: 'handheld',
    voice: false,
    cats: ['digital', 'appliance', 'home', 'tool', 'car', 'office', 'sports'],
    keywords: /通勤|上班|桌面|随身|车载|户外|一天|日常|pov|第一人称/i,
    why: '第一人称让观众"长在主角身上"，看到的全是自己会遇到的场景，功能演示天然有说服力',
    world: '真实居家 / 办公 / 车内空间；窗光为主，允许室内灯混色；手机或胸挂视角，画面随呼吸和脚步轻微起伏',
    reality: ['画面里要有生活杂物（杯子、线材、纸巾），不是样板间', '手会挡住一部分画面，拿取时有真实的遮挡', '环境音连续：脚步、开关、布料摩擦、电梯提示音', '偶尔会有一次构图失误（拍到天花板/桌面）再修正'],
    sound: '第一人称环境声（脚步、开关、布料、键盘）+ 轻 BGM；全片无对白',
    ban: '不出现第三只手的视角错位；商品与手的比例必须真实；画面内无可读文字（屏幕内容用虚化/角度避开）',
    acts: [
      '第一人称：手刚拿起 {goods}，镜头随手臂抬起，开场就是"我正在用它"，画面有真实的呼吸感晃动',
      '视线扫过真实空间（桌面 / 厨房 / 车里），{goods} 在手里，环境一眼看懂',
      '低头看 {detail} 的细节，手指在画面里操作，指尖与商品的比例真实',
      '{hand}，动作从视线出发（伸手、按下、拧开），镜头跟着手走',
      '把 {goods} 用到真实任务上：{use}；第一人称能同时看清操作和结果',
      '连续做 2-3 个日常动作（起身、走动、放下），镜头自然晃动，环境音不断',
      '视线落回 {goods} 和刚完成的结果，{sell1} 一眼可见',
      '手把 {goods} 放回原位，镜头停 0.8 秒'
    ]
  },
  {
    key: 'ugc',
    name: '手持实测',
    tag: 'UGC 版',
    energy: 'handheld',
    voice: true,
    cats: ['home', 'kitchen', 'beauty', 'pet', 'appliance', 'health'],
    keywords: /实测|测评|自用|用了|回购|踩雷|推荐|真实/i,
    why: '手持实测的可信度来自"不完美"：有点抖、有生活痕迹、有口语评价，比精修广告更像真人分享',
    world: '真实居家环境（出租屋 / 厨房台面 / 卧室），自然光加室内灯混合，允许白平衡轻微漂移；手机后置手持，构图不追求完美',
    reality: ['画面里有没收拾的台面、晾着的衣服，生活痕迹越多越可信', '开头一两秒可能对焦慢，然后才清晰', '说话时手会出画、会挡镜头，像随手架着手机拍的', '有一条自然的呼吸停顿，不像背稿'],
    sound: '同期人声（口语短句、可以带口头禅，不念广告词）+ 环境声，BGM 很轻',
    soundNoVoice: '环境声（房间混响、衣物摩擦、开关声），BGM 很轻',
    ban: '不许念参数、不许念价格、不许出现"全网最低"这类绝对化用语；不摆拍产品墙；画面内无字幕',
    acts: [
      '手机随手架着，主角举着 {goods} 对镜头说第一句实话（"这个我用了两周，先说结论"），画面有点抖、对焦慢半拍',
      '把 {goods} 放到台面上，镜头凑近，背景是真实的家（有生活痕迹）',
      '现场做一次可见对比：{sell1} 用动作证明，不靠嘴说',
      '给 {detail} 一个特写，手指点出关键结构；镜头是手拉着靠近的，不是电动变焦',
      '{hand}，一边操作一边说一句真实感受（同期声，口语）',
      '把 {goods} 用在真实场景里：{use}；镜头跟着走，中途可能有家人/宠物入镜',
      '回到镜头前给结论：{sell2}，用手比一下效果',
      '{goods} 放在台面上定格 0.8 秒，画面里有刚用完的痕迹'
    ]
  },
  {
    key: 'skit',
    name: '情景段子',
    tag: '段子版',
    energy: 'fast',
    voice: true,
    cats: ['home', 'kitchen', 'tool', 'pet', 'maternal', 'appliance'],
    keywords: /懒|麻烦|崩溃|吵架|室友|老公|老婆|妈|娃|猫|狗|脏|乱|痛/i,
    why: '先把一个小麻烦演出来，再让商品解决问题，观众先共情再被种草，比直接夸产品有效得多',
    world: '真实居家场景，生活杂物保留；固定机位加手持混合，喜剧节奏靠硬切；人物穿着日常，不化妆感',
    reality: ['麻烦要真实：地上真有毛、瓶子真拧不开、桌面真乱', '人物反应按因果写：先愣住、再确认、再抢过去用', '背景里有真实生活声（电视、洗衣机、邻居）', '笑点落在一个可见的东西上，不靠字幕解释'],
    sound: '同期人声对白（短句、口语）+ 轻喜剧感 BGM + 真实动作音效',
    soundNoVoice: '轻喜剧感 BGM + 真实动作音效',
    ban: '不搞低俗梗、不丑化人物、不出现竞品品牌；不出现字幕解释笑点；对白必须短，一镜不超过一句',
    acts: [
      '冲突开场：主角被一个小麻烦困住（满地宠物毛 / 瓶盖拧不开 / 桌面乱到崩溃），表情真实，镜头怼近',
      '交代场景和人物关系（室友、家人或宠物入镜），{goods} 还没出现',
      '有人把 {goods} 递过来，主角一脸怀疑地接过，翻看一下',
      '第一次使用：{hand}，动作有点笨，但问题当场解决了一半',
      '再来一次，这次熟练，{sell1} 通过结果直接看见；配角的表情从怀疑变成"给我也来一个"',
      '反转或笑点：配角抢过去自己用，或者宠物先占了位置；荒诞的点用一本正经的镜头拍',
      '问题彻底解决，画面回到干净整齐的结果，{goods} 安静地待在那里',
      '定格在 {goods} 上 0.8 秒，收在一个还在动的小细节（{endbit}）'
    ]
  },
  {
    key: 'interview',
    name: '街头采访',
    tag: '街采版',
    energy: 'handheld',
    voice: true,
    cats: ['beauty', 'food', 'jewelry', 'digital', 'toy'],
    keywords: /路人|采访|街头|试用|第一次|素人/i,
    why: '第三方的真实反应比自夸可信：路人一愣、试用、改口，全过程就是一条天然测评',
    world: '真实商圈 / 步行街 / 校园门口；自然光，背景人流不断；手机竖拍 + 手持麦克风',
    reality: ['背景必须是真实人流，不能清场', '路人反应不完美：有人摆手拒绝、有人说错话，保留这些', '麦克风会偶尔入画、风声会盖住一句话', '采访者的问题听起来是随口问的，不是台本'],
    sound: '现场同期声（提问 + 路人回答）+ 环境嘈杂声 + 轻 BGM；回答短、口语、不背稿',
    soundNoVoice: '环境嘈杂声（街道、人群、远处车流）+ 轻 BGM',
    ban: '不找模特假扮路人；不剪成一边倒的好评；不出现可读招牌文字；不涉及医疗功效断言',
    acts: [
      '街头，话筒伸到路人面前："你平时最烦的一件事是什么？"对方一愣，真实反应',
      '镜头拉开，看到采访者和 {goods}，背景是真实街道人流',
      '路人试用 {goods}，镜头给 {detail} 一个特写，手指与商品比例真实',
      '现场对比：用之前 / 用之后，让路人自己说感受（同期声）',
      '第二、第三个路人快速剪辑，各说一句，{sell1} 被反复提到',
      '有人提出质疑，采访者现场演示 {hand} 回应',
      '最后一个路人主动问"这个哪买的"，镜头切到 {goods} 近景',
      '{goods} 定格 0.8 秒，背景人流继续'
    ]
  },
  {
    key: 'ootd',
    name: '穿搭型录',
    tag: '穿搭版',
    energy: 'fast',
    voice: false,
    cats: ['apparel', 'jewelry', 'eyewear', 'office'],
    keywords: /穿搭|显瘦|显高|版型|面料|裙|裤|外套|泳装|内衣|鞋|包/i,
    why: '服饰类最有效的不是平铺，而是"上身之后的样子"：走两步、转个身，版型和垂坠自己会说话',
    world: '两个真实场景（卧室/衣帽间 + 街角/咖啡店），自然光；手机或相机手持，允许跟焦慢半拍',
    reality: ['镜子有真实反光和水渍，不是影棚', '换场景时衣服会有真实褶皱，不熨得死平', '走路时裙摆/裤脚/头发会乱，保留这些', '背景里有真实家具、路人、街景'],
    sound: '环境声（脚步、衣料摩擦、门铃）+ 卡点 BGM，无对白',
    ban: '身材展示健康自然，不低俗、不刻意身体局部特写、不摆挑逗姿态；不出现可读文字；不换脸、不换身材',
    acts: [
      '衣帽间/卧室，一只手从衣架上抽出 {goods}，镜头跟着衣服甩到身上，直接上身',
      '全身镜前站定，从头到脚一次摇镜，{goods} 是这套的重点',
      '近景拍 {detail}（面料纹理、走线、五金、鞋底），手指捻一下材质',
      '转身 / 走动 / 坐下，{goods} 在动作里的垂坠、弹性、版型；{hand} 调整细节',
      '换到街角/咖啡店，同一套造型，光线变了但人不变',
      '走路跟拍，衣摆随步伐摆动，{sell1} 在动态里显出来',
      '停下来看橱窗 / 回眸，整套造型完整入画，{sell2}',
      '定格在半身，{goods} 清晰，0.8 秒'
    ]
  },
  {
    key: 'food',
    name: '美食 ASMR',
    tag: '美食版',
    energy: 'slow',
    voice: false,
    cats: ['food', 'kitchen', 'drinkware'],
    keywords: /吃|喝|food|零食|饮料|咖啡|茶|锅|烘焙|酱|水果|速食/i,
    why: '食品和厨具靠"声音 + 质感"成交：滋啦声、拉丝、蒸汽，比任何形容词都直接',
    world: '真实厨房 / 餐桌，暖色温，背景有生活道具；微距与近景为主，侧逆光勾出蒸汽和油光',
    reality: ['灶台有使用痕迹，不是全新样板间', '手上有水、有面粉，动作不完美', '蒸汽、油点、汤汁飞溅都保留', '环境音真实：抽油烟机、锅铲碰锅、咀嚼'],
    sound: 'ASMR 为主（下锅滋啦、沸腾咕嘟、切开咔嚓、咀嚼）+ 轻 BGM，无对白',
    ban: '不出现可读包装文字（用角度和景深避开）；不做过量堆叠的假食物；不拍暴饮暴食',
    acts: [
      '极近特写：食材下锅 / 液体倒入 / 切开的一瞬间，声音先出来',
      '拉远一点看到操作台与 {goods}，暖光侧逆光，蒸汽可见',
      '{detail} 的特写（材质、纹路、蒸汽、油光）',
      '{hand} 完成关键一步（翻面、搅拌、倒出），动作慢但有力',
      '成品装盘 / 装杯，{goods} 与食物同框，比例真实',
      '第一口：餐具送入口中，咀嚼声和表情自然，不夸张',
      '盘中 / 杯中只剩一点，{sell1} 通过"吃完了"表达',
      '{goods} 与成品同框定格 0.8 秒'
    ]
  },
  {
    key: 'test',
    name: '硬核实测',
    tag: '实测版',
    energy: 'fast',
    voice: false,
    cats: ['tool', 'sports', 'home', 'digital', 'car', 'appliance'],
    keywords: /防水|防摔|承重|耐磨|续航|抗压|暴力|耐用|结实/i,
    why: '把一个"看不见的品质"变成一次看得见的极端测试，观众自己会得出"这东西结实"的结论',
    world: '户外 / 车库 / 工地 / 健身房，硬光，真实灰尘与水；手持与固定机位结合',
    reality: ['测试环境是真实的（真水、真泥、真重量），不是道具', '测试后有真实使用痕迹：水珠、划痕、灰', '操作者手上有茧/脏污，动作熟练', '失败或吃力的瞬间也保留，不剪成完美'],
    sound: '环境声 + 冲击音效（落水、砸地、金属碰撞），无对白',
    ban: '不做危险动作模仿引导；不损坏公共设施；测试强度必须真实可复现，不靠剪辑造假',
    acts: [
      '直接把 {goods} 扔进水里 / 从高处落下 / 被重物压过，第一帧就是极限场景',
      '捡起来擦干，镜头绕一圈看外观，完好靠画面说明',
      '{detail} 的特写，展示受力点、接缝、材质没有变形',
      '第二项测试：{sell1} 对应的极端条件（水冲、沙埋、拉扯、连续工作）',
      '{hand} 现场操作，证明功能仍然正常',
      '把 {goods} 交给真实使用者（工人 / 健身者 / 司机）在真实场景里用一轮',
      '使用后再次检查，{sell2} 的结果可见',
      '{goods} 放回台面 / 落地定格 0.8 秒'
    ]
  },
  {
    key: 'beforeafter',
    name: '前后对比',
    tag: '对比版',
    energy: 'fast',
    voice: false,
    cats: ['home', 'beauty', 'kitchen', 'garden', 'appliance'],
    keywords: /清洁|去污|除螨|收纳|整理|改造|翻新|旧|脏|乱/i,
    why: '一半脏一半干净的同框，是最省力的说服：不用讲原理，眼睛已经信了',
    world: '真实居家空间（厨房、卫生间、阳台、衣柜），自然光，保留生活痕迹；固定机位为主',
    reality: ['脏的那一侧是真的脏，不是抹了酱油做效果', '处理过程有反复，不是一擦就完美', '水渍、泡沫、抹布都真实出现', '最后全景里的物品摆放是日常的，不是摆拍'],
    sound: '清洁 / 摩擦 ASMR + 轻 BGM，无对白',
    ban: '不夸大效果（不用"永久""彻底无菌"）；不出现可读文字；不拍霉斑/虫害等引人不适的极端画面',
    acts: [
      '脏乱 / 老旧的一侧占满画面，一只手入镜开始处理',
      '拉出看到整个空间 / 物品，{goods} 在手边',
      '{detail} 的特写：污渍 / 旧痕被处理掉的第一道痕迹',
      '{hand} 连续处理，速度加快（延时或快切）',
      '一半干净一半脏的同框分界线，视觉冲击最强的一镜',
      '人物在整理好的空间里做一件日常事（坐下、泡茶、抱孩子）',
      '全景展示最终结果，{sell1} 一眼可见',
      '{goods} 放在干净环境里定格 0.8 秒'
    ]
  },
  {
    key: 'roomtour',
    name: '居家漫游',
    tag: '居家版',
    energy: 'handheld',
    voice: false,
    cats: ['home', 'appliance', 'office'],
    keywords: /家居|收纳|香薰|氛围|卧室|客厅|桌面|布置/i,
    why: '让商品成为"理想生活的一角"：镜头走过一个真实的家，商品自然出现在它该在的位置',
    world: '真实有生活痕迹的家，窗光为主，暖色调；一镜到底或长镜头为主，手持稳定器感',
    reality: ['家里有真实杂物和植物，不是样板间', '光线随走动变化，经过窗边会亮一下', '镜头会停下来看某个细节，像人在逛自己家', '背景有生活声（冰箱、窗外、拖鞋）'],
    sound: '环境声（拖鞋、窗帘、窗外）+ 舒缓 BGM，无对白',
    ban: '不出现可读文字；不假装豪宅；商品位置必须符合真实使用习惯',
    acts: [
      '从门口推进，第一人称走进一个真实的家，镜头扫到 {goods}',
      '一镜到底穿过客厅 / 卧室，{goods} 自然出现在使用位置',
      '停下来看 {detail}，手指摸一下材质',
      '{hand} 操作一次（开灯、开机、拉帘、坐下）',
      '坐下来享受结果：{sell1} 通过空间氛围表达（光、声音、气味、触感）',
      '家人 / 宠物入镜，自然互动，{goods} 成为生活的一部分',
      '从远处看整个空间，{goods} 在最舒服的位置',
      '定格在 {goods} 与空间的关系上，0.8 秒'
    ]
  },
  {
    key: 'cinematic',
    name: '电影感广告',
    tag: '电影版',
    energy: 'slow',
    voice: false,
    cats: ['beauty', 'jewelry', 'digital', 'car'],
    keywords: /香水|高奢|质感|礼盒|限定|设计|工艺/i,
    why: '当商品卖的是"感觉"而不是功能时，光影和留白比演示更值钱',
    world: '极简空间或极致自然场景（沙丘、水面、混凝土墙），单光源，强反差；滑轨/稳定器，缓慢运镜',
    reality: ['允许灰尘在光柱里漂浮、水面有细纹', '材质反光真实，不磨皮不塑料感', '人物不看镜头，动作有生活逻辑', '留白处有环境声，不是死寂'],
    sound: '低频氛围音乐 + 细微材质声（金属轻响、布料摩擦、水声），无对白',
    ban: '不堆特效、不加速切、不加转场光效；画面内无文字；不模仿具体品牌广告的独有标识',
    acts: [
      '黑场中一束光扫过 {goods}，只看到轮廓与反光',
      '缓慢拉出，{goods} 在极简空间 / 自然场景里，环境音很轻',
      '微距贴近 {detail}，光在材质上流动',
      '{hand} 拿起 / 佩戴 / 开启，动作慢而有仪式感',
      '人物在场景里与 {goods} 产生关系（戴上、喷一下、放下），不直视镜头',
      '一个 2 秒的叙事留白：风吹动帘子、水面起波、城市灯亮',
      '{goods} 回到视觉中心，{sell1} 通过光影表达',
      '定格 1 秒，画面稳定，不淡出到黑场'
    ]
  },
  {
    key: 'pet',
    name: '萌宠主角',
    tag: '萌宠版',
    energy: 'handheld',
    voice: false,
    cats: ['pet', 'home', 'toy'],
    keywords: /猫|狗|宠物|铲屎|毛|抓|窝|牵引/i,
    why: '让宠物当主角：它不会演，但它的真实反应就是最好的使用证明',
    world: '真实居家，自然光，地面视角为主；手机手持跟拍，允许宠物突然跑出画面',
    reality: ['地上有毛、有玩具，家里不收拾', '宠物不配合：闻两下就走、抢镜头、打翻东西，全部保留', '镜头会追不上宠物，出现短暂失焦', '有真实叫声、爪子挠地、喝水声'],
    sound: '宠物叫声 / 爪子声 / 喝水声 + 轻 BGM，无对白',
    ban: '不强迫宠物做危险动作；不出现可读文字；商品材质必须耐抓咬的卖点不能夸大',
    acts: [
      '宠物鼻子怼近镜头闻 {goods}，画面被毛茸茸挡住一半',
      '拉开看到宠物与 {goods} 的真实比例',
      '宠物自己上手 / 上嘴 / 钻进去，{hand} 主人帮一把',
      '{detail} 的特写（材质、耐抓、可拆洗），宠物在旁边捣乱',
      '使用结果：宠物舒服地趴下 / 玩疯，{sell1} 可见',
      '主人清理 / 收纳 {goods} 的过程，宠物跟着干扰，真实好笑',
      '宠物与 {goods} 同框安静下来',
      '定格 0.8 秒，宠物动一下（耳朵 / 尾巴）'
    ]
  },
  {
    key: 'travel',
    name: '旅拍场景',
    tag: '旅拍版',
    energy: 'handheld',
    voice: false,
    cats: ['apparel', 'sports', 'beauty', 'digital'],
    keywords: /海边|沙滩|泳装|防晒|户外|露营|旅行|度假|运动|防水/i,
    why: '把商品放进"想去的场景"：海边、山野、公路，观众买的是那种生活，不只是那件东西',
    world: '真实海边 / 山野 / 公路，黄金时刻自然光，手持 + 偶尔航拍感；风会吹乱头发和衣角',
    reality: ['沙滩上有脚印、海藻、水痕，不是影棚布景', '水珠、沙粒、防晒霜的白痕都真实出现', '风大时收音会有杂音，保留', '人物会被晒得眯眼、头发乱，不精修'],
    sound: '海浪 / 风 / 鸟叫 + 轻快 BGM，无对白',
    ban: '泳装 / 贴身衣物展示健康自然，不低俗、不做身体局部特写、不摆挑逗姿态；不做危险水域动作；画面内无可读文字',
    acts: [
      '海边 / 山野大全景，主角背对镜头走向水或风景，{goods} 在手里或身上',
      '转身 / 回头，{goods} 与人物、环境同框，光线是黄金时刻',
      '{detail}——再给水珠、沙粒、布料反光的特写',
      '{hand}；在户外真实使用（戴上、涂、撑开、装水），风吹动头发',
      '运动中的一镜：跑进水里 / 跳下 / 骑行，{sell1} 在动态里显出来',
      '坐下来休息，喝一口 / 擦一下 / 收起来，环境音（浪、风、鸟）',
      '黄昏光里，人物与 {goods} 的侧影 / 剪影',
      '定格在 {goods} 上 0.8 秒，背景海浪继续'
    ]
  },
  {
    key: 'tutorial',
    name: '教程三步',
    tag: '教程版',
    energy: 'fast',
    voice: true,
    cats: ['beauty', 'kitchen', 'tool', 'digital', 'office', 'health'],
    keywords: /怎么用|教程|三步|新手|上手|搭配|做法/i,
    why: '把"不会用"变成"我也能学会"：三步演示完，购买阻力就没了',
    world: '桌面俯拍 + 正面近景，自然光加补光；固定机位为主，手部动作清楚',
    reality: ['桌面就是日常桌面，旁边有杂物', '第一步会有点笨拙，后面才熟练', '中间有一次小失误（放歪了、擦一下）', '环境音真实：抽屉、包装拆开、水龙头'],
    sound: '同期口播（短句报步骤）+ 操作音 + 轻 BGM',
    soundNoVoice: '操作音（按键、翻页、装拆卡扣）+ 轻 BGM',
    ban: '不出现夸大功效的断言；不省略关键安全步骤；画面内无字幕（步骤靠动作和口播）',
    acts: [
      '直接给结果：成品先亮一下，配一句"三步就能搞定"',
      '桌面俯拍，{goods} 与工具 / 材料排开，手入镜',
      '第一步：{hand}，俯拍特写，动作慢而清楚',
      '第二步：{detail} 的关键点，手指点一下',
      '第三步：完成，{sell1} 的结果出现',
      '换一个人 / 换一个场景重复一次，证明可复制',
      '成品与 {goods} 同框，前后对比',
      '俯拍定格 0.8 秒'
    ]
  },

  // ==================================================================
  //  2026-11-27 第 39 条：6 种高流量形态
  //  前 14 种解决「怎么拍得像真的」，这 6 种解决「凭什么让人看完、想转发」。
  //  全部按公开方法论重写：抽象营销四特征、热梗结构、剧情反转、
  //  节日仪式感、堆量开箱、答疑打假（Myth Busting）。
  // ==================================================================
  {
    key: 'abstract',
    hookInActs: true,
    name: '抽象发疯',
    tag: '抽象版',
    energy: 'fast',
    voice: false,
    cats: ['stress', 'toy', 'home', 'kitchen', 'office', 'digital', 'beauty', 'food', 'drinkware'],
    keywords: /解压|搞怪|沙雕|抽象|整活|魔性|离谱|丑萌|无厘头|奇怪/i,
    why: '反逻辑的动作配一张一本正经的脸，绕开观众对"广告说教"的防御；先笑出来，才愿意看商品',
    world: '完全真实的日常空间（家里 / 工位 / 街边），不打戏剧光、不加滤镜；正因为画面正常，动作才显得荒谬',
    reality: ['人物全程不笑场，表情零波动，动作极其认真', '周围有不知情的路人或家人在正常做事', '道具是真实生活里就有的（拖鞋、饭盒、文件夹）', '动作越认真越好笑，不需要夸张表情'],
    sound: '现场环境声保持正常（别人照常说话、走路）+ 一段庄重或复古的配乐，反差越大越好',
    soundNoVoice: '现场环境声 + 庄重/复古配乐，全片无人声台词',
    ban: '不做低俗、不嘲弄具体人群、不变形商品；荒诞只能落在动作上，不能落在人身上',
    acts: [
      '一个完全不属于这个场景的动作：把 {goods} 双手举过头顶、对它鞠躬、用放大镜端详、把它供在桌子正中；画面正常打光，人物面无表情',
      '慢慢拉开：原来主角手里拿的就是 {goods}，人物直视前方，表情毫无波动',
      '{detail} 被极其严肃地展示，像在鉴定一件文物；手指扶着它，动作郑重',
      '{hand}，但用最笨拙、最夸张的方式做，全程不看镜头',
      '同一个动作突然加速三连：第一遍正常、第二遍加速、第三遍极快，形成鬼畜节奏',
      '动作戛然而止，人物保持最后一个姿势不动两秒；背景里别人照常经过、照常做事',
      '结果出现：{sell1} 兑现，人物依旧面无表情地点了一下头',
      '定格：人物面无表情 + {goods} 在画面正中，最后一帧完全静止'
    ]
  },
  {
    key: 'meme',
    hookInActs: true,
    name: '热梗复刻',
    tag: '热梗版',
    energy: 'fast',
    voice: false,
    cats: ['stress', 'festival', 'food', 'drinkware', 'toy', 'apparel', 'beauty', 'home', 'kitchen'],
    keywords: /梗|热梗|同款|整活|复古|港风|纪录片|电视购物|玩梗/i,
    why: '借一个大家都熟的"结构"而不是某条视频：观众三秒内认出在玩梗，产生接梗和二创的冲动',
    world: '故意用一种"正经质感"的世界：胶片颗粒的复古港风 / 纪录片式自然光 / 电视购物的硬光棚拍，三选一，和内容形成错位',
    reality: ['质感做足：颗粒、暗角、老电视边缘、硬光阴影，一样不少', '内容极日常甚至荒谬，和质感形成反向落差', '节奏先慢后突然变快，落差本身是笑点', '配乐选有年代感或仪式感的，不用当下流行曲'],
    sound: '有年代感/仪式感的配乐 + 干净的环境声，全片无人声台词',
    soundNoVoice: '年代感配乐 + 环境声，无对白',
    ban: '不复刻具体影视片段、台词、音乐与分镜；不模仿真实人物的相貌声音；不使用他人视频素材',
    acts: [
      '正经质感的开场：缓慢推镜 + 胶片颗粒，画面里却是一件特别日常的东西（{goods} 的局部）',
      '一本正经地介绍它，像在讲一件出土文物；人物不出镜，只有手与商品',
      '{detail} 微距，配庄重的运镜，像在做文物鉴定',
      '{hand}，动作极其郑重，和前面的仪式感完全匹配',
      '突然切回现实：手持竖拍感、光线变平、节奏变快，前面那套质感「破功」',
      '连续使用 2-3 个日常动作，节奏推到最快，环境声变真实',
      '结果：{sell1} 兑现，画面停一下',
      '回到第一镜的庄重构图，{goods} 在正中定格'
    ]
  },
  {
    key: 'twist',
    hookInActs: true,
    name: '剧情反转',
    tag: '反转版',
    energy: 'handheld',
    voice: false,
    cats: ['home', 'kitchen', 'cleaning', 'car', 'digital', 'apparel', 'beauty', 'tool', 'textile'],
    keywords: /反转|没想到|救场|翻车|尴尬|临时|突然|差点/i,
    why: '前 3 秒让人以为在看别的事，中段反转，看完才发现是广告——完播率最高的一类结构',
    world: '一个具体的生活冲突现场：水漫出来、衣服被染色、东西散了一地、客人突然到门口',
    reality: ['冲突必须真实可信：手忙脚乱、拿错东西、东西掉地上', '反转靠画面，不靠字幕解释', '解决过程只用一个动作，干脆利落', '结尾有一声真实的长呼气'],
    sound: '冲突段的现场声要乱（水声、碰撞、脚步），解决后突然变干净，只留一个操作音 + 轻 BGM',
    soundNoVoice: '现场声由乱到静 + 轻 BGM，无对白',
    ban: '不演火灾、触电、漏水到楼下等真实事故；不贬低他人；反转不能靠文字说明',
    acts: [
      '冲突现场：一件正在变糟的事（水漫出来 / 衣服被染色 / 东西散了一地），人物手忙脚乱地抢救',
      '人物慌着找东西、翻柜子、翻包，镜头跟着晃，节奏乱',
      '手突然停住：摸到了 {goods}（只给局部，不给全貌）',
      '{hand}，动作干脆，眼前的乱开始被收拾住',
      '反转点：真正的问题不是一开始那个（比如不是水，是接口松了；不是脏，是放错了）',
      '用 {goods} 把真正的问题解决，动作连贯、一气呵成',
      '结果：{sell1} 前后对比明显，人物松一口气坐下去',
      '{goods} 停在问题刚被解决的位置，画面定格'
    ]
  },
  {
    key: 'festival',
    hookInActs: true,
    name: '节日仪式',
    tag: '节日版',
    energy: 'handheld',
    voice: false,
    cats: ['festival', 'gift', 'home', 'textile', 'food', 'liquor', 'beauty', 'jewelry', 'apparel'],
    keywords: /圣诞|万圣|新年|春节|生日|节日|派对|礼物|礼盒|布置|仪式/i,
    why: '节日商品卖的是「把这一天变得不一样」：先把氛围做起来，商品在情绪最高点出现',
    world: '有节日布置的真实空间：灯串、松枝、礼物盒、铺开的桌布；暖光为主，晚上靠灯串自发光',
    reality: ['保留筹备的痕迹：包装纸屑、剪剩的丝带、还没摆完的装饰', '布置过程有点笨拙，不是一键完成', '灯亮起来那一刻要有真实的明暗变化', '环境里有家人的声音或电视声（听不清内容）'],
    sound: '环境声（纸盒、丝带、脚步）+ 节日感 BGM；灯亮起时音乐同步抬起来',
    soundNoVoice: '环境声 + 节日感 BGM，无对白',
    ban: '不复刻受版权保护的角色形象；不使用明火；不出现品牌与可读文字',
    acts: [
      '空桌或空墙，只有几样还没拆封的节日物件；镜头从地面缓慢升起',
      '手开始布置：铺开、摆上、挂起，动作有讲究也有一点笨拙',
      '{detail} 微距：绒面、亮片、金属反光的节日质感',
      '{hand}，把 {goods} 放到它在画面里的位置，退后半步看一眼',
      '点亮的那一瞬间：灯串亮起 / 穿上 / 挂好，整个空间的色温变了',
      '人物在布置好的空间里做一件节日小事：放下礼物、照一下镜子、转半圈',
      '退到门口看整体，暖光铺满画面，{sell1} 落在氛围里',
      '定格在最好看的那一角，灯还在轻轻呼吸'
    ]
  },
  {
    key: 'stack',
    hookInActs: true,
    name: '堆量开箱',
    tag: '堆量版',
    energy: 'fast',
    voice: false,
    cats: ['office', 'toy', 'gift', 'beauty', 'food', 'apparel', 'jewelry', 'book', 'stress'],
    keywords: /一整套|多件|组合|装得多|一整箱|满满|囤|多色|多款/i,
    why: '「量」是最原始的说服力：一整排、一整箱、一把抓起来，占便宜的心理立刻成立',
    world: '浅色台面俯拍 + 一个容器（箱 / 篮 / 抽屉），背景干净留白',
    reality: ['数量真实可数，不靠后期复制', '手会有拿不住的一两件滑落', '容器合上时会有点吃力', '俯拍机位固定，只有手在动'],
    sound: '塑料/纸盒的摩擦声、倒出来的哗啦声、拉链与扣合声，节奏干脆',
    soundNoVoice: '倒出、摩擦、扣合等实物音效，无对白',
    ban: '不虚标件数与价值；不用后期复制粘贴制造数量；不出现价格、折扣、划线原价',
    acts: [
      '一整堆同款堆在台面上（或正从箱口往外涌），只给局部，看不出有多少',
      '镜头拉开给全：一整箱 {goods}，堆到快溢出来',
      '{detail} 微距，从堆里拿起一件细看',
      '一把抓起来 3-5 件，手掌几乎包不住',
      '一件一件排开、对齐，从一排铺满整个台面',
      '装进容器再合上：盖子吃力地压下去、拉链被硬拉上',
      '全部收好，容器鼓起来，{sell1} 一眼可见',
      '固定俯拍定格：排满的台面 / 鼓起的容器'
    ]
  },
  {
    key: 'myth',
    hookInActs: true,
    name: '答疑打假',
    tag: '答疑版',
    energy: 'fast',
    voice: true,
    cats: ['cleaning', 'beauty', 'health', 'kitchen', 'appliance', 'car', 'tool', 'digital'],
    keywords: /智商税|没用|打假|辟谣|真的吗|对比|实测|答疑/i,
    why: '直接回答「这东西是不是智商税」，把最大的购买阻力当面拆掉，比夸十句都好用',
    world: '桌面正面机位 + 俯拍特写，光线均匀明亮，像在给人认真解释一件事',
    reality: ['有真实的对比道具：旧方法用的工具、对照组、量杯', '第一次不完美也保留，显得可信', '手上会有小失误，不剪掉', '说话速度快但清楚，不喊口号'],
    sound: '同期口播（短句、不喊）+ 操作音 + 极轻 BGM',
    soundNoVoice: '操作音 + 极轻 BGM（无口播时靠画面完成对比）',
    ban: '不贬低具体竞品品牌；不做伪科学对比；不宣称医疗功效、不出现杀菌率等数据；不演"专家背书"',
    acts: [
      '直接抛问题：为什么大家都说 {goods} 没用；画面是它的一句特写，人物正面半身',
      '把「旧方法」的对比道具拿出来，和 {goods} 摆在一起，同框',
      '旧方法当场做一遍，结果不理想（保留真实的失败感）',
      '换成 {goods}：{hand}，动作和刚才完全一样的条件',
      '同一条件下再做一遍，结果明显不同；两个结果同框',
      '{detail} 微距，指出关键差别到底在哪',
      '结论：不是没用，是用法不对；{sell1} 在这一刻落地',
      '{goods} 在结果旁边定格，画面稳定收住'
    ]
  }
];

// 品类 → 形态优先级（分数相同或品类没覆盖时用它兜底）
const CAT_ORDER = {
  apparel: ['ootd', 'street', 'travel', 'skit'],
  beauty: ['ugc', 'interview', 'beforeafter', 'cinematic'],
  food: ['food', 'tutorial', 'interview', 'street'],
  drinkware: ['pov', 'roomtour', 'ugc', 'test'],
  kitchen: ['food', 'tutorial', 'beforeafter', 'ugc'],
  home: ['roomtour', 'beforeafter', 'skit', 'pov'],
  appliance: ['pov', 'test', 'beforeafter', 'roomtour'],
  digital: ['pov', 'street', 'ugc', 'test'],
  tool: ['test', 'tutorial', 'skit', 'pov'],
  sports: ['travel', 'test', 'pov', 'street'],
  pet: ['pet', 'skit', 'ugc', 'roomtour'],
  jewelry: ['cinematic', 'ootd', 'street', 'interview'],
  eyewear: ['street', 'ootd', 'cinematic', 'interview'],
  maternal: ['skit', 'pov', 'roomtour', 'ugc'],
  toy: ['skit', 'pet', 'tutorial', 'street'],
  health: ['ugc', 'beforeafter', 'tutorial', 'pov'],
  garden: ['beforeafter', 'roomtour', 'tutorial', 'test'],
  office: ['pov', 'tutorial', 'street', 'roomtour'],
  car: ['pov', 'test', 'street', 'cinematic'],
  gift: ['festival', 'stack', 'cinematic', 'skit'],
  // ===== 第 39 条新增门类：每个品类先定「最出单的形态」，再看分数微调 =====
  stress: ['abstract', 'test', 'ugc', 'pov'],
  festival: ['festival', 'cinematic', 'skit', 'ootd'],
  cleaning: ['beforeafter', 'test', 'tutorial', 'ugc'],
  textile: ['roomtour', 'beforeafter', 'cinematic', 'pov'],
  liquor: ['cinematic', 'interview', 'food', 'ugc'],
  book: ['tutorial', 'interview', 'cinematic', 'roomtour'],
  // 兜底：认不出品类时**绝不能用街拍漫游**——「压蒜器 / 量勺 / 打蛋器」被推成街头漫步就是荒谬。
  // 这里只用「商品本身怎么拍都成立」的四种：手持实测 / 第一人称 / 教程三步 / 电影感广告。
  default: ['ugc', 'pov', 'tutorial', 'cinematic']
};

// 卖点加权：同一个品类里，卖点不同，最合适的形态也不同
// （清洁剂不该用美食 ASMR，泳衣不该用硬核实测）
const BOOST = {
  // 第 56 条：「收纳 / 整理」不是脏→净的对比，是收进去、摆整齐，走居家漫游。
  // 以前这两个词挂在 beforeafter 上，牙刷收纳盒被推成「一半乱一半整齐」的对比片。
  beforeafter: { re: /清洁|去污|去油|油污|除垢|除螨|水垢|异味|改造|翻新|污渍/, w: 9 },
  roomtour: { re: /收纳|整理|置物|收纳盒|收纳架|牙刷架/, w: 8 },
  test: { re: /防水|防摔|承重|耐磨|抗压|耐用|暴力|续航|抗摔|耐高温/, w: 8 },
  food: { re: /吃|喝|零食|饮料|咖啡|茶|烘焙|酱|水果|速食|美食|好吃/, w: 6 },
  ootd: { re: /泳装|泳衣|比基尼|内衣|裙|裤|外套|版型|显瘦|显高|面料|垂坠/, w: 7 },
  street: { re: /出街|通勤|city|walk|穿搭|街拍|路人/, w: 4 },
  pet: { re: /猫|狗|宠物|铲屎|掉毛|毛孩子/, w: 6 },
  skit: { re: /懒|麻烦|崩溃|室友|老公|老婆|娃|脏|乱|吵/, w: 3 },
  travel: { re: /海边|沙滩|度假|露营|户外|防晒|旅行|溯溪/, w: 5 }
};

// ===== 第 40 条：6 个高流量形态要单独吃「卖点」 =====
// 和上面 BOOST 的区别：BOOST 吃整段文本、权重固定；这里只吃卖点/人群/补充要求，
// 命中时按原权重加分、商品名里出现时减半 —— 因为「解压」写在卖点里才是真的该拍成解压片。
const SELL_BOOST = {
  abstract: { re: /解压|减压|好玩|有趣|上头|魔性|停不下来|沙雕|搞怪|整活|捏捏|按按/, w: 8 },
  meme: { re: /网红|同款|爆款|热梗|玩梗|氛围感|出片|复古|港风/, w: 5 },
  twist: { re: /救场|应急|一秒|一擦|没想到|反转|尴尬|翻车|临时|突然|差点/, w: 7 },
  festival: { re: /节日|圣诞|万圣|过年|新年|春节|生日|布置|仪式/, w: 7 },
  cinematic: { re: /高级|质感|面子|体面|礼盒|轻奢|高端|限量/, w: 6 },
  stack: { re: /一整套|多件|组合|囤|超值|量多|满满|多色|多款|一整箱|一盒/, w: 8 },
  myth: { re: /智商税|真的有用|实测|对比|除菌|去污|除螨|效果|有用吗|到底/, w: 6 }
};

// 人群也会改变最优拍法：学生党看抽象整活，宝妈看情景段子，送礼看节日仪式。
// 以前只吃商品名，导致「同一件保温杯，卖给宿舍和卖给客户」是同一条片子。
const AUDIENCE_BOOST = [
  { re: /学生|宿舍|校园|打工人|上班族|通勤|工位|社畜/, add: { abstract: 4, meme: 3, stack: 2, pov: 2 } },
  { re: /宝妈|妈妈|母婴|带娃|宝宝|孕/, add: { skit: 4, ugc: 3, tutorial: 2 } },
  { re: /送礼|礼物|送人|伴手礼|节日|长辈|领导|客户|朋友生日/, add: { festival: 5, stack: 2, cinematic: 2 } },
  { re: /健身|运动|户外|露营|跑步|徒步/, add: { test: 3, travel: 3, tutorial: 2 } },
  { re: /精致|轻奢|高端|质感|氛围|博主/, add: { cinematic: 4, roomtour: 2, ootd: 2 } }
];

// 明显不合适的形态直接压到最低分，避免"清洁剂配美食 ASMR"这种错配
const AVOID = {
  food: /清洁|去污|油污|洗衣|垃圾袋|抹布|马桶|除菌|保温杯|水杯|吸管杯|马克杯|杯身/,
  travel: /数据线|充电器|键盘|鼠标|办公/,
  pet: /婴儿车|奶瓶|成人/,
  cinematic: /厨房|清洁|垃圾|宠物毛/,
  tutorial: /零食|饮料/
};


// ---------- 相机身份（Look）----------
// 参考 ClipForge 的「相机身份词前置」做法：句首的介质词权重最高，
// 先把"这是用什么拍的"说清楚，模型才不会默认输出影棚级塑料画面。
const LOOKS = {
  street: '手机 26mm 主摄直出，竖屏，轻微数码锐化，肤色自然不过曝',
  pov: '胸前/头盔固定机位，广角 24mm，画面随呼吸轻微起伏',
  ugc: '手机前置 24mm 自拍视角，手臂偶尔入画，室内混合光',
  skit: '手机后置 35mm，固定机位为主，客厅顶光，画面略平',
  interview: '手机后置 35mm + 领夹麦，街边自然光，背景人流虚化',
  ootd: '手机 26mm 与相机 50mm 交替，自然光，跟焦有半拍呼吸',
  food: '微距 90mm，侧逆光，浅景深，暖色温 3200K',
  test: '运动相机广角 + 手机近景，硬光，允许轻微过曝',
  beforeafter: '手机 26mm 固定俯拍/平视，室内顶光，白光 5000K',
  roomtour: '手机广角 24mm 稳定器，窗光为主，暖色 4000K',
  cinematic: '全画幅 35mm，浅景深，单光源，冷调 5600K 或暖调 3000K',
  pet: '手机 26mm 低机位，室内自然光，快门略慢有轻微拖影',
  travel: '手机 26mm + 运动相机，黄金时刻，高光允许略过曝',
  tutorial: '手机俯拍 26mm 固定，桌面补光，白光 5000K',
  free: '手机 26mm 主摄直出，竖屏，自然光，轻微手持抖动'
};
function lookOf(format) {
  return (format && LOOKS[format.key]) || '手机 26mm 主摄直出，竖屏，自然光';
}

// 占位符兜底：调用方漏传某个字段时（例如「混剪」只传了 goods 没传 sell1），
// 以前会把 {sell1} 原样留在提示词里，直接发给豆包，等于让模型自己猜。
// 这里给每个占位符一句能用的替身，宁可写得笼统，也不让花括号露出来。
const CTX_FALLBACK = {
  goods: '这件商品',
  name: '这件商品',
  sell1: '它最实在的那个好处',
  sell2: '它最实在的那个好处',
  sell3: '它最实在的那个好处',
  detail: '材质与结构的真实细节',
  hand: '一只手拿起并放回，展示握持手感',
  use: '按真实方式使用它',
  end: '商品回到画面中心，环境保持自然',
  scene: '真实生活场景',
  light: '窗边自然光，全片光位固定',
  cast: '真实日常穿着的主角',
  size: '与手、人体、桌面等参照物的比例一致',
  prop: '生活里本来就有的道具',
  endbit: '光影移动或人物还没停下的手',
  trouble_name: '一个真实的小麻烦',
  trouble_setup: '主角被这个小麻烦困住',
  trouble_turn: '试了一下这件商品',
  trouble_after: '麻烦被解决，人松了一口气'
};
function fill(tpl, ctx) {
  const c = ctx || {};
  const out = String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => {
    const v = c[k];
    if (v != null && v !== '') return String(v);
    return CTX_FALLBACK[k] != null ? CTX_FALLBACK[k] : '';
  });
  // 第 61 条：模板是按「衣服」写的，穿在脚 / 头 / 耳 / 腕上的商品要换掉服装措辞。
  // 只改措辞，不改形态选择（形态仍然自由）。
  return (ctx && ctx.wearPart) ? WEAR.styleText(out, ctx.wearPart) : out;
}

/**
 * 给 20 种形态打分：品类 >> 卖点关键词 > 人群 > 商品名关键词 > 默认优先级。
 * 返回带「为什么加分」的明细，供自动构思解释给用户看（第 40 条）。
 *
 * 为什么要把「卖点 / 人群」单独拆出来：
 * 同是保温杯，卖点写「24 小时保温」和写「送客户有面子」，最优拍法完全不同。
 * 以前只用商品名 + 一个混合 text 打分，卖点只值 5 分，压不过品类顺序。
 */
function rankFormatsDetailed(input = {}) {
  let p = {};
  // 先纠偏再打分/选形态：睡袋被认成帐篷、清洁剂被认成厨具时，不纠正就会推荐错形态
  try { p = refineProduct(productLib.analyze(input), input) || {}; } catch (e) { p = {}; }
  const nameText = [
    input.name, input.category, p.name, p.cat, p.catLabel, p.form, p.formLabel, p.core
  ].filter(Boolean).join(' ');
  const sellText = [input.sellingPoints, input.audience, input.extra].filter(Boolean).join(' ');
  const text = nameText + ' ' + sellText;

  // 品类：先信 product.js 的形态库，认不出来再走 CAT_HINTS 兜底（全类目覆盖）
  const cat = catOf(input, p);
  const order = CAT_ORDER[cat] || CAT_ORDER.default;

  // 第 60 条：形态选择完全自由，不因「商品该在哪个场景」扣分或禁用任何形态。
  // 现实生活逻辑不参与打分，只在提示词层与形态给的场景 / 风格 / 人物协同（见 lib/scene.js）。
  const hitsFrom = (re, src, label, max = 2) => {
    const g = new RegExp(re.source, 'gi');
    const found = [];
    let m;
    while ((m = g.exec(src)) && found.length < max) {
      if (m[0] && found.indexOf(m[0]) < 0) found.push(m[0]);
      if (!g.global) break;
    }
    return found.map(w => label ? label + '「' + w + '」' : w);
  };

  const scored = FORMATS.map(f => {
    let s = 0;
    const hits = [];
    const oi = order.indexOf(f.key);
    if (oi >= 0) { s += 12 - oi * 2; hits.push('品类首选'); }   // 品类首选最高
    if (f.cats.includes(cat)) s += 3;
    if (f.keywords && f.keywords.test(text)) { s += 5; hits.push('商品词命中'); }

    // 卖点权重最高：卖点里出现「解压 / 送礼 / 一整套」这类词，直接决定该拍成什么
    const sb = SELL_BOOST[f.key];
    if (sb) {
      if (sb.re.test(sellText)) {
        s += sb.w;
        hits.push(...hitsFrom(sb.re, sellText, '卖点', 2));
      } else if (sb.re.test(nameText)) {
        s += Math.round(sb.w * 0.5);
        hits.push(...hitsFrom(sb.re, nameText, '商品名', 1));
      }
    }
    const boost = BOOST[f.key];
    if (boost && boost.re.test(text)) { s += boost.w; hits.push(...hitsFrom(boost.re, text, '', 1)); }

    // 人群适配：宿舍党 / 宝妈 / 送礼 / 健身，各自有更吃的拍法
    for (const ab of AUDIENCE_BOOST) {
      if (!ab.add[f.key]) continue;
      if (!ab.re.test(sellText)) continue;
      s += ab.add[f.key];
      hits.push(...hitsFrom(ab.re, sellText, '人群', 1));
    }

    // 泳装类的最佳场景就是海边/泳池：旅拍优先，穿搭型录退一位
    if (/泳装|泳衣|比基尼/.test(text)) {
      // 泳装的天然场景就是海边/泳池：旅拍必须压过穿搭型录（ootd 的「显瘦」加权会抢分）
      if (f.key === 'travel') { s += 12; hits.push('泳装天然场景'); }
      if (f.key === 'ootd') s -= 6;
    }
    // 品类偏好微调 + 个别商品的固定拍法
    const tune = TUNE[cat];
    if (tune && tune[f.key]) s += tune[f.key];
    for (const pt of PRODUCT_TUNE) {
      if (pt.re.test(text) && pt.tune[f.key]) s += pt.tune[f.key];
    }
    const avoid = AVOID[f.key];
    if (avoid && avoid.test(text)) s -= 25;
    // 同一形态重复加分去重，最多展示 3 条理由
    const uniqHits = hits.filter((h, i) => h && hits.indexOf(h) === i).slice(0, 3);
    return { f, s, oi: oi >= 0 ? oi : 99, hits: uniqHits };
  });
  scored.sort((a, b) => b.s - a.s || a.oi - b.oi);
  return scored;
}

function rankFormats(input = {}) {
  return rankFormatsDetailed(input).map(x => x.f);
}

/** 自动构思的「为什么选它」：把品类、卖点、人群命中的证据拼成一句人话 */
function reasonOf(chosen, pool, p) {
  if (!chosen) return '';
  const parts = [];
  if (p && p.catLabel) parts.push(`品类「${p.catLabel}」`);
  const evidence = (chosen.hits || []).filter(h => h !== '品类首选').slice(0, 2);
  if (evidence.length) parts.push(evidence.join(' + '));
  else if ((chosen.hits || []).indexOf('品类首选') >= 0) parts.push('该类目最出单的拍法');
  const second = pool && pool[1];
  const gap = chosen.s - ((second && second.s) || 0);
  if (second && gap <= 1 && chosen !== pool[0]) parts.push('和备选分数接近，按轮换换了一种');
  const head = parts.length ? parts.join('，') : '按品类匹配';
  return `${head}，所以选「${chosen.f.name}」`;
}

/**
 * 形态 + 调性的唯一决策入口（第 40 条）。
 * 本地模板、AI 代写任务书、界面预览都调它，保证三处永远是同一个答案。
 *
 * @param {object} input 任务参数（含 formatKey / variant）
 * @param {number} variant 重抽版本号：自动模式下轮换前三个候选
 * @returns {{auto:boolean,mode:string,requested:string,format:object,candidates:Array,reason:string,confidence:string}}
 */
function decide(input = {}, variant = 0) {
  const n = Math.abs(parseInt(variant, 10) || 0);
  const requested = String(input.formatKey || '').trim();
  let p = {};
  // 先纠偏再打分/选形态：睡袋被认成帐篷、清洁剂被认成厨具时，不纠正就会推荐错形态
  try { p = refineProduct(productLib.analyze(input), input) || {}; } catch (e) { p = {}; }

  // 用户在界面上指定了形态：直接用，不再按分数改主意（重抽也保持这个形态）
  if (requested === 'free') {
    const f = buildFree(input, n);
    return { auto: false, mode: 'free', requested, format: f, candidates: [], reason: f.why, confidence: '—' };
  }
  if (requested) {
    const f = FORMATS.find(x => x.key === requested);
    if (f) return { auto: false, mode: 'manual', requested, format: f, candidates: [], reason: f.why, confidence: '—' };
  }

  const ranked = rankFormatsDetailed(input);
  const pool = ranked.slice(0, 3);
  const chosen = pool[n % pool.length] || { f: FORMATS[0], s: 0, hits: [] };
  const gap = (pool[0].s || 0) - ((pool[1] && pool[1].s) || 0);

  // 认不出品类时（cat === 'default'）不要假装很懂：说清楚是兜底，让用户自己定。
  // 「压蒜器 → 街拍漫游」之所以荒谬，就是因为以前这条兜底既不解释也不提示。
  const cat = catOf(input, p);
  const unknown = cat === 'default';
  let reason = unknown
    ? `没认出「${String(input.name || '').trim() || '这个商品'}」是什么品类，先按最通用的拍法走；建议把「品类」填上，或在下面手动挑一个更贴的形态`
    : reasonOf(chosen, pool, p);
  if (n > 0) reason = `重抽第 ${n + 1} 版换一种叙事路子：` + reason;
  return {
    auto: true,
    mode: 'auto',
    requested: '',
    format: chosen.f,
    candidates: pool.map(x => ({ key: x.f.key, name: x.f.name, tag: x.f.tag, score: x.s, hits: x.hits })),
    reason,
    confidence: unknown ? 'low' : (gap >= 8 ? 'high' : gap >= 4 ? 'mid' : 'low'),
    unknownCat: unknown,
    cat
  };
}

/**
 * 选形态：第 0 版用最匹配的，重抽（variant 1/2/3）自动换下一种，
 * 保证同一件商品每次重抽都是不同的叙事路子，不会八条片子一个样。
 */

// ============================================================
//  全类目兜底：product.js 的形态库认不出来时，按名字/品类词推品类。
//  只在前一步返回 'default' 时才启用，所以不会覆盖已有的精准识别。
//  加新品类就往这里加一行，保证"任意商品进来都有像样的拍法"。
// ============================================================
const CAT_HINTS = [
  // 第 39 条新增门类排在最前：这些名字里常夹着别的品类词（键盘/衣/被/液），
  // 放后面会被 apparel/home/kitchen 抢走。
  { re: /圣诞|万圣|cosplay|cos服|精灵服|节日装扮|节日套装|派对布置|生日布置|南瓜灯|灯串|花环/i, cat: 'festival' },
  { re: /解压|减压|捏捏|按按乐|无限魔方|指尖陀螺|fidget|解压球/i, cat: 'stress' },
  { re: /洗衣液|洗衣凝珠|洗洁精|油污净|除螨喷雾|洁厕|管道疏通|柔顺剂|衣物除菌/i, cat: 'cleaning' },
  { re: /四件套|被芯|羽绒被|蚕丝被|床垫|床笠|凉席|遮光帘|窗帘/i, cat: 'textile' },
  { re: /红酒|葡萄酒|白酒|啤酒|精酿|威士忌|果酒|清酒|起泡酒/i, cat: 'liquor' },
  { re: /图书|书籍|绘本|字帖|漫画书|读物|文创/i, cat: 'book' },
  { re: /泳装|泳衣|比基尼|内衣|文胸|吊带|睡裙|家居服|袜|围巾|手套|腰带|帽|T恤|卫衣|毛衣|牛仔/i, cat: 'apparel' },
  { re: /洗面|洁面|爽肤|卸妆|护手|身体乳|唇膏|唇釉|眼影|睫毛|指甲油|假发|发片|发膜|护发|染发|美妆|护肤|面膜|防晒霜/i, cat: 'beauty' },
  { re: /美缝|填缝|除霉|玻璃胶|防水涂料|墙贴|补墙|乳胶漆|腻子|除湿盒|樟脑/i, cat: 'home' },
  { re: /鱼缸|水族|龟缸|过滤器|加热棒|水草|猫爬|逗猫|磨牙/i, cat: 'pet' },
  { re: /螺丝|膨胀管|钻头|砂纸|胶枪|电烙铁|焊|水平仪|钳|锯|卷尺|美工刀/i, cat: 'tool' },
  { re: /营养土|种子|多肉|园艺|浇水壶|喷壶|花架|绿植|花盆/i, cat: 'garden' },
  { re: /纸尿裤|湿巾|吸奶|防溢|孕妇|待产|围兜/i, cat: 'maternal' },
  { re: /修正带|文件夹|订书|打印纸|便利贴|钢笔|马克笔|荧光笔|手账/i, cat: 'office' },
  { re: /瑜伽|健身|哑铃|壶铃|弹力带|护膝|护腕|骑行|登山|跳绳|泳镜/i, cat: 'sports' },
  { re: /项链|戒指|手镯|耳钉|耳环|吊坠|手链|珠宝|锁骨链/i, cat: 'jewelry' },
  { re: /墨镜|眼镜|镜片|偏光|隐形眼镜|美瞳|护理液/i, cat: 'eyewear' },
  { re: /按摩|筋膜|颈椎|血压|血糖|艾灸|刮痧|护腰/i, cat: 'health' },
  { re: /车载|车充|行车记录|座套|脚垫|方向盘/i, cat: 'car' },
  { re: /积木|拼图|盲盒|手办|玩偶|模型|遥控|拼装/i, cat: 'toy' },
  { re: /吉他|尤克里里|钢琴|电子琴|口琴|小提琴|鼓|麦克风|乐器/, cat: 'digital' },
  { re: /渔具|鱼竿|渔线|路亚|鱼钩|钓箱/, cat: 'sports' },
  { re: /隔音|吸音|门缝|密封条|防撞|地垫|地毯|地垫|凉席|被芯|羽绒被|蚕丝被|被子|床垫|床笠/, cat: 'home' },
  { re: /车贴|车身贴|拉花|贴纸.{0,2}车|车内装饰|挂件.{0,2}车|车标/, cat: 'car' },
  { re: /纹身贴|纹身|身体贴|临时贴/, cat: 'beauty' },
  { re: /贴纸|立牌|徽章|手账贴/, cat: 'office' },
  { re: /雨伞|雨衣|伞/, cat: 'home' },
  { re: /行李箱|拉杆箱|登机箱|收纳箱/, cat: 'home' },
  { re: /电蚊拍|灭蚊|驱蚊|蚊香/, cat: 'home' },
  { re: /暖手宝|热水袋|暖宝宝|电热毯/, cat: 'appliance' },
  { re: /洗手液|消毒液|湿厕纸|酒精喷雾/, cat: 'beauty' },
  { re: /礼盒|礼品|伴手礼|礼物|礼袋|节礼/, cat: 'gift' },
  { re: /相框|画框|装饰画|挂钟|摆件/, cat: 'home' },
  { re: /颜料|画笔|水彩|油画|素描|手工材料/, cat: 'office' },
  // 「羽绒服」以「服」结尾，原来的「外套/衣/裤」全不命中；「手表」既不是珠宝也不是数码。
  { re: /羽绒服|棉服|冲锋衣|大衣|风衣|夹克|马甲|睡衣|睡袍|针织衫|毛衣|西装/, cat: 'apparel' },
  { re: /手表|腕表|手环/, cat: 'jewelry' },
  { re: /猫咪|梳毛器|宠物梳|猫抓板|狗绳|牵引绳/, cat: 'pet' },
  { re: /气球|彩带|生日帽|挂旗/, cat: 'festival' },
  { re: /咖啡|茶|零食|坚果|饼干|糖果|巧克力|酱|速食|饮料|酒|蜂蜜|果干|牛肉干/i, cat: 'food' },
  // 厨房小工具（第 41 条）：名字里没有「锅碗刀盘杯」，原来整批掉进通用商品 → 被判成街拍漫游。
  { re: /压蒜|蒜泥|蒜蓉|剥蒜|捣蒜|研钵|研磨碗|削皮|刨丝|擦丝|刮丝|切丝|切菜|开瓶器|厨房剪|量勺|量杯|厨房秤|滤网|漏勺|打蛋|蛋清分离|保鲜盒|洗菜篮|沥水|压面|擀面杖|蒸笼|蒸架|餐垫|筷子|勺子|汤勺|饭勺|叉子|餐盘|刨刀|封口夹|去核|挖球|磨刀棒|柠檬夹|和面盆|揉面垫/i, cat: 'kitchen' },
  { re: /锅|刀具|砧板|餐具|碗|盘|保鲜|烘焙|厨房|削皮|炒铲/i, cat: 'kitchen' },
  { re: /杯|壶|保温|吸管|水杯|冷水壶/i, cat: 'drinkware' },
  { re: /耳机|音箱|键盘|鼠标|充电|数据线|手机|电脑|平板|投影|相机|支架|背夹/i, cat: 'digital' },
  { re: /吸尘|洗地|扫地|风扇|加湿|净化|取暖|冰箱|空调|洗衣机|电饭|烤箱|炸锅|挂烫|熨斗/i, cat: 'appliance' },
  { re: /台灯|落地灯|枕|床品|窗帘|地毯|收纳|置物|沙发|椅|桌|柜|香薰|蜡烛|花瓶|衣架/i, cat: 'home' }
];

// 兜底命中品类后，提示词里要显示的中文标签（与 product.js 的 CATS 保持一致）
const CAT_LABEL = {
  apparel: '服饰', beauty: '美妆个护', home: '家居', kitchen: '厨具', drinkware: '杯壶',
  digital: '数码', appliance: '家电', food: '食品', sports: '运动户外', pet: '宠物用品',
  jewelry: '珠宝饰品', eyewear: '眼镜', office: '文具办公', toy: '玩具模型', car: '汽车用品',
  health: '按摩保健', garden: '园艺', tool: '五金工具', maternal: '母婴', gift: '礼盒礼品',
  festival: '节日派对', stress: '解压潮玩', cleaning: '家清日化', textile: '家纺布艺',
  liquor: '酒水', book: '图书文创'
};

// 兜底命中品类时「形态」写什么：给该类目下最中性的说法，避免和真实形态打架
const CAT_FORM = {
  apparel: '服饰单品', beauty: '护肤 / 彩妆单品', home: '家居用品', kitchen: '厨房用品',
  drinkware: '杯壶', digital: '数码配件', appliance: '小家电', food: '食品',
  sports: '运动装备', pet: '宠物用品', jewelry: '首饰', eyewear: '眼镜',
  office: '文具', toy: '玩具', car: '汽车用品', health: '保健器材',
  garden: '园艺用品', tool: '五金工具', maternal: '母婴用品', gift: '礼盒套装',
  festival: '节庆服饰 / 装饰', stress: '解压玩具', cleaning: '家清用品',
  textile: '家纺布艺', liquor: '酒水', book: '图书文创'
};

// 定格收尾时"还在动的小细节"：不同品类能拍到的东西完全不一样。
// 写死「滚轮 / 指示灯 / 尾巴」会让婴儿睡袋、毛巾这类商品收在一个根本不存在的部件上。
const END_BIT = {
  digital: '指示灯或屏幕的微亮',
  appliance: '指示灯或滚筒里还没停下的衣物',
  drinkware: '杯口的热气或杯壁的水珠',
  kitchen: '锅里的热气或案板上的水痕',
  food: '热气、油光或包装的一角回弹',
  beauty: '瓶身的反光或泵头残留的膏体',
  apparel: '布料的褶皱或衣角被风带起',
  eyewear: '镜片的反光或镜腿的轻微回弹',
  jewelry: '金属件的反光或链子在动',
  home: '布料的褶皱或窗边的光影移动',
  maternal: '宝宝的呼吸起伏或被角被小手带动',
  pet: '耳朵或尾巴',
  toy: '轮子或部件还没停下',
  sports: '汗珠、尘土或绳带还在晃',
  car: '金属件的反光或车缝线',
  tool: '金属屑、尘土或余震',
  garden: '叶片晃动或水珠滚落',
  health: '按摩头的余震或呼吸起伏',
  office: '纸页翻动或笔尖的反光',
  gift: '缎带回弹或盒盖还没合上',
  festival: '灯串的光还在墙面和面料上流动',
  stress: '键帽或模块还在回弹，手指刚离开',
  cleaning: '最后一缕泡沫流走，或擦过的表面反着光',
  textile: '布料的褶皱还没落定，或窗边的光斑在移动',
  liquor: '酒液还在杯里轻晃，挂壁的酒泪还没落下',
  book: '纸页回弹，或封面上的反光',
  default: '光影移动或人物还没停下的手'
};

function endbitOf(cat = '') {
  return END_BIT[cat] || END_BIT.default;
}

// 语义覆写：商品库按关键词分类，偶尔会认错「这件东西怎么被使用」。
// 这里按用途把品类改正过来，先于 CAT_HINTS 生效；`and` 是可选的第二组关键词，
// `only` 表示「只在原判为这个品类时才改」。
const CAT_OVERRIDES = [
  { re: /泳装|泳衣|比基尼|内衣|瑜伽服|运动内衣|紧身衣|运动服/, cat: 'apparel', why: '泳装/内衣常被归到运动户外，拍摄逻辑其实是穿搭' },
  { re: /清洁剂|去油污|洗衣液|除菌液/, cat: 'cleaning', only: 'kitchen', why: '油污清洁剂被归到厨具，实际拍的是家务' },
  { re: /护理液|隐形眼镜|美瞳/, cat: 'beauty', why: '按洗手台上的护肤流程拍，不按戴墨镜的街拍拍' },
  { re: /婴儿|宝宝|新生儿|幼儿/, and: /睡袋|抱被|包被|襁褓|爬行垫|睡垫/, cat: 'maternal', why: '婴儿睡袋被当成露营装备，实际是夜间照护' },
  { re: /宠物|猫|狗/, and: /饮水|喂食|猫砂|猫窝|狗窝|牵引|逗猫|磨牙/, cat: 'pet', why: '宠物饮水机/喂食器被归到小家电，主角其实是宠物' }
];

function catOf(input = {}, p = {}) {
  let cat = p.cat || 'default';
  const text = [input.name, input.category, input.sellingPoints, p.name, p.formLabel].filter(Boolean).join(' ');
  // 1) 语义覆写（表格见 CAT_OVERRIDES，文档 §3.1 由它生成）
  for (const o of CAT_OVERRIDES) {
    if (o.only && cat !== o.only) continue;
    if (!o.re.test(text)) continue;
    if (o.and && !o.and.test(text)) continue;
    cat = o.cat;
  }
  // 2) 贴纸类按用途分：车贴是汽车用品，纹身贴是彩妆，冰箱贴/墙贴是家居，其余是文具
  if (/车贴|车身贴|拉花/.test(text)) cat = 'car';
  else if (/纹身贴|身体贴|临时贴/.test(text)) cat = 'beauty';
  else if (/冰箱贴|墙贴|壁画/.test(text)) cat = 'home';
  // 3) 还是认不出来，才按商品名兜底推品类
  if (cat === 'default') {
    for (const h of CAT_HINTS) { if (h.re.test(text)) { cat = h.cat; break; } }
  }
  return cat;
}

// 每个品类再补一点形态偏好（打分层面的微调，不动品类表）
const TUNE = {
  jewelry: { cinematic: 5, street: -2 },
  toy: { skit: 3, pet: -6 },
  sports: { tutorial: 2 },
  maternal: { skit: 2 },
  health: { ugc: 3 },
  garden: { beforeafter: 3, roomtour: 2 },
  office: { tutorial: 3 },
  appliance: { pov: 3 },
  beverage: { food: 3 }
};

// 个别商品的拍法很固定，按商品词直接调（优先级高于品类档案）
const PRODUCT_TUNE = [
  // ===== 第 49 条：用户实测被「卖点关键词」带偏的几类 =====
  // 围裙是厨房穿戴：要么教程（怎么系、怎么用），要么居家漫游；绝不能街拍/穿搭/旅拍。
  { re: /围裙|厨房袖套/, tune: { tutorial: 9, roomtour: 4, pov: 2, street: -26, ootd: -26, travel: -20, interview: -8 } },
  // 面具：节庆仪式 + 电影感；不是日常穿搭，也不该被当成护肤品。
  { re: /面具|犄角发箍|节庆头饰/, tune: { festival: 10, cinematic: 3, ootd: -12, street: -10, travel: -8 } },
  // 缝隙清洁刷：教程 + 前后对比都合理；但不能走美食/穿搭/旅拍。
  { re: /键盘.{0,6}(清洁|缝隙|除尘|刷)|键盘刷|缝隙刷|键帽刷|清洁刷/, tune: { tutorial: 7, beforeafter: 3, ootd: -20, street: -16, travel: -14, food: -12 } },
  // 拖把扫把收纳筐：本质是家居收纳。以前因「收纳」被算进前后对比，
  // 用户明确否掉：这是「收进去、推进角落」，该走居家漫游 / 情景段子。
  { re: /(拖把|扫把|清洁工具).{0,4}(收纳|架|挂|夹)|收纳筐|收纳篮/, tune: { roomtour: 12, skit: 3, pov: 2, beforeafter: -18, street: -20, travel: -16, ootd: -20, test: -8 } },
  // 第 56 条：卫生间 / 洗漱台的牙刷收纳盒是「放进日常动线」，不是脏净对比。
  { re: /牙刷.{0,4}(收纳|置物|架)|牙膏牙刷收纳|牙具收纳|洗漱台收纳|卫生间置物|浴室置物|漱口杯架/,
    tune: { roomtour: 16, tutorial: 6, pov: 3, beforeafter: -24, food: -18, street: -18, travel: -18, ootd: -18, pet: -14 } },
  // 第 56 条：蜘蛛侠蛛网发射器是手腕角色扮演玩具，不是清洁工具/文具/真枪。
  { re: /蛛网发射|蜘蛛侠发射|吐丝发射|蛛丝发射|蛛网手套|蜘蛛侠手套/,
    tune: { skit: 9, twist: 9, festival: 6, tutorial: 3, beforeafter: -12, food: -20, ootd: -14, cleaning: -14 } },
  { re: /瑜伽垫|健身垫|泡沫轴|哑铃|壶铃|弹力带/, tune: { travel: -8, tutorial: 6, pov: 4 } },
  { re: /帐篷|天幕|睡袋|露营|折叠椅|防潮垫/, tune: { travel: 8, roomtour: -12, pov: 3 } },
  { re: /假发|发片|美瞳|隐形眼镜|护理液/, tune: { ugc: 6, tutorial: 3, ootd: -3, street: -6 } },
  // 老花镜 / 防蓝光镜是「戴上看得清」，不是街拍道具（墨镜才走街拍）
  { re: /老花镜|防蓝光|护目镜|近视镜|阅读镜|变色镜片|镜片/, tune: { ugc: 6, test: 3, street: -16, ootd: -12, travel: -8 } },
  // 厨房小工具（第 41 条）：拍「怎么用 + 用了以后什么样」，绝不是街头漫步 / 穿搭 / 旅拍
  { re: /压蒜|蒜泥|蒜蓉|剥蒜|捣蒜|研钵|研磨碗|削皮|刨丝|擦丝|刮丝|切丝|切菜|开瓶器|厨房剪|量勺|量杯|厨房秤|滤网|漏勺|打蛋|蛋清分离|保鲜盒|洗菜篮|沥水|压面|擀面杖|蒸笼|蒸架|餐垫|筷子|勺子|汤勺|饭勺|叉子|餐盘|刨刀|封口夹|去核|挖球|磨刀|柠檬夹|和面盆|揉面垫/i,
    tune: { tutorial: 7, beforeafter: 6, ugc: 3, food: 2, street: -20, travel: -12, ootd: -15, pet: -20, interview: -10 } },
  { re: /美缝|填缝|除霉|除垢/, tune: { beforeafter: 7 } },
  { re: /鱼缸|水族|过滤器/, tune: { roomtour: 4, pov: 3 } },
  { re: /儿童|宝宝|婴儿|娃/, tune: { skit: 3, pet: -4 } }
];


// ============================================================
//  用途识别（PURPOSE_HINTS）
//
//  「这是什么」product.js 已经能给，但「它是做什么用的」经常缺，
//  模型就会按名字里的修饰词乱猜（把「车贴」当贴纸拍在桌上、把「纹身贴」当纹身针）。
//  这里给一句话用途，直接写进【商品识别】和 AI 代写任务书，保证画面用它该用的方式出现。
// ============================================================
const PURPOSE_HINTS = [
  // 第 39 条新增门类：优先于通用规则。像「解压键盘钥匙扣」这种名字里带别的品类词的商品，
  // 一旦被下面的「键盘 / 盘」命中，用途就会写成电脑外设或餐具，整段分镜跟着跑偏。
  { re: /解压|减压|捏捏|按按乐|无限魔方|指尖陀螺|fidget|键盘.{0,4}(钥匙扣|挂件)|键帽.{0,4}挂件/i,
    what: '手上反复按、捏、翻、转的解压小物，用的时候是手指连续操作、听那一下清脆回弹，看的是手感与回弹，不接电脑、不打字' },
  { re: /圣诞|万圣|cosplay|cos服|精灵服|节日装扮|节日套装/i,
    what: '节日穿的装扮或布置用的装饰，用之前先穿上 / 展开 / 挂好，看的是穿戴后的整体效果和氛围（不是日常穿搭）' },
  { re: /洗衣液|洗衣凝珠|洗洁精|油污净|除螨喷雾|洁厕|柔顺剂|管道疏通/i,
    what: '配合水使用的清洁剂，用的时候是取量、喷洒或倒入、等几秒、再擦或冲，看的是同一块地方脏与净的前后对比' },
  { re: /四件套|被芯|羽绒被|蚕丝被|床垫|床笠|凉席|毛毯/i,
    what: '铺在床上的家纺，用之前先抖开、铺平、掖好四角，看的是蓬松度、垂坠、贴合与翻身时的服帖' },
  { re: /红酒|葡萄酒|白酒|啤酒|精酿|威士忌|果酒|清酒/i,
    what: '倒出来喝的酒，用的时候是开瓶、倒进杯子、举杯看酒色再喝，看的是酒体、挂杯与泡沫（不拼酒、不劝酒）' },
  { re: /图书|书籍|绘本|字帖|漫画书|读物/i,
    what: '翻开阅读的纸质品，用的时候是从书口拨页、翻开、抚平再读，看的是纸张、印刷与装订（封面文字要虚化避开）' },
  { re: /礼盒|伴手礼|生日礼物|节礼/i,
    what: '送出去的一套礼，用的时候是解开丝带、掀开盒盖、把内容摆开再装回，最后双手递出去，看的是体面与惊喜' },
  { re: /车贴|车身贴|拉花|车标|车内装饰/, what: '贴在车身或车窗上的装饰贴，用之前要先把位置擦干净、撕下背胶、从一边慢慢压平（不能拍成贴在桌面或贴在人身上）' },
  { re: /纹身贴|身体贴|临时贴/, what: '贴在皮肤上的临时图案，用湿毛巾按压几十秒再撕纸，贴在手腕、手臂或脚踝（不是真的纹身，也不是贴在衣服上）' },
  { re: /墙贴|墙纸|壁画/, what: '贴在墙面上的装饰，用之前把墙面擦干净，从一角开始向另一侧赶气泡' },
  { re: /冰箱贴|徽章|立牌|摆件|奖杯|奖牌|奖状/, what: '摆着看的装饰小物，吸附或立在平面上的固定位置，靠造型和质感出效果' },
  { re: /被子|被芯|羽绒被|蚕丝被|毛毯|毯子/, what: '盖在身上保暖的被子，用之前要抖开、铺平，盖的时候看的是蓬松度、垂坠和贴身感' },
  { re: /地毯|地垫|地席/, what: '铺在地面上的织物，用之前先卷开、抚平，看的是踩上去的厚度、纹路和是否打滑' },
  { re: /凉席|床垫|床笠|四件套|床品|枕/, what: '铺在床上的用品，用之前先铺好、拉平边角，看的是贴合、透气和翻身时的服帖' },
  { re: /窗帘|遮光帘|纱帘/, what: '挂在窗上的布，用的时候是拉开 / 拉合，看的是遮光、垂感和轨道顺滑' },
  // 第 62 条：「杯」和「锅」都不吃裸单字 —— 「杯垫 / 杯刷 / 杯盖 / 奖杯」「火锅 / 锅贴 / 锅盖架 / 锅铲」
  // 都被误判成容器 / 锅。这里改成**只认词尾**（X杯 / X锅），形态标签里的「杯壶」「锅具」不再混进来。
  { re: /(?<!奖|碰|金)杯$|保温壶|水壶|冷水壶|焖烧壶|茶壶|咖啡壶|酒壶/, what: '装水或饮料的容器，用之前先打开盖子，喝的时候杯上、手上都没有盖' },
  { re: /(?:炒|煎|奶|蒸|汤|砂|炖|平底|不粘|雪平|珐琅|压力|高压|电饭|炒菜)锅$|锅具套装/, what: '放在灶上加热食物的锅，用之前先放稳、开火，食物在锅里翻动才说明它好用' },
  // 厨房小工具：必须排在「刀|削皮|勺」和「锅|碗|盘」之前。
  // 否则「压蒜器」会被「工具」两个字抓去写成「修东西用的工具」，或按名字里的「勺」写成餐具。
  { re: /压蒜|蒜泥|蒜蓉|剥蒜|捣蒜|研钵|研磨碗|打蛋|蛋清分离|量勺|量杯|厨房秤|开瓶器|厨房剪|漏勺|滤网|筛|沥水|刨丝|擦丝|刮丝|切丝器|切菜器|削皮刀|刮鳞|绞肉|绞菜|灌肠|淘米|压泥|捣泥|豆芽|隔热|防烫|保鲜盒|擀面杖|压面|蒸笼|蒸架|封口夹|去核器|挖球|磨刀|柠檬夹|和面盆|揉面垫/,
    what: '处理食材的厨房小工具，用的时候是手压 / 手转 / 手拉一下，看的是它把整颗食材变成泥、丝、片的那一下，用完冲一下水就干净' },
  // 第 62 条：`刀` 是裸单字，「螺丝刀 / 水果刀 / 指甲刀 / 美工刀」全都会被抓成厨具。
  // 加 cats 门闸（只有厨具/食品才走这条）+ 排除几个非厨具的刀。
  { re: /(?<!螺丝|水果|指甲|美工|铅笔|刻)刀|砧板|削皮|锅铲|勺/, cats: ['kitchen', 'food'],
    what: '处理食材的厨具，用之前先就位，动作是切、削、铲、盛，不是空挥' },
  { re: /餐具|碗|碟|筷|盘子|餐盘|果盘|菜盘|托盘|茶具/, what: '盛放食物的餐具，用的时候装着真实的食物，看的是容量、手感和易清洗' },
  { re: /水龙头|花洒|地漏|下水|马桶/, what: '装在水路位置上的配件，用的时候是开水、排水、冲洗，必须先装到位再使用' },
  { re: /插排|插座|转换器|数据线|充电/, what: '接电或充电的配件，用之前先插到底，看的是接触稳、不发烫、线不乱' },
  { re: /耳机|音箱|扬声器|天猫精灵|小爱同学|小度/, what: '出声的设备，用之前先开盒 / 开机 / 连上，戴好或摆好后才有声音' },
  // 第 49 条：这几类必须排在「衣/裤/裙」「键盘」「收纳」之前，
  // 否则围裙会被写成穿出门的衣服、键盘缝隙刷会被写成电脑外设。
  { re: /围裙|厨房袖套/, what: '站在灶台前挡油挡水的厨房穿戴，用法是套上颈带、身后系腰带、拉平前片，看的是炒菜时油点溅上前片、脱下挂回墙钩（场景固定在厨房，不是穿出门的穿搭）' },
  { re: /键盘.{0,6}(清洁|缝隙|除尘|刷)|键盘刷|缝隙刷|键帽刷/, what: '清理缝隙的刷子，用法是捏住手柄把刷毛顺缝推到底再往回带，看的是刷毛把灰带出来、缝里露出干净底色（不是敲键盘，也不是整机水洗）' },
  { re: /拖把.{0,4}(收纳|架|挂|夹)|扫把.{0,4}(收纳|架|挂|夹)|收纳筐/, what: '把拖把扫把收进角落的收纳筐 / 架，用法是把工具一件件插进筐、推到墙角，看的是地面从散乱变空、工具都立在里面（不是清洁前后的脏净对比）' },
  { re: /面具|犄角发箍|节庆头饰/, what: '戴在脸上的节庆或角色道具，用法是双手捧到脸前比对、绑带绕到脑后系好再转头，看的是戴上后的角色感（不是往脸上涂护肤品）' },
  { re: /键盘|鼠标|手写笔|支架|背夹/, what: '配合电脑手机用的外设，用的时候是手在上面操作，看的是按键回弹、跟手和稳固' },
  { re: /台灯|落地灯|灯带|照明/, what: '照明的灯具，用的时候是打开、调亮调暗，看的是光的范围、色温和有没有频闪' },
  { re: /风扇|循环扇|空调扇/, what: '吹风的电器，打开之后看的是风量和声音，风要吹到人身上、物件要跟着动' },
  { re: /吸尘|洗地|扫地|除螨/, what: '清理地面或织物的电器，用的时候是推过去，看的是吸进去的东西和地上的对比' },
  { re: /空气炸锅|烤箱|微波|电饭|电蒸|破壁|榨汁|咖啡机/, what: '做食物的家电，用的时候是放进去 / 按下 / 等它响，看的是出锅那一刻' },
  { re: /清洁剂|去污|除垢|清洁块|除霉|美缝/, what: '清洁用的药剂，用法是喷 / 涂 / 等几秒 / 擦，重点是同一块地方的前后对比' },
  { re: /洗面|洁面|面霜|精华|面膜|身体乳|护手/, what: '涂在皮肤上的护肤品，用法是挤 / 按 / 抹开，看的是质地、吸收和皮肤状态' },
  { re: /口红|唇釉|唇膏|粉底|眼影|睫毛/, what: '涂在脸上的彩妆，用法是拧出 / 蘸取 / 薄涂，看的是颜色、服帖和不卡纹' },
  // 第 56 条：牙刷收纳盒要先讲清它在洗漱动线里，不能只说「收纳用的物件」。
  { re: /牙刷.{0,4}(收纳|置物|架)|牙膏牙刷收纳|牙具收纳|洗漱台收纳|卫生间置物|浴室置物|漱口杯架/,
    what: '放在洗手台 / 卫生间里收纳牙刷牙膏的小架子或盒子，用法是把牙刷头朝上插进格位、牙膏挤完放回去，看的是台面从瓶瓶罐罐挤在一起变成各归各位、伸手就能拿到（不是清洁前后的脏净对比，也不是放衣服的大收纳箱）' },
  { re: /牙刷|冲牙器|牙膏|漱口/, what: '清洁口腔的用品，用法是挤上 / 放进嘴里 / 刷，看的是细节和用完的清爽' },
  { re: /吹风机|卷发|直发夹/, what: '整理头发的电器，用法是开机、对着头发吹或夹，看的是头发从湿到顺' },
  { re: /假发|发片|发膜|护发|染发/, what: '用在头发上的产品，用法是戴上 / 涂上 / 理顺，看的是和真发的衔接' },
  { re: /项链|戒指|手镯|手链|耳环|耳钉|吊坠/, what: '戴在身上的首饰，用法是戴上、扣好、推到位，看的是光泽和与皮肤的贴合' },
  { re: /墨镜|太阳镜|眼镜|镜框/, what: '戴在脸上的眼镜，用法是戴上、推好镜腿，看的是镜片反光和脸型比例' },
  { re: /隐形眼镜|护理液|美瞳/, what: '用在眼睛上的护理产品，用法是洗手、取出、浸泡或戴入，绝不能直接对着眼球喷' },
  // 第 61 条：拖鞋类先于通用「鞋」规则。凉拖 / 人字拖 / 穆勒没有鞋带，
  // 写成「系鞋带」会让模型在拖鞋上画鞋带（用户实测翻车点）。
  { re: FW.SLIPPER,
    what: '踩在脚上的拖鞋，用法是光脚踩进去、脚后跟压合，在门口 / 浴室 / 居家走动，看的是鞋底防滑与脚背贴合，不是系带的鞋' },
  // 第 62 条：这五条以前都是裸单字（鞋 / 包 / 衣 / 帽 / 猫 / 笔 / 酒），
  // 实测「鞋垫」被写成穿在脚上的鞋、「衣架 / 裤架」被写成穿在身上的衣服、
  // 「螺帽」被写成戴在身上的配件、「光猫 / 天猫精灵 / 热狗肠」被写成宠物用品。
  // 两道防线：① cats 门闸 —— 品类对不上直接跳过这条；
  //           ② 排除词 —— 同品类里也有不是穿/不是宠物的（鞋垫属家居、帽檐不是帽子）。
  { re: /(?:鞋|靴)(?!垫|柜|架|拔|撑|油|刷|带|盒|扣|塞)|拖鞋/, cats: ['apparel', 'sports', 'maternal'],
    what: '穿在脚上的鞋，用法是先穿上脚再走、跑、踩，看的是鞋底形变和走路姿态' },
  // 电脑包在词库里归 digital（跟着「电脑」走），但它本体仍是包，所以 cats 带上 digital。
  { re: /背包|书包|托特|双肩|手提包|单肩|斜挎|腰包|胸包|收纳包|化妆包|电脑包|(?<!面|药|红|钱|邮|礼)包$/, cats: ['apparel', 'office', 'beauty', 'digital'],
    what: '装东西的包，用法是往里装、拉上、背上肩，看的是容量、形状和背起来的垂坠' },
  { re: /(?:衣|裤|裙)(?!架|钩|夹|管托|挂)|外套|卫衣|T恤|衬衫|冲锋衣|连衣裙|牛仔裤/, cats: ['apparel', 'maternal', 'sports'],
    what: '穿在身上的衣服，用法是先穿好再动，看的是版型、面料垂坠和活动时的褶皱' },
  { re: /(?<!螺|管|檐)帽|围巾|手套|腰带|袜(?!垫)/, cats: ['apparel', 'maternal', 'sports'],
    what: '戴在身上的配件，用法是戴上、系好、拉平，看的是与身体的贴合' },
  { re: /帐篷|天幕|睡袋|露营|折叠椅/, what: '户外搭建或坐卧的装备，用之前必须先搭好 / 展开 / 支起来，再进入使用' },
  { re: /瑜伽|健身|哑铃|壶铃|弹力带|跳绳|泡沫轴/, what: '锻炼用的器材，用的时候是身体在做动作，看的是稳定性、形变和发力' },
  { re: /渔具|鱼竿|渔线|路亚|鱼钩|钓箱/, what: '钓鱼用的装备，用的时候是组装、抛投、收线，看的是顺滑和不炸线' },
  { re: /蛛网发射|蜘蛛侠发射|吐丝发射|蛛丝发射|蛛网手套|蜘蛛侠手套/,
    what: '戴在手腕上的蜘蛛侠角色扮演玩具，用法是把发射器套进腕带、拉出软绳、按下开关让绳子甩出去再收回，看的是孩子模仿电影动作的那一下（是儿童玩具，不是真发射器，也不是普通手套）' },
  { re: /玩具|积木|拼图|盲盒|手办|玩偶|遥控/, what: '玩的东西，用的时候是拼、装、推、玩，看的是手感、细节和玩起来的样子' },
  { re: /奶瓶|辅食|纸尿裤|婴儿车|安全座椅/, what: '给宝宝用的用品，用法是先清洁 / 装好再给宝宝用，动作始终轻柔' },
  // 第 62 条：`猫|狗` 裸单字把「光猫 / 天猫精灵 / 热狗肠 / 猫爪杯」写成宠物用品。
  { re: /猫咪|狗狗|宠物|铲屎|逗猫|磨牙|喂食|猫砂|猫粮|狗粮|猫窝|狗窝|猫爬|猫抓|牵引绳|毛孩子|仓鼠|兔子|鸟笼|鱼缸|水族/,
    cats: ['pet'], what: '给宠物用的用品，用法是放好、让宠物自己靠近，看的是它的真实反应' },
  { re: /花盆|浇水|营养土|多肉|种子|园艺|绿植/, what: '种植物用的东西，用法是装土、浇水、摆到有光的位置，看的是植物状态的变化' },
  { re: /电钻|螺丝|扳手|钻头|工具|胶枪|卷尺/, what: '修东西用的工具，用法是就位、启动、动手，看的是它把东西修好' },
  // 第 62 条：`笔|本` 裸单字会把「笔记本（电脑）」写成文具，改成只认文具的具体叫法。
  { re: /笔$|钢笔|圆珠笔|中性笔|铅笔|马克笔|毛笔|本子|本册|手账|便签|文件夹|订书|打印/,
    cats: ['office', 'book'], what: '写和记的文具，用法是拿起来写、翻、夹，看的是笔迹、纸感和翻页' },
  { re: /零食|坚果|饼干|糖果|巧克力|果干|牛肉干|香肠|热狗|火腿|熟食|卤味|面包|糕点|吐司/, cats: ['food'],
    what: '吃的零食，用法是拆开、拿出、咬下去，看的是质感、声音和分量' },
  // 第 62 条：`茶` 裸单字会把「茶台 / 茶几」写成饮品；`酒` 会把「酒柜 / 酒架 / 酒具」写成喝的。
  { re: /咖啡|茶包|茶叶|花茶|奶茶|果茶|饮料|气泡水|牛奶|(?<!柜|架|具)酒(?!柜|架|具)/,
    cats: ['food', 'liquor', 'drinkware'], what: '喝的饮品，用法是倒出来、加冰或加热、喝一口，看的是流动、气泡和温度' },
  { re: /礼盒|伴手礼|礼品|礼物|礼袋/, what: '装好礼物送人的礼盒，重点是拆开那一下的惊喜、里面东西摆得整齐，不是普通快递纸箱' },
  { re: /相框|画框|挂钟|装饰画/, what: '摆或挂的装饰，用法是放好 / 挂上，看的是它和空间的搭配' },
  { re: /香薰|蜡烛|精油|扩香|香薰机/, what: '让空间有味道的东西，用法是点上 / 打开，等气味散开，看的是烟、雾和人的反应' },
  { re: /收纳|置物|挂钩|衣架|裤架|裙架|衣钩|裤挂|整理/, what: '收纳用的物件，用法是把东西一件件放进去，看的是容量和整齐' },
  { re: /按摩|筋膜|颈椎|护腰|血压|艾灸|刮痧/, what: '对身体做放松或测量的东西，用法是贴在 / 对着身体某个部位用，看的是人的反应' }
];

function purposeOf(input = {}, p = {}) {
  // 商品级覆写最准（睡袋的 purpose 是 REFINE 写死的），先用它
  if (p && p.purpose) return p.purpose;
  // 先只看「商品名 + 品类 + 形态」：卖点里经常有借来的词（「按着解压」「一秒收纳」
  // 是卖点不是用途），拿它判用途会把圣诞精灵服饰写成解压玩具（第 41 条同款坑）。
  const nameText = [input.name, p.name, p.formLabel, p.catLabel, input.category].filter(Boolean).join(' ');
  // 第 62 条：**先拿纯商品名试一遍**，再拿带形态标签的整串试。
  // 原因是形态标签是通用词（「杯壶」「锅具」「烹饪锅」），
  // 会让「保温杯」「炒锅」这些以词尾判定的规则失配，还会把「猫爪杯」带成宠物用途。
  const pure = String(input.name || p.name || '').trim();
  // 第 62 条：**自带 cats 的规则要先对品类**。以前「光猫 / 天猫精灵 / 热狗肠 / 猫爪杯」
  // 之所以被写成宠物用品，就是因为只按字面找「猫」；衣架 / 裤架 / 螺帽 同理。
  // 品类未知（default）时不过闸，否则认不出的商品会连用途都拿不到。
  const cat = String(p.cat || 'default');
  const gate = (x) => !x.cats || cat === 'default' || x.cats.indexOf(cat) >= 0;
  if (pure) {
    for (const x of PURPOSE_HINTS) {
      if (!gate(x)) continue;
      if (x.re.test(pure)) return x.what;
    }
  }
  for (const x of PURPOSE_HINTS) {
    if (!gate(x)) continue;
    if (x.re.test(nameText)) return x.what;
  }
  // 名字和品类都没线索时才参考卖点；品类已经明确的，宁可不说用途，也不许被卖点带跑。
  if (cat !== 'default') return '';
  const sellText = String(input.sellingPoints || '');
  if (sellText) {
    for (const x of PURPOSE_HINTS) {
      if (x.re.test(sellText)) return x.what;
    }
  }
  return '';
}

// 现场人声：即使不要台词，街道/店内也该有听不清内容的人声底噪
const AMBIENT = {
  street: '人行道上的脚步与交谈、店门口的人声、车流',
  pov: '使用者自己的呼吸与动作声、周围零星人声',
  ugc: '屋里的回响、手机外放、远处电视',
  skit: '屋里的生活声、电视、邻居说话',
  interview: '街道人声、围观者的零碎议论',
  ootd: '脚步、衣料摩擦、店里背景音乐与顾客交谈',
  food: '邻桌交谈、餐具碰撞、抽油烟机',
  test: '户外风声、撞击声、远处有人喊',
  beforeafter: '清洁摩擦声、室内环境底噪',
  roomtour: '拖鞋、窗帘、窗外街声、邻居家的声音',
  cinematic: '低频环境音、远处城市声',
  pet: '宠物叫声、爪子声、屋里人说话',
  travel: '海浪、风、远处游客说话',
  tutorial: '操作声、桌边环境声',
  chores: '水声、洗衣机、楼下说话声',
  diy: '工具声、屋里回声、窗外人声',
  garden: '鸟叫、风、楼上楼下的人声',
  kids: '小孩说话、电视、厨房声',
  morning: '窗外的车、楼道脚步、水声',
  kitchen: '抽油烟机、锅铲、家里人说话',
  friends: '几个人同时说话、笑声、餐具声',
  weekend: '风、远处人说话、鸟叫',
  workout: '呼吸声、器械声、健身房背景音乐与人声',
  nightshift: '空调、键盘、窗外偶尔的车',
  petmess: '宠物叫声、屋里人说话',
  unbox: '撕胶带、纸箱声、屋里环境声',
  roadtrip: '发动机、风噪、导航播报（听不清内容）',
  desk: '键盘、椅子、办公室远处交谈',
  streetlife: '行人交谈、店招音乐、车流',
  rainy: '雨声、屋檐滴水、跑动的人声'
};

function ambientOf(format) {
  if (!format) return AMBIENT.street;
  if (format.ambient) return format.ambient;
  return AMBIENT[format.key] || AMBIENT.street;
}

// ============================================================
//  自由构想（不套模板）
//
//  14 种形态是"方法论库"，但真出圈的片子往往是具体到某一天、某个人、
//  某个小状况的。这一层让引擎自己"构想"：先挑一个生活母题（谁、在哪、
//  什么时间点），再按商品的卖点挑一个真实的"小麻烦"，把商品当成解决它的
//  那个东西，8 个节拍顺着这条情节走。
//  豆包代写时，同样的构想会作为"参考思路"给它，允许它在此基础上改写。
// ============================================================

// 生活母题：这些场景在短视频里出片率最高，且能容纳任何品类
const MOTIFS = [
  { key: 'commute', name: '通勤路上', cats: ['digital', 'drinkware', 'apparel', 'eyewear', 'office', 'jewelry'],
    open: '早高峰的地铁门刚开，人往车厢里挤', where: '早高峰地铁 / 换乘通道 / 写字楼电梯间，冷白顶光混着手机屏的光', who: '一个赶时间的上班族，肩上挂着包，手上还拿着咖啡',
    use: '在挤得站不稳的车厢里，单手把它拿出来用', close: '车门开，人流出站，画面跟着走出去' },
  { key: 'morning', name: '居家清晨', cats: ['beauty', 'drinkware', 'kitchen', 'home', 'health', 'appliance', 'garden'],
    open: '闹钟刚被按掉，房间里还拉着窗帘', where: '出租屋 / 主卧洗手台 / 厨房，清晨侧光从窗帘缝进来', who: '刚起床的人，头发乱、素颜、穿家居服',
    use: '洗漱间隙顺手用一下', close: '收拾好出门，画面停在收拾干净的台面' },
  { key: 'kitchen', name: '下厨出餐', cats: ['kitchen', 'food', 'home', 'drinkware', 'appliance', 'garden'],
    open: '锅里的油刚开始响，抽油烟机嗡嗡的', where: '家用厨房，灶台上方的暖光，台面有水渍和菜叶', who: '正在做饭的人，围裙、袖子挽起来',
    use: '一边看火一边用它', close: '端着做好的东西离开灶台' },
  { key: 'friends', name: '朋友来家里', cats: ['home', 'kitchen', 'food', 'drinkware', 'toy', 'appliance', 'gift'],
    open: '门铃响，客厅地上还有没收拾的东西', where: '客厅 + 开放厨房，午后自然光，沙发上有靠垫和外套', who: '主人和两三个朋友，穿着随意',
    use: '当着朋友的面拿出来用', close: '几个人坐下来，画面停在被用过的它身上' },
  { key: 'weekend', name: '周末户外', cats: ['sports', 'travel', 'tool', 'apparel', 'digital', 'garden'],
    open: '车后备箱打开，草地上支起一张折叠椅', where: '城郊草地 / 露营地 / 河边，下午四点的斜光，有风', who: '两三个年轻人，运动装或冲锋衣，脸上有汗',
    use: '在户外条件下用它', close: '坐下休息，它放在手边' },
  { key: 'workout', name: '运动之后', cats: ['sports', 'health', 'apparel', 'beauty', 'digital'],
    open: '跑步机停下，毛巾搭在脖子上', where: '健身房 / 小区跑道 / 家里瑜伽垫旁，顶光偏硬', who: '刚练完的人，运动背心湿了一片',
    use: '出汗状态下用它', close: '拉伸完，收拾东西离开' },
  { key: 'nightshift', name: '深夜加班', cats: ['digital', 'office', 'drinkware', 'home', 'health'],
    open: '办公室只剩两盏灯，屏幕上还开着三个窗口', where: '工位 / 书房，只有显示器与台灯的光，窗外是黑的', who: '熬夜赶东西的人，衬衫皱着',
    use: '在安静的深夜用它', close: '关灯，画面停在他带走它的那一秒' },
  { key: 'petmess', name: '宠物捣乱现场', cats: ['pet', 'home', 'toy', 'kitchen'],
    open: '沙发垫被扒到地上，猫从上面跳过去', where: '客厅，地面有毛、有被抓过的沙发角，窗帘半开', who: '主人和一只猫或狗，主人无奈但没生气',
    use: '一边躲着宠物一边用它', close: '宠物凑过来闻，画面停在这个瞬间' },
  { key: 'kids', name: '带娃时刻', cats: ['maternal', 'toy', 'home', 'health', 'kitchen'],
    open: '小孩在餐椅上敲勺子，饭还没上桌', where: '家里餐厅 / 儿童房，暖光，地上散着玩具', who: '一个家长和一个三四岁的小孩',
    use: '一手抱娃一手用它', close: '小孩安静下来，画面停在两个人身上' },
  { key: 'unbox', name: '到手第一天', cats: ['digital', 'apparel', 'beauty', 'jewelry', 'home', 'gift'],
    open: '快递盒刚被划开，气泡膜还粘在手上', where: '玄关 / 客厅地板 / 餐桌，室内自然光，旁边有拆开的纸箱', who: '刚收到货的人，坐在地上或站在桌边',
    use: '第一次上手，动作有点生疏', close: '把它放到该放的位置，画面停住' },
  { key: 'roadtrip', name: '自驾出门', cats: ['car', 'travel', 'digital', 'sports', 'tool'],
    open: '车窗外的路牌一闪而过，导航还在报路口', where: '车内副驾 / 服务区 / 山路边停车带，日光强，玻璃有反光', who: '开车的人和副驾的人，穿得舒服',
    use: '在车上或车边用它', close: '发动车，画面前进' },
  { key: 'desk', name: '桌面工作流', cats: ['digital', 'office', 'drinkware', 'tool'],
    open: '键盘敲到一半，手伸向桌角', where: '书桌 / 咖啡店靠窗位，侧光，桌上有便签和线缆', who: '在电脑前坐了半下午的人',
    use: '工作间隙顺手用', close: '合上电脑，画面停在桌面' },
  { key: 'streetlife', name: '街头随手拍', cats: ['apparel', 'eyewear', 'jewelry', 'digital', 'beauty'],
    open: '路边店铺的招牌灯刚亮，行人从镜头前走过', where: '老街 / 商圈人行道，傍晚的自然光加店招光', who: '一个走在街上的人，穿得有型但不夸张',
    use: '边走边用，脚步不停', close: '拐进巷子，画面跟丢又追上' },
  { key: 'beach', name: '海边度假', cats: ['apparel', 'sports', 'travel', 'beauty', 'eyewear'],
    open: '海风把遮阳伞吹得有点歪，脚底下是烫的沙', where: '海边浅滩 / 泳池边，下午的直射光，水面是细碎反光', who: '两三个年轻人，穿泳装或外面罩着宽松衬衫，皮肤上有水痕和沙',
    use: '从水里上来，或者正要下水', close: '坐回沙滩巾上，背景是没停过的浪' },
  { key: 'rainy', name: '下雨天', cats: ['apparel', 'eyewear', 'digital', 'car', 'home'],
    open: '雨点砸在窗玻璃上，行人开始跑', where: '写字楼门口 / 街边屋檐 / 地铁口，湿地面反光', who: '没带伞或刚收伞的人，头发有点湿',
    use: '在雨里或雨停后用它', close: '雨小了，画面停在湿漉漉的地面' },
  { key: 'chores', name: '家务时刻', cats: ['home', 'appliance', 'kitchen', 'garden', 'pet', 'maternal'],
    open: '洗衣机刚停，阳台地上还堆着没收的衣服', where: '家里阳台 / 客厅 / 卫生间，白天的自然光，地面有水痕和灰', who: '一个人在家收拾，穿家居服，手机架在旁边放歌',
    use: '一边收拾一边用它', close: '收拾完坐下，看着刚弄干净的这一片' },
  { key: 'diy', name: '动手修东西', cats: ['tool', 'home', 'car', 'appliance', 'garden'],
    open: '工具箱摊在地上，柜门还歪着', where: '家里要修的角落 / 车库 / 阳台，顶灯加一束手电的侧光', who: '袖子挽起来的人，手上已经有点脏',
    use: '蹲下来 / 站上去，对着那个位置动手', close: '退后一步看成果，手上的灰还没擦' },
  { key: 'garden', name: '阳台园艺', cats: ['garden', 'home'],
    open: '清晨的阳台，叶子上还挂着一层水汽', where: '自家阳台 / 窗台 / 小区花坛，早晨的斜光，栏杆有锈迹', who: '穿家居服、手里还端着水杯的人',
    use: '蹲下来摆弄那几盆', close: '站起来看整排，光正好落在叶子上' }
];

// 卖点决定"麻烦"：商品解决的那件事越具体，片子越像真的。
// 顺序 = 优先级（同分时取靠前的），所以越专一的规则要放越前，
// 通用词（耐用/便携/防水）放最后，避免抢走别的品类。
const TROUBLE = [
  // ---- 数码 / 电器类毛病 ----
  { re: /散热|降温|发烫|过热|卡顿|风扇背夹/, name: '手机烫到拿不住',
    setup: '游戏打到一半，机身烫得像块铁，画面开始掉帧。',
    turn: '把它夹上去，风扇转起来',
    after: '再打一盘，机身只是温的。' },
  { re: /续航|充电|电量|快充|充电宝|mAh/i, name: '关键时候没电',
    setup: '出门前看一眼，电量见红，插座还被别的东西占着。',
    turn: '插上，人继续收拾东西',
    after: '再看一眼，够撑到回家了。' },
  { re: /挂烫|熨|褶|衬衫/, name: '衬衫全是褶',
    setup: '衣柜里抽出来那件，褶子从领口一直压到袖口。',
    turn: '挂起来，从上往下走一遍',
    after: '褶子平了，人显得利索。' },
  { re: /护眼|频闪|色温|亮度|阅读灯|台灯|照明灯/, name: '眼睛先撑不住了',
    setup: '屏幕看了四个小时，眼睛发涩，头顶那盏灯白得刺眼。',
    turn: '把光调暖、调暗一档',
    after: '房间柔下来，人还能继续做事。' },
  { re: /静音|降噪|安静|不吵/, name: '环境太吵',
    setup: '地铁、空调外机、隔壁装修，声音一层压一层。',
    turn: '戴上 / 打开，世界突然低了一档',
    after: '人放松下来，肩膀落下去。' },
  { re: /车载|支架|车充|记录仪|脚垫|座套/, name: '导航看不到、手机没处放',
    setup: '上车把手机往副驾一扔，开出去两个路口又得低头找。',
    turn: '卡上去，视线不用离开路面',
    after: '到地方，一手就取下来。' },
  // ---- 健康 / 身体 ----
  { re: /筋膜|按摩|酸痛|僵硬|颈椎|护腰|刮痧|艾灸|放松/, name: '肩颈硬得像块板',
    setup: '在桌前坐了一天，转头的时候脖子在响。',
    turn: '对着肩膀慢慢推过去',
    after: '站起来伸个懒腰，肩膀落下来了。' },
  { re: /瑜伽|健身|哑铃|壶铃|拉伸|泡沫轴|弹力带|垫子/, name: '久坐之后浑身发僵',
    setup: '从椅子上站起来，腰和后背都像被胶水粘住。',
    turn: '铺开，跟着做几个动作',
    after: '人摊在垫子上，呼吸慢下来。' },
  // ---- 厨房 / 食品 ----
  { re: /锅|炒锅|不粘|餐具|碗|盘子|餐盘|果盘|砧板|菜刀|削皮/, name: '一顿饭要洗三次锅',
    setup: '炒完一道菜，锅底挂着一层，下一道还得先刷。',
    turn: '冲一下，抹布一抹就干净',
    after: '三道菜做完，锅还是亮的。' },
  { re: /空气炸锅|烤箱|微波|炸锅|电饭煲|电蒸锅/, name: '饿但不想凑合',
    setup: '冰箱开着，看了半天没一样想吃的。',
    turn: '把它弄好，热气起来',
    after: '第一口下去，人安静了。' },
  { re: /围裙|厨帽|袖套|防油|防溅/, name: '一顿饭做完身上全是油点',
    setup: '油一热就往锅外溅，前襟已经一片深色小点。',
    turn: '把系带拉紧一格，翻面接着炒',
    after: '菜出锅，翻过来还是干净的，里面的衣服也是。' },
  { re: /咖啡|茶包|茶叶|饮料|气泡水|奶茶|牛奶|咖啡液/, name: '下午三点犯困',
    setup: '下午三点，眼睛睁着但脑子已经停了，第三杯白开水也不管用。',
    turn: '弄一杯，热的 / 冰的都行',
    after: '人醒过来，手上的活接着做。' },
  { re: /零食|糖果|巧克力|饼干|坚果|牛肉干|果干|辣条|牛轧糖/, name: '下午三点嘴馋',
    setup: '打开抽屉又关上，想找点能嚼的东西。',
    turn: '撕开一包，先闻一下',
    after: '一小袋见底，人满足了。' },
  // ---- 家清 / 家务 ----
  { re: /清洁|去污|去油|除垢|一喷|除霉|美缝|污渍/, name: '一处谁都不愿碰的脏',
    setup: '灶台边缘、瓷砖缝、墙角，一层油一层灰，之前一直当没看见。',
    turn: '喷上去，等几秒，抹布一擦',
    after: '同一块地方，一半脏一半干净。' },
  { re: /收纳|整理|收纳箱|置物架|挂钩|折叠箱/, name: '东西堆得没处放',
    setup: '桌上、地上、柜门一开就掉出来。',
    turn: '一件件收进去，位置刚好卡住',
    after: '台面空出来一大片。' },
  { re: /掉毛|除毛|粘毛|毛刷|毛发|猫毛|狗毛/, name: '满屋子都是毛',
    setup: '深色裤子上、沙发上、地毯上，全是毛。',
    turn: '顺着一个方向刮过去',
    after: '刮过的地方和没刮的地方，差得很明显。' },
  { re: /香薰|蜡烛|精油|扩香|香氛/, name: '家里有股说不清的味道',
    setup: '一开门，闷了一天的空气扑面而来。',
    turn: '点上 / 打开，等它散开',
    after: '坐下的时候，屋里已经是另一个味道。' },
  { re: /花盆|浇水|营养土|多肉|种子|园艺|绿植/, name: '出差一周回来全枯了',
    setup: '拉着箱子进门，窗台那几盆叶子已经耷下来。',
    turn: '把水补上，土慢慢变深',
    after: '过两天再看，叶子立回去了。' },
  // ---- 母婴 / 宠物 ----
  { re: /奶瓶|婴儿|宝宝|胀气|辅食|纸尿裤|童装|童鞋/, name: '半夜娃哭到停不下来',
    setup: '凌晨两点，娃在怀里拱，上一瓶已经凉了半瓶。',
    turn: '重新冲一瓶，喂完抱起来拍嗝',
    after: '娃睡回去，屋里终于安静。' },
  { re: /玩具|积木|拼装|盲盒|手办|玩偶|遥控/, name: '娃闹着要人陪',
    setup: '下班刚坐下，娃抱着一盒东西过来拉手。',
    turn: '干脆坐在地上陪他拼',
    after: '两个人拼出一个歪歪扭扭、但很像样的东西。' },
  { re: /喂食|饮水机|自动喂|猫砂|猫窝|狗窝|牵引/, name: '加班回家它已经饿了一天',
    setup: '钥匙一转，猫已经在门口叫，碗是空的。',
    turn: '把粮补上，看它埋头吃',
    after: '它吃完，跳上沙发挨着人趴下。' },
  // ---- 穿搭 / 配饰 ----
  { re: /显瘦|版型|垂坠|收腰|显高|面料|裙|裤|外套|内衣|泳装|泳衣/, name: '镜子前那两秒犹豫',
    setup: '站在镜子前拉一下衣角，又放下。',
    turn: '换一种穿法 / 换一个角度',
    after: '转身，轮廓自己站住了。' },
  { re: /鞋|缓震|磨脚|跑鞋|运动鞋/, name: '走一天脚发胀',
    setup: '地铁口到公司那段路，鞋里开始磨，越走越明显。',
    turn: '换一双，重新走一遍那段路',
    after: '到家脱鞋，脚上没有印子。' },
  { re: /不拔干|滋润|保湿|口红|唇|面膜|精华|面霜|洗面|卸妆|护肤/, name: '干到起皮还想上色',
    setup: '起了小皮，涂什么都不服帖。',
    turn: '先抿一下，再薄薄压一层',
    after: '凑近看也不卡纹，颜色是透的。' },
  { re: /项链|戒指|手镯|手链|耳环|耳钉|吊坠|锁骨链|珠宝/, name: '出门前总觉得缺一样',
    setup: '衣服换好了，站在门口看一眼镜子，就是觉得空。',
    turn: '戴上，扣好',
    after: '再照一眼，这次对了。' },
  { re: /墨镜|太阳镜|眼镜|镜框|偏光|美瞳|隐形/, name: '太阳晃得睁不开眼',
    setup: '刚出楼门，光一晃，人下意识抬手挡了一下。',
    turn: '戴上，世界暗下来一档',
    after: '走出去，眼睛是松的。' },
  // ---- 户外 / 工具 / 文具 ----
  { re: /帐篷|天幕|睡袋|露营|折叠椅|防潮垫/, name: '第一次搭帐篷手忙脚乱',
    setup: '风把地布吹起来，杆子还在地上散着。',
    turn: '一节节穿好，撑起来',
    after: '钻进去坐下，头顶是布和天。' },
  { re: /电钻|螺丝|扳手|钻头|工具|电动工具|卷尺|胶枪/, name: '东西坏了没人修',
    setup: '柜门垂下来半年了，螺丝孔已经滑丝。',
    turn: '打孔、上膨胀、拧紧',
    after: '门关上，齐平了。' },
  { re: /笔|手账|便签|笔记本|荧光|签字/, name: '脑子里的事记不住',
    setup: '开会记了两句就断了，回头全想不起来。',
    turn: '随手写下来，画个圈',
    after: '合上本子，事情有着落了。' },
  // ---- 场景专一的小麻烦 ----
  { re: /行李箱|拉杆箱|登机箱/, name: '箱子在路上被摔过',
    setup: '传送带上下来，箱角已经磕白了一块。',
    turn: '拉开拉链检查，东西都还在',
    after: '推着走，轮子顺得很。' },
  { re: /雨伞|雨衣|伞架|折叠伞/, name: '出门就下雨，手里没伞',
    setup: '刚走到楼下，雨点就落下来了，人站在门厅里看天。',
    turn: '撑开，走进雨里',
    after: '到地方收起来，抖两下，肩膀是干的。' },
  { re: /电蚊拍|灭蚊|驱蚊/, name: '半夜有只蚊子在耳边',
    setup: '灯已经关了，声音就在耳朵边上，开灯又找不到。',
    turn: '拿起来，对着墙角一击',
    after: '屋里安静了，人倒回去睡。' },
  { re: /暖手宝|热水袋|暖宝宝/, name: '手冻得握不住手机',
    setup: '站在路边等车，手插在口袋里还是冰的。',
    turn: '捂上，掌心慢慢热起来',
    after: '车来了，手是暖的。' },
  { re: /车贴|车身贴|拉花|车标/, name: '车身上下太素了',
    setup: '停好车回头看一眼，整台车白得像刚从店里开出来。',
    turn: '擦干净、撕背胶、一边压一边刮平',
    after: '退后两步看，整台车像换了个样子。' },
  { re: /纹身贴|身体贴|临时贴/, name: '想试个图案又不敢真纹',
    setup: '刷到好看的图案，在店里犹豫了半天也没敢下手。',
    turn: '剪下来，湿毛巾压几十秒，撕掉背纸',
    after: '一整个下午都在低头看手腕。' },
  { re: /被子|被芯|羽绒被|蚕丝被|毛毯|毯子/, name: '半夜被子滑到腰上',
    setup: '凌晨三点，人是缩着的，被子一半在地上。',
    turn: '拉上来盖严，抖两下让它蓬起来',
    after: '再睁眼天亮了，人是摊开的。' },
  { re: /地毯|地垫|地席/, name: '门口永远有一层沙',
    setup: '进门换鞋，鞋底的沙全带进来了，地上一踩一片。',
    turn: '铺上去，把边角抚平',
    after: '踩上去是软的，地上干净了。' },
  { re: /隔音|吸音|门缝条|密封条/, name: '隔壁的声音挡不住',
    setup: '隔壁一说话，这边听得一清二楚，晚上更明显。',
    turn: '贴上去，用手一路按平',
    after: '屋里安静了一档，人终于能睡。' },
  { re: /颜料|画笔|水彩|素描|油画/, name: '想画点什么又没基础',
    setup: '纸上还是空的，笔在手里转了两圈。',
    turn: '挤一点，先铺一层颜色',
    after: '画面有了样子，人也坐住了。' },
  { re: /风扇|循环扇|空调扇|冷风扇/, name: '屋里闷得待不住',
    setup: '窗户开着也不进风，坐着不动也一身汗。',
    turn: '打开，让它对着屋里搅一圈',
    after: '空气动了，人终于能坐住。' },
  { re: /牙刷|冲牙器|牙膏|漱口/, name: '刷完还是觉得不干净',
    setup: '早上赶时间，随便刷两下就出门，舌头一舔还是糙的。',
    turn: '认真刷一遍，停下看镜子',
    after: '舔一下，滑的。' },
  { re: /音箱|音响|扬声器|低音/, name: '屋里安静得有点空',
    setup: '一个人在家，收拾东西的时候太安静，静得有点压。',
    turn: '放一首，音量拧到刚好',
    after: '手上继续干活，人松下来了。' },
  { re: /窗帘|遮光|床品|四件套|枕|被子|毛毯/, name: '天刚亮就被光叫醒',
    setup: '周末想睡个懒觉，六点光就从缝里钻进来。',
    turn: '把它拉严，屋里暗下来',
    after: '翻个身，又睡回去了。' },
  { re: /遮阳|隔热|车衣|防晒挡/, name: '车里晒得像烤箱',
    setup: '中午开车门，一股热浪扑出来，方向盘都烫手。',
    turn: '展开、卡上去，走人',
    after: '回来一开门，里面只是温的。' },
  { re: /鱼缸|水族|过滤器|增氧|水草灯/, name: '夜里一直嗡嗡响',
    setup: '夜里安静下来，角落那台还在响，越听越清楚。',
    turn: '换成这台，插上，贴过去听',
    after: '只剩水流声，人睡着了。' },
  { re: /背包|托特|双肩|手提包|单肩|大容量/, name: '包里永远装不下',
    setup: '电脑、水杯、伞，塞到第三样就拉不上拉链。',
    turn: '重新排一遍，位置挪一挪',
    after: '拉链拉上，肩上一挂就走。' },
  { re: /吹风机|卷发|直发夹|干发/, name: '早上头发来不及弄',
    setup: '闹钟晚按了十分钟，头发还是湿的，人已经站在门口。',
    turn: '开着它，一手拨一手吹',
    after: '头发顺了，出门还没迟到。' },
  { re: /假发|发片|发膜|护发|染发|发油/, name: '头发怎么也弄不顺',
    setup: '站在镜子前，怎么拨都有一撮不听话。',
    turn: '按上去，顺着理一遍',
    after: '再看一眼，跟自己的头发接上了。' },
  { re: /礼盒|伴手礼|礼品|礼物|送朋友|送人/, name: '送出去拿不出手',
    setup: '朋友生日就在明天，东西买好了，却没有一个像样的盒子。',
    turn: '一件件放进去，把缎带拉平',
    after: '递过去的时候，对方先看了盒子。' },
  // ---- 通用（放最后，避免抢品类） ----
  { re: /防水|防泼|防雨|速干|防污/, name: '一场没预兆的雨',
    setup: '雨突然大起来，人往屋檐下躲，手上的东西来不及收。',
    turn: '干脆不躲了，直接走进雨里',
    after: '雨停，抖一下水，里面还是干的。' },
  { re: /保温|保冷|冰镇|热水|热饮|恒温|暖手/, name: '等到想喝时已经凉了',
    setup: '忙了两个小时，回头一摸，杯子外壁是凉的。',
    turn: '拧开盖子倒出来，热气顶上来',
    after: '一口下去，人是暖的。' },
  { re: /便携|随身|折叠|装包|轻便|超轻/, name: '带不出去',
    setup: '包已经满了，再塞一样就得舍弃另一样。',
    turn: '把它塞进侧袋，拉链还能拉上',
    after: '出门，包里不鼓。' },
  { re: /耐用|耐磨|承重|防摔|抗压|加厚|结实/, name: '被随手一扔',
    setup: '东西被从桌上碰到地上，声音很响。',
    turn: '捡起来看一眼，接着用',
    after: '照常工作，没有异样。' },
  { re: /舒适|柔软|不勒|无痕|亲肤|不闷/, name: '穿久了想脱下来',
    setup: '坐了一天，腰和肩都被勒出印子。',
    turn: '换上它，动作松下来',
    after: '一直穿到晚上也没想脱。' },
  // 万能兜底：只在 TROUBLE_BY_CAT 指过来时才会用到（re 永不匹配正文）
  { re: /$^/, name: '出门前五分钟才发现',
    setup: '门已经锁了，回头看一眼才发现该带的东西还躺在桌上。',
    turn: '折回去拿上，塞进包侧袋',
    after: '出门，正好赶上那班车。' }
];

// 换了品类也找不到卖点关键词时的兜底：每个品类都有一条"最像它"的麻烦，
// 保证任何商品进来都不会掉进"下雨"这类通用场景里。
const TROUBLE_BY_CAT = {
  digital: '关键时候没电',
  drinkware: '等到想喝时已经凉了',
  kitchen: '一顿饭要洗三次锅',
  home: '东西堆得没处放',
  appliance: '饿但不想凑合',
  apparel: '镜子前那两秒犹豫',
  beauty: '干到起皮还想上色',
  food: '下午三点嘴馋',
  sports: '久坐之后浑身发僵',
  pet: '满屋子都是毛',
  jewelry: '出门前总觉得缺一样',
  eyewear: '太阳晃得睁不开眼',
  office: '脑子里的事记不住',
  toy: '娃闹着要人陪',
  car: '导航看不到、手机没处放',
  health: '肩颈硬得像块板',
  garden: '出差一周回来全枯了',
  tool: '东西坏了没人修',
  maternal: '半夜娃哭到停不下来',
  gift: '送出去拿不出手',
  default: '出门前五分钟才发现'
};

// 不同的"麻烦"只能发生在特定的地方：脏只能在厨房/客厅，没电只能在路上/工位。
// 先定麻烦，再在它能发生的母题里选，场景才不会飘。
const TROUBLE_MOTIF = {
  // 数码 / 电器
  '手机烫到拿不住': ['desk', 'nightshift', 'commute'],
  '关键时候没电': ['roadtrip', 'commute', 'desk'],
  '衬衫全是褶': ['morning', 'commute', 'friends'],
  '眼睛先撑不住了': ['nightshift', 'desk', 'kids'],
  '环境太吵': ['commute', 'desk', 'nightshift'],
  '导航看不到、手机没处放': ['roadtrip', 'commute'],
  // 健康
  '肩颈硬得像块板': ['desk', 'nightshift', 'workout'],
  '久坐之后浑身发僵': ['workout', 'desk', 'morning'],
  // 厨房 / 食品
  '一顿饭要洗三次锅': ['kitchen', 'friends'],
  '饿但不想凑合': ['kitchen', 'nightshift', 'friends'],
  '一顿饭做完身上全是油点': ['kitchen', 'friends'],
  '下午三点犯困': ['desk', 'nightshift', 'morning', 'commute'],
  '下午三点嘴馋': ['desk', 'nightshift', 'friends', 'kitchen'],
  // 家清
  '一处谁都不愿碰的脏': ['kitchen', 'chores', 'friends'],
  '东西堆得没处放': ['morning', 'chores', 'friends', 'desk'],
  '满屋子都是毛': ['petmess', 'chores', 'morning'],
  '家里有股说不清的味道': ['morning', 'friends', 'chores'],
  '出差一周回来全枯了': ['garden', 'morning', 'weekend'],
  // 母婴 / 宠物
  '半夜娃哭到停不下来': ['kids', 'morning'],
  '送出去拿不出手': ['friends', 'unbox', 'morning'],
  '娃闹着要人陪': ['kids', 'friends'],
  '加班回家它已经饿了一天': ['petmess', 'nightshift', 'morning'],
  // 穿搭 / 配饰
  '镜子前那两秒犹豫': ['beach', 'streetlife', 'morning'],
  '走一天脚发胀': ['workout', 'streetlife', 'commute'],
  '干到起皮还想上色': ['morning', 'streetlife', 'desk'],
  '出门前总觉得缺一样': ['streetlife', 'beach', 'morning'],
  '太阳晃得睁不开眼': ['streetlife', 'roadtrip', 'beach'],
  // 户外 / 工具 / 文具
  '第一次搭帐篷手忙脚乱': ['weekend', 'roadtrip'],
  '东西坏了没人修': ['diy', 'chores', 'morning'],
  '脑子里的事记不住': ['desk', 'nightshift', 'commute'],
  '箱子在路上被摔过': ['roadtrip', 'commute'],
  '出门就下雨，手里没伞': ['rainy', 'streetlife', 'commute'],
  '半夜有只蚊子在耳边': ['chores', 'morning', 'nightshift'],
  '手冻得握不住手机': ['commute', 'morning', 'weekend'],
  '车身上下太素了': ['roadtrip', 'commute', 'diy'],
  '想试个图案又不敢真纹': ['streetlife', 'beach', 'friends'],
  '半夜被子滑到腰上': ['morning', 'nightshift'],
  '门口永远有一层沙': ['chores', 'morning', 'friends'],
  '隔壁的声音挡不住': ['chores', 'nightshift', 'desk'],
  '想画点什么又没基础': ['desk', 'kids', 'friends'],
  '屋里闷得待不住': ['morning', 'nightshift', 'chores'],
  '刷完还是觉得不干净': ['morning', 'chores'],
  '屋里安静得有点空': ['friends', 'chores', 'morning'],
  '天刚亮就被光叫醒': ['morning', 'nightshift'],
  '车里晒得像烤箱': ['roadtrip', 'commute'],
  '夜里一直嗡嗡响': ['chores', 'nightshift', 'morning'],
  '包里永远装不下': ['commute', 'roadtrip', 'streetlife'],
  '早上头发来不及弄': ['morning', 'commute'],
  '头发怎么也弄不顺': ['morning', 'streetlife', 'unbox'],
  // 通用
  '一场没预兆的雨': ['rainy', 'streetlife', 'commute'],
  '等到想喝时已经凉了': ['desk', 'nightshift', 'commute'],
  '带不出去': ['commute', 'roadtrip', 'weekend'],
  '被随手一扔': ['kids', 'workout', 'weekend'],
  '穿久了想脱下来': ['workout', 'desk', 'commute'],
  '出门前五分钟才发现': ['morning', 'commute', 'desk']
};


// 个别商品的场景几乎是固定的：鱼缸不会在地铁上，键盘不会在厨房。
// 命中就直接用这几场景，不再走品类过滤。
const MOTIF_PREFER = [
  { re: /洗衣机槽|马桶|卫生间|浴室|下水道|地漏|瓷砖|除霉|美缝/, motifs: ['chores'] },
  { re: /车贴|车身贴|拉花|车标|遮阳|隔热|车内/, motifs: ['roadtrip', 'commute'] },
  { re: /纹身贴|身体贴|临时贴/, motifs: ['streetlife', 'beach', 'friends'] },
  { re: /被子|被芯|羽绒|蚕丝|毛毯|毯子|床垫|枕/, motifs: ['morning', 'nightshift'] },
  { re: /地毯|地垫|地席|凉席/, motifs: ['chores', 'morning', 'friends'] },
  { re: /隔音|吸音|密封条/, motifs: ['chores', 'desk', 'nightshift'] },
  { re: /颜料|画笔|水彩|素描/, motifs: ['desk', 'kids', 'friends'] },
  { re: /行李箱|拉杆箱|登机箱/, motifs: ['roadtrip', 'commute'] },
  { re: /电蚊拍|灭蚊|驱蚊/, motifs: ['chores', 'morning', 'nightshift'] },
  { re: /暖手宝|热水袋|暖宝宝/, motifs: ['commute', 'morning', 'weekend'] },
  { re: /鱼缸|水族|过滤器|增氧|猫砂|猫爬/, motifs: ['chores', 'nightshift'] },
  { re: /假发|发片|发膜|护发|染发/, motifs: ['morning', 'streetlife'] },
  { re: /吹风机|卷发|直发夹|干发/, motifs: ['morning', 'commute'] },
  { re: /背包|托特|双肩|手提包|单肩/, motifs: ['commute', 'roadtrip', 'streetlife'] },
  { re: /帐篷|天幕|露营|睡袋|折叠椅/, motifs: ['weekend', 'roadtrip'] },
  { re: /键盘|鼠标|显示器|背夹|数据线|充电宝/, motifs: ['desk', 'nightshift'] },
  { re: /车载|车充|行车记录|座套|脚垫/, motifs: ['roadtrip', 'commute'] },
  { re: /花盆|浇水|营养土|多肉|绿植/, motifs: ['garden', 'morning'] },
  { re: /电钻|螺丝|扳手|钻头|工具/, motifs: ['diy', 'chores'] },
  { re: /奶瓶|纸尿裤|辅食|婴儿车/, motifs: ['kids', 'morning'] },
  { re: /礼盒|伴手礼|礼品|礼物|礼袋/, motifs: ['friends', 'unbox'] },
  { re: /喂食|饮水机|自动喂|牵引|猫窝|狗窝/, motifs: ['petmess', 'nightshift'] }
];

function conceive(input = {}, variant = 0) {
  let p = {};
  // 先纠偏再打分/选形态：睡袋被认成帐篷、清洁剂被认成厨具时，不纠正就会推荐错形态
  try { p = refineProduct(productLib.analyze(input), input) || {}; } catch (e) { p = {}; }
  const text = [
    input.name, input.category, input.sellingPoints, input.audience,
    p.name, p.cat, p.catLabel, p.form, p.formLabel, p.core
  ].filter(Boolean).join(' ');
  // 和 rankFormats 共用一套品类判断（含 CAT_HINTS 兜底），两处不会再打架
  const cat = catOf(input, p);

  const n = Math.abs(parseInt(variant, 10) || 0);

  // 麻烦：按卖点关键词命中数排序，命中越多越贴身
  const scored = TROUBLE.map(t => {
    const g = text.match(new RegExp(t.re.source, 'g'));
    return { t, s: g ? g.length : 0 };
  });
  scored.sort((a, b) => b.s - a.s);
  let trouble;
  if (scored[0].s > 0) trouble = scored[0].t;
  else {
    const byCat = TROUBLE_BY_CAT[cat];
    trouble = (byCat && TROUBLE.find(t => t.name === byCat)) || TROUBLE[n % TROUBLE.length];
  }

  // 场景：商品级偏好 > 麻烦能发生的地方 > 品类适配
  let pool = [];
  const pref = MOTIF_PREFER.find(x => x.re.test(text));
  if (pref) pool = pref.motifs.map(k => MOTIFS.find(m => m.key === k)).filter(Boolean);
  // 商品级覆写优先：某些商品的麻烦跟品类通用麻烦不是一回事（睡袋 ≠ 冲奶粉）
  // 必须在 pool 声明之后再改 pool，否则 TDZ 直接抛错
  if (p.trouble && typeof p.trouble === 'object' && p.trouble.name) {
    trouble = p.trouble;
    if (!pool.length) {
      const tm = TROUBLE_MOTIF[trouble.name];
      if (tm) {
        const again = tm.map(k => MOTIFS.find(m => m.key === k)).filter(Boolean);
        const okCat = again.filter(m => (m.cats || []).includes(cat));
        pool = okCat.length ? okCat : again;
      }
    }
  }
  if (!pool.length) {
    pool = (TROUBLE_MOTIF[trouble.name] || [])
      .map(k => MOTIFS.find(m => m.key === k)).filter(Boolean);
  }
  const catOk = pool.filter(m => (m.cats || []).includes(cat));
  if (catOk.length) pool = catOk;
  if (!pool.length) pool = MOTIFS.filter(m => (m.cats || []).includes(cat));
  if (!pool.length) pool = MOTIFS;

  const motif = pool[n % pool.length];
  return { p, cat, motif, trouble, text };
}

/**
 * 自由构想：返回一个"临时形态"，字段与 FORMATS 里的形态完全一致，
 * 所以 buildPrompt / buildScript / buildClips / buildDoubaoBrief 不用改就能用。
 */
function buildFree(input = {}, variant = 0) {
  const c = conceive(input, variant);
  const m = c.motif, t = c.trouble;
  const acts = [
    `${m.open}——{goods} 就在这时出现在画面里，先给局部，不给全貌，不做展示式摆拍。`,
    `${m.where}；${m.who}。`,
    `给 {goods} 一个细节特写：{detail}，让 {sell1} 在材质上成立。`,
    `${m.use}，动作连贯、不摆拍，{sell2} 就在这一个动作里显出来。`,
    `${t.setup}`,
    `${t.turn}，{goods} 正好派上用场——{sell3} 不用解释，过程自己会证明。`,
    `${t.after}`,
    `{goods} 留在画面中心，背景还在动；${m.close}。`
  ];
  return {
    key: 'free',
    name: 'AI 自由构想',
    tag: '按商品现编场景',
    energy: 'handheld',
    voice: true,
    cats: [],
    keywords: null,
    acts,
    why: `不套模板：这件商品在真实生活里会出现在「${m.name}」这样的场景，被「${m.who}」这种人用，而它真正被需要的那一刻，往往是「${t.name}」`,
    world: m.where,
    reality: [
      '场景里的痕迹要真实：地面的水渍、灰尘、用过的痕迹、光斑都在，不清理成影棚',
      '人物状态是"正在做事"，不是"正在拍广告"：手上有活、眼睛看别处',
      '麻烦发生时不要夸张表演，真实的人第一反应是愣一下，然后才处理',
      '环境声保留：机器声、人声、风声都在，不清理成录音棚'
    ],
    sound: '现场环境声 + 轻 BGM',
    soundNoVoice: '现场环境声 + 轻 BGM',
    ambient: AMBIENT[m.key] || AMBIENT.street,
    ban: '不出现任何可读文字与字幕；不演广告、不对镜头说话、不出现"最"字类绝对化用语'
  };
}

function pickFormat(input = {}, variant = 0) {
  // 统一走 decide()：手动 / 自动 / 自由构想三种模式的判定只有一处，
  // 本地模板、AI 代写任务书、界面预览都从它取答案（第 40 条）。
  return decide(input, variant).format;
}

function cameraOf(format) {
  return CAMERA_SETS[(format && format.energy) || 'fast'] || CAMERA_SETS.fast;
}

/** 形态的「为什么是它」一句话，写进提示词让模型明白创作意图 */
function whyOf(format, ctx) {
  const hook = (ctx && (ctx.sell1 || ctx.sell2)) ? `；本次重点让「${ctx.sell1 || ctx.sell2}」在画面里成立` : '';
  return (format.why || '') + hook;
}

// ---------- 语义纠偏 ----------
// 商品库按关键词分类，偶尔会把「泳衣」归到运动器材、「去油污泡沫」归到厨具，
// 于是场景写成工作台、尺寸写成瑜伽垫。这里对几类高频误判做一次覆盖，
// 只补拍摄需要的字段（场景/光线/细节/动作/尺寸/人物），不动商品库本身。
const REFINE = [
  {
    test: /泳衣|泳装|比基尼|连体泳|分体泳/,
    patch: {
      cat: 'apparel', catLabel: '服饰', form: 'swimwear', formLabel: '泳装',
      scene: '海边浅滩或泳池边，阳光直射，水面有细碎反光',
      light: '顶光加水面反射补光，皮肤有自然高光，允许轻微过曝',
      pose: '穿在身上，站姿自然放松，肩背舒展',
      detail: '面料花纹的对位、肩带与侧缝的走线、内衬与回弹',
      hand: '手指轻拉一下肩带或侧边，松手后面料回弹贴合',
      use: '从水里走上沙滩，水珠顺着面料滑落，衣服不贴身、不坠裆',
      end: '在沙滩上走两步，衣摆随动作自然摆动，面料速干不粘身',
      size: '按真人尺码贴身：肩带宽 1-2cm、连体衣肩到裆约 60-75cm；与身体比例一致，不出现比人还宽大的泳衣',
      person: { age: '22-28 岁', dress: '外搭宽松白衬衫或沙滩裙，赤脚' },
      ban: '健康自然展示，不做身体局部特写、不摆挑逗姿态、不低俗；不做危险水域动作'
    }
  },
  {
    test: /清洁剂|去油污|去污|除垢|除菌|洗衣液|洁厕|油污净/,
    patch: {
      cat: 'cleaning', catLabel: '家清日化', form: 'cleaner', formLabel: '清洁剂',
      scene: '真实厨房：灶台旁与瓷砖墙面有积存的油污，旁边有抹布和锅具',
      light: '厨房顶灯加窗光，油污处有明显反光',
      pose: '瓶身立在台面上，喷头朝向油污',
      detail: '泡沫覆盖油污、污渍被乳化后顺着表面往下流',
      hand: '喷头对准油污按下，泡沫均匀覆盖，再用抹布一抹',
      use: '喷上静置十几秒，油污乳化后用抹布一次带过',
      end: '同一块瓷砖上，半边油污半边干净的分界线',
      size: '瓶身约 20-28cm、单手可握，喷头与手掌比例真实',
      person: { age: '30-40 岁', dress: '家居服，袖子挽起，戴一次性手套' },
      ban: '不夸大"永久除菌/无毒"；不拍霉斑虫害等引人不适的画面；不混用不同清洁剂'
    }
  },
  {
    test: /连衣裙|长裙|半身裙|裙子/,
    patch: {
      cat: 'apparel', catLabel: '服饰', form: 'dress', formLabel: '连衣裙',
      scene: '有自然光的室内（卧室/落地窗前）+ 街角或咖啡店外',
      light: '窗光侧照，裙摆透光处有层次',
      pose: '穿在身上，站姿自然，裙摆自然垂落',
      detail: '面料垂坠、腰线走线、裙摆的层次与透光度',
      hand: '手指捏起裙摆轻轻放下，看它自然回落',
      use: '走两步、转个身、坐下，看裙摆和腰线的状态',
      end: '走动时裙摆随步伐摆动，版型不塌',
      size: '按真人尺码：裙长及膝到小腿中部，腰围贴合，不出现拖地或短到失礼的长度',
      person: { age: '24-32 岁', dress: '本人穿着该裙装，配简单鞋包' },
      ban: '健康自然展示，不做身体局部特写、不摆挑逗姿态'
    }
  },
  {
    test: /鞋|靴|拖鞋|运动鞋|高跟鞋/,
    patch: {
      cat: 'apparel', catLabel: '鞋履', form: 'shoes', formLabel: '鞋',
      scene: '真实户外路面（人行道/石板路）+ 室内玄关',
      light: '自然光，鞋面有真实反光',
      pose: '穿在脚上，站在地面上',
      detail: '鞋面材质、走线、鞋底纹路与弯折处的褶皱',
      hand: '手指按压鞋底与鞋面，看回弹和支撑',
      use: '走几步、上下台阶、踮脚，看鞋的跟随和支撑',
      end: '停下来，鞋与地面的接触状态清楚',
      size: '按真人脚码：鞋长约 23-30cm，与脚的比例一致，不出现巨型鞋',
      person: { age: '22-32 岁', dress: '日常穿搭，裤脚长度合适' },
      ban: '不做危险动作；不夸大防滑/矫正功效'
    }
  },
  {
    // 车顶行李箱 / 后备箱收纳：本质是汽车用品，不是通勤箱包。
    // 第 49 条判错现场：词库已经判成 car，却被下面「行李箱 → 箱包」的 REFINE 抢回去，
    // 结果成片变成「背着行李箱走街拍」。必须排在箱包规则前面。
    test: /车顶箱|车顶行李|车顶架|后备箱|车载收纳/,
    patch: {
      cat: 'car', catLabel: '汽车用品', form: 'car-mount', formLabel: '汽车用品',
      scene: '车旁或停车场，车顶/后备箱打开着，地面干净',
      light: '自然光，车身有真实反光',
      pose: '装在车顶或放进后备箱，与车身贴合',
      detail: '锁扣、密封条、外壳纹理与固定卡扣',
      hand: '打开锁扣、掀开盖、把物品放进去再扣紧',
      use: '装上车、扣紧锁扣、上路后的稳固状态',
      end: '关上车顶箱/后备箱，锁扣扣好',
      size: '按真实车载尺寸，与车身比例一致，不出现能装下人的巨型箱',
      person: { age: '26-40 岁', dress: '休闲出行装，站在车旁' },
      ban: '不要把车顶箱拍成背在身上的行李箱、不要走街拍穿搭；不遮挡车牌'
    }
  },
  {
    test: /双肩包|背包|手提包|单肩包|托特包|行李箱/,
    patch: {
      cat: 'apparel', catLabel: '箱包', form: 'bag', formLabel: '包袋',
      scene: '真实通勤路线（地铁口/街边）+ 室内桌面',
      light: '自然光加室内灯，包面有材质反光',
      pose: '背在身上或放在桌面，形态自然不塌',
      detail: '拉链、五金、内衬分区、肩带缝线',
      hand: '拉开拉链、取出/放入物品、扣上磁扣',
      use: '背上走一段、放进/取出电脑或水杯，看容量与承重',
      end: '包放回桌面或背上肩，形态保持',
      size: '按真实容量：可装下 14 寸笔记本/日常随身物，与人体比例一致，不出现能装下人的巨型包',
      person: { age: '24-34 岁', dress: '通勤穿搭' },
      ban: '不夸大防水/防盗等级；不出现可读品牌文字'
    }
  },
  {
    test: /婴儿睡袋|宝宝睡袋|分腿睡袋|包被|抱被|襁褓|防踢被/,
    patch: {
      cat: 'maternal', catLabel: '母婴', form: 'sleepsack', formLabel: '婴儿睡袋',
      scene: '家里的婴儿房与主卧，夜里只留一盏小夜灯，床边有包被和奶瓶',
      light: '暖色小夜灯为主，窗缝透一点冷月光，画面暗但不死黑',
      pose: '平铺在婴儿床上，拉链拉开一半，露出内层',
      detail: '拉链的包边、腋下透气孔、袖口与脚口的收口、内层布料的厚度',
      hand: '单手拉开拉链，把娃放进去，再顺着拉链一路拉到下巴',
      use: '夜里把睡着的娃放进去，拉好拉链、掖好边角',
      end: '娃在睡袋里翻了个身，睡袋跟着走，肚子没露出来，大人也睡回去了',
      size: '按 0-18 个月婴儿体型：衣长约 60-80cm，与婴儿身长一致，不出现成人尺寸',
      person: { age: '28-35 岁', dress: '家居服，头发随意扎起，抱着娃' },
      // 商品库把「睡袋」当露营装备，用途和动作顺序会全错，这里直接覆盖
      purpose: '穿在婴儿身上睡觉用的连体睡袋，防止夜里踢被子着凉；不是户外露营装备',
      steps: ['拉开拉链', '把娃放进睡袋', '顺着拉链拉到下巴', '掖好边角再盖薄被'],
      ban: '不拍婴儿面部特写与裸露；不做「防窒息 / 治疗」等医疗宣称；抱起放下都要轻，不晃娃'
    }
  }
];

function refineProduct(p, input = {}) {
  const base = p || {};
  const text = [input.name, input.category, input.sellingPoints, base.name, base.core, base.formLabel].filter(Boolean).join(' ');
  for (const r of REFINE) {
    if (r.test.test(text)) {
      return Object.assign({}, base, r.patch, { refined: true });
    }
  }
  return Object.assign({}, base, { refined: false });
}

module.exports = { FORMATS, MOTIFS, TROUBLE, TROUBLE_BY_CAT, TROUBLE_MOTIF, CAT_HINTS, CAT_LABEL, CAT_FORM, END_BIT, CAT_OVERRIDES, REFINE, MOTIF_PREFER, PURPOSE_HINTS, AMBIENT, purposeOf, ambientOf, endbitOf, catOf, CAMERA_SETS, CAT_ORDER, LOOKS, rankFormats, rankFormatsDetailed, decide, pickFormat, cameraOf, whyOf, lookOf, fill, refineProduct, conceive, buildFree, SELL_BOOST, AUDIENCE_BOOST };
