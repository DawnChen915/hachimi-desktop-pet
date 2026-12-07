"""导入工具的自测：用设定图里的猫合成几段“假的”绿幕视频，导入后检查结果。

    .\\.venv\\Scripts\\python.exe tools\\test_import_clip.py
    .\\.venv\\Scripts\\python.exe tools\\test_import_clip.py --keep D:\\某个目录   # 留下合成的视频和导入结果

合成的视频故意带上真实视频常见的毛病：背景有噪点和明暗渐变、开头结尾停顿、
角落有水印、H.264 压缩（色度减半，边缘会混进绿色）、脚下有影子、
被改成 16:9 并放大了（猫在画面里的大小和首尾帧不一样）。
"""

import argparse
import json
import math
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

import imageio_ffmpeg
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parent))
import import_clip  # noqa: E402
from clip_spec import CANVAS, OUT_UNIT, sprite_scale  # noqa: E402
from make_keyframes import SPRITES, cat_layer  # noqa: E402

rng = np.random.default_rng(7)
results = []


def check(name, ok, detail=''):
    results.append(ok)
    print(f'[test] {"PASS" if ok else "FAIL"} {name}{"  (" + detail + ")" if detail else ""}')


def background(shadow=None):
    g = np.linspace(242, 255, CANVAS)[:, None] * np.ones((1, CANVAS))
    bg = np.dstack([np.full_like(g, 6), g, np.full_like(g, 10)])
    img = Image.fromarray(np.clip(bg, 0, 255).astype(np.uint8))
    if shadow:  # 脚下一圈暗绿色的影子 (x0, y0, x1, y1)
        mask = Image.new('L', img.size, 0)
        ImageDraw.Draw(mask).ellipse(shadow, fill=170)
        mask = mask.filter(ImageFilter.GaussianBlur(6))
        img = Image.composite(Image.new('RGB', img.size, (4, 120, 8)), img, mask)
    d = ImageDraw.Draw(img)
    d.rectangle((CANVAS - 190, CANVAS - 70, CANVAS - 30, CANVAS - 30), fill=(250, 250, 250))  # 假水印
    d.text((CANVAS - 175, CANVAS - 60), 'AI VIDEO', fill=(90, 90, 90))
    return img


def render(layer, pos, bg, dx=0.0, dy=0.0, angle=0.0, sy=1.0):
    """把猫以脚底中点为基准平移、旋转、竖向拉伸后画到背景上，同时返回真实的透明度。"""
    w, h = layer.size
    img = layer
    if sy != 1.0:
        img = img.resize((w, round(h * sy)), Image.LANCZOS)
    big = Image.new('RGBA', (CANVAS, CANVAS), (0, 0, 0, 0))
    big.alpha_composite(img, (pos[0], pos[1] + h - img.height))
    foot = (pos[0] + w / 2, pos[1] + h)
    big = big.rotate(angle, resample=Image.BICUBIC, center=foot, translate=(dx, dy))
    frame = bg.convert('RGBA')
    frame.alpha_composite(big)
    arr = np.asarray(frame.convert('RGB')).astype(np.float32)
    arr += rng.normal(0, 3, arr.shape)
    return np.clip(arr, 0, 255).astype(np.uint8), np.asarray(big)[..., 3]


def write_video(path, frames, fps):
    size = (frames[0].shape[1], frames[0].shape[0])
    gen = imageio_ffmpeg.write_frames(str(path), size, fps=fps, codec='libx264',
                                      pix_fmt_out='yuv420p', quality=None, output_params=['-crf', '20'],
                                      macro_block_size=8)
    gen.send(None)
    for f in frames:
        gen.send(np.ascontiguousarray(f))
    gen.close()


def make_walk(path, meta):
    """走路：开头停 0.5 秒，然后周期 1 秒的颠步 4 秒，最后停 0.5 秒。24 fps。"""
    layer, pos, _ = cat_layer('walk', meta)
    bg = background()
    fps, frames, truth = 24, [], None
    for k in range(120):
        t = k / fps
        if 0.5 <= t < 4.5:
            ph = (t - 0.5) * 2 * math.pi  # 1 秒一个周期
            f, a = render(layer, pos, bg, dx=3 * math.sin(ph), dy=-10 * abs(math.sin(ph)), angle=2 * math.sin(ph))
        else:
            f, a = render(layer, pos, bg)
        if k == 0:
            truth = a
        frames.append(f)
    write_video(path, frames, fps)
    return truth, layer


ZOOM = 1.3  # 打哈欠那段视频被放大、改成 16:9


def reframe(frame):
    """模拟视频工具把 1:1 的首帧放大后裁成 16:9：上下裁掉，左右补绿。"""
    big = Image.fromarray(frame).resize((round(CANVAS * ZOOM),) * 2, Image.BICUBIC)
    top = round(CANVAS * ZOOM * 0.92) - CANVAS  # 脚底留在画面里
    big = big.crop((0, top, big.width, top + CANVAS))
    out = Image.new('RGB', (1920, CANVAS), (6, 244, 10))
    out.paste(big, ((1920 - big.width) // 2, 0))
    return np.asarray(out)


def make_yawn(path, meta):
    """打哈欠：停 0.6 秒，身子抻高再回来 2 秒，停 0.6 秒。30 fps。脚下有影子，画面被放大改成 16:9。"""
    layer, pos, _ = cat_layer('front', meta)
    w, h = layer.size
    foot_y = pos[1] + h
    bg = background(shadow=(pos[0] - 30, foot_y - 14, pos[0] + w + 30, foot_y + 16))
    fps, frames = 30, []
    for k in range(96):
        t = k / fps
        p = (t - 0.6) / 2.0
        sy = 1 + 0.08 * math.sin(math.pi * p) if 0 <= p <= 1 else 1.0
        frames.append(reframe(render(layer, pos, bg, sy=sy)[0]))
    write_video(path, frames, fps)


def frame_cell(sheet, entry, k):
    cw, ch, g, cols = entry['cellW'], entry['cellH'], entry['gutter'], entry['cols']
    x, y = (k % cols) * (cw + g), (k // cols) * (ch + g)
    return np.asarray(sheet.crop((x, y, x + cw, y + ch)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--keep', type=Path)
    args = ap.parse_args()
    work = args.keep or Path(tempfile.mkdtemp(prefix='clipstest-'))
    work.mkdir(parents=True, exist_ok=True)
    out = work / 'clips'
    meta = json.loads((SPRITES / 'sprites.json').read_text(encoding='utf-8'))
    opts = SimpleNamespace(trim=None, fps=None, duration=None, cat_height=None, key='auto', facing=None,
                           no_loop_search=False, no_crossfade=False, scale_by='first', out=str(out))

    # ---- 走路（循环） ----
    walk_mp4 = work / 'walk.mp4'
    truth_alpha, layer = make_walk(walk_mp4, meta)
    e = import_clip.import_clip(walk_mp4, 'walk', opts)
    check('循环长度找到 1 秒的步伐周期', abs(e['duration'] - 1.0) <= 0.05, f'{e["duration"]}s')
    check('循环帧数与帧率一致', e['frames'] == round(e['duration'] * e['fps']), f'{e["frames"]} 帧')
    check('侧视图记为朝左', e['facesLeft'] is True)

    # 抠图精度：直接在原分辨率上和真实透明度比
    first = next(import_clip.iter_frames(walk_mp4))
    keyed = import_clip.GreenKey(first)(first)
    a, t = keyed[..., 3] > 127, truth_alpha > 127
    iou = (a & t).sum() / (a | t).sum()
    check('抠图轮廓准确（IoU ≥ 0.97）', iou >= 0.97, f'IoU={iou:.3f}')
    check('水印被去掉', not keyed[CANVAS - 70:CANVAS - 30, CANVAS - 190:CANVAS - 30, 3].any())

    sheet = Image.open(out / e['file']).convert('RGBA')
    cells = [frame_cell(sheet, e, k) for k in range(e['frames'])]
    px = np.concatenate([c[c[..., 3] > 40][:, :3] for c in cells]).astype(int)
    green = (px[:, 1] - np.maximum(px[:, 0], px[:, 2])).clip(0).mean()
    check('没有绿边（猫身上平均“绿度” < 1.5）', green < 1.5, f'{green:.2f}')

    hs = [np.nonzero(c[..., 3].max(1) > 25)[0] for c in cells]
    bottoms = [r[-1] + 1 for r in hs]
    check('脚底对齐到锚点', abs(max(bottoms) - e['anchorY']) <= 3, f'最低点 {max(bottoms)} 锚点 {e["anchorY"]}')

    # ---- 打哈欠（一次性） ----
    yawn_mp4 = work / 'yawn.mp4'
    make_yawn(yawn_mp4, meta)
    y = import_clip.import_clip(yawn_mp4, 'yawn', opts)
    check('一次性动作去掉首尾停顿（约 2 秒）', 1.9 <= y['duration'] <= 2.4, f'{y["duration"]}s')
    check('一次性动作不循环', y['loop'] is False)
    sheet = Image.open(out / y['file']).convert('RGBA')
    ycells = [frame_cell(sheet, y, k) for k in range(y['frames'])]
    rows0 = np.nonzero(ycells[0][..., 3].max(1) > 25)[0]
    expect_h = (meta['front']['h'] - 2 * import_clip.SPRITE_PAD) * sprite_scale('front', meta['front']['h']) * OUT_UNIT
    got_h = rows0[-1] - rows0[0] + 1
    check('视频被放大、改成 16:9 后尺寸仍然统一', abs(got_h / expect_h - 1) < 0.03, f'期望 {expect_h:.0f}px，实际 {got_h}px')
    lowest = max(np.nonzero(c[..., 3].max(1) > 25)[0][-1] for c in ycells)
    check('脚下的影子被去掉', lowest <= y['anchorY'] + 2, f'最低的不透明像素 {lowest}，脚底 {y["anchorY"]}')
    h0 = np.nonzero(ycells[0][..., 3].max(1) > 25)[0]
    hm = np.nonzero(ycells[y['frames'] // 2][..., 3].max(1) > 25)[0]
    stretch = (hm[-1] - hm[0]) / (h0[-1] - h0[0])
    check('动作被完整保留（中间帧抻高约 8%）', 1.05 <= stretch <= 1.09, f'×{stretch:.3f}')

    # ---- 非绿幕识别 ----
    gray = np.full((200, 200, 3), 128, np.uint8)
    check('灰色背景不会被当成绿幕', not import_clip.GreenKey(gray).usable)

    failed = results.count(False)
    print(f'[test] {len(results) - failed}/{len(results)} 通过   结果在 {work}')
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
