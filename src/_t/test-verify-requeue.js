// 图像验证「不许干等」回归：弹验证 → 90 秒内没人过 → 挂起该号 + 换号/排队/暂停，绝不占着号等 20 分钟。
// 经验：页面上有遮罩挡着时，submit 会「假成功」——字发出去了但被遮罩拦下，必须验证。
// 纯 Node 可跑：行为部分 require lib/verifygate.js（不依赖 electron），接线部分读源码断言。
const fs = require('fs');
const path = require('path');
const VG = require('../lib/verifygate');

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✔ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
};
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

console.log('\n[1] 纯逻辑：挂起名单');
{
  const m = new Map();
  ok('空名单不挂起', VG.isHeld(m, 'a') === false);
  ok('没有 id 时 hold 返回 false', VG.hold(m, '', 1000) === false);
  ok('hold 之后算挂起', VG.hold(m, 'a', 60000) === true && VG.isHeld(m, 'a') === true);
  ok('别的号不受影响', VG.isHeld(m, 'b') === false);
  ok('到期自动解冻', VG.isHeld(m, 'a', Date.now() + 61000) === false);
  ok('到期后条目被清掉', m.has('a') === false);

  const m2 = new Map();
  VG.hold(m2, 'x', 30000, 1000);
  ok('按传入时间计算到期（未到）', VG.isHeld(m2, 'x', 20000) === true);
  ok('按传入时间计算到期（已过）', VG.isHeld(m2, 'x', 32000) === false);

  const m3 = new Map();
  VG.hold(m3, 'y', 60000, 0);
  ok('无 ms 时用默认 6 分钟', (() => { VG.hold(m3, 'z', 0, 0); return m3.get('z') === VG.DEFAULT_HOLD_MS; })());
  ok('DEFAULT_HOLD_MS = 6 分钟', VG.DEFAULT_HOLD_MS === 6 * 60 * 1000);
  ok('clear 能提前解除', VG.clear(m3, 'y') === true && VG.isHeld(m3, 'y') === false);
  ok('clear 不存在的 id 返回 false', VG.clear(m3, 'nope') === false);

  const m4 = new Map();
  VG.hold(m4, 'a', 1000, 0); VG.hold(m4, 'b', 60000, 0);
  const held = VG.heldIds(m4, 2000);
  ok('heldIds 只列出还在期的', held.length === 1 && held[0] === 'b');
  ok('heldIds 顺手清过期', m4.has('a') === false);
}

console.log('\n[2] 纯决策：撞上验证怎么办');
{
  ok('有别的号 → 换号', VG.decide({ otherAccounts: 1, tries: 0 }) === 'switch');
  ok('没别的号、第一次 → 先挂起排队', VG.decide({ otherAccounts: 0, tries: 0 }) === 'hold');
  ok('没别的号、第二次 → 暂停等人工', VG.decide({ otherAccounts: 0, tries: 1 }) === 'pause');
  ok('有别的号但已换满 3 次 → 不再换、直接停', VG.decide({ otherAccounts: 2, tries: 3 }) === 'pause');
  ok('有别的号、换满且撞满 → 暂停', VG.decide({ otherAccounts: 2, tries: 5 }) === 'pause');
  ok('空参数不炸', VG.decide() === 'hold');
  ok('负数按 0 处理', VG.decide({ otherAccounts: -3, tries: -1 }) === 'hold');
}

console.log('\n[3] 接线：驱动层等验证的时间必须短');
{
  const drv = read('lib/driver.js');
  ok('gateVerify 默认等 10 分钟（有界，不是无限）', /async gateVerify\(\{ timeoutMs = 10 \* 60 \* 1000 \}/.test(drv));
  ok('gateVerify 里没有再写 20 分钟', !/gateVerify\(\{ timeoutMs = 20 \* 60 \* 1000 \}/.test(drv));
  ok('waitVerify 默认 10 分钟', /async waitVerify\(\{ timeoutMs = 10 \* 60 \* 1000/.test(drv));
  ok('gateVerify 超时抛 verify 标记', /e\.verify = true;[\s\S]{0,120}e\.requeue = true;/.test(drv));
  ok('报错文案说清「换号重跑」', /换号重跑|已换号|换号续跑/.test(drv));
}

console.log('\n[4] 接线：流水线要把验证错误转成「重排」而不是干等');
{
  const p = read('lib/pipeline.js');
  ok('waitHumanVerify 等 10 分钟（等用户验证）', /timeoutMs: 10 \* 60 \* 1000/.test(p));
  ok('waitHumanVerify 超时不判死、抛 verify+requeue', /图像验证没人完成[\s\S]{0,120}e\.verify = true;[\s\S]{0,100}e\.requeue = true;/.test(p));
  ok('catch 里有 e.verify 专属分支', /else if \(e && e\.verify && !run\.cancel\)/.test(p));
  ok('e.verify 分支排在 e.requeue 之前', p.indexOf('e && e.verify') < p.indexOf('e && e.requeue'));
  ok('用纯决策决定换号/挂起/暂停', /VG\.decide\(\{ otherAccounts: others\.length, tries \}\)/.test(p));
  ok('换号时挂起当前号', /if \(act === 'switch'\)[\s\S]{0,200}this\.holdVerify\(badId, 6 \* 60 \* 1000\)/.test(p));
  ok('暂停态文案指向「继续执行」', /等你过图像验证：请在「[\s\S]{0,80}继续执行/.test(p));
  ok('暂停不是 failed（不判失败）', /status: 'paused', error: '',[\s\S]{0,120}过图像验证/.test(p));
  ok('分配账号时跳过挂起的号', /!this\.verifyHeld\(a\.id\)/.test(p));
  ok('没有可用号时提示「等过图像验证」', /过图像验证（过完自动继续/.test(p));
  ok('手动「继续」清零撞墙计数', /t\.verifyRetry = 0/.test(p));
  ok('手动「继续」解除该号挂起', /this\.clearVerifyHold\(t\.accountId\)/.test(p));
}

console.log('\n[5] 接线：看门狗过完验证要立刻解冻');
{
  const e = read('lib/ext.js');
  ok('看门狗在验证消失时清挂起', /pipeline\.verifyHeld\(id\)[\s\S]{0,160}pipeline\.clearVerifyHold\(id\)/.test(e));
  ok('解冻后立刻 tick（任务马上能回来）', /clearVerifyHold\(id\);[\s\S]{0,200}pipeline\.tick\(\)/.test(e));
  ok('提示文案说明「等用户验证、超时才挂起」', /等你验证，超过 10 分钟才挂起该号/.test(e));
}

console.log('\n[6] 规模/常量自检');
{
  const p = read('lib/pipeline.js');
  ok('挂起时长 6 分钟写死在一处语义（换号/排队）', (p.match(/6 \* 60 \* 1000/g) || []).length >= 2);
  ok('反复撞墙时挂起 30 分钟', /holdVerify\(badId, 30 \* 60 \* 1000\)/.test(p));
}

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
