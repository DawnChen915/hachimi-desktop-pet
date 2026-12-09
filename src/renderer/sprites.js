// 载入素材，并生成透明度表，用来判断鼠标是否点在猫身上。
//   - assets/sprites：单张兜底图（按需载入，启动只预载 front）
//   - assets/clips：逐帧动画（元数据启动全载，解码后的 ImageBitmap 走 LRU 缓存，淘汰时主动 close() 释放内存）

import { LruCache, DEFAULT_CLIP_BUDGET, estimateClipBytes } from './cache.js';

const SPRITE_DIR = '../../assets/sprites/';
const CLIP_DIR = '../../assets/clips/';
const HIT_ALPHA = 80; // 透明度高于这个值才算“点到了猫”，淡淡的胡须尖不算
const CLIP_MASK_STEP = 2; // 动画帧的透明度表按半分辨率存，省内存，点击判定足够准
const MAX_MASKS_PER_CLIP = 24; // 单个常驻片段最多缓多少帧的透明度表，防止长期运行越积越多
const PINNED_CLIPS = ['sit', 'walk', 'sleep', 'sitdown', 'turn']; // 最常用的常驻（turn 导入后自动常驻）

let spriteMeta = {};
const loadedSprites = new Map();
const loadingSprites = new Map();

let clipMeta = {};
let clipCache = null;
let currentClipName = null; // 当前画面正在引用的片段名，防止后台预热把它淘汰导致 ImageBitmap 失效
const loadingClips = new Map();
const failedClips = new Set();
let onAssetReady = () => {};

// 复用同一个离屏画布来读透明度，避免每帧新建 canvas 元素
let maskCanvas = null;
let maskCtx = null;

/** 启动初始化：读取 sprites.json / clips.json 元数据，只预载 front 兜底图和 4 套高频动画 */
export async function initAssets({ maxClipBytes = DEFAULT_CLIP_BUDGET, onReady = () => {} } = {}) {
  onAssetReady = onReady;
  const [sMeta, cMeta] = await Promise.all([fetchJson(SPRITE_DIR + 'sprites.json'), fetchJson(CLIP_DIR + 'clips.json')]);
  spriteMeta = sMeta ?? {};
  clipMeta = Object.fromEntries(Object.entries(cMeta ?? {}).map(([name, info]) => [name, { ...info, name }]));

  clipCache = new LruCache({
    maxBytes: maxClipBytes,
    pinned: PINNED_CLIPS,
    onEvict: (_name, entry) => {
      entry.masks?.clear?.();
      const bmp = entry.bitmap;
      entry.bitmap = null;
      // 延迟释放位图，避免同帧的 mousemove / hitTest 刚好访问到已 detached 的 ImageBitmap
      if (bmp?.close) setTimeout(() => bmp.close(), 100);
    },
  });

  // 预载正视图（被拎起来和兜底用）、好奇正视图（鼠标靠近零延迟）以及最常用的几套逐帧动画
  const tasks = [];
  if (spriteMeta.front) tasks.push(loadSpriteNow('front'));
  if (spriteMeta.front_curious) tasks.push(loadSpriteNow('front_curious'));
  for (const name of PINNED_CLIPS) {
    if (clipMeta[name]) tasks.push(loadClipNow(name, new Set(PINNED_CLIPS)));
  }
  await Promise.all(tasks);
  return { clipNames: Object.keys(clipMeta), cache: clipCache.stats() };
}

/** 同步获取动画元数据（帧数、帧率、时长、是否循环等），不触发位图解码；已加载失败的视为无动画 */
export function getClipMeta(name) {
  if (failedClips.has(name)) return undefined;
  return clipMeta[name];
}

/**
 * 同步获取已解码的动画；如果尚未载入则后台异步解码，先返回 null（调用方暂用兜底图，解码好会回调 onReady 重绘）。
 * keep 是当前正在用和即将用到的动画名集合，避免淘汰冲突。
 */
export function getClip(name, keep = null) {
  currentClipName = name;
  const meta = clipMeta[name];
  if (!meta || !clipCache || failedClips.has(name)) return null;
  const entry = clipCache.get(name);
  if (entry && entry.bitmap && entry.bitmap.width > 0) return { ...meta, img: entry.bitmap, masks: entry.masks };
  loadClipNow(name, keep);
  return null;
}

/** 提前后台预热下一个要播的动画 */
export function prefetchClip(name, keep = null) {
  if (!name || !clipMeta[name] || !clipCache || failedClips.has(name) || clipCache.has(name)) return;
  loadClipNow(name, keep);
}

/** 同步获取单张兜底图；若未载入则后台载入，先临时回退到 front */
export function getSprite(name) {
  if (loadedSprites.has(name)) return loadedSprites.get(name);
  if (spriteMeta[name]) loadSpriteNow(name);
  return loadedSprites.get('front') ?? null;
}

export function getFrontHeight() {
  return spriteMeta.front?.h ?? loadedSprites.get('front')?.h ?? 374;
}

export function clipCacheStats() {
  return clipCache ? clipCache.stats() : { count: 0, bytes: 0, pinnedCount: 0, pinnedBytes: 0 };
}

async function fetchJson(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function loadSpriteNow(name) {
  if (loadedSprites.has(name)) return Promise.resolve(loadedSprites.get(name));
  if (loadingSprites.has(name)) return loadingSprites.get(name);
  const info = spriteMeta[name];
  if (!info) return Promise.resolve(null);

  const p = (async () => {
    try {
      const img = new Image();
      img.src = SPRITE_DIR + info.file;
      await img.decode();
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      const sp = { name, img, w, h, mask: alphaMask(img, 0, 0, w, h, 1) };
      loadedSprites.set(name, sp);
      onAssetReady('sprite', name);
      return sp;
    } catch (err) {
      console.error(`单张图 ${name} 载入失败：`, err);
      return null;
    } finally {
      loadingSprites.delete(name);
    }
  })();
  loadingSprites.set(name, p);
  return p;
}

function loadClipNow(name, keep = null) {
  if (clipCache?.has(name)) return Promise.resolve(clipCache.get(name));
  if (loadingClips.has(name)) return loadingClips.get(name);
  const meta = clipMeta[name];
  if (!meta) return Promise.resolve(null);

  const p = (async () => {
    try {
      const res = await fetch(CLIP_DIR + meta.file);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const bitmap = await createImageBitmap(blob);
      const entry = { bitmap, masks: new Map() };
      const protect = keep ? new Set([...keep, name]) : new Set([name]);
      if (currentClipName) protect.add(currentClipName);
      clipCache.set(name, entry, estimateClipBytes(meta), protect);
      onAssetReady('clip', name);
      return entry;
    } catch (err) {
      failedClips.add(name);
      console.error(`动画 ${name} 载入失败，改用单张图：`, err);
      return null;
    } finally {
      loadingClips.delete(name);
    }
  })();
  loadingClips.set(name, p);
  return p;
}

/** 片段第 k 帧在拼图里的位置 */
export function clipFrameRect(clip, k) {
  return {
    sx: (k % clip.cols) * (clip.cellW + clip.gutter),
    sy: Math.floor(k / clip.cols) * (clip.cellH + clip.gutter),
  };
}

/** 动画帧的透明度表用到时才生成，并做数量上限，淘汰旧帧防止越积越多 */
export function clipFrameMask(clip, k) {
  const cached = clip.masks.get(k);
  if (cached) {
    clip.masks.delete(k);
    clip.masks.set(k, cached);
    return cached;
  }
  const { sx, sy } = clipFrameRect(clip, k);
  const m = alphaMask(clip.img, sx, sy, clip.cellW, clip.cellH, CLIP_MASK_STEP);
  clip.masks.set(k, m);
  if (clip.masks.size > MAX_MASKS_PER_CLIP) {
    const oldest = clip.masks.keys().next().value;
    clip.masks.delete(oldest);
  }
  return m;
}

function alphaMask(img, sx, sy, w, h, step) {
  const mw = Math.ceil(w / step);
  const mh = Math.ceil(h / step);
  if (!img || img.width === 0) return { w: mw, h: mh, step, alpha: new Uint8Array(mw * mh) };
  if (!maskCanvas) {
    maskCanvas = document.createElement('canvas');
    maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (maskCanvas.width !== mw || maskCanvas.height !== mh) {
    maskCanvas.width = mw;
    maskCanvas.height = mh;
  } else {
    maskCtx.clearRect(0, 0, mw, mh);
  }
  maskCtx.drawImage(img, sx, sy, w, h, 0, 0, mw, mh);
  const data = maskCtx.getImageData(0, 0, mw, mh).data;
  const alpha = new Uint8Array(mw * mh);
  for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
  return { w: mw, h: mh, step, alpha };
}

// (u, v) 是图内（或帧内）像素坐标
export function isOpaqueAt(mask, u, v) {
  const x = Math.floor(u / mask.step);
  const y = Math.floor(v / mask.step);
  if (x < 0 || y < 0 || x >= mask.w || y >= mask.h) return false;
  return mask.alpha[y * mask.w + x] > HIT_ALPHA;
}
