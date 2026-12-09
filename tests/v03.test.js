// v0.3 桌面漫游与趣味陪伴：窗口顶边停靠与遮挡剔除、副屏全屏补漏、多屏漫游、实体道具（鱼/球/逗猫棒）、记忆存档与轻度性格。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Settings } = require('../src/main/settings.js');
const { Memory } = require('../src/main/memory.js');
const { roamArea, unionBounds } = require('../src/main/displays.js');
const { extractPlatforms, findJumpPlatform, WS_EX_TOOLWINDOW } = require('../src/main/windows.js');
const { fullscreenOnDisplay, WS_CAPTION, WS_MAXIMIZE } = require('../src/main/fullscreen.js');
const { PropWorld } = require('../src/main/props.js');
const { Pet, GRAVITY } = require('../src/main/pet.js');
const { Brain } = require('../src/main/brain.js');
const { AREA, seeded, simulate, behaviors } = require('./helpers');

test('设置：窗口顶边停靠和多屏漫游默认开启，支持关闭并持久化', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hachimi-v03-set-'));
  const file = path.join(dir, 'settings.json');
  try {
    const s = new Settings(file);
    assert.equal(s.get('perchOnWindows'), true);
    assert.equal(s.get('multiMonitor'), true);
    s.set('perchOnWindows', false);
    s.set('multiMonitor', false);
    const s2 = new Settings(file);
    assert.equal(s2.get('perchOnWindows'), false);
    assert.equal(s2.get('multiMonitor'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('窗口顶边检测：剔除上层遮挡、最大化贴顶、工具窗与过窄窗口，保留可见段', () => {
  const wins = [
    // 最前层：一个只遮住下层窗口左半边的小窗口
    { id: 1n, rect: { x: 200, y: 260, width: 320, height: 300 }, exStyle: 0, className: 'Dialog' },
    // 第二层：宽窗口（x: 150..1150, y: 320），左半段 200..520 被 1n 遮住，右边 520..1150 可见！
    { id: 2n, rect: { x: 150, y: 320, width: 1000, height: 500 }, exStyle: 0, className: 'Chrome_WidgetWin_1' },
    // 第三层：工具浮窗（不算平台，也不算大遮挡）
    { id: 3n, rect: { x: 1200, y: 400, width: 260, height: 200 }, exStyle: WS_EX_TOOLWINDOW, className: 'Tooltip' },
    // 第四层：最大化贴顶窗口（无头顶空间，不能落脚，但会遮挡后面所有窗口）
    { id: 4n, rect: { x: 0, y: 0, width: 1728, height: 1032 }, exStyle: 0, className: 'MaximizedApp' },
    // 第五层：藏在最大化窗口后面的窗口（必须被遮挡剔除！）
    { id: 5n, rect: { x: 400, y: 500, width: 600, height: 400 }, exStyle: 0, className: 'HiddenBehind' },
  ];
  const plats = extractPlatforms(wins, AREA, { minWidth: 180, headroom: 95 });
  assert.deepEqual(plats.map((p) => p.id), [1n, 2n]);
  const p2 = plats.find((p) => p.id === 2n);
  assert.equal(p2.left, 520, '被上层盖住的左半段应被裁掉');
  assert.equal(p2.right, 1150);
  assert.equal(p2.top, 320);
});

test('副屏全屏补漏：焦点在主屏时，副屏最靠前的全屏窗口也能被准确检出', () => {
  const d2 = { id: 2, bounds: { x: 1728, y: 0, width: 1920, height: 1080 } };
  const wins = [
    // 主屏前台普通聊天窗
    { id: 10n, rect: { x: 200, y: 120, width: 900, height: 700 }, style: WS_CAPTION, className: 'ChatApp' },
    // 副屏全屏播放器（无标题栏盖满副屏）
    { id: 20n, rect: { x: 1728, y: 0, width: 1920, height: 1080 }, style: WS_MAXIMIZE, className: 'VideoPlayer' },
  ];
  assert.equal(fullscreenOnDisplay(wins, d2)?.id, 20n);

  // 如果副屏上盖了一个大的非全屏普通窗口，就不算副屏全屏
  const covered = [
    { id: 15n, rect: { x: 1850, y: 100, width: 1100, height: 700 }, style: WS_CAPTION, className: 'Editor' },
    ...wins,
  ];
  assert.equal(fullscreenOnDisplay(covered, d2), null);
});

test('多显示器无缝漫游：相邻屏幕内侧开放跨屏，单屏模式仍在边缘掉头', () => {
  const displays = [
    { id: 1, bounds: { x: 0, y: 0, width: 1728, height: 1080 }, workArea: { x: 0, y: 0, width: 1728, height: 1032 }, scaleFactor: 2 },
    { id: 2, bounds: { x: 1728, y: 0, width: 1920, height: 1080 }, workArea: { x: 1728, y: 0, width: 1920, height: 1040 }, scaleFactor: 1 },
  ];
  const a1 = roamArea(displays, 1600, 1032, { allowCross: true });
  assert.equal(a1.openLeft, false);
  assert.equal(a1.openRight, true);
  assert.equal(unionBounds(displays).right, 1728 + 1920);

  // 开启多屏漫游：从主屏最右走出去，顺滑跨入副屏并落到更低的副屏任务栏
  const pet = new Pet(1690, 1032);
  pet.walk(1);
  for (let t = 0; t < 3; t += 1 / 60) {
    const area = roamArea(displays, pet.x, pet.y, { allowCross: true });
    pet.update(1 / 60, area);
  }
  assert.ok(pet.x > 1728, `应该跨过屏幕边界进入副屏，实际 x=${pet.x}`);
  assert.equal(pet.y, 1040, '进入更低的副屏后应自动落到副屏任务栏上');

  // 关闭多屏漫游：在主屏右边缘掉头
  const singlePet = new Pet(1650, 1032);
  singlePet.walk(1);
  for (let t = 0; t < 2; t += 1 / 60) {
    const area = roamArea(displays, singlePet.x, singlePet.y, { allowCross: false });
    singlePet.update(1 / 60, area);
  }
  assert.ok(singlePet.x <= 1728 - singlePet.edgeMargin);
  assert.equal(singlePet.facing, -1);
});

test('窗口落脚、随窗口平移、关窗自动掉落，以及大脑瞄准跳上窗口', () => {
  const plat = { id: 99n, left: 400, right: 1100, top: 760, width: 700 };

  // 1. 从高处扔下，精准落到窗口顶边上
  const pet = new Pet(700, 400);
  pet.teleport(700, 400);
  for (let t = 0; t < 1; t += 1 / 60) pet.update(1 / 60, AREA, [plat]);
  assert.equal(pet.perchId, 99n);
  assert.equal(pet.y, 760);

  // 2. 用户把窗口往右拖 120px，猫跟着平移 120px
  const movedPlat = { ...plat, left: 520, right: 1220 };
  const xBefore = pet.x;
  pet.update(1 / 60, AREA, [movedPlat]);
  assert.equal(pet.x, xBefore + 120);
  assert.equal(pet.y, 760);

  // 3. 窗口关掉（从 platforms 消失），猫自然下落回任务栏
  for (let t = 0; t < 1; t += 1 / 60) pet.update(1 / 60, AREA, []);
  assert.equal(pet.perchId, null);
  assert.equal(pet.y, AREA.bottom);

  // 4. 从任务栏精确起跳上窗口（findJumpPlatform 抛物线命中）
  const jumper = new Pet(650, AREA.bottom);
  const plan = findJumpPlatform([plat], jumper, { gravity: GRAVITY });
  assert.ok(plan, '应能算出跳上窗口的抛物线');
  jumper.jump(plan.vx, plan.vy);
  for (let t = 0; t < 1.2; t += 1 / 60) jumper.update(1 / 60, AREA, [plat]);
  assert.equal(jumper.perchId, 99n, '按计算的初速度起跳应稳稳落在窗口顶边上');
  assert.equal(jumper.y, 760);
});

test('实体道具：扔小鱼干跑去捡着吃、抛蓝毛线球追着拍飞、羽毛逗猫棒物理摆动', () => {
  // 1. 扔小鱼干
  const pet = new Pet(600, AREA.bottom);
  const brain = new Brain({ rng: seeded(3), energy: 85 });
  const props = new PropWorld();
  simulate(pet, brain, 0.5);

  assert.equal(brain.command('throw-fish'), true);
  props.spawnFish(950, AREA.bottom - 200, 40, -100);
  const log = [];
  for (let t = 0; t < 5; t += 1 / 30) {
    props.update(1 / 30, AREA);
    brain.update(1 / 30, pet, { area: AREA, userIdleSec: 0, hour: 14, locked: false, cursor: { x: 100, y: 100 }, prop: props.prop });
    pet.update(1 / 30, AREA);
    for (const e of brain.takeEvents()) {
      log.push(e);
      if (e.type === 'eat-fish') props.consumeFish();
    }
  }
  assert.ok(log.some((e) => e.type === 'eat-fish'), '猫应该跑过去捡到小鱼干');
  assert.ok(behaviors(log).includes('eat'), '捡到小鱼干后应立刻开吃');
  assert.equal(props.active, false, '吃完后小鱼干应清场');

  // 2. 蓝毛线球：追到后拍飞，球飞走并反弹，最后玩完收工
  const pet2 = new Pet(600, AREA.bottom);
  const brain2 = new Brain({ rng: seeded(4), energy: 85 });
  const props2 = new PropWorld();
  simulate(pet2, brain2, 0.5);

  assert.equal(brain2.command('yarn'), true);
  props2.spawnYarn(760, AREA.bottom - 120, 120, -150, 6);
  const log2 = [];
  for (let t = 0; t < 7; t += 1 / 30) {
    props2.update(1 / 30, AREA);
    brain2.update(1 / 30, pet2, { area: AREA, userIdleSec: 0, hour: 14, locked: false, cursor: { x: 100, y: 100 }, prop: props2.prop });
    pet2.update(1 / 30, AREA);
    for (const e of brain2.takeEvents()) {
      log2.push(e);
      if (e.type === 'bat-yarn') props2.batYarn(e.dir);
    }
  }
  assert.ok(log2.some((e) => e.type === 'bat-yarn'), '猫应该追上毛线球并一爪拍飞');
  assert.ok(behaviors(log2).includes('happy'), '玩完毛线球后应开心庆祝');
  assert.equal(props2.active, false, '毛线球到时间应自动消失');

  // 3. 羽毛逗猫棒：随鼠标水平移动产生摆角，鼠标停下后摆角回正
  const wandWorld = new PropWorld();
  wandWorld.spawnWand({ x: 300, y: 500 }, 5);
  for (let i = 1; i <= 10; i++) wandWorld.update(1 / 60, AREA, { x: 300 + i * 25, y: 500 });
  const tilted = Math.abs(wandWorld.snapshot().angle);
  assert.ok(tilted > 0.05, `挥动逗猫棒应有摆角，实际 ${tilted}`);
  for (let i = 0; i < 60; i++) wandWorld.update(1 / 60, AREA, { x: 550, y: 500 });
  assert.ok(Math.abs(wandWorld.snapshot().angle) < tilted, '停下来后羽毛摆角应收敛回正');
});

test('记忆存档：持久化好感度与统计、离线精力恢复、重逢问候与轻度性格浮现', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hachimi-mem-'));
  const file = path.join(dir, 'memory.json');
  try {
    let clock = new Date('2026-12-01T10:00:00+08:00');
    const mem1 = new Memory(file, { now: () => clock });
    const s1 = mem1.beginSession();
    assert.equal(s1.greeting, 'daily', '首次上线触发每日问候');

    for (let i = 0; i < 10; i++) mem1.record('pet');
    for (let i = 0; i < 4; i++) mem1.record('feed');
    mem1.syncNeeds({ energy: 30, boredom: 60, mood: 85 });
    mem1.save();

    assert.equal(mem1.personality.id, 'clingy', '常摸常喂应呈现粘人性格');
    assert.ok(mem1.data.affection > 30);

    // 同一天 1 小时后再打开：不重复每日问候，但精力按离线时间有所恢复
    clock = new Date('2026-12-01T11:00:00+08:00');
    const mem2 = new Memory(file, { now: () => clock });
    const s2 = mem2.beginSession();
    assert.equal(s2.greeting, null);
    assert.ok(s2.needs.energy > 50);

    // 24 小时后再次上线：触发久别重逢问候（miss），相伴天数变成第 2 天
    clock = new Date('2026-12-02T11:30:00+08:00');
    const mem3 = new Memory(file, { now: () => clock });
    const s3 = mem3.beginSession();
    assert.equal(s3.greeting, 'miss');
    assert.equal(mem3.daysTogether, 2);

    // 久别重逢调用 brain.greet('miss') 会主动蹭蹭撒娇
    const pet = new Pet(800, AREA.bottom);
    const brain = new Brain({ rng: seeded(1), energy: 80 });
    simulate(pet, brain, 0.5);
    brain.greet('miss');
    assert.deepEqual(behaviors(simulate(pet, brain, 0.2)), ['nuzzle']);

    // 损坏文件平稳回退默认，不崩
    fs.writeFileSync(file, '{corrupt');
    const broken = new Memory(file, { now: () => clock });
    assert.equal(broken.data.affection, 20);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
