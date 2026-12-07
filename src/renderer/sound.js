// 音效：载入 assets/sounds/sounds.json 列出的声音，按名字播放。
// 一次性的声音（喵、哈气……）有好几个文件时随机挑一个，叫声的音高每次也稍微变一点，听着不机械；
// 呼噜这种持续的声音循环播放，开始和停下都淡入淡出。
// 音量由主进程决定（菜单里的“声音”，窗口藏起来时为 0）。

const DIR = '../../assets/sounds/';
const VOICE = new Set(['meow', 'trill', 'yelp', 'yawn']); // 叫声：每次音高随机变一点

let ctx = null;
let master = null;
const banks = {}; // 名字 → [AudioBuffer, ...]
const loops = {}; // 正在循环的声音：名字 → { src, gain }
let volume = 0;
let log = false; // 自测、调试时把每次播放打印出来

/** 没有 sounds.json、或某个文件坏了都没关系，对应的声音不响而已 */
export async function loadSounds() {
  let manifest;
  try {
    const res = await fetch(DIR + 'sounds.json');
    if (!res.ok) return [];
    manifest = await res.json();
  } catch {
    return [];
  }
  ctx = new AudioContext();
  master = ctx.createGain();
  master.gain.value = volume;
  master.connect(ctx.destination);
  await Promise.all(
    Object.entries(manifest).map(async ([name, files]) => {
      const list = await Promise.all([].concat(files).map(decode));
      if (list.some(Boolean)) banks[name] = list.filter(Boolean);
    })
  );
  return Object.keys(banks);
}

async function decode(file) {
  try {
    const res = await fetch(DIR + file);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await ctx.decodeAudioData(await res.arrayBuffer());
  } catch (err) {
    console.error(`音效 ${file} 载入失败：`, err.message ?? err);
    return null;
  }
}

/** volume：0~1，0 是静音 */
export function setVolume(v, logPlays = false) {
  volume = v;
  log = logPlays;
  if (master) master.gain.setTargetAtTime(v, ctx.currentTime, 0.05);
}

/** 播一次。gain 是这一次的相对音量（比如摔得轻，“咚”就小声点） */
export function play(name, gain = 1) {
  const bank = banks[name];
  if (log) console.log(`[sound] ${name}${!bank ? '（没有这个声音）' : volume ? '' : '（静音）'}`);
  if (!bank || !volume) return;
  wake();
  const src = ctx.createBufferSource();
  src.buffer = bank[Math.floor(Math.random() * bank.length)];
  if (VOICE.has(name)) src.playbackRate.value = 0.94 + Math.random() * 0.14;
  const g = ctx.createGain();
  g.gain.value = gain;
  src.connect(g).connect(master);
  src.start();
}

/** 循环的声音：on 为 true 时开始（已经在响就不管），false 时淡出停下 */
export function setLoop(name, on) {
  const cur = loops[name];
  if (on && !cur && banks[name]) {
    if (log) console.log(`[sound] ${name} 开始${volume ? '' : '（静音）'}`);
    wake();
    const src = ctx.createBufferSource();
    src.buffer = banks[name][0];
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(1, ctx.currentTime, 0.12);
    src.connect(gain).connect(master);
    src.start();
    loops[name] = { src, gain };
  } else if (!on && cur) {
    cur.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.15);
    cur.src.stop(ctx.currentTime + 1);
    delete loops[name];
  }
}

/** 声音引擎的状态（running 才能出声），启动时打印出来方便排查 */
export function engineState() {
  return ctx?.state ?? '没有';
}

function wake() {
  if (ctx.state === 'suspended') ctx.resume();
}
