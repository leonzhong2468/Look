module.exports = {
  VARIANTS: 
// 重抽变体：每点一次「重抽视频」就顺延一套（光线 / 场景 / 人物 / 运镜 / 收尾都变），
// 目的不是换汤不换药，而是真的换一条片子，方便你挑一条能用的。
[
  {
    key: 'A', tag: '标准版',
    lightSuffix: '', sceneSuffix: '', dress: '',
    stageMoves: [
      '0.3 秒快推到位：起幅从局部或全貌起手都行，推进要有速度感',
      '顺势推进或拉出，把商品和环境交代清楚',
      '跟焦快切：焦点由虚到实，一次到位',
      '低角度快速跟随，动作连贯不断档'
    ]
  },
  {
    key: 'B', tag: '逆光版',
    lightSuffix: '，右后 45° 再加一支逆光勾边，主体边缘有细亮边',
    sceneSuffix: '，背景远处有半开百叶窗投下的条状光斑',
    dress: '浅灰针织开衫',
    stageMoves: [
      '从虚焦猛地拉实：0.4 秒内从一片光晕里拉出局部特写',
      '快速横移 + 跟焦，掠过表面高光后拉出全貌',
      '近景侧向快推，压出前后层次',
      '中景快速环绕约 30°，动作连贯'
    ]
  },
  {
    key: 'C', tag: '俯拍版',
    lightSuffix: '，顶部加一支柔光、底部加白色反光板补暗部',
    sceneSuffix: '，桌面铺一块浅米色粗纺布',
    dress: '深灰衬衫，袖口挽到小臂',
    stageMoves: [
      '俯角 0.4 秒俯冲下压，从上方直接砸到局部',
      '快速升高拉出，从局部升到俯拍全貌',
      '俯拍微距快切，焦点在细节上停住',
      '俯拍中景快速升高后拉，跟住人物动作'
    ]
  },
  {
    key: 'D', tag: '低机位版',
    lightSuffix: '，侧后硬光勾轮廓、正面柔光提亮',
    sceneSuffix: '，背景是一面干净的浅色墙，带柔和投影',
    dress: '米白棉麻衬衫',
    stageMoves: [
      '贴地快推 0.3 秒到位，画面上缘只露出局部',
      '低机位快速后拉，一下露出完整形态',
      '低机位微距快切，光带扫过细节',
      '低机位中景快速拉远，跟住人物'
    ]
  }
],
  PRESET_ALIAS: 
// 新类目没有专属预设时，借用最接近的那套（光位/人物/收尾都可复用）
{
  appliance: 'home', sports: 'tool', pet: 'home', garden: 'home', toy: 'home',
  jewelry: 'beauty', eyewear: 'beauty', health: 'beauty',
  office: 'digital', car: 'digital',
  // 第 39 条新增门类：借用光位与收尾最接近的那套（专属场景写在形态库里）
  festival: 'home', stress: 'digital', cleaning: 'kitchen',
  textile: 'home', liquor: 'food', book: 'digital', gift: 'home',
  // 第 72 条：面具借美妆那套光位（镜前 / 桌面补光），专属场景写在 mask.js
  mask: 'beauty'
}
};
