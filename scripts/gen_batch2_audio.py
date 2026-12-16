# -*- coding: utf-8 -*-
"""离线生成「程序化素材清零」第二批音频：30 条命中音 + 2 条环境 loop。

这些是**真实的 44.1kHz/16bit 单声道 WAV 文件**，由游戏按清单当采样加载，
不是运行时 WebAudio 合成。音色按技能语义分为 8 类（斩击/箭矢/火焰/冰霜/雷/
圣光/暗影/重装），每条用不同基频、泛音、噪声成分与包络拉开辨识度。

用法：python scripts/gen_batch2_audio.py
"""
import math
import os
import random
import wave

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SR = 44100
PEAK = 0.707  # -3 dBFS


def rnd(seed):
    return random.Random(seed)


def one_pole(src, alpha):
    out = []
    prev = 0.0
    for v in src:
        prev += alpha * (v - prev)
        out.append(prev)
    return out


def make_hit(kind, seed, dur):
    r = rnd(seed)
    n = int(SR * dur)
    # 元素参数：基频、泛音比、噪声量、低通强度、二次瞬态延迟
    cfg = {
        'slash':   dict(f=310, ratios=(1.0, 1.51, 2.37), noise=0.30, lp=0.75, beat=0.09),
        'arrow':   dict(f=420, ratios=(1.0, 2.02), noise=0.38, lp=0.80, beat=0.00),
        'fire':    dict(f=150, ratios=(1.0, 1.62), noise=0.62, lp=0.30, beat=0.00),
        'ice':     dict(f=980, ratios=(1.0, 1.98, 3.01), noise=0.34, lp=0.95, beat=0.06),
        'thunder': dict(f=92,  ratios=(1.0, 1.41), noise=0.70, lp=0.26, beat=0.00),
        'holy':    dict(f=660, ratios=(1.0, 1.5, 2.0, 3.0), noise=0.12, lp=0.90, beat=0.00),
        'dark':    dict(f=118, ratios=(1.0, 1.33), noise=0.42, lp=0.18, beat=0.00),
        'heavy':   dict(f=110, ratios=(1.0, 1.72, 2.9), noise=0.48, lp=0.34, beat=0.05),
    }[kind]
    sig = [0.0] * n
    # 主瞬态 + 泛音（快速下滑，模拟撞击的"咚/铛"）
    for i in range(n):
        t = i / SR
        env = math.exp(-t * (7.0 if kind not in ('fire', 'dark', 'heavy') else 4.6))
        base = cfg['f'] * (1.0 - 0.28 * math.exp(-t * 22.0))
        v = 0.0
        for k, ratio in enumerate(cfg['ratios']):
            v += (0.62 / (k + 1)) * math.sin(2 * math.pi * base * ratio * t + k * 0.7)
        sig[i] = v * env
    # 噪声层（撞击/气流/碎屑）
    noise = [r.uniform(-1, 1) * math.exp(-(i / SR) * (13 if kind != 'fire' else 7)) for i in range(n)]
    noise = one_pole(noise, cfg['lp'])
    for i in range(n):
        sig[i] += cfg['noise'] * noise[i]
    # 第二瞬态（连斩/冰裂/重击）
    if cfg['beat']:
        start = int(cfg['beat'] * SR)
        for i in range(start, n):
            t = (i - start) / SR
            sig[i] += 0.42 * math.sin(2 * math.pi * cfg['f'] * 1.32 * t) * math.exp(-t * 18)
    # 头尾淡入淡出，避免爆音
    fi = int(0.004 * SR)
    fo = int(0.030 * SR)
    for i in range(min(fi, n)):
        sig[i] *= i / fi
    for i in range(min(fo, n)):
        sig[-1 - i] *= i / fo
    return normalize(sig)


def normalize(sig):
    mx = max(1e-9, max(abs(v) for v in sig))
    return [v * PEAK / mx for v in sig]


def make_loop(kind, dur, seed):
    """生成无缝 loop：多生成 fade 长度，再把尾巴等功率叠回头，输出长度正好 dur。"""
    r = rnd(seed)
    fade = int(0.12 * SR)
    total = int(dur * SR) + fade
    s = [0.0] * total
    if kind == 'engine':
        period = int(0.19 * SR)
        for i in range(total):
            t = i / SR
            pulse = math.exp(-((i % period) / SR) * 17)
            thump = math.sin(2 * math.pi * 58 * t) * pulse
            hum = 0.34 * math.sin(2 * math.pi * 116 * t) + 0.16 * math.sin(2 * math.pi * 174 * t)
            s[i] = 0.55 * thump + hum * (0.82 + 0.18 * math.sin(2 * math.pi * t / dur))
        s = one_pole(s, 0.42)
    else:
        noise = [r.uniform(-1, 1) for _ in range(total)]
        s = one_pole(noise, 0.16)
        for i in range(total):
            t = i / SR
            s[i] *= 0.55 + 0.32 * math.sin(2 * math.pi * t / dur * 2)
        s = one_pole(s, 0.55)  # 再压一层高频，变成柔和划水声
    out = s[:int(dur * SR)]
    for i in range(fade):
        t = i / fade
        out[i] = out[i] * math.sqrt(t) + s[int(dur * SR) + i] * math.sqrt(1 - t)
    return normalize(out)


def write_wav(path, sig):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with wave.open(path, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(b''.join(int(max(-1.0, min(1.0, v)) * 32767).to_bytes(2, 'little', signed=True) for v in sig))


HITS = {
    'girl01': [('moonSlash', 'slash', 0.42), ('earthCleave', 'heavy', 0.50),
               ('sweepStorm', 'slash', 0.46), ('thunderRush', 'thunder', 0.48),
               ('starFall', 'heavy', 0.55), ('bladeDance', 'slash', 0.52)],
    'boy01': [('swiftShot', 'arrow', 0.28), ('pierceShot', 'arrow', 0.36),
              ('flameArrow', 'fire', 0.42), ('frostArrow', 'ice', 0.38),
              ('starfall', 'holy', 0.52), ('shadowArrow', 'dark', 0.40)],
    'yaoshi01': [('selfHeal', 'holy', 0.44), ('partyHeal', 'holy', 0.52),
                 ('arcaneBolt', 'holy', 0.34), ('fireball', 'fire', 0.46),
                 ('holyNova', 'holy', 0.54), ('judgmentBeam', 'thunder', 0.50)],
    'shushi01': [('shadowBolt', 'dark', 0.38), ('soulBurn', 'dark', 0.48),
                 ('curseField', 'dark', 0.52), ('staffCleave', 'slash', 0.44),
                 ('emberSweep', 'fire', 0.46), ('shadowNova', 'dark', 0.55)],
    'tank01': [('tankShieldBash', 'heavy', 0.44), ('tankCleave', 'heavy', 0.48),
               ('tankBulwark', 'heavy', 0.42), ('tankCharge', 'heavy', 0.52),
               ('tankQuake', 'thunder', 0.55), ('tankCommand', 'dark', 0.46)],
}

if __name__ == '__main__':
    base = os.path.join(ROOT, 'public', 'audio', 'sfx')
    count = 0
    for char, rows in HITS.items():
        for idx, (skill, kind, dur) in enumerate(rows):
            path = os.path.join(base, 'hero', f'{char}_{skill}_hit.wav')
            write_wav(path, make_hit(kind, seed=1000 + count * 37, dur=dur))
            count += 1
    write_wav(os.path.join(base, 'engine_loop.wav'), make_loop('engine', 3.0, 77))
    write_wav(os.path.join(base, 'water_loop.wav'), make_loop('water', 4.0, 99))
    print(f'generated {count} hit sounds + 2 ambience loops -> {base}')
