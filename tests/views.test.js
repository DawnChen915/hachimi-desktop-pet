// 第四批动画：背影、过渡动作（转身坐下、趴下和倒着播的站起来、醒来）、摔晕。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Pet } = require('../src/main/pet.js');
const { Brain, BEHAVIORS } = require('../src/main/brain.js');
const { AREA, seeded, simulate, behaviors } = require('./helpers');

// 有过渡动画时大脑拿到的时长（和导入的动画差不多）
const WITH_CLIPS = { sitdown: 1.25, liedown: 2.2 };

function cat({ durations = WITH_CLIPS, energy = 85, seed = 1 } = {}) {
  const pet = new Pet(800, AREA.bottom);
  const brain = new Brain({ rng: seeded(seed), energy, durations });
  simulate(pet, brain, 1);
  return { pet, brain };
}

/** 一直模拟到大脑开始做 name（最多 seconds 秒），返回期间的事件 */
function until(pet, brain, name, seconds = 30) {
  const log = [];
  for (let t = 0; t < seconds && brain.current?.name !== name; t += 0.1) log.push(...simulate(pet, brain, 0.1));
  return log;
}

test('坐着要去走路：先站起来转身，转向的就是要走的方向', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const { pet, brain } = cat({ seed });
    brain.react('sit');
    simulate(pet, brain, 2);
    brain.react('walk');
    const log = simulate(pet, brain, 0.2);
    assert.deepEqual(behaviors(log), ['standup']);
    assert.equal(pet.pose, 'standup');
    const facing = pet.facing;
    const walked = simulate(pet, brain, 1.3);
    assert.deepEqual(behaviors(walked), ['walk']);
    assert.equal(pet.mode, 'walk');
    assert.equal(pet.walkDir, facing, `第 ${seed} 次：站起来朝 ${facing}，却往 ${pet.walkDir} 走`);
  }
});

test('走完路要坐下：先转过身来坐下，再坐着', () => {
  const { pet, brain } = cat();
  brain.react('walk');
  simulate(pet, brain, 3);
  assert.equal(pet.mode, 'walk');
  brain.react('sit');
  const log = simulate(pet, brain, 2);
  assert.deepEqual(behaviors(log), ['sitdown', 'sit']);
  assert.equal(pet.pose, 'sit');
});

test('自己溜达一阵子：走路和正面坐着之间都有过渡', () => {
  const { pet, brain } = cat({ seed: 7 });
  const names = behaviors(simulate(pet, brain, 600));
  const FRONT = ['sit', 'drowsy', 'yawn'];
  for (let i = 1; i < names.length; i++) {
    if (names[i - 1] === 'walk') assert.ok(!FRONT.includes(names[i]), `走路后直接 ${names[i]}：${names.slice(i - 3, i + 2)}`);
    if (FRONT.includes(names[i - 1])) assert.notEqual(names[i], 'walk', `${names[i - 1]} 后直接走路：${names.slice(i - 3, i + 2)}`);
  }
  assert.ok(names.includes('sitdown') && names.includes('standup'), `十分钟里应该见过转身坐下和站起来：${[...new Set(names)]}`);
});

test('去睡觉：打完哈欠先趴下再睡；叫醒时先坐起来、站起来，再伸懒腰', () => {
  const { pet, brain } = cat();
  brain.react('sit');
  until(pet, brain, 'sit'); // 正在走路的话会先转身坐下，这里从坐着开始看
  brain.command('sleep');
  const names = behaviors(simulate(pet, brain, 12));
  assert.deepEqual(names.slice(0, 4), ['drowsy', 'yawn', 'liedown', 'sleep']);
  assert.ok(brain.sleeping);
  brain.command('wake');
  assert.deepEqual(behaviors(simulate(pet, brain, 4)).slice(0, 3), ['getup', 'standup', 'stretch']);
});

test('趴下的路上主人走开了：接着睡，不会爬起来重新犯困', () => {
  const { pet, brain } = cat();
  brain.command('sleep');
  until(pet, brain, 'liedown');
  const names = behaviors(simulate(pet, brain, 4, () => ({ userIdleSec: 999 })));
  assert.deepEqual(names, ['sleep']);
});

test('对人的反应不等过渡：走路时点它马上开心；睡着时点醒马上吓一跳', () => {
  let { pet, brain } = cat();
  brain.react('walk');
  simulate(pet, brain, 2);
  brain.onClick();
  assert.deepEqual(behaviors(simulate(pet, brain, 0.5)), ['happy']);

  ({ pet, brain } = cat());
  brain.command('sleep');
  until(pet, brain, 'sleep');
  brain.onClick();
  assert.equal(behaviors(simulate(pet, brain, 0.2))[0], 'surprised');
});

test('没有过渡动画时照旧直接换姿势', () => {
  const { pet, brain } = cat({ durations: {} });
  brain.command('sleep');
  const names = behaviors(simulate(pet, brain, 12));
  assert.deepEqual(names.slice(0, 3), ['drowsy', 'yawn', 'sleep']);
  const all = behaviors(simulate(pet, brain, 300));
  assert.ok(!all.some((n) => ['sitdown', 'standup', 'liedown', 'getup'].includes(n)));
});

test('生气后背对着你；生气时点它背过身去哼一声', () => {
  const { pet, brain } = cat();
  for (let i = 0; i < 5; i++) {
    brain.onClick();
    simulate(pet, brain, 0.15);
  }
  until(pet, brain, 'pout', 15);
  assert.equal(pet.pose, 'pout');
  brain.onClick();
  const log = simulate(pet, brain, 0.3);
  assert.deepEqual(behaviors(log), ['refuse']);
  assert.equal(pet.pose, 'refuse');
  assert.ok(log.some((e) => e.type === 'fx' && e.fx === 'huff'));
});

test('被用力甩到地上会摔晕（冒星星）；轻轻放下不会', () => {
  let { pet, brain } = cat();
  pet.startDrag();
  pet.dragTo(800, 200);
  simulate(pet, brain, 0.2);
  pet.endDrag(0, 2000);
  let log = simulate(pet, brain, 1.5);
  assert.deepEqual(behaviors(log).slice(0, 1), ['dizzy']);
  assert.equal(pet.pose, 'dizzy');
  assert.ok(log.some((e) => e.type === 'fx' && e.fx === 'dizzy'));

  ({ pet, brain } = cat());
  pet.startDrag();
  pet.dragTo(800, AREA.bottom - 40);
  simulate(pet, brain, 0.2);
  pet.endDrag(0, 0);
  log = simulate(pet, brain, 2);
  assert.ok(!behaviors(log).includes('dizzy'));
});

test('大脑会用到的每个姿势，页面里都知道怎么画；借用的动画都存在', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/renderer/renderer.js'), 'utf8');
  const block = /const POSES = \{([\s\S]*?)\n\};/.exec(src)[1];
  const known = new Set([...block.matchAll(/^\s+(\w+): \{/gm)].map((m) => m[1]));
  const poses = new Set(['walk', 'run', 'held', 'air', 'sit', 'crouch']); // 身体自己给的姿势（pet.js）
  for (const def of Object.values(BEHAVIORS)) if (def.pose) poses.add(def.pose);
  for (const p of poses) assert.ok(known.has(p), `页面的 POSES 里没有 ${p}`);

  const meta = JSON.parse(fs.readFileSync(path.join(__dirname, '../assets/clips/clips.json'), 'utf8'));
  for (const [, name] of block.matchAll(/clip: '(\w+)'/g)) assert.ok(meta[name], `借用的动画 ${name} 没导入`);
  for (const def of Object.values(BEHAVIORS)) if (def.clip) assert.ok(meta[def.clip], `大脑借用的动画 ${def.clip} 没导入`);
});
