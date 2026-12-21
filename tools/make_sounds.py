"""合成哈基米的音效（喵、呼噜、哈气、吧唧嘴……），写到 assets/sounds/。

不用录音素材：喵叫用加法合成模拟声带振动，再用共振峰塑造“咪—啊—呜”的口型变化；
呼噜是每秒二十几下的气流脉冲，跟着呼吸一轻一重；哈气、喷鼻子、嚼东西是滤过的噪声。

想换成真猫的录音：把同名文件换掉，或者改 sounds.json 里的文件名（wav / mp3 / ogg 都行）。
已经存在的文件默认不覆盖，免得冲掉你换进去的录音；要重新生成加 --force。

  .venv\\Scripts\\python.exe tools\\make_sounds.py [--force]
"""
import argparse
import json
import wave
from pathlib import Path

import numpy as np
from scipy import signal

SR = 44100
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'assets' / 'sounds'

# 每种声音有哪些文件（有好几个的随机挑一个，听着不那么重复）
MANIFEST = {
    'meow': ['meow1.wav', 'meow2.wav', 'meow3.wav'],  # 开心
    'trill': ['trill.wav'],  # 跳起来、主人回来了：咕噜一声
    'yelp': ['yelp.wav'],  # 吓一跳
    'hiss': ['hiss.wav'],  # 生气哈气
    'huff': ['huff.wav'],  # 扭头不理：哼
    'yawn': ['yawn.wav'],  # 打哈欠
    'nom': ['nom.wav'],  # 嚼小鱼干
    'purr': ['purr.wav'],  # 被摸时打呼噜（循环播放）
    'thud': ['thud.wav'],  # 摔到地上
    'scratch': ['scratch.wav'],  # 生气用爪子划屏幕玻璃
    'tap': ['tap.wav'],  # 肉垫/小爪轻敲屏幕玻璃
    'slide': ['slide.wav'],  # 肉垫贴着屏幕玻璃滑落
}


# ---------- 小工具 ----------

def curve(points):
    """[(u, 值), ...] → u∈[0,1] 上的平滑函数（相邻两点之间余弦过渡）"""
    us = np.array([p[0] for p in points], float)
    vs = np.array([p[1] for p in points], float)

    def f(u):
        u = np.clip(u, us[0], us[-1])
        i = np.clip(np.searchsorted(us, u, side='right') - 1, 0, len(us) - 2)
        t = (u - us[i]) / (us[i + 1] - us[i])
        t = (1 - np.cos(np.pi * t)) / 2
        return vs[i] + (vs[i + 1] - vs[i]) * t

    return f


def band(x, lo, hi, order=4):
    sos = signal.butter(order, [lo, hi], btype='bandpass', fs=SR, output='sos')
    return signal.sosfilt(sos, x)


def lowpass(x, hi, order=4):
    sos = signal.butter(order, hi, btype='lowpass', fs=SR, output='sos')
    return signal.sosfilt(sos, x)


def smooth_noise(rng, n, cutoff):
    """缓慢起伏的随机曲线，均方根约为 1"""
    x = lowpass(rng.standard_normal(n), cutoff, order=2)
    return x / (np.sqrt(np.mean(x ** 2)) + 1e-12)


def rms(x):
    return float(np.sqrt(np.mean(x ** 2)) + 1e-12)


def fade(x, ms=5):
    k = min(len(x) // 2, int(SR * ms / 1000))
    w = np.sin(np.linspace(0, np.pi / 2, k)) ** 2
    x = x.copy()
    x[:k] *= w
    x[-k:] *= w[::-1]
    return x


def place(total, at, x):
    """把 x 放到长度 total 的静音里第 at 秒处"""
    out = np.zeros(int(total * SR))
    i = int(at * SR)
    j = min(len(out), i + len(x))
    out[i:j] += x[: j - i]
    return out


# ---------- 发声 ----------

def voiced(rng, dur, f0, formants, amp, breath=0.035, vibrato=(6.0, 0.012), trill=None, tilt=0.9):
    """
    有音高的叫声。
    f0：音高曲线（Hz）；formants：[(频率曲线, 带宽, 强度), ...]，决定口型（咪、啊、呜）；
    amp：音量曲线；breath：气声比例；trill：(颤音深度曲线, 每秒几下)，打嘟噜用。
    """
    n = int(dur * SR)
    t = np.arange(n) / SR
    u = t / dur
    f = f0(u) * (1 + vibrato[1] * np.sin(2 * np.pi * vibrato[0] * t) + 0.008 * smooth_noise(rng, n, 12))
    phase = 2 * np.pi * np.cumsum(f) / SR
    peaks = [(F(u), bw, g) for F, bw, g in formants]
    out = np.zeros(n)
    for k in range(1, int(12000 / f.min()) + 1):
        fk = k * f
        env = 0.04 + sum(g / (1 + ((fk - F) / (bw / 2)) ** 2) for F, bw, g in peaks)
        env = env * k ** -tilt * (fk < 12000)
        out += env * np.sin(k * phase + rng.uniform(0, 2 * np.pi))
    out /= rms(out)
    if trill:
        depth, rate = trill
        out *= 1 - depth(u) * 0.5 * (1 - np.cos(2 * np.pi * rate * t))
    air = band(rng.standard_normal(n), 1500, 8000)
    out += air / rms(air) * breath
    return fade(out * amp(u))


def meow1(rng):
    # 标准的“喵——呜”：咪（嘴小）→ 啊（张开）→ 呜（收拢），音高先升后降
    return voiced(
        rng, 0.62,
        f0=curve([(0, 600), (0.3, 860), (0.55, 800), (1, 540)]),
        formants=[
            (curve([(0, 350), (0.25, 920), (0.6, 860), (1, 480)]), 320, 1.0),
            (curve([(0, 2000), (0.3, 1650), (0.7, 1350), (1, 1000)]), 420, 0.7),
            (curve([(0, 3300), (1, 3000)]), 650, 0.35),
        ],
        amp=curve([(0, 0), (0.08, 0.75), (0.2, 1), (0.7, 0.85), (1, 0)]),
    )


def meow2(rng):
    # 短促的奶声“咪~”
    return voiced(
        rng, 0.42,
        f0=curve([(0, 780), (0.35, 1020), (1, 800)]),
        formants=[
            (curve([(0, 420), (0.3, 820), (1, 600)]), 320, 1.0),
            (curve([(0, 2200), (0.4, 1900), (1, 1600)]), 450, 0.75),
            (curve([(0, 3400), (1, 3200)]), 650, 0.35),
        ],
        amp=curve([(0, 0), (0.1, 1), (0.65, 0.8), (1, 0)]),
    )


def meow3(rng):
    # 先打个嘟噜再“喵”：“咕~喵呜”
    return voiced(
        rng, 0.8,
        f0=curve([(0, 480), (0.3, 620), (0.5, 830), (1, 520)]),
        formants=[
            (curve([(0, 450), (0.3, 520), (0.5, 950), (1, 500)]), 320, 1.0),
            (curve([(0, 1300), (0.5, 1650), (1, 1000)]), 420, 0.7),
            (curve([(0, 3000), (1, 3000)]), 650, 0.35),
        ],
        amp=curve([(0, 0), (0.06, 0.7), (0.3, 0.75), (0.5, 1), (0.75, 0.8), (1, 0)]),
        trill=(curve([(0, 0.85), (0.28, 0.85), (0.38, 0), (1, 0)]), 27),
    )


def trill(rng):
    # 猫打招呼的“咕噜？”：嘴不太张，声音往上扬，一直打着嘟噜
    return voiced(
        rng, 0.36,
        f0=curve([(0, 430), (0.6, 640), (1, 700)]),
        formants=[
            (curve([(0, 480), (1, 650)]), 300, 1.0),
            (curve([(0, 1300), (1, 1500)]), 420, 0.6),
            (curve([(0, 2900), (1, 2900)]), 650, 0.3),
        ],
        amp=curve([(0, 0), (0.12, 1), (0.8, 0.9), (1, 0)]),
        trill=(curve([(0, 0.85), (1, 0.85)]), 26),
        breath=0.05,
    )


def yelp(rng):
    # 吓一跳的“咪啊！”：起得很急、很高
    return voiced(
        rng, 0.3,
        f0=curve([(0, 950), (0.2, 1300), (0.5, 1200), (1, 850)]),
        formants=[
            (curve([(0, 700), (0.15, 1100), (1, 800)]), 360, 1.0),
            (curve([(0, 2000), (1, 1700)]), 480, 0.7),
            (curve([(0, 3400), (1, 3200)]), 700, 0.35),
        ],
        amp=curve([(0, 0), (0.05, 1), (0.5, 0.8), (1, 0)]),
        breath=0.15,
        vibrato=(9.0, 0.02),
    )


def yawn(rng):
    # 打哈欠：先吸一口气，再长长地“啊——呜”，音高一路往下掉，气声很重
    body = voiced(
        rng, 1.45,
        f0=curve([(0, 620), (0.15, 700), (0.6, 480), (0.85, 360), (1, 320)]),
        formants=[
            (curve([(0, 600), (0.15, 1000), (0.7, 950), (1, 450)]), 380, 1.0),
            (curve([(0, 1500), (0.7, 1400), (1, 900)]), 480, 0.6),
            (curve([(0, 3000), (1, 2800)]), 700, 0.3),
        ],
        amp=curve([(0, 0), (0.12, 0.6), (0.3, 1), (0.7, 0.8), (0.92, 0.35), (1, 0)]),
        breath=0.35,
        vibrato=(4.5, 0.015),
    )
    inhale = band(rng.standard_normal(int(0.25 * SR)), 900, 5000)
    inhale = fade(inhale / rms(inhale) * 0.25 * curve([(0, 0), (0.6, 1), (1, 0)])(np.linspace(0, 1, len(inhale))))
    return place(1.6, 0, inhale) + place(1.6, 0.15, body)


def hiss(rng):
    # 生气哈气：嘴张大喷气“哈——”，开头带一下喷，中间气流有点抖
    dur = 1.3
    n = int(dur * SR)
    t = np.arange(n) / SR
    u = t / dur
    noise = rng.standard_normal(n)
    x = band(noise, 2200, 9500) + 0.3 * band(noise, 900, 2200)
    x /= rms(x)
    env = curve([(0, 0), (0.03, 1), (0.45, 0.85), (0.75, 0.65), (1, 0)])(u)
    tremble = 1 + 0.12 * np.sin(2 * np.pi * 9 * t) + 0.08 * smooth_noise(rng, n, 20)
    spit = np.exp(-t / 0.02) * 1.2
    return fade(x * (env * tremble + spit))


def huff(rng):
    # 扭头不理的“哼”：鼻子喷一下气，带一点闷闷的声音
    dur = 0.28
    n = int(dur * SR)
    t = np.arange(n) / SR
    puff = band(rng.standard_normal(n), 300, 2500)
    puff = puff / rms(puff) * np.minimum(1, t / 0.008) * np.exp(-t / 0.07)
    grunt = voiced(
        rng, 0.14,
        f0=curve([(0, 280), (1, 230)]),
        formants=[(curve([(0, 300), (1, 300)]), 200, 1.0), (curve([(0, 1000), (1, 900)]), 300, 0.4)],
        amp=curve([(0, 0), (0.15, 1), (1, 0)]),
        breath=0.1,
    )
    return fade(puff + place(dur, 0.01, grunt * 0.35))


def nom(rng):
    # 嚼小鱼干：一下一下咔嚓咔嚓，越嚼越碎、越轻
    dur = 1.45
    out = np.zeros(int(dur * SR))
    for i, at in enumerate([0.0, 0.3, 0.58, 0.88, 1.16]):
        at += rng.uniform(-0.03, 0.03)
        loud = 1.0 - 0.13 * i
        for _ in range(rng.integers(4, 8)):  # 一口里的几声碎裂
            m = int(rng.uniform(0.002, 0.005) * SR)
            tt = np.arange(m) / SR
            click = rng.standard_normal(m) * np.exp(-tt / rng.uniform(0.0008, 0.002))
            out += place(dur, max(0, at + rng.uniform(0, 0.05)), click * loud * rng.uniform(0.4, 1))
        m = int(0.05 * SR)  # 上下牙一合的闷响
        tt = np.arange(m) / SR
        out += place(dur, max(0, at), np.sin(2 * np.pi * 280 * tt) * np.exp(-tt / 0.012) * 0.5 * loud)
    return fade(band(out, 200, 7000, order=2))


def thud(rng):
    # 摔到地上的“咚”
    dur = 0.32
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = 160 * np.exp(-t / 0.08) + 85
    body = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.05)
    noise = lowpass(rng.standard_normal(n), 600) * np.exp(-t / 0.025)
    return fade(body + 0.6 * noise / rms(noise[: int(0.03 * SR)]))


def purr(rng, period=2.6):
    """
    被摸时的呼噜，循环播放。呼气 1.4 秒（响一些），吸气 1.1 秒（轻一些），
    每秒二十几下气流脉冲。按“首尾相接”来合成（脉冲和滤波都绕回开头），循环时听不出接缝。
    """
    n = int(period * SR)
    t = np.arange(n) / SR
    segs = [(0.0, 1.4, 26.0, 1.0), (1.45, 2.55, 23.0, 0.55)]  # (开始, 结束, 每秒几下, 响度)
    env = np.zeros(n)
    pulses = np.zeros(n)
    for start, end, rate, loud in segs:
        ramp = curve([(0, 0), (0.12, 1), (0.85, 0.9), (1, 0)])
        inside = (t >= start) & (t < end)
        env[inside] = loud * ramp((t[inside] - start) / (end - start))
        tp = start
        while tp < end:
            pulses[int(tp * SR) % n] += 1 + 0.2 * rng.standard_normal()
            tp += (1 + 0.04 * rng.standard_normal()) / rate
    m = int(0.035 * SR)  # 每一下的声音：短促的闷响加气流
    tt = np.arange(m) / SR
    ir = np.exp(-tt / 0.007) * (0.7 * rng.standard_normal(m) + np.sin(2 * np.pi * 150 * tt))
    x = np.real(np.fft.ifft(np.fft.fft(pulses) * np.fft.fft(ir, n)))  # 循环卷积，首尾自然相接
    x *= env
    spec = np.fft.rfft(x)  # 在频域里滤波，同样是循环的
    fr = np.fft.rfftfreq(n, 1 / SR)
    gain = 1 / (1 + (40 / np.maximum(fr, 1)) ** 4) / (1 + (fr / 900) ** 4)
    return np.fft.irfft(spec * gain, n)


def scratch(rng):
    """利爪划过屏幕玻璃的清脆“唰啦—吱”：锐利高频划擦 + 微弱玻璃谐振，清晰但不刺耳"""
    dur = 0.34
    n = int(dur * SR)
    t = np.arange(n) / SR
    u = t / dur
    noise = rng.standard_normal(n)
    # 三根爪尖依次错开 12ms 划过，产生立体的“唰啦”质感
    env = curve([(0, 0), (0.08, 0.95), (0.35, 1.0), (0.72, 0.65), (1, 0)])(u)
    scrape = band(noise, 2600, 7800, order=3)
    scrape /= rms(scrape)
    grit = band(noise, 1100, 2600, order=2)
    grit /= rms(grit)
    # 轻微玻璃滑擦高音（下滑一点，模拟爪尖划过屏幕表面）
    f_glass = curve([(0, 4600), (0.4, 3900), (1, 3100)])(u)
    phase = 2 * np.pi * np.cumsum(f_glass) / SR
    ring = np.sin(phase) * (0.28 + 0.14 * smooth_noise(rng, n, 35))
    # 开头利爪落下的清脆一敲
    strike = band(noise, 1800, 6000) * np.exp(-t / 0.012) * 1.4
    out = (scrape * 0.85 + grit * 0.35 + ring * 0.35) * env + strike * 0.45
    return fade(out, ms=4)


def tap(rng):
    """肉垫/小爪轻敲屏幕玻璃的圆润“笃！”：柔和低中频玻璃闷响 + 轻脆表层触击"""
    dur = 0.16
    n = int(dur * SR)
    t = np.arange(n) / SR
    # 玻璃面板敲击的两个共振峰（柔和、圆润）
    f1 = 360 * np.exp(-t / 0.03) + 210
    body1 = np.sin(2 * np.pi * np.cumsum(f1) / SR) * np.exp(-t / 0.028)
    body2 = np.sin(2 * np.pi * 640 * t) * np.exp(-t / 0.014) * 0.45
    click = band(rng.standard_normal(n), 1200, 4200, order=2) * np.exp(-t / 0.005)
    click = click / (rms(click[: int(0.015 * SR)]) + 1e-12) * 0.45
    return fade(body1 + body2 + click, ms=3)


def slide(rng):
    """肉垫贴玻璃滑落的软萌“吱—溜~”：轻微断续下滑的橡胶/玻璃摩擦声"""
    dur = 0.72
    n = int(dur * SR)
    t = np.arange(n) / SR
    u = t / dur
    # 柔和的粘滑频率（从 1150Hz 慢慢滑到 620Hz，带轻微卡顿颤音）
    f = curve([(0, 1180), (0.35, 960), (0.7, 780), (1, 580)])(u)
    f *= 1 + 0.035 * np.sin(2 * np.pi * 14 * t)
    phase = 2 * np.pi * np.cumsum(f) / SR
    squeak = (0.75 * np.sin(phase) + 0.25 * np.sin(2 * phase)) * (0.65 + 0.35 * np.sin(2 * np.pi * 7.5 * t) ** 2)
    env = curve([(0, 0), (0.1, 0.8), (0.55, 0.9), (0.85, 0.55), (1, 0)])(u)
    rub = band(rng.standard_normal(n), 900, 3200, order=2)
    rub = rub / rms(rub) * 0.22
    return fade((squeak * 0.65 + rub) * env, ms=8)


SYNTHS = {
    'meow1.wav': (meow1, -18),  # 目标响度（均方根，dBFS）
    'meow2.wav': (meow2, -18),
    'meow3.wav': (meow3, -18),
    'trill.wav': (trill, -20),
    'yelp.wav': (yelp, -18),
    'yawn.wav': (yawn, -21),
    'hiss.wav': (hiss, -22),
    'huff.wav': (huff, -22),
    'nom.wav': (nom, -24),
    'purr.wav': (purr, -22),
    'thud.wav': (thud, -20),
    'scratch.wav': (scratch, -21),
    'tap.wav': (tap, -22),
    'slide.wav': (slide, -25),
}


def normalize(x, target_db, peak=0.89):
    x = x * (10 ** (target_db / 20) / rms(x))
    top = np.max(np.abs(x))
    return x * (peak / top) if top > peak else x


def write_wav(path, x):
    data = (np.clip(x, -1, 1) * 32767).astype('<i2')
    with wave.open(str(path), 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(data.tobytes())


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--force', action='store_true', help='覆盖已经存在的文件（包括 sounds.json）')
    ap.add_argument('--out', type=Path, default=OUT, help=argparse.SUPPRESS)
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)

    for i, (name, (fn, level)) in enumerate(SYNTHS.items()):
        path = args.out / name
        if path.exists() and not args.force:
            print(f'跳过（已存在）：{name}')
            continue
        x = normalize(fn(np.random.default_rng(1000 + i)), level)
        write_wav(path, x)
        print(f'{name}: {len(x) / SR:.2f} 秒')

    manifest = args.out / 'sounds.json'
    if manifest.exists() and not args.force:
        print('跳过（已存在）：sounds.json')
    else:
        manifest.write_text(json.dumps(MANIFEST, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        print('写好了 sounds.json')


if __name__ == '__main__':
    main()
