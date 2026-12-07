const test = require('node:test');
const assert = require('node:assert/strict');
const { Pet, EDGE_MARGIN, HARD_LANDING } = require('../src/main/pet.js');

const AREA = { left: 0, right: 1728, top: 0, bottom: 1032 };
const DT = 1 / 60;

function run(pet, seconds, area = AREA) {
  const events = [];
  for (let t = 0; t < seconds; t += DT) {
    pet.update(DT, area);
    events.push(...pet.takeEvents());
  }
  return events;
}

test('从半空松手会掉到地面，重重落地后缓一下再恢复', () => {
  const pet = new Pet(800, 300);
  pet.startDrag();
  pet.endDrag(0, 0);
  assert.equal(pet.mode, 'air');

  const events = run(pet, 0.8);
  const land = events.find((e) => e.type === 'land');
  assert.ok(land, '应该有落地事件');
  assert.ok(land.speed > HARD_LANDING, `从 700 高处落下应该算重落地，实际速度 ${land.speed}`);
  assert.equal(pet.y, AREA.bottom);

  run(pet, 0.5);
  assert.equal(pet.mode, 'idle');
});

test('走到屏幕边缘会掉头，不会走出去', () => {
  const pet = new Pet(AREA.right - EDGE_MARGIN - 20, AREA.bottom);
  pet.walk(1);
  const events = run(pet, 2);
  assert.ok(events.some((e) => e.type === 'turn'));
  assert.equal(pet.facing, -1);
  assert.ok(pet.x <= AREA.right - EDGE_MARGIN);
});

test('横着扔出去会撞墙反弹，最后停在工作区里', () => {
  const pet = new Pet(1500, 600);
  pet.startDrag();
  pet.endDrag(2000, -300);
  run(pet, 3);
  assert.equal(pet.mode, 'idle');
  assert.equal(pet.y, AREA.bottom);
  assert.ok(pet.x >= EDGE_MARGIN && pet.x <= AREA.right - EDGE_MARGIN);
});

test('扔出去的速度有上限', () => {
  const pet = new Pet(800, 500);
  pet.startDrag();
  pet.endDrag(99999, 0);
  assert.ok(Math.hypot(pet.vx, pet.vy) <= 2400 + 1e-6);
});

test('拖拽、空中、落地缓冲期间不听大脑指挥', () => {
  const pet = new Pet(800, 300);
  pet.startDrag();
  assert.equal(pet.walk(1), false);
  pet.endDrag(0, 0);
  assert.equal(pet.idle(), false);
  assert.equal(pet.mode, 'air');
});

test('任务栏变矮（地面下降）时猫会掉下去，变高时被抬上来', () => {
  const pet = new Pet(800, AREA.bottom);
  run(pet, 0.1, { ...AREA, bottom: 1080 });
  assert.notEqual(pet.mode, 'idle', '地面下降后应该先下落');
  run(pet, 1, { ...AREA, bottom: 1080 });
  assert.equal(pet.y, 1080);

  run(pet, 0.1, { ...AREA, bottom: 1000 });
  assert.equal(pet.y, 1000);
});

test('在地面上松手（没甩）直接站住', () => {
  const pet = new Pet(800, AREA.bottom);
  pet.startDrag();
  pet.endDrag(0, 0);
  run(pet, 0.1);
  assert.equal(pet.mode, 'idle');
});
