module.exports = {
  BEATS: 
// 15 秒 8 镜基准节拍 —— 电商短视频节奏：钩子开场 → 揭示 → 卖点快切 → 使用 → 结果 → 定格
// 不再「先平铺直叙展示产品全貌」：前 1.6 秒必须抛出一个视觉爆点，先抓住人再讲产品。
[
  { id: 'S1', t: [0.0, 1.6], shot: '极端特写', move: '0.3 秒快推到位的推镜', act: '开场爆点：先抛结果/反差/悬念，具体怎么开由这件商品的特点决定', light: '高对比侧逆光，边缘压一道硬高光', land: '第一帧就有抓人的看点', who: 'hook' },
  { id: 'S2', t: [1.6, 3.2], shot: '中景', move: '快速拉出（0.4 秒完成）', act: '揭示：拉出全貌，刚才那个局部原来就是这件商品', light: '主光扫过正面，高光位置稳定', land: '商品完整入画，占画面高度 60%-70%', who: 'none' },
  { id: 'S3', t: [3.2, 5.2], shot: '微距', move: '跟焦快切，焦点由虚到实', act: '卖点一：材质与工艺的真实细节，快推到位', light: '窄光带扫过表面形成质感高光', land: '落点在卖点对应的结构（纹理/接缝/按键/材质）', who: 'none' },
  { id: 'S4', t: [5.2, 7.2], shot: '近景', move: '固定机位，动作驱动画面', act: '卖点二：手部一次干脆的操作（开/合/按/拉/擦）', light: '手部投影方向与主光一致', land: '动作完成的那一瞬间', who: 'hand' },
  { id: 'S5', t: [7.2, 9.4], shot: '中景', move: '低角度快速跟随', act: '卖点三：人物直接入画使用，动作带速度感', light: '人物边缘有柔和轮廓光', land: '使用动作与商品的接触点', who: 'person' },
  { id: 'S6', t: [9.4, 11.4], shot: '近景 / 中景 交替', move: '两个机位硬切', act: '连续使用 2-3 个连贯动作，节奏推到最紧', light: '光位不变，明暗关系稳定', land: '动作连贯、不跳步', who: 'person' },
  { id: 'S7', t: [11.4, 13.6], shot: '中景', move: '轻微推近', act: '结果呈现：用完之后的实际效果 / 前后对比', light: '环境光均匀，无突变', land: '效果一眼可见', who: 'person' },
  { id: 'S8', t: [13.6, 15.0], shot: '中景', move: '稳定定格 0.8 秒', act: '商品回到画面中心定格收尾', light: '与 S1 同光位同色温', land: '最后半秒画面稳定不抖', who: 'none' }
],
  CLIPS: 
// 混剪 8 条独立素材（平台限时长时降级用）
[
  { id: 'C1', dur: '2s', shot: '极端特写', move: '快推', act: '钩子：结果/反差/悬念先抛出来', who: 'hook' },
  { id: 'C2', dur: '2s', shot: '中景', move: '快速拉出', act: '揭示全貌，商品完整入画', who: 'none' },
  { id: 'C3', dur: '2s', shot: '微距', move: '跟焦快切', act: '材质与工艺细节', who: 'none' },
  { id: 'C4', dur: '2s', shot: '近景', move: '固定 + 动作驱动', act: '一次干脆的功能操作', who: 'hand' },
  { id: 'C5', dur: '2s', shot: '全景', move: '低角度跟随', act: '场景里使用，人物入画', who: 'person' },
  { id: 'C6', dur: '3s', shot: '中景', move: '多机位硬切', act: '连续使用动作，节奏最快的一段', who: 'person' },
  { id: 'C7', dur: '2s', shot: '近景', move: '轻微推近', act: '使用结果 / 前后对比', who: 'person' },
  { id: 'C8', dur: '2s', shot: '中景', move: '拉远定格', act: '商品定格收尾', who: 'none' }
],
  HOOK_FORM_RULES: [
  { re: /earphone|headphone/i, text: '耳机戴上的一瞬间外界噪音被「抽走」：画面从嘈杂抖动变成安静稳定，可让桌上的水杯被低频震出涟漪；只拍戴上的动作和这个效果，不拍全貌' },
  { re: /appliance-vacuum|appliance-robot/i, text: '吸口贴着地面高速掠过，一把碎屑和毛发瞬间被吸走，地面留下一道干净的边界；只拍吸口与碎屑，不拍整机' },
  { re: /appliance-fan/i, text: '一档启动，桌面的纸片、头发、窗帘瞬间被吹动、朝一个方向倒；只拍风的效果和局部扇叶' },
  { re: /appliance-humidifier/i, text: '细密水雾喷出，在侧逆光里变成一束看得见的白雾，落在绿植或手背上；只拍雾，不拍整机' },
  { re: /appliance-heater/i, text: '加热片瞬间变红，镜头贴近能看到热浪扭曲空气；只拍热与光' },
  { re: /appliance-iron/i, text: '高温蒸汽「哧」地喷出，一件皱衣服在一秒内被熨平一段；只拍褶皱消失的瞬间' },
  { re: /phone|digital-laptop/i, text: '暗处屏幕突然点亮，光打在桌面和手上，画面只有屏幕的光与内容；只拍点亮的一瞬' },
  { re: /powerbank/i, text: '插上的一瞬间，手机电量数字开始往上跳、指示灯亮起；只拍接口与电量变化' },
  { re: /keyboard/i, text: '手指高速连打，键帽快速回弹、声音干脆；画面只拍键帽与指尖' },
  { re: /home-rug|home-bedding|home-pillow|cloth-top|sports-mat/i, text: '一只手掌用力按进材质里、压出明显凹陷，松手瞬间材质快速回弹、纹理恢复原状；只拍这一小块，看不到全貌' },
  { re: /home-curtain/i, text: '厚重窗帘被一把拉开，光「刷」地灌进房间，灰尘在光柱里漂浮；只拍光与布料' },
  { re: /home-clean|kitchen-tableware|maternal-food/i, text: '一半脏、一半干净的同框特写：脏污那一侧被一下带过，抬起来时留下一条干净的分界线，对比强烈' },
  { re: /beauty-lip/i, text: '一支口红在唇上划过去，颜色一下就出来了；或者在手背上一道试色，边缘清晰、质地看得见；只拍唇或手背那一小块' },
  { re: /beauty-/i, text: '指腹抹开一小块膏体或精华，皮肤上留下光泽，质地拉丝或化开；只拍手背或脸颊局部，不拍整瓶' },
  { re: /knife/i, text: '刀刃落下去，食材被一次切开、断面平整，刀身反光一闪；只拍刀与食材接触的那一下' },
  { re: /kitchen-appliance/i, text: '出锅或出杯的一瞬间：炸篮拉出来热气「呼」地涌上来、表皮还在响，或杯壁里液体高速打转；只拍这个瞬间' },
  { re: /cup-|food-drink/i, text: '液体被倾倒、切开、拉丝或热气升腾的极近特写，质感与温度拉满，看不到容器全貌' },
  { re: /shoes|shoe/i, text: '鞋踩进去的那一下：脚落地、鞋底抓地、系带收紧，鞋型在脚上撑起来；只拍脚与鞋' },
  { re: /bag/i, text: '手把包拎起来，肩带挂上肩，包身自然垂下来、不塌不变形；只拍手、肩与包' },
  { re: /jewelry|eyewear|home-vase|home-aroma/i, text: '极近特写下光线快速扫过表面，金属、镜面或玻璃的反光一闪而过，只看到光泽与纹理' },
  // 下面几条是「大类里混着不同东西」的补丁：零食不是液体、积木不是承重件、猫窝不是坐上去试的
  { re: /food-pack|food-nut|food-snack|food-jar/i, text: '封口被撕开的一瞬间，抓一把倒进盘子或手心，颗粒碰撞的声音先出来，断面和油光在侧光里很亮；只拍手与颗粒，看不到整箱' },
  { re: /pet-bed|pet-mat/i, text: '猫（狗）先在纸箱或地板上转两圈，绕着新窝闻一遍，最后一屁股摊进去、压出一块凹陷；只拍它进去的那一下' },
  { re: /toy-block|toy-puzzle/i, text: '一把零件摊开铺满桌面，手指飞快拼上几块，「咔」一声扣紧成型；只拍手与零件，看不到包装盒' },
  { re: /toy-figure/i, text: '手办从盒子里拿出来，摆到桌面上，镜头贴近转半圈，涂装、发丝和配件在光下一样样显出来；只拍本体' },
  { re: /home-magnet/i, text: '一只手把一张照片随手吸到冰箱门上，「嗒」地贴住、轻轻一拨不掉；门面上已经贴了几张，只拍手与门面' },
  { re: /home-shower/i, text: '一开阀，水柱打在肩背或地面上，水花立刻溅开、有力道，镜头贴着水柱看；只拍水与人的肩背局部' },
  { re: /appliance-filter|aquarium|fish-tank/i, text: '一缸浑水对着光，过滤器启动后水流带起细泡，几分钟过去能看见缸底；只拍水、气泡与水流方向' },
  { re: /home-furniture|maternal-stroller|sports-outdoor/i, text: '重物或整个人一下压到它上面，结构稳稳撑住、没有塌陷变形，随后快速弹回原状；只拍受力那一瞬' }
],
  HOOKS: 
{
  soft: '一只手掌用力按进材质里、压出明显凹陷，松手瞬间材质快速回弹、纹理恢复原状；全程极近特写，看不到商品全貌',
  tech: '一个动作触发、效果立刻出现（运转、出风、发光、加热、吸附），画面只拍这个效果本身，不拍商品全貌',
  clean: '一半脏、一半干净的同框特写：脏污一侧被一下带过，抬起来的瞬间留下一条干净分界线，对比强烈',
  food: '液体被倾倒、切开、拉丝或热气升腾的极近特写，质感与温度拉满，看不到容器全貌',
  shine: '极近特写下光线快速扫过表面，金属/镜面/皮革的反光一闪而过，只看到光泽与纹理，看不到整体',
  default: '商品被快速抛起接住 / 猛地抽走 / 被水冲到的一瞬间，有明确的速度感与冲击力，只拍到局部'
},
  HOOK_CATS: {
  soft: ['home', 'apparel', 'pet', 'toy', 'maternal', 'sports', 'textile', 'stress'],
  tech: ['digital', 'appliance', 'car', 'tool', 'office', 'book'],
  clean: ['beauty', 'kitchen', 'garden', 'health', 'cleaning'],
  food: ['food', 'drinkware', 'liquor'],
  shine: ['jewelry', 'eyewear', 'gift', 'festival', 'mask']
}
};
