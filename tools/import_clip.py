"""把 Google Flow / 即梦 / 可灵生成的绿幕视频导入成桌宠的动画片段。

    .\\.venv\\Scripts\\python.exe tools\\import_clip.py assets\\clips\\raw\\walk.mp4
    .\\.venv\\Scripts\\python.exe tools\\import_clip.py --all         # 导入 raw 里所有视频（同名取最新的，导过的跳过）
    .\\.venv\\Scripts\\python.exe tools\\import_clip.py --list        # 看看哪些已导入
    .\\.venv\\Scripts\\python.exe tools\\import_clip.py --remove walk # 删掉一个片段，猫回到用单张图

片段名取自文件名：walk.mp4、walk-2.mp4、walk_v3.mp4 都是 walk；也可以用 --as walk 指定。

流程：读视频 → 找出要用的那一段（循环动作找最顺的循环点，一次性动作去掉首尾不动的部分）
→ 抠掉绿幕（去绿边）→ 只留猫 → 按统一比例缩放、对齐脚底 → 拼成一张序列帧图
→ 写入 assets/clips/<名字>.webp 和 clips.json，并生成预览动图 assets/clips/preview/<名字>.gif。
"""

import argparse
import json
import math
import re
import sys
from pathlib import Path

import imageio_ffmpeg
import numpy as np
from PIL import Image
from scipy import ndimage

sys.path.insert(0, str(Path(__file__).resolve().parent))
from clip_spec import CLIPS, DEFAULT_FPS, OUT_UNIT, UNIT_FRAC, sprite_scale  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
CLIP_DIR = ROOT / 'assets' / 'clips'
RAW_DIR = CLIP_DIR / 'raw'
SPRITES = ROOT / 'assets' / 'sprites'
VIDEO_EXT = {'.mp4', '.mov', '.webm', '.mkv'}

FEAT = 64  # 找循环点、判断动没动时，把画面缩到这么大来比较
GUTTER = 2  # 序列帧之间留的透明缝
PAD = 4  # 裁剪时在猫的外框外多留的像素（原视频像素）
MAX_SHEET_W = 8190
FIRST_FRAMES = (0, 1, 2)  # 视频开头这几帧应该和首尾帧一样，用来定尺寸
SPRITE_PAD = 2  # cut_sprites.py 抠图时在猫外面留的透明边
CROSSFADE_ABOVE = 1.5  # 循环接缝分数高于这个才叠化过渡（叠化有重影，接缝本来就顺时不值得）
CROSSFADE_TIME = 0.27  # 叠化多长（秒）


# ---------- 读视频 ----------

def video_info(path):
    gen = imageio_ffmpeg.read_frames(str(path))
    meta = next(gen)
    gen.close()
    return meta


def iter_frames(path):
    gen = imageio_ffmpeg.read_frames(str(path))
    meta = next(gen)
    w, h = meta['size']
    for buf in gen:
        yield np.frombuffer(buf, np.uint8).reshape(h, w, 3)


def features(path):
    """每帧缩成 FEAT×FEAT 的小图。背景是不变的绿色，所以直接拿原画面比较就能看出猫动没动。"""
    out = []
    for f in iter_frames(path):
        small = Image.fromarray(f).resize((FEAT, FEAT), Image.BOX)
        out.append(np.asarray(small, np.float32).reshape(-1) / 255)
    return np.stack(out)


def grab(path, wanted):
    wanted = set(wanted)
    got = {}
    for i, f in enumerate(iter_frames(path)):
        if i in wanted:
            got[i] = f.copy()
        if len(got) == len(wanted):
            break
    return got


# ---------- 选片段 ----------

def find_loop(feat, fps, lo_s, hi_s, cycle):
    """找一段首尾最接近的区间 [i, j)：播完第 j-1 帧接回第 i 帧，就像接着播第 j 帧一样顺。

    比较的是接缝前后各两帧的一小段，这样动作的速度和方向也要接得上，
    不会把“往前摆”和“往回摆”经过同一位置的两帧误当成接缝。
    cycle（走路这类重复动作）在足够好的候选里挑最短的，否则挑最长的（待机动作越长越不显得重复）。
    """
    n = len(feat)
    sq = (feat ** 2).sum(1)
    d = np.sqrt(np.maximum(sq[:, None] + sq[None, :] - 2 * feat @ feat.T, 0) / feat.shape[1])
    steps = np.diag(d, 1)
    step = np.percentile(steps, 75) + 1e-6  # 动起来时相邻两帧的典型差别，用来把分数归一化
    moved = np.concatenate([[0], np.cumsum(steps)])
    min_motion = 0.4 if cycle else 0.1  # 段内平均每帧至少动这么多（× step），免得挑中开头停着不动的那段
    lo = max(2, round(lo_s * fps))
    hi = min(n - 1, round(hi_s * fps))
    window = ((-2, 0.5), (-1, 1), (0, 1), (1, 1), (2, 0.5))
    cands = []
    for i in range(n):
        for j in range(i + lo, min(n - 1, i + hi) + 1):
            if (moved[j] - moved[i]) / (j - i) < min_motion * step:
                continue
            s = wsum = 0.0
            for k, w in window:
                if i + k >= 0 and j + k < n:
                    s, wsum = s + w * d[i + k, j + k], wsum + w
            cands.append((s / wsum / step, i, j))
    if not cands:
        return 0, n - 1, float('nan')
    best = min(c[0] for c in cands)
    good = [c for c in cands if c[0] <= best * 1.1 + 0.15]
    pick = min(good, key=lambda c: (c[2] - c[1], c[0])) if cycle else max(good, key=lambda c: (c[2] - c[1], -c[0]))
    return pick[1], pick[2], pick[0]


def trim_still(feat):
    """去掉一次性动作开头和结尾不动的部分（首尾帧一致时，生成的视频常在两头停一会儿）。"""
    e = np.abs(np.diff(feat, axis=0)).mean(1)
    if len(e) < 4:
        return 0, len(feat)
    thr = max(0.0015, 0.2 * np.percentile(e, 90))
    active = np.nonzero(e > thr)[0]
    if len(active) == 0:
        return 0, len(feat)
    return max(0, active[0] - 2), min(len(feat), active[-1] + 3)


# ---------- 抠图 ----------

class GreenKey:
    """按“绿得有多纯”算透明度：猫是灰白粉色的，一点绿都没有，所以很稳。"""

    def __init__(self, frame):
        b = 12
        border = np.concatenate([frame[:b].reshape(-1, 3), frame[-b:].reshape(-1, 3),
                                 frame[:, :b].reshape(-1, 3), frame[:, -b:].reshape(-1, 3)]).astype(np.float32)
        self.key = np.median(border, axis=0)
        self.strength = self.key[1] - max(self.key[0], self.key[2])  # 背景有多绿
        greens = border[:, 1] - np.maximum(border[:, 0], border[:, 2])
        # 背景里最不绿的那 2% 也要完全透明；比这还不绿的才开始算猫
        self.hi = float(np.clip(np.percentile(greens, 2), 0.5 * self.strength, 0.95 * self.strength))
        self.lo = 0.15 * self.strength

    @property
    def usable(self):
        return self.strength > 80

    def __call__(self, frame):
        f = frame.astype(np.float32)
        green = f[..., 1] - np.maximum(f[..., 0], f[..., 2])
        a = np.clip((self.hi - green) / (self.hi - self.lo), 0, 1)
        a = drop_shadow(a, green / np.maximum(f[..., 1], 1))
        # 边缘半透明处的颜色混了背景绿，按 “画面 = a·猫 + (1-a)·背景” 反推猫本来的颜色
        rgb = np.where((a < 0.98)[..., None],
                       (f - (1 - a)[..., None] * self.key) / np.maximum(a, 0.05)[..., None], f)
        return finish(rgb, a)


def drop_shadow(a, hue):
    """去掉猫脚下的影子。

    影子是“暗一点的纯绿”，按绿的程度算会变成半透明的灰色一片。猫身上没有绿色，
    所以颜色几乎全是绿（hue = 绿超出红蓝的部分 / 绿，接近 1）的像素都不是猫。
    但深色条纹的边缘混了背景绿也会很接近纯绿，所以只在猫身体下方（每一列最低的实心像素以下）这样处理，
    尾巴、后背的轮廓不受影响。
    """
    solid = a > 0.9
    h = a.shape[0]
    has = solid.any(0)
    lowest = np.where(has, h - 1 - np.argmax(solid[::-1], axis=0), -1)
    below = np.arange(h)[:, None] > lowest[None, :]
    fade = np.clip((hue - 0.55) / 0.15, 0, 1)
    return np.where(below, a * (1 - fade), a)


class RembgKey:
    def __init__(self):
        from rembg import new_session
        self.session = new_session('isnet-general-use')

    def __call__(self, frame):
        from rembg import remove
        out = np.asarray(remove(Image.fromarray(frame), session=self.session), np.float32)
        return finish(out[..., :3], out[..., 3] / 255)


def finish(rgb, a):
    rgb = np.clip(rgb, 0, 255)
    rgb[..., 1] = np.minimum(rgb[..., 1], np.maximum(rgb[..., 0], rgb[..., 2]))  # 去掉残留的绿色反光
    a = keep_main(a)
    rgb = drop_yellow(rgb, a)
    return np.dstack([rgb, a * 255]).astype(np.uint8)


def drop_yellow(rgb, a):
    """设定图里的猫身边画了黄色的动作线，有一张首尾帧（蹲下）的额头上还留着一小笔，视频也照着画了。
    这只猫身上没有黄色，看到鲜黄色就用旁边的毛色补上。"""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    # 黄：红绿都比蓝高很多，红绿差不多（粉色的鼻子、耳朵是红比绿高很多，不算）
    yellow = (a > 0.5) & (r > 120) & (r - b > 40) & (g - b > 25) & (r - g < 45)
    lab, n = ndimage.label(yellow)
    if n == 0:
        return rgb
    sizes = ndimage.sum(yellow, lab, range(1, n + 1))
    yellow = np.isin(lab, 1 + np.nonzero(sizes >= 20)[0])  # 只管成片的笔画，零星的暖色像素不动
    if not yellow.any():
        return rgb
    yellow = ndimage.binary_dilation(yellow, iterations=2)
    _, (iy, ix) = ndimage.distance_transform_edt(yellow | (a < 0.5), return_indices=True)  # 只从猫身上取色
    out = rgb.copy()
    out[yellow] = rgb[iy[yellow], ix[yellow]]
    return out


def keep_main(a, merge=6):
    """只留最大的一块（猫）和贴着它的碎片（胡须），去掉水印、噪点。"""
    solid = a > 0.1
    near = ndimage.maximum_filter(solid, size=2 * merge + 1)
    lab, n = ndimage.label(near)
    if n == 0:
        return np.zeros_like(a)
    sizes = ndimage.sum(solid, lab, range(1, n + 1))
    a = a * (lab == 1 + int(np.argmax(sizes)))
    a[a < 0.03] = 0
    return a


def align_shift(a, b, step=4, reach=60):
    """b 相对 a 平移了多少 (dx, dy)：先在缩小的图上用 FFT 找大致位置，再在原图上逐像素细调。"""
    A = a[::step, ::step].astype(np.float32)
    B = b[::step, ::step].astype(np.float32)
    corr = np.fft.irfft2(np.conj(np.fft.rfft2(A)) * np.fft.rfft2(B), s=A.shape)
    dy, dx = np.unravel_index(int(np.argmax(corr)), corr.shape)
    dy = dy - A.shape[0] if dy > A.shape[0] // 2 else dy
    dx = dx - A.shape[1] if dx > A.shape[1] // 2 else dx
    dx, dy = int(np.clip(dx * step, -reach, reach)), int(np.clip(dy * step, -reach, reach))
    box = bbox(np.dstack([np.zeros(a.shape + (3,), np.uint8), np.maximum(a, b)]))
    if not box:
        return 0, 0
    x0, y0 = max(0, box[0] - reach), max(0, box[1] - reach)
    x1, y1 = min(a.shape[1], box[2] + reach), min(a.shape[0], box[3] + reach)
    fa, fb = a[y0:y1, x0:x1].astype(np.float32), b[y0:y1, x0:x1].astype(np.float32)
    best = None
    for ddy in range(dy - step, dy + step + 1):
        for ddx in range(dx - step, dx + step + 1):
            err = np.abs(np.roll(fa, (ddy, ddx), (0, 1)) - fb).mean()
            if best is None or err < best[0]:
                best = (err, ddx, ddy)
    return best[1], best[2]


def bbox(rgba):
    ys, xs = np.nonzero(rgba[..., 3] > 25)
    if len(xs) == 0:
        return None
    return xs.min(), ys.min(), xs.max() + 1, ys.max() + 1


# ---------- 输出 ----------

def bleed(rgba):
    """把透明像素的颜色填成最近的猫的颜色，有损压缩时边缘才不会发黑。"""
    a = rgba[..., 3]
    if not (a > 0).any():
        return rgba
    _, (iy, ix) = ndimage.distance_transform_edt(a == 0, return_indices=True)
    out = rgba.copy()
    out[..., :3] = rgba[iy, ix, :3]
    out[..., 3] = a
    return out


def ground_speed(cells, anchor_y, fps, facing):
    """原地走路、跑步时，踩在地上的爪子往后挪的速度（单位/秒）。

    猫在屏幕上移动得和这个一样快，脚才像踩在地上，不会打滑。做法：取贴地的一小条，
    找出里面的爪子，逐帧配对，往身后方向挪动的那些就是踩着地的爪子，取它们速度的中位数。
    """
    back = 1 if facing == 'left' else -1  # 朝左走时，踩地的爪子往右（+x）挪
    ay = int(round(anchor_y))
    band = max(3, int(0.04 * OUT_UNIT))
    paws = []
    for c in cells:
        strip = np.asarray(c)[max(0, ay - band):ay + 2, :, 3] > 128
        lab, n = ndimage.label(strip)
        paws.append([np.nonzero(lab == i)[1].mean() for i in range(1, n + 1)])
    moves = []
    for k, xs in enumerate(paws):
        nxt = paws[(k + 1) % len(paws)]
        for x in xs:
            if nxt:
                d = (min(nxt, key=lambda y: abs(y - x)) - x) * back
                if 0.5 < d < 0.12 * OUT_UNIT:
                    moves.append(d)
    if len(moves) < 4:
        return None
    return float(np.median(moves)) * fps / OUT_UNIT


def crossfade(cells, boxes, m):
    """把最后 m 帧叠化到开头 m 帧上，循环缩短 m 帧：播完最后一帧接回第一帧时，画面是连着的。

    新的第 k 帧（k < m）= 原来倒数第 m-k 帧 和 原来第 k 帧 按 (m-k)/(m+1) : (k+1)/(m+1) 混合。
    在预乘透明度下混合，半透明的边缘不会发黑。
    """
    n = len(cells)
    if n < 3 * m + 1:
        return cells, boxes
    arr = [np.asarray(c, np.float32) for c in cells]

    def premul(x):
        return np.dstack([x[..., :3] * x[..., 3:] / 255, x[..., 3]])

    out, out_boxes = list(cells[:n - m]), [list(b) for b in boxes[:n - m]]
    for k in range(m):
        w = (k + 1) / (m + 1)
        mix = premul(arr[n - m + k]) * (1 - w) + premul(arr[k]) * w
        a = mix[..., 3:]
        rgb = np.where(a > 0, mix[..., :3] * 255 / np.maximum(a, 1e-3), 0)
        out[k] = Image.fromarray(np.clip(np.dstack([rgb, a]), 0, 255).astype(np.uint8))
        b1, b2 = boxes[n - m + k], boxes[k]
        out_boxes[k] = [min(b1[0], b2[0]), min(b1[1], b2[1]), max(b1[2], b2[2]), max(b1[3], b2[3])]
    return out, out_boxes


def pack(cells):
    cw, ch = cells[0].size
    n = len(cells)
    cols = max(1, min(math.ceil(math.sqrt(n * ch / cw)), MAX_SHEET_W // (cw + GUTTER), n))
    rows = math.ceil(n / cols)
    sheet = Image.new('RGBA', (cols * (cw + GUTTER), rows * (ch + GUTTER)), (0, 0, 0, 0))
    for k, c in enumerate(cells):
        sheet.paste(c, ((k % cols) * (cw + GUTTER), (k // cols) * (ch + GUTTER)))
    return Image.fromarray(bleed(np.asarray(sheet))), cols


def preview(cells, anchor, fps, loop, path):
    cw, ch = cells[0].size
    bg = Image.new('RGB', (cw + 40, ch + 40), (236, 238, 242))
    frames = []
    for c in cells:
        f = bg.copy()
        y = int(20 + anchor[1])
        f.paste((200, 204, 212), (0, y, f.width, y + 2))  # 地面线
        f.paste(c, (20, 20), c)
        frames.append(f)
    durs = [round(1000 / fps)] * len(frames)
    if not loop:
        durs[-1] = 800
    frames[0].save(path, save_all=True, append_images=frames[1:], duration=durs, loop=0, disposal=1)


# ---------- 主流程 ----------

def clip_name(path):
    stem = path.stem.lower()
    if stem in CLIPS:
        return stem
    m = re.match(r'([a-z]+)[-_ ]', stem)
    return m.group(1) if m and m.group(1) in CLIPS else None


def parse_trim(text, fps, n):
    a, _, b = text.partition(':')
    s = round(float(a) * fps) if a else 0
    e = round(float(b) * fps) if b else n
    return max(0, s), min(n, e)


def import_clip(path, name, opts):
    spec = CLIPS[name]
    info = video_info(path)
    src_fps = float(info['fps'])
    w, h = info['size']
    print(f'\n[{name}] {spec["title"]}  ←  {path.name}  ({w}x{h}, {src_fps:g} fps)')

    feat = features(path)
    n = len(feat)
    s, e = parse_trim(opts.trim, src_fps, n) if opts.trim else (0, n)
    loop = spec['loop']
    fps_out = opts.fps or DEFAULT_FPS

    if loop:
        if opts.no_loop_search:
            i, j, score = s, e - 1, float('nan')
        else:
            i, j, score = find_loop(feat[s:e], src_fps, *spec['loop_len'], spec.get('cycle', False))
            i, j = i + s, j + s
        dur = (j - i) / src_fps
        n_out = max(2, round(dur * fps_out))
        src_idx = [i + int(k * (j - i) / n_out) for k in range(n_out)]
        print(f'  循环段 {i / src_fps:.2f}s ~ {j / src_fps:.2f}s，共 {dur:.2f}s（接缝分数 {score:.2f}，越小越顺，<2 很好）')
        extra = [j]
    else:
        if not opts.trim:
            a, b = trim_still(feat[s:e])
            s, e = s + a, s + b
        native = (e - s) / src_fps
        lo, hi = spec['duration']
        dur = opts.duration or min(max(native, lo), hi)
        n_out = max(2, round(dur * fps_out))
        src_idx = [s + round(k * (e - 1 - s) / (n_out - 1)) for k in range(n_out)]
        speed = native / dur
        note = '' if abs(speed - 1) < 0.03 else f'，播放速度 ×{speed:.2f}'
        print(f'  动作段 {s / src_fps:.2f}s ~ {e / src_fps:.2f}s，原长 {native:.2f}s → {dur:.2f}s{note}')
        extra = []

    frames = grab(path, set(src_idx) | set(FIRST_FRAMES) | set(extra))

    keyer = None
    if opts.key in ('auto', 'green'):
        gk = GreenKey(frames[0])
        if gk.usable:
            keyer = gk
            print(f'  绿幕颜色 RGB{tuple(int(v) for v in gk.key)}')
        elif opts.key == 'green':
            sys.exit(f'  背景不像绿幕（颜色 {gk.key.astype(int)}），可以试试 --key rembg')
        else:
            print('  背景不像绿幕，改用 AI 抠图（较慢）')
    if keyer is None:
        keyer = RembgKey()

    keyed = {}
    for k, idx in enumerate(sorted(frames)):
        keyed[idx] = keyer(frames[idx])
        print(f'\r  抠图 {k + 1}/{len(frames)}', end='', flush=True)
    print()

    # 尺寸：视频的第一帧就是首尾帧那个姿势，按它在首尾帧里应有的大小换算
    # （有的工具会把 1:1 的首帧裁切、缩放成 16:9，所以不能按画面高度算）
    sprites = json.loads((SPRITES / 'sprites.json').read_text(encoding='utf-8'))
    kf = spec['keyframe']
    expect = (sprites[kf]['h'] - 2 * SPRITE_PAD) * sprite_scale(kf, sprites['front']['h'])  # 首尾帧里猫的高度（单位）
    firsts = [bbox(keyed[i]) for i in FIRST_FRAMES if i in keyed]
    firsts = [b for b in firsts if b]
    if opts.cat_height:
        unit_src = opts.cat_height
    elif opts.scale_by == 'frame' or not firsts:
        unit_src = UNIT_FRAC * h
    else:
        first_h = float(np.median([b[3] - b[1] for b in firsts]))
        unit_src = first_h / expect
        print(f'  按第一帧定尺寸：猫高 {first_h:.0f}px → 坐姿正视图 {unit_src:.0f}px')
        b0 = firsts[0]
        aspect = (b0[2] - b0[0]) / (b0[3] - b0[1])
        kf_aspect = sprites[kf]['w'] / sprites[kf]['h']
        if abs(aspect / kf_aspect - 1) > 0.3:
            print(f'  ⚠ 第一帧的样子和首尾帧不太像（宽高比 {aspect:.2f}，首尾帧 {kf_aspect:.2f}），尺寸可能不准，'
                  f'看看预览，不对就用 --cat-height 指定')
    scale = OUT_UNIT / unit_src

    boxes = [bbox(keyed[idx]) for idx in src_idx]
    if any(b is None for b in boxes):
        sys.exit('  有的帧里没找到猫，检查一下视频；背景不是纯绿的话试试 --key rembg')
    cx = np.array([(b[0] + b[2]) / 2 for b in boxes])
    bottoms = np.array([b[3] for b in boxes])

    # 循环段首尾位置有偏差（猫慢慢挪了位置）时，均匀地拉回来，循环才不会跳。
    # 偏差用整个轮廓对齐来量，不看外框中心：尾巴一甩外框就变了，身体其实没动
    shift = np.zeros((len(src_idx), 2))
    if loop and bbox(keyed[extra[0]]):
        drift = np.array(align_shift(keyed[src_idx[0]][..., 3], keyed[extra[0]][..., 3]), float)
        shift = -np.outer(np.arange(len(src_idx)) / len(src_idx), drift)
        if np.abs(drift).max() > 2:
            print(f'  修正循环里的位置漂移 {drift.round(1).tolist()} 像素')

    anchor_x = float(np.median(cx))
    ground = float(np.percentile(bottoms, 90))
    x0 = min(b[0] + sh[0] for b, sh in zip(boxes, shift)) - PAD
    y0 = min(b[1] + sh[1] for b, sh in zip(boxes, shift)) - PAD
    x1 = max(b[2] + sh[0] for b, sh in zip(boxes, shift)) + PAD
    y1 = max(b[3] + sh[1] for b, sh in zip(boxes, shift)) + PAD
    cw, ch = round((x1 - x0) * scale), round((y1 - y0) * scale)

    cells = []
    for idx, sh in zip(src_idx, shift):
        img = Image.fromarray(keyed[idx]).convert('RGBa')
        box = (x0 - sh[0], y0 - sh[1], x1 - sh[0], y1 - sh[1])
        cells.append(img.resize((cw, ch), Image.LANCZOS, box=box).convert('RGBA'))
    # 每帧猫的外框（格子内坐标），页面按它放特效：比如吓一跳时惊吓线要跟着头，而不是飘在跳起来的最高处
    frame_boxes = [[round((b[0] + sh[0] - x0) * scale), round((b[1] + sh[1] - y0) * scale),
                    round((b[2] + sh[0] - x0) * scale), round((b[3] + sh[1] - y0) * scale)]
                   for b, sh in zip(boxes, shift)]

    speed = None
    if spec.get('moves'):
        speed = ground_speed(cells, (ground - y0) * scale, n_out / dur, opts.facing or spec['facing'])
    if speed:
        print(f'  踩地的爪子往后挪 {speed:.3f} 单位/秒（屏幕上约 {speed * 150:.0f} 像素/秒），播放时按猫的实际速度调快慢')

    if loop and not opts.no_crossfade and score > CROSSFADE_ABOVE:
        cells, frame_boxes = crossfade(cells, frame_boxes, max(2, round(CROSSFADE_TIME * fps_out)))
        dur *= len(cells) / n_out
        n_out = len(cells)
        print(f'  接缝不够顺，最后 {CROSSFADE_TIME}s 和开头叠化过渡，循环缩短到 {dur:.2f}s')

    sheet, cols = pack(cells)
    out_dir = Path(opts.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    sheet.save(out_dir / f'{name}.webp', 'WEBP', quality=92, method=4, alpha_quality=100)
    anchor = ((anchor_x - x0) * scale, (ground - y0) * scale)
    (out_dir / 'preview').mkdir(exist_ok=True)
    preview(cells, anchor, n_out / dur, loop, out_dir / 'preview' / f'{name}.gif')

    entry = {
        'file': f'{name}.webp',
        'frames': n_out,
        'cols': cols,
        'cellW': cw,
        'cellH': ch,
        'gutter': GUTTER,
        'fps': round(n_out / dur, 4),
        'duration': round(dur, 3),
        'loop': loop,
        'anchorX': round(anchor[0], 1),
        'anchorY': round(anchor[1], 1),
        'unit': OUT_UNIT,
        'facesLeft': (opts.facing or spec['facing']) == 'left',
        'boxes': frame_boxes,
        **({'groundSpeed': round(speed, 4)} if speed else {}),
        'source': path.name,
        'sourceMtime': int(path.stat().st_mtime),
    }
    meta = _load(out_dir)
    meta[name] = entry
    _save(out_dir, meta)
    kb = (out_dir / f'{name}.webp').stat().st_size // 1024
    print(f'  完成：{n_out} 帧 {cw}x{ch}，{entry["fps"]:g} fps，{"循环" if loop else "播一遍"}，{kb} KB'
          f'  预览 {out_dir / "preview" / (name + ".gif")}')
    return entry


def _load(d):
    p = Path(d) / 'clips.json'
    return json.loads(p.read_text(encoding='utf-8')) if p.exists() else {}


def _save(d, meta):
    (Path(d) / 'clips.json').write_text(json.dumps(meta, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def list_clips():
    meta = _load(CLIP_DIR)
    for name, spec in CLIPS.items():
        m = meta.get(name)
        state = f'已导入（{m["frames"]} 帧，{m["duration"]}s，来自 {m["source"]}）' if m else '—'
        print(f'  第{spec["batch"]}批  {name:10s} {spec["title"]:6s} {state}')
    for name in meta:
        if name not in CLIPS:
            print(f'  其他    {name}')


def remove_clip(name):
    meta = _load(CLIP_DIR)
    if name not in meta:
        sys.exit(f'没有叫 {name} 的片段')
    for p in (CLIP_DIR / meta[name]['file'], CLIP_DIR / 'preview' / f'{name}.gif'):
        p.unlink(missing_ok=True)
    del meta[name]
    _save(CLIP_DIR, meta)
    print(f'已删除 {name}，猫会改回用单张图')


def main():
    ap = argparse.ArgumentParser(description='把绿幕视频导入成桌宠动画片段')
    ap.add_argument('video', nargs='?', type=Path)
    ap.add_argument('--as', dest='name', choices=sorted(CLIPS), help='片段名（默认取自文件名）')
    ap.add_argument('--all', action='store_true', help=f'导入 {RAW_DIR.relative_to(ROOT)} 里所有视频')
    ap.add_argument('--force', action='store_true', help='和 --all 一起用：导过的也重新导')
    ap.add_argument('--list', action='store_true')
    ap.add_argument('--remove', metavar='NAME')
    ap.add_argument('--trim', help='只用这段时间，如 0.5:4.2（秒）')
    ap.add_argument('--duration', type=float, help='一次性动作：强制变速到这么多秒')
    ap.add_argument('--fps', type=float, help=f'输出帧率（默认 {DEFAULT_FPS}）')
    ap.add_argument('--cat-height', type=float, help='视频里坐姿正视图应有的高度（像素），尺寸不对时用')
    ap.add_argument('--scale-by', choices=['first', 'frame'], default='first',
                    help='定尺寸的方法：first 按第一帧和首尾帧对齐（默认）；frame 按画面高度（首尾帧原样没被裁切时）')
    ap.add_argument('--key', choices=['auto', 'green', 'rembg'], default='auto', help='抠图方式')
    ap.add_argument('--facing', choices=['left', 'right', 'front'], help='视频里猫朝哪边（默认按规格）')
    ap.add_argument('--no-loop-search', action='store_true', help='循环动作直接用整段')
    ap.add_argument('--no-crossfade', action='store_true', help='循环接缝不顺时也不叠化过渡')
    ap.add_argument('--out', default=str(CLIP_DIR), help=argparse.SUPPRESS)
    opts = ap.parse_args()

    if opts.list:
        return list_clips()
    if opts.remove:
        return remove_clip(opts.remove)
    if opts.all:
        # 认名字：文件名以动作名开头（walk.mp4、walk-2.mp4），或者以前用 --as 导入过（clips.json 里记着来源）
        meta = _load(CLIP_DIR)
        imported_from = {m['source']: name for name, m in meta.items()}
        latest, unknown = {}, []
        for p in sorted(RAW_DIR.glob('*')):
            if p.suffix.lower() not in VIDEO_EXT:
                continue
            name = clip_name(p) or imported_from.get(p.name)
            if not name:
                unknown.append(p.name)
            elif name not in latest or p.stat().st_mtime > latest[name].stat().st_mtime:
                latest[name] = p
        for u in unknown:
            print(f'认不出是哪个动作，跳过：{u}（改成以动作名开头的文件名，或单独导入并加 --as 动作名）')
        if not latest:
            sys.exit(f'{RAW_DIR} 里没有能认出名字的视频（文件名要以片段名开头，如 walk.mp4）')
        for name, p in latest.items():
            m = meta.get(name)
            if not opts.force and m and m['source'] == p.name and m['sourceMtime'] == int(p.stat().st_mtime):
                print(f'[{name}] 已是最新，跳过')
                continue
            import_clip(p, name, opts)
        return
    if not opts.video:
        ap.print_help()
        return
    name = opts.name or clip_name(opts.video)
    if not name:
        sys.exit(f'认不出片段名：{opts.video.name}，用 --as 指定，可选：{", ".join(CLIPS)}')
    import_clip(opts.video, name, opts)


if __name__ == '__main__':
    main()
