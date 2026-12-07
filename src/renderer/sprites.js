// 载入素材，并生成透明度表，用来判断鼠标是否点在猫身上。
//   - assets/sprites：每个姿势一张图（从设定图抠出来的）
//   - assets/clips：逐帧动画（tools/import_clip.py 从视频导入），每个片段一张序列帧拼图

const SPRITE_DIR = '../../assets/sprites/';
const CLIP_DIR = '../../assets/clips/';
const HIT_ALPHA = 80; // 透明度高于这个值才算“点到了猫”，淡淡的胡须尖不算
const CLIP_MASK_STEP = 2; // 动画帧的透明度表按半分辨率存，省内存，点击判定足够准

export async function loadSprites() {
  const meta = await fetch(SPRITE_DIR + 'sprites.json').then((r) => r.json());
  const entries = await Promise.all(
    Object.entries(meta).map(async ([name, info]) => {
      const img = new Image();
      img.src = SPRITE_DIR + info.file;
      await img.decode();
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      return [name, { name, img, w, h, mask: alphaMask(img, 0, 0, w, h, 1) }];
    })
  );
  return Object.fromEntries(entries);
}

/** 没有 clips.json、或某个片段载入失败都没关系，对应的姿势继续用单张图 */
export async function loadClips() {
  let meta;
  try {
    const res = await fetch(CLIP_DIR + 'clips.json');
    if (!res.ok) return {};
    meta = await res.json();
  } catch {
    return {};
  }
  const entries = await Promise.all(
    Object.entries(meta).map(async ([name, info]) => {
      try {
        const img = new Image();
        img.src = CLIP_DIR + info.file;
        await img.decode();
        return [name, { ...info, name, img, masks: new Array(info.frames) }];
      } catch (err) {
        console.error(`动画 ${name} 载入失败，改用单张图：`, err);
        return null;
      }
    })
  );
  return Object.fromEntries(entries.filter(Boolean));
}

/** 片段第 k 帧在拼图里的位置 */
export function clipFrameRect(clip, k) {
  return {
    sx: (k % clip.cols) * (clip.cellW + clip.gutter),
    sy: Math.floor(k / clip.cols) * (clip.cellH + clip.gutter),
  };
}

/** 动画帧的透明度表用到时才生成（一个片段几十帧，大多数帧从来不会被点到） */
export function clipFrameMask(clip, k) {
  if (!clip.masks[k]) {
    const { sx, sy } = clipFrameRect(clip, k);
    clip.masks[k] = alphaMask(clip.img, sx, sy, clip.cellW, clip.cellH, CLIP_MASK_STEP);
  }
  return clip.masks[k];
}

function alphaMask(img, sx, sy, w, h, step) {
  const mw = Math.ceil(w / step);
  const mh = Math.ceil(h / step);
  const c = document.createElement('canvas');
  c.width = mw;
  c.height = mh;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, sx, sy, w, h, 0, 0, mw, mh);
  const data = ctx.getImageData(0, 0, mw, mh).data;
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
