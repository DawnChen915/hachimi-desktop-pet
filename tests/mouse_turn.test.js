// 立体转身与增强鼠标交互：turn.js 永不压扁成纸片、物理转身停顿、好奇→伸爪轻拍、高速突袭惊吓、扑中庆祝、长按揉脸、滚轮、久摸蹭蹭、久拎抗议/晃晕。
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');
const { Pet, EDGE_MARGIN } = require('../src/main/pet.js');
const { Brain, DRAG_PROTEST_TIME, NUZZLE_AFTER } = require('../src/main/brain.js');
const { AREA, seeded, simulate, behaviors } = require('./helpers');

const ROOT = path.join(__dirname, '..');

function awakeCat(seed = 2) {
  const pet = new Pet(800, AREA.bottom);
  const brain = new Brain({ rng: seeded(seed), energy: 85 });
  simulate(pet, brain, 1);
  return { pet, brain };
}

test('立体转身（turn.js）：所有转身模式都绝不经过 flip=0（永不像纸片翻面）', async () => {
  const { startTurn, sampleTurn, SITDOWN_TURN_PEAK } = await import(
    pathToFileURL(path.join(ROOT, 'src', 'renderer', 'turn.js')).href
  );

  // 1. sitdown 3D 过门模式：0→13（旧方向）→13→0（新方向）
  const sitTurn = startTurn({ poseName: 'walk', fromFacing: -1, toFacing: 1, hasTurnClip: false, hasSitdown: true });
  assert.equal(sitTurn.mode, 'sitdown');
  const frames = [];
  for (let i = 0; i <= 20; i++) {
    sitTurn.t = (sitTurn.duration * i) / 20;
    const s = sampleTurn(sitTurn, { frames: 19 });
    assert.equal(Math.abs(s.flip), 1, '过门转身 flip 必须始终为 ±1');
    assert.ok(s.sx >= 0.84, '不能把身体压成纸片');
    frames.push({ i, frame: s.frame, flip: s.flip });
  }
  assert.equal(frames[0].frame, 0);
  assert.equal(frames[0].flip, 1); // 原来朝左（facesLeft -> flip=+1）
  assert.equal(frames[10].frame, SITDOWN_TURN_PEAK); // 中间经过对称正脸帧
  assert.equal(frames[20].frame, 0);
  assert.equal(frames[20].flip, -1); // 最终朝右（flip=-1）

  // 2. 专属 turn 片段模式：左→右正播，右→左倒播
  const clipTurnLR = startTurn({ poseName: 'walk', fromFacing: -1, toFacing: 1, hasTurnClip: true, turnDuration: 0.6 });
  assert.equal(clipTurnLR.mode, 'clip');
  clipTurnLR.t = 0;
  assert.equal(sampleTurn(clipTurnLR, { frames: 10 }).frame, 0);
  clipTurnLR.t = clipTurnLR.duration;
  assert.equal(sampleTurn(clipTurnLR, { frames: 10 }).frame, 9);

  const clipTurnRL = startTurn({ poseName: 'walk', fromFacing: 1, toFacing: -1, hasTurnClip: true, turnDuration: 0.6 });
  clipTurnRL.t = 0;
  assert.equal(sampleTurn(clipTurnRL, { frames: 10 }).frame, 9);
  clipTurnRL.t = clipTurnRL.duration;
  assert.equal(sampleTurn(clipTurnRL, { frames: 10 }).frame, 0);

  // 3. 空中反弹弹性急转：flip 永远 ±1，横向缩放 >= 0.84
  const airTurn = startTurn({ poseName: 'air', fromFacing: -1, toFacing: 1, hasTurnClip: true, hasSitdown: true });
  assert.equal(airTurn.mode, 'snap');
  for (let i = 0; i <= 10; i++) {
    airTurn.t = (airTurn.duration * i) / 10;
    const s = sampleTurn(airTurn, null);
    assert.equal(Math.abs(s.flip), 1);
    assert.ok(s.sx >= 0.84);
  }
});

test('物理转身停顿：慢走撞墙掉头时短暂原地转身不滑步，随后往新方向走开', () => {
  const pet = new Pet(AREA.right - EDGE_MARGIN - 2, AREA.bottom);
  pet.walk(1);
  pet.update(0.1, AREA);
  assert.equal(pet.facing, -1);
  assert.equal(pet.turning, true);
  const turnedX = pet.x;
  pet.update(0.1, AREA);
  assert.equal(pet.x, turnedX, '原地转身期间不应横移滑步');
  pet.update(0.3, AREA);
  assert.equal(pet.turning, false);
  pet.update(0.2, AREA);
  assert.ok(pet.x < turnedX, '转完身后应往新方向迈步走开');
});

test('鼠标轻缓靠近触发好奇歪头，继续凑近轻晃触发伸爪轻拍', () => {
  const { pet, brain } = awakeCat();
  brain.react('sit');
  simulate(pet, brain, 0.5);

  // 在猫右侧 150px 处轻缓移动 1 秒 → 好奇歪头 + 冒 ?
  const log1 = simulate(pet, brain, 1.0, (t) => ({
    cursor: { x: pet.x + 150 + 18 * Math.sin(t * 4), y: AREA.bottom - 100 },
  }));
  assert.ok(behaviors(log1).includes('curious'), `应该进入好奇，实际 ${behaviors(log1)}`);
  assert.ok(log1.some((e) => e.type === 'fx' && e.fx === 'curious'));
  assert.equal(pet.facing, 1);

  // 凑近到 85px 处轻晃一下 → 伸爪轻拍 + 爪拍特效 + trill
  const log2 = simulate(pet, brain, 0.8, (t) => ({
    cursor: { x: pet.x + 85 + 24 * Math.sin(t * 10), y: AREA.bottom - 90 },
  }));
  assert.ok(behaviors(log2).includes('paw'), `好奇时凑近轻逗应该伸爪拍，实际 ${behaviors(log2)}`);
  assert.ok(log2.some((e) => e.type === 'fx' && e.fx === 'paw'));
  assert.ok(log2.some((e) => e.type === 'sound' && e.name === 'trill'));
});

test('鼠标从远处高速直冲猫脸：吓一跳并往反方向小跳半步', () => {
  const { pet, brain } = awakeCat();
  brain.react('sit');
  simulate(pet, brain, 0.5);
  const startX = pet.x;

  // 前 0.2s 在右侧 320px，0.2~0.35s 猛冲到猫脸前 30px
  const log = simulate(pet, brain, 0.6, (t) => {
    if (t < 0.2) return { cursor: { x: startX + 320, y: AREA.bottom - 75 } };
    const p = Math.min(1, (t - 0.2) / 0.15);
    return { cursor: { x: startX + 320 * (1 - p) + 30 * p, y: AREA.bottom - 75 } };
  });
  assert.ok(behaviors(log).includes('surprised'), `高速突袭应触发吓一跳，实际 ${behaviors(log)}`);
  assert.ok(pet.x < startX - 5, `应该往远离鼠标的左边小跳退半步，原 ${startX} 现 ${pet.x}`);
});

test('追鼠标扑出去在空中碰到鼠标：触发扑中事件与爪拍特效，追逐结束后开心庆祝', () => {
  const { pet, brain } = awakeCat();
  // 前 4 秒在右侧快速晃鼠标触发追逐与扑击，猫跳起时让鼠标落在扑击路径上；随后鼠标停住结束追逐
  const log = simulate(pet, brain, 8, (t) => {
    if (t > 4) return { cursor: { x: 960, y: AREA.bottom - 90 } };
    if (pet.mode === 'air') return { cursor: { x: pet.x, y: pet.y - 70 } };
    return { cursor: { x: 960 + 130 * Math.sin(2 * Math.PI * 3 * t), y: AREA.bottom - 90 } };
  });
  assert.ok(log.some((e) => e.type === 'pounce'), '应该扑出去过');
  assert.ok(log.some((e) => e.type === 'catch'), '空中碰到鼠标应触发 catch');
  assert.ok(log.some((e) => e.type === 'fx' && e.fx === 'paw'));
  assert.ok(behaviors(log).includes('happy'), '扑中后追逐结束应开心庆祝');
});

test('长按揉脸（squish）：按住持续保持揉捏并冒爱心，松手弹回开心', () => {
  const { pet, brain } = awakeCat();
  brain.onSquishStart();
  const holdLog = simulate(pet, brain, 1.5);
  assert.equal(brain.current?.name, 'squish');
  assert.ok(holdLog.some((e) => e.type === 'fx' && e.fx === 'heart'));

  brain.onSquishEnd();
  const relLog = simulate(pet, brain, 0.3);
  assert.deepEqual(behaviors(relLog), ['happy']);
});

test('滚轮互动：轻滚顺毛变享受，快滚多次触发伸爪轻拍', () => {
  const { pet, brain } = awakeCat();
  brain.onWheel();
  const log1 = simulate(pet, brain, 0.2);
  assert.ok(behaviors(log1).includes('petted'));

  // 短时间猛滚 6 格 → 痒得伸爪拍
  let log2 = [];
  for (let i = 0; i < 6; i++) {
    brain.onWheel();
    log2 = log2.concat(simulate(pet, brain, 0.05));
  }
  assert.ok(behaviors(log2).includes('paw'), `快滚滚轮应触发伸爪轻拍，实际 ${behaviors(log2)}`);
});

test('久摸撒娇：连续摸头超过阈值后停手，接蹭蹭撒娇（nuzzle）', () => {
  const { pet, brain } = awakeCat();
  let last = -1;
  simulate(pet, brain, NUZZLE_AFTER + 0.8, undefined, (t) => {
    if (t - last >= 0.1) {
      brain.onStroke();
      last = t;
    }
  });
  assert.equal(brain.current?.name, 'petted');
  const after = simulate(pet, brain, 2.0);
  assert.ok(behaviors(after).includes('nuzzle'), `久摸停手后应撒娇蹭蹭，实际 ${behaviors(after)}`);
});

test('久拎挣扎抗议，拎着狂晃后轻放落地也会头晕', () => {
  const { pet, brain } = awakeCat();
  pet.startDrag();
  const log = simulate(pet, brain, DRAG_PROTEST_TIME + 0.5, undefined, (t) => {
    // 前 2 秒左右剧烈猛晃，累计路程超过阈值
    pet.dragTo(800 + 280 * Math.sin(t * 14), 500);
  });
  assert.equal(brain.struggling, true);
  assert.ok(log.some((e) => e.type === 'drag-protest'));
  assert.ok(log.some((e) => e.type === 'fx' && e.fx === 'sweat'));
  assert.ok(log.some((e) => e.type === 'sound' && e.name === 'yelp'));

  // 轻轻放到离地仅 30px 处松手（落地速度远低于摔晕阈值），因为被晃太狠落地照样晕
  pet.dragTo(800, AREA.bottom - 30);
  pet.endDrag(0, 0);
  const landLog = simulate(pet, brain, 1.0);
  assert.ok(behaviors(landLog).includes('dizzy'), `剧烈狂晃后落地应头晕，实际 ${behaviors(landLog)}`);
});

test('日常自主行为里会自然出现舔毛洗脸（groom）', () => {
  const pet = new Pet(800, AREA.bottom);
  const brain = new Brain({ rng: seeded(5), energy: 85 });
  const names = behaviors(simulate(pet, brain, 20 * 60));
  assert.ok(names.includes('groom'), `20 分钟自主活动里应出现舔毛洗脸，实际 ${[...new Set(names)]}`);
});
