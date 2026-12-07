const test = require('node:test');
const assert = require('node:assert/strict');
const { Pet } = require('../src/main/pet.js');
const { Brain, DOUBLE_CLICK, GRUMPY_TIME, FEED_COOLDOWN } = require('../src/main/brain.js');
const { AREA, seeded, simulate, behaviors } = require('./helpers');

/** 一只醒着、精神不错的猫 */
function awakeCat(seed = 1) {
  const pet = new Pet(800, AREA.bottom);
  const brain = new Brain({ rng: seeded(seed), energy: 85 });
  simulate(pet, brain, 1);
  return { pet, brain };
}

/** 一只已经睡着的猫 */
function sleepingCat(seed = 1) {
  const pet = new Pet(800, AREA.bottom);
  const brain = new Brain({ rng: seeded(seed), energy: 5 });
  simulate(pet, brain, 12);
  assert.ok(brain.sleeping, '准备阶段：猫应该已经睡着');
  return { pet, brain };
}

/** 每隔 gap 秒点一下，共 n 下；返回期间的事件 */
function clickTimes(pet, brain, n, gap) {
  const times = Array.from({ length: n }, (_, i) => i * gap);
  let next = 0;
  return simulate(pet, brain, n * gap + 0.05, undefined, (t) => {
    while (next < times.length && t >= times[next]) {
      brain.onClick();
      next++;
    }
  });
}

/** 在 seconds 秒里持续摸它（每 0.1 秒一次摸头动作） */
function stroke(pet, brain, seconds) {
  let last = -1;
  return simulate(pet, brain, seconds, undefined, (t) => {
    if (t - last >= 0.1) {
      brain.onStroke();
      last = t;
    }
  });
}

test('单击：等确认不是双击后开心，冒爱心', () => {
  const { pet, brain } = awakeCat();
  brain.onClick();
  const early = simulate(pet, brain, DOUBLE_CLICK - 0.1);
  assert.ok(!behaviors(early).includes('happy'), '双击判定期内不应该就开心');
  const log = simulate(pet, brain, 0.3);
  assert.deepEqual(behaviors(log), ['happy']);
  assert.ok(log.some((e) => e.type === 'fx' && e.fx === 'hearts'));
});

test('双击：跳起来，不会再触发单击的开心', () => {
  const { pet, brain } = awakeCat();
  const log = clickTimes(pet, brain, 2, 0.15).concat(simulate(pet, brain, 0.2)); // 先蹲一下才跳
  assert.equal(pet.mode, 'air');
  const after = simulate(pet, brain, 1.5);
  assert.ok(![...behaviors(log), ...behaviors(after)].includes('happy'));
});

test('2 秒内连点 5 下：生气，气呼呼走开，然后背对着你', () => {
  const { pet, brain } = awakeCat();
  let log = clickTimes(pet, brain, 5, 0.15);
  log = log.concat(simulate(pet, brain, 12));
  const names = behaviors(log);
  const i = names.indexOf('angry');
  assert.ok(i >= 0, `应该生气，实际 ${names}`);
  assert.deepEqual(names.slice(i, i + 3), ['angry', 'sulk', 'pout']);
  assert.ok(brain.grumpy);
  assert.ok(brain.needs.mood < 60);
});

test('生气期间点它只会扭头不理；气消了再点又会开心', () => {
  const { pet, brain } = awakeCat();
  clickTimes(pet, brain, 5, 0.15);
  simulate(pet, brain, 3);

  brain.onClick();
  let names = behaviors(simulate(pet, brain, 0.5));
  assert.deepEqual(names, ['refuse']);

  simulate(pet, brain, GRUMPY_TIME);
  assert.ok(!brain.grumpy);
  brain.onClick();
  names = behaviors(simulate(pet, brain, 0.5));
  assert.deepEqual(names, ['happy']);
});

test('睡着时点它：吓一跳，然后伸懒腰', () => {
  const { pet, brain } = sleepingCat();
  brain.onClick();
  const log = simulate(pet, brain, 2);
  assert.deepEqual(behaviors(log).slice(0, 2), ['surprised', 'stretch']);
  assert.ok(log.some((e) => e.type === 'fx' && e.fx === 'shock'));
});

test('摸头：眯眼享受，心情变好；停下后不久结束', () => {
  const { pet, brain } = awakeCat();
  const mood0 = brain.needs.mood;
  const log = stroke(pet, brain, 3);
  assert.ok(behaviors(log).includes('petted'));
  assert.equal(brain.current.name, 'petted');
  assert.equal(behaviors(log).filter((n) => n === 'petted').length, 1, '持续摸只算一次享受，不会反复重新开始');
  assert.ok(brain.needs.mood > mood0 + 10);

  simulate(pet, brain, 1.5);
  assert.notEqual(brain.current.name, 'petted');
});

test('生气时摸 2 秒就消气，变开心', () => {
  const { pet, brain } = awakeCat();
  clickTimes(pet, brain, 5, 0.15);
  simulate(pet, brain, 2);
  assert.ok(brain.grumpy);
  const log = stroke(pet, brain, 2.5);
  assert.ok(!brain.grumpy);
  assert.ok(log.some((e) => e.type === 'calm'));
  assert.ok(behaviors(log).includes('happy'));
});

test('睡着时摸它：不会醒，在梦里冒爱心', () => {
  const { pet, brain } = sleepingCat();
  const log = stroke(pet, brain, 3);
  assert.ok(brain.sleeping);
  assert.ok(log.filter((e) => e.type === 'fx' && e.fx === 'heart').length >= 3);
});

// 鼠标在猫右边约 300 处、离地 100 的地方左右快速晃
const wiggle = (cx = 1100) => (t) => ({ cursor: { x: cx + 150 * Math.sin(2 * Math.PI * 3 * t), y: AREA.bottom - 100 } });

test('在附近快速晃鼠标：猫追过去，追到跟前就蹲下扑上去', () => {
  const { pet, brain } = awakeCat();
  const log = simulate(pet, brain, 8, wiggle());
  const names = behaviors(log);
  assert.ok(names.includes('chase'), `应该开始追，实际 ${names}`);
  assert.ok(log.some((e) => e.type === 'pounce'), '应该扑出去过');
  assert.ok(Math.abs(pet.x - 1100) < 250, `应该追到鼠标附近，实际在 ${pet.x}`);
});

test('鼠标停下来后，追逐很快结束', () => {
  const { pet, brain } = awakeCat();
  simulate(pet, brain, 3, wiggle());
  assert.equal(brain.current.name, 'chase');
  simulate(pet, brain, 4, () => ({ cursor: { x: 1100, y: AREA.bottom - 100 } }));
  assert.notEqual(brain.current?.name, 'chase');
});

test('鼠标离得远、或者在屏幕上方晃，不会去追', () => {
  for (const env of [wiggle(200), (t) => ({ cursor: { x: 800 + 150 * Math.sin(2 * Math.PI * 3 * t), y: 200 } })]) {
    const { pet, brain } = awakeCat();
    const names = behaviors(simulate(pet, brain, 5, env));
    assert.ok(!names.includes('chase'), `不该追，实际 ${names}`);
  }
});

test('睡着时在旁边晃鼠标不会去追', () => {
  const { pet, brain } = sleepingCat();
  simulate(pet, brain, 4, wiggle(900));
  assert.ok(brain.sleeping);
});

test('喂小鱼干：吃，精力和心情上升；刚吃完再喂会扭头不吃', () => {
  const { pet, brain } = awakeCat();
  const { energy, mood } = brain.needs;
  brain.command('feed');
  let log = simulate(pet, brain, 0.2);
  assert.deepEqual(behaviors(log), ['eat']);
  assert.ok(log.some((e) => e.type === 'fx' && e.fx === 'fish'));
  assert.ok(brain.needs.energy > energy + 10 && brain.needs.mood > mood + 10);

  simulate(pet, brain, 5);
  brain.command('feed');
  assert.deepEqual(behaviors(simulate(pet, brain, 0.2)), ['refuse']);

  simulate(pet, brain, FEED_COOLDOWN);
  brain.command('feed');
  assert.deepEqual(behaviors(simulate(pet, brain, 0.2)), ['eat']);
});

test('逗猫棒：鼠标不动也会追 15 秒左右', () => {
  const { pet, brain } = awakeCat();
  const still = () => ({ cursor: { x: 1300, y: AREA.bottom - 60 } });
  brain.command('play');
  simulate(pet, brain, 14, still);
  assert.equal(brain.current.name, 'chase');
  simulate(pet, brain, 4, still);
  assert.notEqual(brain.current?.name, 'chase');
});

test('菜单：让它睡觉 / 叫醒它', () => {
  const { pet, brain } = awakeCat();
  brain.command('sleep');
  const names = behaviors(simulate(pet, brain, 10));
  assert.deepEqual(names.slice(0, 3), ['drowsy', 'yawn', 'sleep']);
  assert.ok(brain.sleeping);

  brain.command('wake');
  assert.deepEqual(behaviors(simulate(pet, brain, 0.2)), ['stretch']);
});

test('跳在半空时被连点到生气：落地后先发脾气，不会被后面的点击直接变成扭头不理', () => {
  const { pet, brain } = awakeCat();
  // 前两下是双击（跳起来），后面几下趁它在半空、刚落地时点
  const log = clickTimes(pet, brain, 7, 0.15).concat(simulate(pet, brain, 4));
  const names = behaviors(log);
  assert.ok(names.includes('hop'), `应该先跳，实际 ${names}`);
  assert.ok(names.includes('angry'), `应该生气，实际 ${names}`);
  assert.ok(names.indexOf('angry') < (names.indexOf('refuse') + 1 || Infinity), `生气应该在扭头不理之前，实际 ${names}`);
  assert.ok(brain.grumpy);
});
