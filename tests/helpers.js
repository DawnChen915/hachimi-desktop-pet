// 测试共用：可复现的随机数、屏幕区域、模拟循环。
const { createHash } = require('node:crypto');

const AREA = { left: 0, right: 1728, top: 0, bottom: 1032 };
const DT = 1 / 30;
const FAR_CURSOR = { x: 100, y: 100 }; // 默认鼠标停在离猫很远的地方，不会引它来追

// 用哈希生成，相邻几次抽取之间没有相关性
function seeded(seed) {
  let i = 0;
  return () => createHash('sha256').update(`${seed}:${i++}`).digest().readUInt32BE(0) / 4294967296;
}

/**
 * 模拟 seconds 秒。envFn(t) 可覆盖每一刻的环境（t 从 0 开始），
 * beforeTick(t) 在每帧大脑更新前调用（用来模拟点击、摸头）。
 * 返回大脑发出的所有事件，带时间 t。
 */
function simulate(pet, brain, seconds, envFn = () => ({}), beforeTick = () => {}) {
  const log = [];
  for (let t = 0; t < seconds; t += DT) {
    beforeTick(t);
    const env = { area: AREA, userIdleSec: 0, hour: 14, locked: false, cursor: FAR_CURSOR, ...envFn(t) };
    brain.update(DT, pet, env);
    pet.update(DT, AREA);
    for (const e of pet.takeEvents()) {
      if (e.type === 'land') brain.onLand(e.speed); // 和 main.js 一样把落地告诉大脑
    }
    for (const e of brain.takeEvents()) log.push({ t, ...e });
  }
  return log;
}

const behaviors = (log) => log.filter((e) => e.type === 'behavior').map((e) => e.name);

module.exports = { AREA, DT, FAR_CURSOR, seeded, simulate, behaviors };
