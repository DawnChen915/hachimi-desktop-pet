// 逐帧动画相关：大脑按动画长度安排一次性动作；导入的片段元数据完整
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Pet } = require('../src/main/pet.js');
const { Brain } = require('../src/main/brain.js');
const { AREA, seeded, simulate } = require('./helpers');

const CLIP_DIR = path.join(__dirname, '..', 'assets', 'clips');

function durationOf(events, name) {
  return events.find((e) => e.type === 'behavior' && e.name === name)?.duration;
}

test('有动画时，一次性动作的时长按动画来；没给的和不认识的名字不影响', () => {
  const pet = new Pet(800, AREA.bottom);
  const brain = new Brain({ rng: seeded(3), energy: 85, durations: { happy: 2.2, angry: [1.5, 1.5], bogus: 9 } });
  simulate(pet, brain, 1);

  brain.react('happy');
  assert.equal(durationOf(simulate(pet, brain, 0.1), 'happy'), 2.2);
  simulate(pet, brain, 3);
  brain.react('angry');
  assert.equal(durationOf(simulate(pet, brain, 0.1), 'angry'), 1.5);
  simulate(pet, brain, 8);
  brain.react('surprised');
  assert.equal(durationOf(simulate(pet, brain, 0.1), 'surprised'), 1.1); // 没有动画，用默认
  assert.equal(brain.durations.bogus, undefined);
});

test('同一个动作连做两次，动作序号会变（页面据此从头再播）', () => {
  const pet = new Pet(800, AREA.bottom);
  const brain = new Brain({ rng: seeded(4), energy: 85 });
  simulate(pet, brain, 1);
  brain.react('happy');
  simulate(pet, brain, 0.5);
  const first = pet.actSeq;
  assert.equal(pet.pose, 'happy');
  brain.react('happy');
  simulate(pet, brain, 0.1);
  assert.equal(pet.pose, 'happy');
  assert.ok(pet.actSeq > first);
});

test('assets/clips/clips.json 里的每个片段都完整可用', () => {
  const meta = JSON.parse(fs.readFileSync(path.join(CLIP_DIR, 'clips.json'), 'utf8'));
  for (const [name, c] of Object.entries(meta)) {
    assert.ok(fs.existsSync(path.join(CLIP_DIR, c.file)), `${name}: 缺少 ${c.file}`);
    for (const k of ['frames', 'cols', 'cellW', 'cellH', 'fps', 'duration', 'anchorX', 'anchorY', 'unit']) {
      assert.ok(Number.isFinite(c[k]) && c[k] > 0, `${name}: ${k} 不对`);
    }
    assert.equal(typeof c.loop, 'boolean', `${name}: loop 不对`);
    assert.ok(Math.abs(c.frames / c.fps - c.duration) < 0.01, `${name}: 帧数、帧率和时长对不上`);
    assert.ok(c.anchorX <= c.cellW && c.anchorY <= c.cellH + 1, `${name}: 脚底锚点在格子外`);
    if (c.boxes) {
      assert.equal(c.boxes.length, c.frames, `${name}: 每帧外框的个数不对`);
      for (const [x0, y0, x1, y1] of c.boxes) {
        assert.ok(x0 >= 0 && y0 >= 0 && x1 <= c.cellW + 1 && y1 <= c.cellH + 1 && x0 < x1 && y0 < y1, `${name}: 外框越界`);
      }
    }
    if (c.groundSpeed !== undefined) assert.ok(c.groundSpeed > 0 && c.groundSpeed < 5, `${name}: 踩地速度不对`);
  }
});
