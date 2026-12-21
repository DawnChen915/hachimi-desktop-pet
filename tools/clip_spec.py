"""动画片段的规格：make_keyframes.py（生成首尾帧）和 import_clip.py（导入视频）共用。

约定（首尾帧图片和导入时的换算都按这个来，改了要重新生成首尾帧）：
  - 画面高 CANVAS、宽 KEYFRAME_W（16:9，Google Flow 只有 16:9 和 9:16），纯绿背景 #00FF00
  - “单位高度” = 坐姿正视图（sprites 里的 front）的高度，占画面高度 UNIT_FRAC
  - 脚底在画面高度 GROUND_FRAC 处，猫水平居中
导入时按“画面高度 × UNIT_FRAC = 一个单位”换算尺寸，所有片段因此大小一致。
"""

CANVAS = 1080  # 画面高度
KEYFRAME_W = 1920  # 首尾帧图片的宽度
BG = (0, 255, 0)
UNIT_FRAC = 0.50
GROUND_FRAC = 0.85

# 设定图三行画得大小不一，放大回同一比例。与 src/renderer/renderer.js 的 ROW_SCALE 保持一致。
ROW_SCALE = {1: 1.0, 2: 1.25, 3: 2.05}
SPRITE_ROW = {
    'front': 1, 'side': 1, 'back': 1,
    'front_yawn': 1, 'front_happy': 1, 'front_surprised': 1, 'front_angry': 1, 'front_curious': 1,
    'curious': 2, 'happy': 2, 'surprised': 2, 'sleep': 2, 'angry': 2,
    'walk': 3, 'run': 3, 'jump': 3, 'stretch': 3, 'play': 3,
}

OUT_UNIT = 280  # 导入后一个单位多少像素（屏幕上约 150 CSS 像素，2 倍缩放的屏幕上正好不糊）
DEFAULT_FPS = 15

# loop：循环播放（True）还是播一遍停在最后一帧（False）
# cycle：循环里是不是很短的重复动作（走路、跑步）——找循环点时挑最短的好循环；否则挑最长的
# loop_len：循环片段的长度范围（秒）；duration：一次性动作的时长范围（秒），超出会变速
# facing：首尾帧里猫朝哪边（侧视图朝左；正视图、背视图不分左右，写 front）
# moves：原地走路、跑步这类会在屏幕上移动的动作，导入时量出爪子踩地的速度，播放时按猫的实际速度调快慢
# last：过渡动作的尾帧和首帧不是同一个姿势时，尾帧用哪张图（首帧用 keyframe）。
#       这种片段生成两张图：<名字>-first.png 和 <名字>-last.png；导入时照样按首帧定尺寸
CLIPS = {
    # 第一批：最常看到的
    'walk': dict(batch=1, title='走路', keyframe='walk', loop=True, cycle=True, loop_len=(0.6, 3.0), facing='left', moves=True),
    'run': dict(batch=1, title='奔跑', keyframe='run', loop=True, cycle=True, loop_len=(0.3, 2.0), facing='left', moves=True),
    'sit': dict(batch=1, title='坐着待机', keyframe='front', loop=True, cycle=False, loop_len=(2.0, 5.0), facing='front'),
    'sleep': dict(batch=1, title='睡觉', keyframe='sleep', loop=True, cycle=False, loop_len=(2.0, 5.0), facing='front'),
    'yawn': dict(batch=1, title='打哈欠', keyframe='front', loop=False, duration=(2.0, 3.5), facing='front'),
    'stretch': dict(batch=1, title='伸懒腰', keyframe='walk', loop=False, duration=(2.0, 3.5), facing='left'),
    # 第二批：互动反应
    'happy': dict(batch=2, title='开心', keyframe='front', loop=False, duration=(1.2, 2.2), facing='front'),
    'surprised': dict(batch=2, title='吓一跳', keyframe='front', loop=False, duration=(0.8, 1.6), facing='front'),
    'angry': dict(batch=2, title='生气', keyframe='front', loop=False, duration=(1.4, 2.6), facing='front'),
    'petted': dict(batch=2, title='被摸头', keyframe='front', loop=True, cycle=False, loop_len=(1.5, 5.0), facing='front'),
    'eat': dict(batch=2, title='吃小鱼干', keyframe='front', loop=True, cycle=False, loop_len=(1.0, 4.0), facing='front'),
    # 第三批：锦上添花
    'look': dict(batch=3, title='侧身张望', keyframe='side', loop=True, cycle=False, loop_len=(2.0, 5.0), facing='left'),
    'drowsy': dict(batch=3, title='犯困点头', keyframe='front', loop=True, cycle=False, loop_len=(1.5, 5.0), facing='front'),
    'crouch': dict(batch=3, title='蹲下准备扑', keyframe='play', loop=True, cycle=True, loop_len=(0.4, 2.5), facing='left'),
    # 第四批：补齐的视角（背视图）和过渡动作
    'pout': dict(batch=4, title='背对着你生闷气', keyframe='back', loop=True, cycle=False, loop_len=(2.0, 5.0), facing='front'),
    'refuse': dict(batch=4, title='回头哼一声', keyframe='back', loop=False, duration=(1.2, 2.2), facing='front'),
    'sitdown': dict(batch=4, title='转身坐下', keyframe='side', last='front', loop=False, duration=(0.6, 1.4), facing='left'),
    'liedown': dict(batch=4, title='趴下', keyframe='front', last='sleep', loop=False, duration=(1.0, 2.2), facing='front'),
    'dizzy': dict(batch=4, title='摔晕了', keyframe='front', loop=False, duration=(1.6, 2.8), facing='front'),
    'air': dict(batch=4, title='腾空', keyframe='jump', loop=True, cycle=True, loop_len=(0.3, 1.5), facing='left'),
    # 第五批：立体转身与丰富鼠标交互 / 日常动作
    'turn': dict(batch=5, title='原地立体转身（左转右）', keyframe='side', last='side', last_flip=True, loop=False, duration=(0.45, 1.0), facing='left'),
    'held': dict(batch=5, title='被拎起来悬空蹬腿', keyframe='front', loop=True, cycle=True, loop_len=(0.5, 2.0), facing='front'),
    'curious': dict(batch=5, title='好奇歪头盯鼠标', keyframe='front_curious', loop=True, cycle=False, loop_len=(1.5, 4.0), facing='front'),
    'paw': dict(batch=5, title='伸爪轻拍鼠标', keyframe='front_curious', loop=False, duration=(0.8, 1.5), facing='left'),
    'nuzzle': dict(batch=5, title='撒娇蹭蹭', keyframe='front_happy', loop=False, duration=(1.2, 2.2), facing='front'),
    'groom': dict(batch=5, title='舔毛洗脸', keyframe='front', loop=True, cycle=False, loop_len=(2.0, 4.5), facing='front'),
    # 第六批：屏幕互动动作（需先用 Nano Banana 3 生成专属 16:9 绿幕首尾帧，再生成纯绿幕视频导入）
    'climb': dict(batch=6, title='爬屏幕（正面贴玻璃向上爬）', keyframe='front', loop=True, cycle=True, loop_len=(0.8, 3.0), facing='front'),
    'slide': dict(batch=6, title='贴屏滑落', keyframe='front_surprised', loop=True, cycle=False, loop_len=(1.2, 4.0), facing='front'),
    'rub': dict(batch=6, title='贴屏蹭蹭求撸', keyframe='front_happy', loop=True, cycle=False, loop_len=(1.5, 4.5), facing='front'),
    'scratch': dict(batch=6, title='怒挠屏幕', keyframe='front_angry', loop=False, duration=(1.4, 2.4), facing='front'),
    'peek': dict(batch=6, title='屏边偷看', keyframe='front_curious', loop=True, cycle=False, loop_len=(1.5, 4.5), facing='front'),
    'tap': dict(batch=6, title='轻敲屏幕玻璃', keyframe='front_curious', loop=False, duration=(1.8, 2.8), facing='front'),
    'press': dict(batch=6, title='扁脸贴玻璃发呆', keyframe='front_curious', loop=True, cycle=False, loop_len=(1.5, 4.5), facing='front'),
    'knead': dict(batch=6, title='隔屏踩奶', keyframe='front_happy', loop=True, cycle=True, loop_len=(0.9, 3.5), facing='front'),
}


def sprite_scale(sprite_name, front_h):
    """把 sprites 里的一张图缩放到“1 单位 = 1 像素”时的倍数。"""
    return ROW_SCALE[SPRITE_ROW[sprite_name]] / front_h
