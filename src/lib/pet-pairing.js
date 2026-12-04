// ============================================================
//  宠物与人物的搭配表（第 73 条，06c §pet）
//  ------------------------------------------------------------
//  宠物片的「人物」不是一个模特的年龄 + 衣服，而是三件事：
//    1) 宠物是谁（猫 / 狗 / 小型宠物）—— 决定它怎么动；
//    2) 主人出镜到什么程度 —— 决定画面里谁占主体；
//    3) 主人与宠物的关系 —— 耐心、不追赶、不硬抱（硬抱是宠物片最常见的假感来源）。
//  以前这三点全靠 use 字段临场写，五条形态的 person 全是「28-38 岁 + 家居服」。
//
//  这里只做「按场合查表合并」，不改任何形态的 scene / use / ban。
// ============================================================

/** 物种：先看商品名，判不准就用中性写法（不许同框出现猫狗两只） */
const SPECIES = [
  { re: /猫|喵/i, key: 'cat', label: '猫' },
  { re: /狗|犬|汪/i, key: 'dog', label: '狗' },
  { re: /仓鼠|兔子|兔|龙猫|鹦鹉|龟|鱼/i, key: 'small', label: '小型宠物' }
];

/** 主人出镜程度 + 宠物状态（按场合） */
const BY_OCC = {
  home: {
    owner: '主人可以只露手，或蹲在侧后方；宠物占画面主体三分之二以上',
    dress: '家居服',
    state: ['半醒着伸了个懒腰', '自己转两圈再趴下', '用鼻尖拱了拱产品又退开']
  },
  out: {
    owner: '主人全程在画面里，牵引的手要看得见',
    dress: '能出门的休闲装',
    state: ['小跑两步又停下来闻地面', '东张西望，尾巴先动', '被路边声音吸住，回头看一眼']
  },
  care: {
    owner: '主人的双手是操作主体，宠物是被照顾的那一方',
    dress: '袖子挽到小臂',
    state: ['耳朵动了一下', '忍住没跑，爪子往后缩了缩', '甩了甩身上的毛']
  }
};

/**
 * @param {object} input 任务输入
 * @param {object} person 形态或场合给的人物
 * @param {string} occKey 场合 key（pet-home / pet-out / pet-care，或 home/out/care）
 */
function pair(input = {}, person = null, occKey = 'pet-home') {
  const text = [input.name, input.category, input.sellingPoints].filter(Boolean).join(' ');
  const sp = SPECIES.find(x => x.re.test(text)) || null;
  const short = String(occKey || '').replace(/^pet[:-]/, '');
  const rule = BY_OCC[short] || BY_OCC.home;

  const vibe = sp && sp.key === 'cat'
    ? '耐心、动作轻：不强迫、等它自己来'
    : sp && sp.key === 'dog'
      ? '耐心、动作轻：互动多但不下命令，不追赶'
      : '耐心、动作轻，不追赶不硬抱';

  const out = Object.assign({}, person || {}, {
    gender: (person && person.gender) || '不限',
    age: (person && person.age) || '25-40 岁',
    makeup: (person && person.makeup) || '无',
    dress: ((person && person.dress) || '') + (rule.dress ? '，' + rule.dress : ''),
    vibe
  });
  // dress 拼重复了就去重（形态里本来就写了「家居服」时别再叠一次）
  out.dress = out.dress.replace(/(家居服)，家居服/g, '$1').replace(/(休闲装)，能出门的休闲装/g, '$1');

  return {
    species: sp ? sp.label : '猫或狗',
    owner: rule.owner,
    petState: rule.state[Math.abs((input && input.variant) || 0) % rule.state.length],
    person: out
  };
}

module.exports = { SPECIES, BY_OCC, pair };
