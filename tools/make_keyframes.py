"""生成给 Google Flow / 即梦 / 可灵用的首尾帧图片：assets/clips/keyframes/<片段名>.png

每张图把对应的姿势按统一比例放在纯绿背景上（规格见 clip_spec.py），
生成视频时首帧、尾帧都上传这同一张图，动作就能首尾相接。
过渡动作（转身坐下、趴下）首尾是两个姿势，生成两张：<片段名>-first.png 和 <片段名>-last.png。

已经有的图不会覆盖（可能是你重新画过的高清版），要重新生成加 --force。

用法：
    .\\.venv\\Scripts\\python.exe tools\\make_keyframes.py [--force]
"""

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

from clip_spec import BG, CANVAS, CLIPS, GROUND_FRAC, KEYFRAME_W, UNIT_FRAC, sprite_scale

ROOT = Path(__file__).resolve().parent.parent
SPRITES = ROOT / 'assets' / 'sprites'
OUT = ROOT / 'assets' / 'clips' / 'keyframes'


def solid_alpha(img):
    """抠图时有些地方（尾巴尖、耳朵）留成了半透明，放到绿底上会透出绿色，这里把轮廓内部补成不透明。"""
    a = np.array(img)
    alpha = a[..., 3]
    inside = ndimage.binary_fill_holes(alpha > 24)
    inside = ndimage.binary_erosion(inside, iterations=2)
    alpha[inside] = 255
    return Image.fromarray(a)


def cat_layer(sprite_name, meta):
    """返回放大好的猫（透明背景）、它在画面里的左上角位置、放大倍数。"""
    img = solid_alpha(Image.open(SPRITES / meta[sprite_name]['file']).convert('RGBA'))
    unit = UNIT_FRAC * CANVAS
    s = unit * sprite_scale(sprite_name, meta['front']['h'])
    w, h = round(img.width * s), round(img.height * s)
    # 预乘透明度再缩放，边缘不会发黑或发白
    big = img.convert('RGBa').resize((w, h), Image.LANCZOS).convert('RGBA')
    if s > 1.3:
        # 放大得多的（设定图第三行）稍微锐化一下，只锐化轮廓里面，免得边缘出现亮边
        sharp = big.filter(ImageFilter.UnsharpMask(radius=2, percent=70, threshold=2))
        inner = ndimage.binary_erosion(np.array(big)[..., 3] > 250, iterations=3)
        merged = np.array(big)
        merged[inner, :3] = np.array(sharp)[inner, :3]
        big = Image.fromarray(merged)
    return big, (round(CANVAS / 2 - w / 2), round(GROUND_FRAC * CANVAS - h)), s


def place(sprite_name, meta, flip=False):
    """猫放在 16:9 的绿底中间（cat_layer 给的位置按正方形画面算，这里横向挪到中间）。flip=True 时水平镜像。"""
    big, (x, y), s = cat_layer(sprite_name, meta)
    if flip:
        big = big.transpose(Image.FLIP_LEFT_RIGHT)
    canvas = Image.new('RGBA', (KEYFRAME_W, CANVAS), BG + (255,))
    canvas.alpha_composite(big, (x + (KEYFRAME_W - CANVAS) // 2, y))
    return canvas.convert('RGB'), s


def keyframe_files(name, spec):
    """这个片段要生成哪几张图：[(文件名, 用哪个姿势, 是否水平镜像)]"""
    if spec.get('last'):
        return [
            (f'{name}-first.png', spec['keyframe'], False),
            (f'{name}-last.png', spec['last'], bool(spec.get('last_flip'))),
        ]
    return [(f'{name}.png', spec['keyframe'], False)]


def main():
    ap = argparse.ArgumentParser(description='生成首尾帧图片')
    ap.add_argument('--force', action='store_true', help='已经有的图也重新生成（会覆盖你改过的图）')
    opts = ap.parse_args()

    meta = json.loads((SPRITES / 'sprites.json').read_text(encoding='utf-8'))
    OUT.mkdir(parents=True, exist_ok=True)
    made = kept = 0
    for name, spec in CLIPS.items():
        for file, sprite, flip in keyframe_files(name, spec):
            if (OUT / file).exists() and not opts.force:
                kept += 1
                continue
            img, s = place(sprite, meta, flip=flip)
            img.save(OUT / file)
            made += 1
            suffix = '（水平镜像）' if flip else ''
            print(f'{file:20s} ← {sprite:14s} 放大 {s:.2f} 倍{suffix}')
    note = f'，{kept} 张已经有了没动（要重新生成加 --force）' if kept else ''
    print(f'生成了 {made} 张首尾帧{note}：{OUT}')


if __name__ == '__main__':
    main()
