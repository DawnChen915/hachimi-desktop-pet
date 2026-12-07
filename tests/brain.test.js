const test = require('node:test');
const assert = require('node:assert/strict');
const { Pet } = require('../src/main/pet.js');
const { Brain, AWAY_AFTER, SLEEPY } = require('../src/main/brain.js');
const { AREA, seeded, simulate, behaviors } = require('./helpers');

test('主人在用电脑时放着不管 15 分钟：会溜达、发呆、张望、打哈欠、睡着、醒来伸懒腰', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const pet = new Pet(800, AREA.bottom);
    const brain = new Brain({ rng: seeded(seed), energy: 60 });
    const names = behaviors(simulate(pet, brain, 15 * 60));

    for (const must of ['walk', 'sit', 'look', 'yawn', 'drowsy', 'sleep', 'stretch']) {
      assert.ok(names.includes(must), `种子 ${seed}：15 分钟里应该出现 ${must}，实际 ${[...new Set(names)]}`);
    }

    // 每次睡觉前都是“犯困 → 打哈欠”，醒来后先打哈欠或伸懒腰
    names.forEach((name, i) => {
      if (name !== 'sleep') return;
      assert.deepEqual(names.slice(i - 2, i), ['drowsy', 'yawn'], `种子 ${seed}：第 ${i} 个行为 sleep 前面不对`);
      if (i + 1 < names.length) assert.ok(['yawn', 'stretch'].includes(names[i + 1]));
    });

    // 不会同一个动作连着做很多次
    let run = 1;
    for (let i = 1; i < names.length; i++) {
      run = names[i] === names[i - 1] ? run + 1 : 1;
      assert.ok(run <= 3, `种子 ${seed}：${names[i]} 连续出现了 ${run} 次`);
    }
  }
});

test('第一次睡着发生在 10 分钟以内（初始精力最高 70）', () => {
  for (const seed of [11, 12, 13, 14, 15, 16, 17, 18, 19, 20]) {
    const pet = new Pet(800, AREA.bottom);
    const brain = new Brain({ rng: seeded(seed), energy: 70 });
    const log = simulate(pet, brain, 10 * 60);
    assert.ok(behaviors(log).includes('sleep'), `种子 ${seed}：10 分钟内没睡着`);
  }
});

test('主人离开电脑 3 分钟后猫去睡觉，一直睡到主人回来，回来时醒并伸懒腰', () => {
  const pet = new Pet(800, AREA.bottom);
  const brain = new Brain({ rng: seeded(7), energy: 90 });
  // 0~60 秒在用电脑，之后 20 分钟没碰键鼠，然后回来
  const back = 60 + 20 * 60;
  const log = simulate(pet, brain, back + 30, (t) => ({ userIdleSec: t < 60 || t >= back ? 0 : t - 60 }));

  const away = log.find((e) => e.type === 'user-away');
  assert.ok(away && Math.abs(away.t - (60 + AWAY_AFTER)) < 0.1);
  const firstSleep = log.find((e) => e.type === 'behavior' && e.name === 'sleep');
  assert.ok(firstSleep.t - away.t < 12, `离开后 ${firstSleep.t - away.t} 秒才睡着`);

  // 离开期间一直在睡，没有别的行为
  const during = log.filter((e) => e.type === 'behavior' && e.t > firstSleep.t && e.t < back);
  assert.deepEqual(during, []);

  const userBack = log.find((e) => e.type === 'user-back');
  assert.ok(userBack && userBack.t >= back);
  const afterBack = log.filter((e) => e.type === 'behavior' && e.t >= back).map((e) => e.name);
  assert.equal(afterBack[0], 'stretch');
});

test('锁屏时睡觉，解锁后醒来', () => {
  const pet = new Pet(800, AREA.bottom);
  const brain = new Brain({ rng: seeded(8), energy: 90 });
  simulate(pet, brain, 10);
  simulate(pet, brain, 90, () => ({ locked: true }));
  assert.equal(brain.current?.name, 'sleep');
  assert.equal(pet.action, 'sleep');

  const after = behaviors(simulate(pet, brain, 10));
  assert.equal(after[0], 'stretch');
});

test('睡着时被拎起来会打断睡觉，落地后不会直接接着睡', () => {
  const pet = new Pet(800, AREA.bottom);
  const brain = new Brain({ rng: seeded(9), energy: 20 });
  let log = simulate(pet, brain, 30);
  assert.equal(brain.current?.name, 'sleep');

  pet.startDrag();
  pet.dragTo(800, 500);
  simulate(pet, brain, 0.5);
  pet.endDrag(0, 0);
  log = simulate(pet, brain, 3);
  const names = behaviors(log);
  assert.notEqual(names[0], 'sleep');
});

test('精力耗尽时直接去睡', () => {
  const pet = new Pet(800, AREA.bottom);
  const brain = new Brain({ rng: seeded(10), energy: 5 });
  const names = behaviors(simulate(pet, brain, 1));
  assert.equal(names[0], 'drowsy');
});

test('深夜精力掉得更快', () => {
  const day = new Brain({ rng: seeded(1), energy: 80 });
  const night = new Brain({ rng: seeded(1), energy: 80 });
  simulate(new Pet(800, AREA.bottom), day, 60, () => ({ hour: 14 }));
  simulate(new Pet(800, AREA.bottom), night, 60, () => ({ hour: 2 }));
  assert.ok(night.needs.energy < day.needs.energy);
});

test('需求值始终在 0~100 之间', () => {
  const pet = new Pet(800, AREA.bottom);
  const brain = new Brain({ rng: seeded(3), energy: 1, boredom: 99 });
  simulate(pet, brain, 30 * 60, (t) => ({ userIdleSec: t > 600 ? t - 600 : 0 }));
  for (const [k, v] of Object.entries(brain.needs)) assert.ok(v >= 0 && v <= 100, `${k}=${v}`);
  assert.ok(SLEEPY > 0);
});
