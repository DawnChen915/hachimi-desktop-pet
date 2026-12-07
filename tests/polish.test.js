// 第 6 步：声音和特效事件、起跳前的下蹲、循环动作取整圈、设置的保存、音效文件。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Pet } = require('../src/main/pet.js');
const { Brain, BEHAVIORS } = require('../src/main/brain.js');
const { Settings } = require('../src/main/settings.js');
const { AREA, seeded, simulate, behaviors } = require('./helpers');

const SOUND_DIR = path.join(__dirname, '..', 'assets', 'sounds');

function awakeCat(opts = {}) {
  const pet = new Pet(800, AREA.bottom);
  const brain = new Brain({ rng: seeded(7), energy: 85, ...opts });
  simulate(pet, brain, 1);
  return { pet, brain };
}

const sounds = (log) => log.filter((e) => e.type === 'sound').map((e) => e.name);
const fxs = (log) => log.filter((e) => e.type === 'fx').map((e) => e.fx);

test('互动时会出声：单击喵一声，连点生气会哈气、冒 💢，生气时再点会哼一声', () => {
  const { pet, brain } = awakeCat();
  brain.onClick();
  let log = simulate(pet, brain, 0.5);
  assert.deepEqual(sounds(log), ['meow']);

  simulate(pet, brain, 3);
  log = [];
  for (let i = 0; i < 5; i++) {
    brain.onClick();
    log.push(...simulate(pet, brain, 0.15));
  }
  log.push(...simulate(pet, brain, 4));
  assert.ok(sounds(log).includes('hiss'), `应该哈气，实际 ${sounds(log)}`);
  assert.ok(fxs(log).includes('anger'));

  brain.onClick();
  log = simulate(pet, brain, 0.5);
  assert.deepEqual(behaviors(log), ['refuse']);
  assert.deepEqual(sounds(log), ['huff']);
  assert.deepEqual(fxs(log), ['huff']);
});

test('主人回来时咕噜一声打招呼；离开时不出声', () => {
  const { pet, brain } = awakeCat();
  const log = simulate(pet, brain, 260, (t) => ({ userIdleSec: t < 200 ? t + 1 : 0 }));
  const away = log.find((e) => e.type === 'user-away');
  const back = log.find((e) => e.type === 'user-back');
  assert.ok(away && back);
  const greet = log.filter((e) => e.type === 'sound' && e.name === 'trill');
  assert.equal(greet.length, 1);
  assert.ok(Math.abs(greet[0].t - back.t) < 0.1);
  // 睡觉流程（犯困、打哈欠）里的哈欠声是有的，但没有别的叫声
  const between = log.filter((e) => e.type === 'sound' && e.t > away.t && e.t < back.t).map((e) => e.name);
  assert.ok(between.every((n) => n === 'yawn'), `离开期间只该有哈欠声，实际 ${between}`);
});

test('双击：先蹲一下、咕噜一声，再跳起来', () => {
  const { pet, brain } = awakeCat();
  brain.onClick();
  simulate(pet, brain, 0.1);
  brain.onClick();
  const log = simulate(pet, brain, 0.08);
  assert.deepEqual(behaviors(log), ['hop']);
  assert.deepEqual(sounds(log), ['trill']);
  assert.equal(pet.mode, 'idle');
  assert.equal(pet.pose, 'crouch');
  simulate(pet, brain, BEHAVIORS.hop.windup);
  assert.equal(pet.mode, 'air');
  assert.ok(pet.vy < 0, '应该在往上跳');
});

test('有循环动画时，张望、犯困、吃东西都演完整圈再换；扭头不理和被摸不受影响', () => {
  const loops = { look: 3.46, drowsy: 3.88, eat: 3.88, sit: 1.81, petted: 1.83 };
  const { pet, brain } = awakeCat({ loops });
  const log = simulate(pet, brain, 20 * 60);
  const seen = new Set();
  for (const e of log.filter((x) => x.type === 'behavior')) {
    const pose = BEHAVIORS[e.name].pose;
    if (!BEHAVIORS[e.name].loopFit || !loops[pose]) continue;
    const turns = e.duration / loops[pose];
    assert.ok(turns >= 0.98 && Math.abs(turns - Math.round(turns)) < 0.05, `${e.name} 时长 ${e.duration} 不是整圈`);
    seen.add(e.name);
  }
  assert.ok(seen.has('look') && seen.has('sit') && seen.has('drowsy'), `模拟里应该出现过这些行为，实际 ${[...seen]}`);

  brain.command('feed');
  const eat = simulate(pet, brain, 0.2).find((e) => e.type === 'behavior');
  assert.equal(eat.name, 'eat');
  assert.equal(eat.duration, 3.9); // 一整圈 3.88，事件里四舍五入到 0.1
  assert.equal(BEHAVIORS.refuse.loopFit, undefined);
  assert.equal(BEHAVIORS.petted.loopFit, undefined);
});

test('设置：没有文件时用默认值，改了会存盘，坏文件和不认识的值都按默认值来', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hachimi-'));
  const file = path.join(dir, 'sub', 'settings.json');
  try {
    const a = new Settings(file);
    assert.equal(a.get('sound'), 'normal');
    a.set('sound', 'quiet');
    assert.equal(new Settings(file).get('sound'), 'quiet');
    assert.throws(() => a.set('sound', 'loud'));
    assert.throws(() => a.set('nope', 'x'));

    fs.writeFileSync(file, '{"sound": "loud", "other": 1}');
    assert.equal(new Settings(file).get('sound'), 'normal');
    fs.writeFileSync(file, '{坏了');
    assert.equal(new Settings(file).get('sound'), 'normal');
    fs.writeFileSync(file, 'null');
    assert.equal(new Settings(file).get('sound'), 'normal');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** 读 16 位单声道 wav（make_sounds.py 写的格式） */
function readWav(file) {
  const b = fs.readFileSync(file);
  assert.equal(b.toString('ascii', 0, 4), 'RIFF', `${file} 不是 wav`);
  assert.equal(b.toString('ascii', 8, 12), 'WAVE');
  let off = 12;
  let fmt = null;
  while (off < b.length) {
    const id = b.toString('ascii', off, off + 4);
    const size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') fmt = { channels: b.readUInt16LE(off + 10), rate: b.readUInt32LE(off + 12), bits: b.readUInt16LE(off + 22) };
    if (id === 'data') {
      const n = size / 2;
      const samples = new Float32Array(n);
      for (let i = 0; i < n; i++) samples[i] = b.readInt16LE(off + 8 + i * 2) / 32768;
      return { ...fmt, samples };
    }
    off += 8 + size + (size % 2);
  }
  throw new Error(`${file} 里没有声音数据`);
}

test('音效文件齐全：大脑和页面用到的声音都在 sounds.json 里，文件都能读', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(SOUND_DIR, 'sounds.json'), 'utf8'));
  const used = new Set(['purr', 'thud', 'trill']); // 页面自己放的呼噜、落地，大脑打招呼的咕噜
  for (const def of Object.values(BEHAVIORS)) if (def.sound) used.add(def.sound);
  for (const name of used) assert.ok(manifest[name]?.length, `sounds.json 里缺少 ${name}`);

  for (const [name, files] of Object.entries(manifest)) {
    for (const f of files) {
      const p = path.join(SOUND_DIR, f);
      assert.ok(fs.existsSync(p), `${name}: 缺少 ${f}`);
      if (!f.endsWith('.wav')) continue; // 换成了 mp3 / ogg 的录音就不细查了
      const w = readWav(p);
      const sec = w.samples.length / w.rate;
      assert.ok(sec > 0.1 && sec < 5, `${f} 长度 ${sec} 秒不对`);
      const peak = w.samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      assert.ok(peak > 0.05 && peak < 0.99, `${f} 太小声或者削波了（峰值 ${peak}）`);
    }
  }
});

test('呼噜声首尾相接没有接缝（循环播放时听不出咔哒声）', () => {
  const file = JSON.parse(fs.readFileSync(path.join(SOUND_DIR, 'sounds.json'), 'utf8')).purr[0];
  if (!file.endsWith('.wav')) return;
  const { samples } = readWav(path.join(SOUND_DIR, file));
  let maxStep = 0;
  for (let i = 1; i < samples.length; i++) maxStep = Math.max(maxStep, Math.abs(samples[i] - samples[i - 1]));
  const seam = Math.abs(samples[0] - samples[samples.length - 1]);
  assert.ok(seam <= maxStep + 1e-4, `接缝处跳了 ${seam}，比平常相邻两个采样的最大差 ${maxStep} 还大`);
});
