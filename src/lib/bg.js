// ============================================================
//  后台运行（不打扰使用者）的纯逻辑层
//  这里只放「算结论」的部分，不碰 Electron API：
//   1) createPowerGate  —— 有任务在跑才阻止系统挂起，跑完立刻释放（幂等）
//   2) layerBounds      —— 并发任务时后台窗口里每个页面占哪一层
//   3) runMenuLabels    —— 托盘里「正在后台执行 N 个任务」的文案
//  抽出来的原因：主进程里的 syncRunState / retileWorkerViews / rebuildTrayMenu
//  都依赖 electron，普通 Node 起不来，逻辑埋在里面就只能靠肉眼保证，
//  出问题（比如重复 start、层数错位）回归根本抓不到。
// ============================================================

/**
 * 电源闸门：n>0 开、n 变 0 关；重复上报同一个状态不重复开关。
 * @param {{start:()=>any, stop:(id:any)=>void}} api 真正的 powerSaveBlocker 适配器
 */
function createPowerGate(api) {
  let id = null;
  return {
    /** @returns {'start'|'stop'|'noop'} 本次实际做了什么 */
    sync(n) {
      const on = Number(n) > 0;
      if (on && id === null) {
        id = api.start();
        return 'start';
      }
      if (!on && id !== null) {
        const cur = id;
        id = null;           // 先清状态再停，stop 抛异常也不会卡成「永远开着」
        try { api.stop(cur); } catch (e) {}
        return 'stop';
      }
      return 'noop';
    },
    get running() { return id !== null; }
  };
}

/**
 * 后台窗口分层排布：第 i 个页面占 (0, i*H, W, H)。
 * 竖向平铺是为了并发时各页面不互相盖住 —— 叠在一起时截图、人工查看会串号。
 * canTile=false（窗口高度被屏幕夹住、铺不开）时全部按满屏摆，退回「叠在一起也不报错」的老行为。
 * @returns {{x:number,y:number,width:number,height:number}[]} 长度为 max(0, k)
 */
function layerBounds(k, W, H, canTile) {
  const n = Math.max(0, Math.floor(Number(k) || 0));
  const tile = canTile !== false;
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(tile
      ? { x: 0, y: i * H, width: W, height: H }
      : { x: 0, y: 0, width: W, height: H });
  }
  return out;
}

/**
 * 托盘菜单里「正在后台执行」那一段的文案。
 * @param {{name?:string, step?:string}[]} list 运行中任务
 * @param {number} max 最多列几条（托盘菜单太长会顶出屏幕）
 */
function runMenuLabels(list, max) {
  const arr = Array.isArray(list) ? list : [];
  if (!arr.length) return [];
  const cap = Math.max(1, Math.floor(Number(max) || 8));
  const out = ['正在后台执行 ' + arr.length + ' 个任务'];
  arr.slice(0, cap).forEach((r) => {
    const name = String((r && (r.name || r.title)) || '任务').slice(0, 22);
    const step = String((r && r.step) || '').slice(0, 16);
    out.push('   ' + name + (step ? '  ·  ' + step : ''));
  });
  if (arr.length > cap) out.push('   …还有 ' + (arr.length - cap) + ' 个');
  return out;
}

module.exports = { createPowerGate, layerBounds, runMenuLabels };
