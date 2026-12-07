"""从角色设定图里把每个姿势抠成透明 PNG，作为第一版占位素材。

用法（在项目根目录）:
    .venv\\Scripts\\python.exe tools\\cut_sprites.py [--model isnet-general-use]

输出:
    assets/sprites/<姿势>.png      去背景并裁到最小边界的单帧
    assets/sprites/sprites.json    每张图的尺寸
    assets/icons/tray*.png         托盘图标（猫头）
"""

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image
from rembg import new_session, remove
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
SHEET = ROOT / "assets" / "reference" / "character-sheet.webp"
OUT = ROOT / "assets" / "sprites"
ICONS = ROOT / "assets" / "icons"

# 设定图 1536x1024 上每个姿势的大致框 (左, 上, 右, 下)，避开下方的文字标签。
# 线框参考和右下角色板不需要。
BOXES = {
    # 第一行：三视图
    "front": (40, 0, 380, 398),
    "side": (400, 0, 830, 398),
    "back": (830, 0, 1160, 398),
    # 第二行：表情
    "curious": (20, 430, 300, 686),
    "happy": (320, 430, 590, 686),
    "surprised": (610, 430, 880, 686),
    "sleep": (900, 430, 1190, 686),
    "angry": (1210, 430, 1470, 686),
    # 第三行：动作
    "walk": (20, 714, 260, 968),
    "run": (280, 714, 540, 968),
    "jump": (560, 714, 830, 968),
    "stretch": (860, 714, 1110, 968),
    "play": (1140, 714, 1430, 968),
}

ALPHA_FLOOR = 24      # 低于这个透明度的像素直接清零（去掉残留的地面阴影雾）
MERGE_RADIUS = 3     # 相距这么近的碎块（胡须、毛尖）算作猫身体的一部分
PAD = 2


def drop_yellow_marks(rgba: np.ndarray) -> np.ndarray:
    """去掉设定图里贴着猫的黄色“惊讶线”。猫身上没有黄色（粉色的绿、蓝通道差不多），可以放心按颜色删。
    外扩 2 像素，把黄色和背景混出来的脏边一起去掉。
    只删挨着透明背景的那几团；画在猫身上的（比如“玩耍”头顶那道）删了会留洞，保留。"""
    r, g, b = (rgba[..., i].astype(int) for i in range(3))
    alpha = rgba[..., 3]
    yellow = (r > 150) & (g - b > 35) & (r - b > 60) & (alpha > 0)
    yellow = ndimage.binary_dilation(yellow, iterations=2) & (alpha > 0)
    labels, count = ndimage.label(yellow)
    outside = alpha == 0
    rgba = rgba.copy()
    for i in range(1, count + 1):
        blob = labels == i
        if (ndimage.binary_dilation(blob, iterations=1) & outside).any():
            # 黄线外圈还有一圈半透明的光晕，一起去掉
            halo = ndimage.binary_dilation(blob, iterations=6) & (alpha < 230)
            rgba[..., 3][blob | halo] = 0
    return rgba


def keep_main_body(rgba: np.ndarray) -> np.ndarray:
    """只保留面积最大的那一团（猫本体），去掉黄色特效线、阴影等零散碎块。"""
    alpha = rgba[..., 3]
    solid = alpha > 0
    if not solid.any():
        return rgba
    grown = ndimage.binary_dilation(solid, iterations=MERGE_RADIUS)
    labels, count = ndimage.label(grown)
    if count > 1:
        sizes = ndimage.sum(solid, labels, index=range(1, count + 1))
        main = labels == (int(np.argmax(sizes)) + 1)
        rgba = rgba.copy()
        rgba[..., 3] = np.where(main, alpha, 0)
    return rgba


def trim(img: Image.Image) -> Image.Image:
    box = img.getchannel("A").getbbox()
    if box is None:
        return img
    l, t, r, b = box
    w, h = img.size
    return img.crop((max(l - PAD, 0), max(t - PAD, 0), min(r + PAD, w), min(b + PAD, h)))


def make_tray_icons(front: Image.Image) -> None:
    """把正视图的上半部分（猫头）裁成方形托盘图标。"""
    ICONS.mkdir(parents=True, exist_ok=True)
    w, h = front.size
    head = front.crop((0, 0, w, int(h * 0.62)))
    head = trim(head)
    side = max(head.size)
    square = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    square.paste(head, ((side - head.width) // 2, (side - head.height) // 2), head)
    for size, name in ((16, "tray.png"), (32, "tray@2x.png"), (256, "icon-256.png")):
        square.resize((size, size), Image.LANCZOS).save(ICONS / name)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default="isnet-general-use")
    parser.add_argument("--preview", help="把所有姿势拼在深色底上存成一张预览图")
    args = parser.parse_args()

    sheet = Image.open(SHEET).convert("RGB")
    session = new_session(args.model)
    OUT.mkdir(parents=True, exist_ok=True)

    meta = {}
    results = {}
    for name, box in BOXES.items():
        crop = sheet.crop(box)
        cut = remove(crop, session=session).convert("RGBA")
        arr = np.array(cut)
        arr[..., 3] = np.where(arr[..., 3] < ALPHA_FLOOR, 0, arr[..., 3])
        arr = drop_yellow_marks(arr)
        arr = keep_main_body(arr)
        sprite = trim(Image.fromarray(arr, "RGBA"))
        sprite.save(OUT / f"{name}.png")
        meta[name] = {"file": f"{name}.png", "w": sprite.width, "h": sprite.height}
        results[name] = sprite
        print(f"{name:10s} {sprite.width}x{sprite.height}")

    (OUT / "sprites.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
    make_tray_icons(results["front"])

    if args.preview:
        cols, cell = 5, 320
        rows = (len(results) + cols - 1) // cols
        board = Image.new("RGBA", (cols * cell, rows * cell), (40, 44, 52, 255))
        for i, sprite in enumerate(results.values()):
            x, y = (i % cols) * cell, (i // cols) * cell
            s = sprite.copy()
            s.thumbnail((cell - 10, cell - 10))
            board.paste(s, (x + (cell - s.width) // 2, y + cell - 5 - s.height), s)
        board.save(args.preview)
        print("preview:", args.preview)


if __name__ == "__main__":
    main()
