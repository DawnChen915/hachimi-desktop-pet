// 第四面墙·屏幕互动：爬屏幕与贴屏滑落、拖拽贴边吸附、贴屏蹭蹭求撸、怒挠屏幕留爪痕、
// 屏边偷看捉迷藏、敲屏幕玻璃、屏幕痕迹鼠标擦拭，以及设置与记忆统计。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Pet, PEEK_INSET } = require('../src/main/pet.js');
const { Brain } = require('../src/main/brain.js');
const { ScreenMarkWorld, MAX_MARKS } = require('../src/main/marks.js');
const { Settings } = require('../src/main/settings.js');
const { Memory } = require('../src/main/memory.js');
const { AREA, seeded, simulate, behaviors } = require('./helpers');

function awakeCat(seed = 2) {
  const pet = new Pet(800, AREA.bottom);
  const brain = new Brain({ rng: seeded(seed), energy: 85 });
  simulate(pet, brain, 1);
  return { pet, brain };
}

test('身体物理：爬屏幕一步步交替留爪印，到顶悬停；贴屏滑落可稳稳落在窗口顶边或地面', () => {
  const pet = new Pet(800, AREA.bottom);
  assert.equal(pet.climb(420), true);
  assert.equal(pet.pose, 'climb');
  assert.equal(pet.climbing, true);

  const events = [];
  for (let t = 0; t < 16; t += 1 / 60) {
    pet.update(1 / 60, AREA);
    events.push(...pet.takeEvents());
  }
  const steps = events.filter((e) => e.type === 'climb-step');
  assert.ok(steps.length >= 6, `爬高 600px 应该迈出多步爪印，实际 ${steps.length}`);
  assert.notEqual(steps[0].side, steps[1].side, '左右爪应该交替攀爬');
  assert.ok(events.some((e) => e.type === 'climb-top'), '爬到目标高度应触发 climb-top');
  assert.equal(pet.y, 420);
  assert.equal(pet.climbing, false);

  // 从高处贴屏滑落，下方有程序窗口顶边时应稳稳落到窗口顶边上
  const plat = { id: 88n, left: 500, right: 1100, top: 720, width: 600 };
  assert.equal(pet.slide(), true);
  assert.equal(pet.pose, 'slide');
  const slideEvents = [];
  for (let t = 0; t < 5; t += 1 / 60) {
    pet.update(1 / 60, AREA, [plat]);
    slideEvents.push(...pet.takeEvents());
  }
  assert.ok(slideEvents.some((e) => e.type === 'slide-mark'), '滑落过程应留下玻璃摩擦微痕');
  assert.equal(pet.perchId, 88n, '滑落遇到程序窗口顶边应稳稳停靠上去');
  assert.equal(pet.y, 720);
});

test('拖拽贴边吸附：拎到屏幕外边缘半空轻放自动扣住攀爬；猛甩、中间或跨屏内侧不误触发', () => {
  // 1. 轻放到左外边缘半空 → 吸附成功
  const p1 = new Pet(AREA.left + 40, 600);
  p1.startDrag();
  p1.dragTo(AREA.left + 40, 600);
  const cling = p1.tryEdgeCling(AREA, 40, 20);
  assert.deepEqual(cling, { wall: 'left' });
  assert.equal(p1.mode, 'climb');
  assert.equal(p1.climbWall, 'left');

  // 2. 用力猛甩不吸附
  const p2 = new Pet(AREA.left + 40, 600);
  p2.startDrag();
  p2.dragTo(AREA.left + 40, 600);
  assert.equal(p2.tryEdgeCling(AREA, -600, 0), null);
  assert.equal(p2.mode, 'dragged');

  // 3. 多屏接壤的开放边（openRight: true）不吸附
  const p3 = new Pet(AREA.right - 40, 600);
  p3.startDrag();
  p3.dragTo(AREA.right - 40, 600);
  assert.equal(p3.tryEdgeCling({ ...AREA, openRight: true }, 0, 0), null);

  // 4. 屏边偷看会平滑缩到物理屏边内侧 PEEK_INSET 且脸朝屏幕内侧
  const p4 = new Pet(AREA.right - 80, AREA.bottom);
  assert.equal(p4.peek('right'), true);
  for (let t = 0; t < 1.2; t += 1 / 60) p4.update(1 / 60, AREA);
  assert.ok(Math.abs(p4.x - (AREA.right - PEEK_INSET)) < 2, `偷看位置应贴近右边沿，实际 x=${p4.x}`);
  assert.equal(p4.facing, -1);
});

test('屏幕痕迹世界：添加各类印子、鼠标来回快速擦拭可擦除并冒星光、哄消气加速淡化', () => {
  const world = new ScreenMarkWorld();
  world.addScratch(500, 500, { big: true });
  world.addPawprint(300, 400, { side: -1 });
  world.addFog(600, 700);
  world.addSlide(700, 650);
  world.addRipple(800, 800);
  assert.equal(world.count, 5);

  const bounds = { x: 0, y: 0, width: 1728, height: 1032 };
  const snap0 = world.snapshotForBounds(bounds);
  assert.ok(snap0 && snap0.marks.length === 5);

  // 过完刚生成的保护期（0.3s）后，鼠标在抓痕上来回快速擦拭
  world.update(0.35, { x: 500, y: 500 });
  const events = [];
  for (let i = 0; i < 40; i++) {
    const x = 500 + (i % 2 === 0 ? -36 : 36);
    world.update(0.03, { x, y: 500 });
    events.push(...world.takeEvents());
  }
  assert.ok(events.some((e) => e.type === 'wipe-sparkle'), '擦拭过程应冒清洁星光');
  assert.ok(events.some((e) => e.type === 'mark-wiped' && e.markType === 'scratch'), '来回擦拭应能彻底擦掉爪痕');

  // 哄消气加速抓痕淡出
  world.addScratch(900, 500, { big: true });
  world.speedUpFade('scratch', 1.5);
  for (let t = 0; t < 2.0; t += 0.1) world.update(0.1, { x: 10, y: 10 });
  assert.ok(!world.marks.some((m) => m.type === 'scratch'), 'speedUpFade 后抓痕应迅速消退');

  // 上限淘汰不溢出
  for (let i = 0; i < MAX_MARKS + 10; i++) world.addPawprint(100 + i * 5, 500);
  assert.ok(world.count <= MAX_MARKS);
});

test('大脑爬屏幕：向上攀爬留肉垫 → 到顶冒问号悬停 → 滑落或跳下；爬屏中点它会脚滑掉下', () => {
  const { pet, brain } = awakeCat(3);
  assert.equal(brain.command('climb'), true);
  const log = simulate(pet, brain, 12);
  assert.ok(behaviors(log).includes('screenClimb'));
  assert.ok(log.some((e) => e.type === 'fx' && e.fx === 'curious'), '爬到顶应冒好奇问号');
  assert.equal(pet.y, AREA.bottom, '爬完滑落或跳下后最终应回到地面');

  // 爬到一半点它 → 吓一跳脚滑松爪掉下来
  const { pet: p2, brain: b2 } = awakeCat(4);
  b2.command('climb');
  simulate(p2, b2, 2.0);
  assert.equal(p2.mode, 'climb');
  assert.ok(p2.y < AREA.bottom - 50);
  b2.onClick();
  const slipLog = simulate(p2, b2, 0.2);
  assert.equal(p2.mode, 'air', '爬屏中被点到应立刻松爪进入下落');
  assert.ok(slipLog.some((e) => e.type === 'sound' && e.name === 'yelp'));
});

test('大脑贴屏蹭蹭（求撸）：留下暖呼呼呼吸雾气，期间摸头/点击触发双倍开心奖励', () => {
  const { pet, brain } = awakeCat(5);
  assert.equal(brain.command('rub'), true);
  const log1 = simulate(pet, brain, 1.0);
  assert.ok(behaviors(log1).includes('screenRub'));
  assert.ok(log1.some((e) => e.type === 'screen-mark' && e.kind === 'fog'), '贴屏蹭蹭应在玻璃上留下暖雾');

  const moodBefore = brain.needs.mood;
  let last = -1;
  const log2 = simulate(pet, brain, 0.4, undefined, (t) => {
    if (t - last >= 0.1) {
      brain.onStroke();
      last = t;
    }
  });
  assert.ok(log2.some((e) => e.type === 'rub-rewarded'), '蹭屏求撸时摸它应触发 rub-rewarded 奖励');
  assert.ok(behaviors(log2).includes('petted'));
  assert.ok(brain.needs.mood >= moodBefore + 10);
});

test('大脑怒挠屏幕（生气）：手动触发划两道交叉大爪痕；生气后再戳第 2 下也会爆发怒挠屏幕', () => {
  // 1. 菜单触发怒挠屏幕
  const { pet, brain } = awakeCat(6);
  assert.equal(brain.command('scratch'), true);
  const log = simulate(pet, brain, 1.8);
  assert.ok(behaviors(log).includes('screenScratch'));
  const scratches = log.filter((e) => e.type === 'screen-mark' && e.kind === 'scratch');
  assert.equal(scratches.length, 2, '一次怒挠屏幕应划出两道交叉大爪痕');
  assert.equal(log.filter((e) => e.type === 'sound' && e.name === 'scratch').length, 2);

  // 2. 连点 5 下生气（保留 angry -> sulk -> pout 且顺手划 1 道小抓痕），生气期间第 1 次点是 refuse，第 2 次继续戳爆发 screenScratch
  const { pet: p2, brain: b2 } = awakeCat(7);
  let angryLog = [];
  for (let i = 0; i < 5; i++) {
    b2.onClick();
    angryLog = angryLog.concat(simulate(p2, b2, 0.15));
  }
  angryLog = angryLog.concat(simulate(p2, b2, 2.2));
  assert.ok(angryLog.some((e) => e.type === 'screen-mark' && e.kind === 'scratch' && !e.big), '连点生气发作也应顺手划一道小抓痕');

  b2.onClick();
  assert.deepEqual(behaviors(simulate(p2, b2, 0.3)), ['refuse'], '生气后第 1 次点仍先哼一声不理');
  b2.onClick();
  const furyLog = simulate(p2, b2, 1.8);
  assert.ok(behaviors(furyLog).includes('screenScratch'), '生气时继续戳第 2 下应爆发怒挠屏幕');
  assert.ok(furyLog.some((e) => e.type === 'screen-mark' && e.kind === 'scratch' && e.big));
});

test('大脑屏边偷看（捉迷藏）与敲屏幕玻璃（求关注）', () => {
  // 1. 屏边偷看：走到物理屏边探出半个脑袋并留扶边爪印，点它触发“被发现了！”欢快跳回桌面
  const pet = new Pet(AREA.right - 140, AREA.bottom);
  const brain = new Brain({ rng: seeded(8), energy: 85 });
  simulate(pet, brain, 1);

  assert.equal(brain.command('peek'), true);
  const peekLog = simulate(pet, brain, 2.0);
  assert.equal(pet.mode, 'peek');
  assert.ok(peekLog.some((e) => e.type === 'screen-mark' && e.kind === 'pawprint'), '屏边偷看应留下扶边小肉垫印');

  brain.onClick();
  const foundLog = simulate(pet, brain, 0.1);
  assert.ok(foundLog.some((e) => e.type === 'peek-found'), '点到偷看的猫应触发捉迷藏被发现事件');
  assert.equal(pet.mode, 'air', '被发现后应欢快跳回桌面');
  const landLog = simulate(pet, brain, 0.8);
  assert.ok(pet.x < AREA.right - 60, `跳回桌面后应回到屏幕内侧，实际 x=${pet.x}`);
  assert.ok(behaviors(landLog).includes('happy'), '落地后应开心庆祝');

  // 2. 敲屏幕玻璃：咚咚咚三下 + 三圈波纹 + 末尾留一枚小肉垫印
  const { pet: p2, brain: b2 } = awakeCat(9);
  assert.equal(b2.command('tap'), true);
  const tapLog = simulate(p2, b2, 2.2);
  assert.ok(behaviors(tapLog).includes('screenTap'));
  assert.equal(tapLog.filter((e) => e.type === 'sound' && e.name === 'tap').length, 3);
  assert.equal(tapLog.filter((e) => e.type === 'screen-mark' && e.kind === 'ripple').length, 3);
  assert.equal(tapLog.filter((e) => e.type === 'screen-mark' && e.kind === 'pawprint').length, 1);
});

test('大脑扁脸贴玻璃发呆（press）与隔屏踩奶（knead）：留雾气/双爪印与专属回应', () => {
  // 1. 扁脸贴玻璃发呆：呼出暖雾，期间戳它鼻子吓一跳后被逗乐
  const { pet, brain } = awakeCat(10);
  assert.equal(brain.command('press'), true);
  const log1 = simulate(pet, brain, 1.2);
  assert.ok(behaviors(log1).includes('screenPress'));
  assert.ok(log1.some((e) => e.type === 'screen-mark' && e.kind === 'fog'), '扁脸贴玻璃发呆应在屏幕哈出呼吸白雾');

  brain.onClick();
  const pokeLog = simulate(pet, brain, 2.0);
  assert.deepEqual(behaviors(pokeLog).slice(0, 2), ['surprised', 'happy']);

  // 2. 隔屏踩奶：留左右一对小肉垫印，期间摸头触发 knead-rewarded 双倍开心
  const { pet: p2, brain: b2 } = awakeCat(11);
  assert.equal(b2.command('knead'), true);
  const log2 = simulate(p2, b2, 2.2);
  assert.ok(behaviors(log2).includes('screenKnead'));
  assert.equal(log2.filter((e) => e.type === 'screen-mark' && e.kind === 'pawprint').length, 2, '隔屏踩奶应留下左右一对粉肉垫印');

  let last = -1;
  const rewardLog = simulate(p2, b2, 0.4, undefined, (t) => {
    if (t - last >= 0.1) {
      b2.onStroke();
      last = t;
    }
  });
  assert.ok(rewardLog.some((e) => e.type === 'knead-rewarded'), '隔屏踩奶时摸头应触发 knead-rewarded 奖励');
});

test('自主行为自然出现屏幕互动，且设置与记忆档案正确持久化', () => {
  const pet = new Pet(800, AREA.bottom);
  const brain = new Brain({ rng: seeded(12), energy: 90, boredom: 60 });
  const names = behaviors(simulate(pet, brain, 25 * 60));
  const screenOnes = ['screenClimb', 'screenRub', 'screenPeek', 'screenTap'];
  assert.ok(
    screenOnes.some((n) => names.includes(n)),
    `25 分钟自主生活里应自然出现屏幕互动，实际 ${[...new Set(names)]}`
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hachimi-screen-'));
  try {
    const sFile = path.join(dir, 'settings.json');
    const s = new Settings(sFile);
    assert.equal(s.get('screenMarks'), true);
    s.set('screenMarks', false);
    assert.equal(new Settings(sFile).get('screenMarks'), false);

    const mFile = path.join(dir, 'memory.json');
    const mem = new Memory(mFile);
    const aff0 = mem.data.affection;
    mem.record('rub-reward');
    mem.record('peek-found');
    mem.record('screen-play');
    mem.save();
    const mem2 = new Memory(mFile);
    assert.equal(mem2.data.stats.screenPlays, 3);
    assert.ok(mem2.data.affection > aff0 + 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
