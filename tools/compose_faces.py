"""把设定图第二行的表情头像（只有头和胸口）接到正视图的身体上，合成全身表情帧。

设定图里没有“打哈欠”，先用“开心”（闭眼张嘴）的头当哈欠脸，第 5 步再换正式素材。

做法：
  1. 在一系列缩放比例和位置里，比对表情头像和正视图的头部轮廓（耳朵、头顶、脸颊），
     找到重合度（IoU）最高的那一组；
  2. 轮廓完全沿用正视图（不会出现头像胸口截断的痕迹），只把下巴以上、轮廓以内的像素
     换成表情头像的，下巴处上下各 BAND 像素渐变过渡。

用法（先跑 cut_sprites.py）:
    .venv\\Scripts\\python.exe tools\\compose_faces.py [--debug 输出目录]
"""

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.signal import fftconvolve

ROOT = Path(__file__).resolve().parent.parent
SPRITES = ROOT / "assets" / "sprites"

# 输出名 → 用哪张表情头像
FACES = {
    "front_yawn": "happy",
    "front_happy": "happy",
    "front_surprised": "surprised",
    "front_angry": "angry",
    "front_curious": "curious",
}

HEAD_ROWS = 0.70  # 只用表情头像上面这部分（头）来对齐，下面的胸口截断处不参与
CHIN = 0.60  # 正视图高度的这个位置大约是下巴，以上换成表情脸
BAND = 16  # 下巴处渐变过渡的半宽（像素，正视图坐标）


def load(name):
    return np.asarray(Image.open(SPRITES / f"{name}.png").convert("RGBA")).astype(np.float32) / 255.0


def resize(rgba, s):
    h, w = rgba.shape[:2]
    img = Image.fromarray((rgba * 255).astype(np.uint8), "RGBA")
    img = img.resize((max(1, round(w * s)), max(1, round(h * s))), Image.LANCZOS)
    return np.asarray(img).astype(np.float32) / 255.0


def best_offset(front_mask, head_mask):
    """head_mask 在 front_mask 上滑动，返回 IoU 最高的位置 (x, y, iou)。允许部分越界。"""
    hh, hw = head_mask.shape
    pad = np.pad(front_mask, ((hh, hh), (hw, hw)))
    inter = fftconvolve(pad, head_mask[::-1, ::-1], mode="valid")
    area_f = fftconvolve(pad, np.ones_like(head_mask), mode="valid")
    area_h = head_mask.sum()
    iou = inter / np.maximum(area_h + area_f - inter, 1e-6)
    iy, ix = np.unravel_index(np.argmax(iou), iou.shape)
    return ix - hw, iy - hh, float(iou[iy, ix])


def align(front, bust):
    """返回 (缩放, x, y, iou)：表情头像缩放后左上角放在正视图的 (x, y)。先粗搜再细搜。"""
    front_mask = (front[..., 3] > 0.5).astype(np.float32)
    best = None
    for s in np.arange(1.0, 1.7, 0.02):
        b = resize(bust, s)
        head = (b[: int(b.shape[0] * HEAD_ROWS), :, 3] > 0.5).astype(np.float32)
        x, y, iou = best_offset(front_mask, head)
        if best is None or iou > best[3]:
            best = (s, x, y, iou)
    s0 = best[0]
    for s in np.arange(s0 - 0.02, s0 + 0.021, 0.004):
        b = resize(bust, s)
        head = (b[: int(b.shape[0] * HEAD_ROWS), :, 3] > 0.5).astype(np.float32)
        x, y, iou = best_offset(front_mask, head)
        if iou > best[3]:
            best = (s, x, y, iou)
    return best


def compose(front, bust, s, x, y):
    h, w = front.shape[:2]
    b = resize(bust, s)
    # 把表情头像放进和正视图一样大的画布
    placed = np.zeros_like(front)
    bh, bw = b.shape[:2]
    x0, y0 = max(x, 0), max(y, 0)
    x1, y1 = min(x + bw, w), min(y + bh, h)
    placed[y0:y1, x0:x1] = b[y0 - y : y1 - y, x0 - x : x1 - x]

    # 换脸权重：下巴以上 1，以下 0，中间渐变；表情头像透明的地方（比如耳朵没对齐处）保留正视图
    chin_y = h * CHIN
    rows = np.arange(h, dtype=np.float32)
    wgt = np.clip((chin_y + BAND - rows) / (2 * BAND), 0, 1)[:, None, None]
    k = wgt * placed[..., 3:4]

    rgb = front[..., :3] * (1 - k) + placed[..., :3] * k
    out = np.concatenate([rgb, front[..., 3:4]], axis=-1)  # 轮廓沿用正视图
    return Image.fromarray((np.clip(out, 0, 1) * 255).astype(np.uint8), "RGBA")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--debug", help="把对齐结果和合成图存到这个目录，方便检查")
    args = parser.parse_args()

    meta_path = SPRITES / "sprites.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    front = load("front")

    for out_name, face in FACES.items():
        bust = load(face)
        s, x, y, iou = align(front, bust)
        img = compose(front, bust, s, x, y)
        bbox = img.getchannel("A").getbbox()
        img.save(SPRITES / f"{out_name}.png")
        meta[out_name] = {"file": f"{out_name}.png", "w": img.width, "h": img.height}
        print(f"{out_name:16s} <- {face:10s} scale={s:.3f} at=({x},{y}) iou={iou:.3f} bbox={bbox}")

    meta_path.write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")

    if args.debug:
        d = Path(args.debug)
        d.mkdir(parents=True, exist_ok=True)
        names = ["front"] + list(FACES)
        ims = [Image.open(SPRITES / f"{n}.png") for n in names]
        board = Image.new("RGBA", (sum(i.width for i in ims) + 10 * len(ims), max(i.height for i in ims)), (40, 44, 52, 255))
        xo = 0
        for im in ims:
            board.paste(im, (xo, board.height - im.height), im)
            xo += im.width + 10
        board.save(d / "faces.png")
        print("debug:", d / "faces.png")


if __name__ == "__main__":
    main()
