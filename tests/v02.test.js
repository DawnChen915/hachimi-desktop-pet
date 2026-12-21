// v0.2 稳健常驻版：体型缩放/透明度/鼠标穿透设置、布局与物理缩放、崩溃自愈、轮转日志、纹理 LRU 缓存。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { Settings } = require('../src/main/settings.js');
const { BASE_CAT_HEIGHT, catHeightFor, windowSize, boundsFor, boundsKey } = require('../src/main/layout.js');
const { Pet, EDGE_MARGIN } = require('../src/main/pet.js');
const { Logger } = require('../src/main/logger.js');
const { CrashGuard } = require('../src/main/recovery.js');

const ROOT = path.join(__dirname, '..');
const CLIPS = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'clips', 'clips.json'), 'utf8'));

test('设置：体型缩放、透明度、鼠标穿透有合理默认值，改动落盘且非法值回退默认', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hachimi-v02-'));
  const file = path.join(dir, 'settings.json');
  try {
    const s = new Settings(file);
    assert.equal(s.get('scale'), 1);
    assert.equal(s.get('opacity'), 1);
    assert.equal(s.get('clickThrough'), false);

    s.set('scale', 1.25);
    s.set('opacity', 0.8);
    s.set('clickThrough', true);

    const reloaded = new Settings(file);
    assert.equal(reloaded.get('scale'), 1.25);
    assert.equal(reloaded.get('opacity'), 0.8);
    assert.equal(reloaded.get('clickThrough'), true);

    assert.throws(() => s.set('scale', 2));
    assert.throws(() => s.set('opacity', 0));
    assert.throws(() => s.set('clickThrough', 'yes'));

    fs.writeFileSync(file, '{"scale": 9, "opacity": 0.1, "clickThrough": "true"}');
    const fallback = new Settings(file);
    assert.equal(fallback.get('scale'), 1);
    assert.equal(fallback.get('opacity'), 1);
    assert.equal(fallback.get('clickThrough'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('布局：窗口尺寸随体型缩放等比调整，边界缓存键感知尺寸和 DPI 变化', () => {
  assert.equal(catHeightFor(1), BASE_CAT_HEIGHT);
  const s1 = windowSize(CLIPS, catHeightFor(1));
  const sSmall = windowSize(CLIPS, catHeightFor(0.75));
  const sLarge = windowSize(CLIPS, catHeightFor(1.5));

  assert.ok(s1.width >= 262 && s1.height >= 245 && s1.width % 2 === 0);
  for (const c of Object.values(CLIPS)) {
    const sc = BASE_CAT_HEIGHT / c.unit;
    assert.ok(s1.width / 2 >= Math.max(c.anchorX, c.cellW - c.anchorX) * sc, '窗口宽度应装得下所有已导入动画');
    assert.ok(s1.height >= c.anchorY * sc, '窗口高度应装得下所有已导入动画');
  }
  assert.ok(sSmall.width < s1.width && sSmall.height < s1.height);
  assert.ok(sLarge.width > s1.width && sLarge.height > s1.height);

  const b1 = boundsFor({ x: 800, y: 1000 }, s1);
  assert.deepEqual(b1, { x: 800 - s1.width / 2, y: 1000 - s1.height, width: s1.width, height: s1.height });
  assert.notEqual(boundsKey(b1, 1), boundsKey(b1, 1.5), '不同缩放因子必须触发重设边界');
  assert.notEqual(boundsKey(b1, 1), boundsKey(boundsFor({ x: 800, y: 1000 }, sLarge), 1));
});

test('身体物理：缩放体型后左右边距和头顶碰撞高度同步缩放', () => {
  const area = { left: 0, right: 1000, top: 0, bottom: 800 };
  const pet = new Pet(950, area.bottom);
  pet.setScale(1.5);
  assert.equal(pet.edgeMargin, Math.round(EDGE_MARGIN * 1.5));
  pet.update(1 / 60, area);
  assert.equal(pet.x, area.right - pet.edgeMargin);

  // 向上跳撞天花板：放大后的猫头顶更高，更早碰到顶边
  const small = new Pet(500, 180);
  small.setScale(0.75);
  small.jump(0, -1500);
  small.update(0.05, area);
  assert.ok(small.y >= area.top + small.catTop);

  const big = new Pet(500, 260);
  big.setScale(1.5);
  big.jump(0, -1500);
  big.update(0.05, area);
  assert.ok(big.y >= area.top + big.catTop);
  assert.ok(big.catTop > small.catTop);
});

test('轮转日志：按上限自动切分 .1 备份，不会无限增长', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hachimi-log-'));
  const file = path.join(dir, 'logs', 'app.log');
  try {
    const logger = new Logger(file, { maxBytes: 120, now: () => new Date('2026-01-01T00:00:00.000Z') });
    logger.info('first entry', { ok: true });
    logger.error('second entry', new Error('boom'));
    logger.warn('third entry triggers rotation after exceeding maxBytes');
    logger.info('fourth entry in fresh file');

    assert.ok(fs.existsSync(file), '主日志文件应该存在');
    assert.ok(fs.existsSync(file + '.1'), '超过大小上限后应该产生 .1 备份');
    const current = fs.readFileSync(file, 'utf8');
    const backup = fs.readFileSync(file + '.1', 'utf8');
    assert.match(current, /fourth entry/);
    assert.match(backup, /first entry|second entry|third entry/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('崩溃自愈守卫：窗口内按退避重试，超限后暂停自动重启，手动 reset 或过窗后恢复', () => {
  let now = 1000;
  const guard = new CrashGuard({ maxRetries: 3, windowMs: 60_000, delays: [500, 1500, 3000], now: () => now });

  assert.deepEqual(guard.recordCrash(), { recover: true, attempt: 1, delayMs: 500 });
  now += 2000;
  assert.deepEqual(guard.recordCrash(), { recover: true, attempt: 2, delayMs: 1500 });
  now += 2000;
  assert.deepEqual(guard.recordCrash(), { recover: true, attempt: 3, delayMs: 3000 });
  now += 2000;
  const fourth = guard.recordCrash();
  assert.equal(fourth.recover, false);
  assert.equal(guard.halted, true);

  // 手动恢复清零计数
  guard.reset();
  assert.equal(guard.halted, false);
  assert.deepEqual(guard.recordCrash(), { recover: true, attempt: 1, delayMs: 500 });

  // 超过滑动时间窗后旧崩溃记录过期
  now += 61_000;
  assert.deepEqual(guard.recordCrash(), { recover: true, attempt: 1, delayMs: 500 });
});

test('纹理 LRU 缓存：保护常驻和当前动作，超预算按 LRU 淘汰并回调释放资源', async () => {
  const { LruCache, DEFAULT_CLIP_BUDGET, estimateClipBytes } = await import(
    pathToFileURL(path.join(ROOT, 'src', 'renderer', 'cache.js')).href
  );

  const evicted = [];
  const cache = new LruCache({
    maxBytes: 100,
    pinned: ['sit', 'walk'],
    onEvict: (k, v) => evicted.push([k, v]),
  });

  cache.set('sit', { id: 'sit' }, 30);
  cache.set('walk', { id: 'walk' }, 20);
  cache.set('happy', { id: 'happy' }, 25);
  cache.set('yawn', { id: 'yawn' }, 25);
  assert.equal(cache.stats().bytes, 100);
  assert.equal(evicted.length, 0);

  // 访问 happy 刷新其活跃度，再放入 stretch(25) 时总计 125 > 100，应先淘汰最久未用的 yawn(25)
  cache.get('happy');
  cache.set('stretch', { id: 'stretch' }, 25, new Set(['stretch']));
  assert.equal(cache.has('yawn'), false);
  assert.equal(cache.has('happy'), true);
  assert.equal(cache.has('sit'), true);
  assert.equal(cache.has('walk'), true);
  assert.deepEqual(evicted.map(([k]) => k), ['yawn']);

  // keep 集合保护正在播的项不被淘汰，哪怕暂时超预算
  cache.set('angry', { id: 'angry' }, 40, new Set(['stretch', 'angry']));
  assert.equal(cache.has('stretch'), true);
  assert.equal(cache.has('angry'), true);
  assert.equal(cache.has('happy'), false);

  // 用真实 clips.json 校核：5 套常驻（含 turn）+ 单套最大动作都在默认 72 MB 预算内，远低于全量解码体积
  const pinned = ['sit', 'walk', 'sleep', 'sitdown', 'turn'];
  const pinnedBytes = pinned.reduce((s, k) => s + estimateClipBytes(CLIPS[k]), 0);
  const largestExtra = Math.max(
    ...Object.entries(CLIPS)
      .filter(([k]) => !pinned.includes(k))
      .map(([, v]) => estimateClipBytes(v))
  );
  const fullBytes = Object.values(CLIPS).reduce((s, v) => s + estimateClipBytes(v), 0);
  assert.ok(pinnedBytes + largestExtra <= DEFAULT_CLIP_BUDGET, '常驻 5 套 + 最大单套动作应落在默认预算内');
  assert.ok(DEFAULT_CLIP_BUDGET < fullBytes * 0.35, '预算应明显低于全量解码体积');
});
