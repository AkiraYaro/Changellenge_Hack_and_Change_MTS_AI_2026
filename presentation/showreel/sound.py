"""Звук ролика: фоновая музыка и звуки событий, синтез с нуля (numpy, scipy), без сторонних записей.

Чужих сэмплов и мелодий нет: все звуки и музыка генерируются здесь, поэтому авторских прав третьих лиц в дорожке нет.
Результат: presentation/showreel/sound.wav (48 кГц, стерео, 16 бит, длина ролика). render.mjs кладёт его в mp4.

    .venv/Scripts/python presentation/showreel/sound.py

Время событий: время ролика, мс. Сцены считают время по сцене st = t + SHIFT, финал по ft = st - FINALE_SHIFT
(frontend/src/showreel/data.ts, Reel.tsx), поэтому ниже R(st) = st - SHIFT и F(ft) = ft + FINALE_SHIFT - SHIFT.
Если в ролике меняются тайминги, правятся константы ниже.
"""

from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, fftconvolve, sosfilt

SR = 48000
DURATION = 43.48  # data.ts: DURATION
SHIFT = 547  # data.ts: SHIFT = 1400 - OPEN_EXTRA
FINALE_SHIFT = 5050 + 3230  # Reel.tsx
OUT = Path(__file__).with_name('sound.wav')

rng = np.random.default_rng(20261116)  # фиксированное зерно: дорожка одинакова при каждом запуске
N = int(round(DURATION * SR))


def R(st):
    """Время сцены, мс -> время ролика, с."""
    return (st - SHIFT) / 1000


def F(ft):
    """Время финала, мс -> время ролика, с."""
    return (ft + FINALE_SHIFT - SHIFT) / 1000


def T(n):
    return np.arange(n) / SR


def env_ad(n, attack, decay):
    """Огибающая: быстрая атака, экспоненциальный спад (с)."""
    t = T(n)
    a = np.clip(t / max(attack, 1e-4), 0, 1)
    return a * np.exp(-np.maximum(t - attack, 0) / decay)


def hp(x, f, order=2):
    return sosfilt(butter(order, f, 'highpass', fs=SR, output='sos'), x)


def lp(x, f, order=2):
    return sosfilt(butter(order, f, 'lowpass', fs=SR, output='sos'), x)


def bp(x, lo, hi, order=2):
    return sosfilt(butter(order, [lo, hi], 'bandpass', fs=SR, output='sos'), x)


def noise(n):
    return rng.standard_normal(n)


class Bus:
    """Стереошина: звуки кладутся по времени с громкостью и панорамой."""

    def __init__(self):
        self.x = np.zeros((2, N))

    def add(self, at, sig, gain=1.0, pan=0.0):
        if sig.ndim == 1:
            # равномощная панорама
            a = (pan + 1) * np.pi / 4
            sig = np.vstack([sig * np.cos(a), sig * np.sin(a)]) * np.sqrt(2)
        i = int(round(at * SR))
        if i >= N:
            return
        j0 = max(0, -i)
        i = max(i, 0)
        m = min(sig.shape[1] - j0, N - i)
        self.x[:, i:i + m] += gain * sig[:, j0:j0 + m]


# ---------- Звуки ----------

def sweep_noise(dur, f0, f1, width=0.55, shape=None, stereo_move=0.0):
    """Свист движения: шум, полоса которого плавно идёт от f0 к f1 (Гц), огибающая по форме 'swell'."""
    n = int(dur * SR)
    t = np.linspace(0, 1, n)
    src = noise(n)
    bands = np.geomspace(120, 12000, 18)
    fc = np.exp(np.log(f0) + (np.log(f1) - np.log(f0)) * (0.5 - 0.5 * np.cos(np.pi * t)))
    out = np.zeros(n)
    for k in range(len(bands)):
        lo = bands[k] / 1.18
        hi = min(bands[k] * 1.18, SR / 2 - 100)
        band = bp(src, lo, hi)
        g = np.exp(-((np.log(bands[k]) - np.log(fc)) / width) ** 2)
        out += band * g
    e = shape(t) if shape else np.sin(np.pi * t) ** 1.6
    out *= e
    out /= np.max(np.abs(out)) + 1e-9
    if stereo_move:
        p = stereo_move * (t * 2 - 1)
        a = (p + 1) * np.pi / 4
        return np.vstack([out * np.cos(a), out * np.sin(a)]) * np.sqrt(2)
    return out


def whoosh(dur, up=True, bright=1.0, move=0.0):
    f0, f1 = (300, 3200 * bright) if up else (3600 * bright, 260)
    return sweep_noise(dur, f0, f1, stereo_move=move)


def tick(freq=3200, decay=0.012, level=1.0):
    """Щелчок клавиши/интерфейса: короткий шум и тональный призвук."""
    n = int(0.06 * SR)
    t = T(n)
    body = np.sin(2 * np.pi * freq * t) * env_ad(n, 0.0005, decay)
    click = hp(noise(n), 2500) * env_ad(n, 0.0002, decay * 0.5)
    return level * (0.55 * body + 0.6 * click)


def key(level=1.0):
    """Клавиша: глухой короткий щелчок с низким телом, у каждой свой тон."""
    n = int(0.05 * SR)
    t = T(n)
    f = rng.uniform(1700, 2600)
    thock = np.sin(2 * np.pi * rng.uniform(260, 340) * t) * env_ad(n, 0.0004, 0.007)
    click = bp(noise(n), f, f * 2.2) * env_ad(n, 0.0002, 0.004)
    return level * (0.5 * thock + 0.9 * click)


def pop(freq=880, decay=0.09, level=1.0):
    """Мягкое появление: синус с падением высоты, как пузырёк."""
    n = int((decay * 6 + 0.02) * SR)
    t = T(n)
    f = freq * (1 + 0.35 * np.exp(-t / 0.012))
    ph = 2 * np.pi * np.cumsum(f) / SR
    s = np.sin(ph) + 0.18 * np.sin(2 * ph)
    return level * s * env_ad(n, 0.003, decay)


def bell(freq, decay=1.2, level=1.0):
    """Колокольчик: негармонические обертона с разным спадом."""
    n = int(decay * 5 * SR)
    t = T(n)
    parts = [(1.0, 1.0, 1.0), (2.0, 0.45, 0.55), (2.76, 0.25, 0.35), (4.07, 0.12, 0.2), (5.4, 0.06, 0.12)]
    s = sum(a * np.sin(2 * np.pi * freq * r * t) * np.exp(-t / (decay * d)) for r, a, d in parts)
    return level * s * np.clip(t / 0.002, 0, 1) / 1.9


def thump(freq=70, decay=0.22, level=1.0, snap=0.4):
    """Низкий мягкий удар с коротким шумовым фронтом."""
    n = int((decay * 5) * SR)
    t = T(n)
    f = freq * (1 + 1.8 * np.exp(-t / 0.03))
    ph = 2 * np.pi * np.cumsum(f) / SR
    body = np.sin(ph) * env_ad(n, 0.002, decay)
    front = lp(noise(n), 2500) * env_ad(n, 0.0005, 0.015)
    return level * (body + snap * front)


def riser(dur, f0=200, f1=1600, level=1.0):
    """Подъём: шум с растущей полосой и тон с растущей высотой, нарастание к концу."""
    n = int(dur * SR)
    t = np.linspace(0, 1, n)
    nz = sweep_noise(dur, f0 * 2, f1 * 4, shape=lambda u: u ** 2.2)
    f = f0 * (f1 / f0) ** t
    tone = np.sin(2 * np.pi * np.cumsum(f) / SR) * t ** 2.5
    return level * (0.7 * nz + 0.25 * tone)


def shimmer(dur, base=1760, level=1.0):
    """Блеск: несколько высоких синусов с дрожанием, мягкий вход и выход."""
    n = int(dur * SR)
    t = T(n)
    s = np.zeros(n)
    for k, r in enumerate([1, 1.5, 2, 2.5, 3]):
        trem = 0.6 + 0.4 * np.sin(2 * np.pi * (7 + k * 1.3) * t + k)
        s += np.sin(2 * np.pi * base * r * t + k) * trem / (1 + k)
    e = np.sin(np.pi * np.clip(t / dur, 0, 1)) ** 2
    return level * s * e / 2.2


def stamp(level=1.0):
    """Печать: глухой удар и шлепок бумаги."""
    n = int(0.5 * SR)
    paper = bp(noise(n), 400, 3000) * env_ad(n, 0.001, 0.035)
    return level * (thump(95, 0.12, 1.0, 0.2)[:n] * 0.9 + 0.7 * paper)


def mic_on(level=1.0):
    """Включение микрофона: два восходящих тона."""
    a = pop(660, 0.06)
    b = pop(990, 0.09)
    out = np.zeros(int(0.4 * SR))
    out[:len(a)] += a
    j = int(0.085 * SR)
    out[j:j + len(b)] += b[:len(out) - j]
    return level * out


def voice_blip(freq, level=1.0):
    """Слово распознано: короткий тёплый тон с лёгкой формантой."""
    n = int(0.18 * SR)
    t = T(n)
    vib = 1 + 0.01 * np.sin(2 * np.pi * 6 * t)
    ph = 2 * np.pi * np.cumsum(freq * vib) / SR
    s = np.sin(ph) + 0.3 * np.sin(2 * ph) + 0.12 * np.sin(3 * ph)
    s = lp(s, 2200)
    return level * s * env_ad(n, 0.01, 0.05)


def toggle(level=1.0):
    """Переключатель темы: щелчок и низкий тон вниз."""
    n = int(0.5 * SR)
    t = T(n)
    f = 420 * (0.55 + 0.45 * np.exp(-t / 0.08))
    low = np.sin(2 * np.pi * np.cumsum(f) / SR) * env_ad(n, 0.004, 0.16)
    c = np.zeros(n)
    k = tick(2400, 0.008)
    c[:len(k)] = k
    return level * (0.7 * low + c)


def hinge(dur, level=1.0):
    """Крышка открывается: низкий мягкий свист вверх и щелчок фиксации в конце."""
    w = sweep_noise(dur, 180, 900, width=0.45) * 0.6
    n = len(w)
    t = T(n)
    tone = np.sin(2 * np.pi * np.cumsum(140 + 90 * t / dur) / SR) * np.sin(np.pi * t / dur) ** 2 * 0.35
    out = w + tone
    k = tick(1500, 0.02)
    j = n - len(k)
    out[j:] += k * 0.9
    return level * out


# ---------- Музыка ----------
# Лёгкая подложка: пэд, арпеджио щипком, мягкий бас и бочка. Ре мажор, 102,1 уд/мин:
# доля 587,5 мс выбрана так, чтобы сильная доля приходилась на ответ консультанта (7,853 с)
# и через 8 тактов на вход в «Работает везде» (26,653 с).

BEAT = 0.5875
BAR = 4 * BEAT
GRID0 = R(8400)  # 7,853 с: первая сильная доля
A4 = 440.0


def hz(midi):
    return A4 * 2 ** ((midi - 69) / 12)


# аккорды по тактам (MIDI): Dmaj9, Bm9, Gmaj9, Asus (A6/9)
CHORDS = [
    [50, 57, 61, 64, 66, 69],  # D A C# E F# A
    [47, 54, 57, 61, 62, 66],  # B F# A C# D F#
    [43, 50, 54, 57, 59, 62],  # G D F# A B D
    [45, 52, 54, 59, 61, 64],  # A E F# B C# E
]
FINAL = [38, 50, 57, 61, 64, 66, 69, 73]  # Dmaj9 шире


def section(t):
    """Громкость слоёв по времени ролика: 0..1 для пэда, арпеджио, баса, ударных."""
    s = np.clip
    pad = s(t / 2.5, 0, 1) * (0.75 + 0.25 * s((t - 26.6) / 1.5, 0, 1))
    arp = s((t - 3.6) / 1.2, 0, 1) * (1 - 0.6 * s((t - 24.6) / 0.4, 0, 1) * (1 - s((t - 26.4) / 0.6, 0, 1))) * (1 - s((t - 37.7) / 0.5, 0, 1))
    bass = s((t - GRID0 + 0.1) / 0.3, 0, 1) * (1 - s((t - 37.6) / 0.4, 0, 1))
    drums = bass * (1 - 0.85 * s((t - 24.7) / 0.2, 0, 1) * (1 - s((t - 26.55) / 0.15, 0, 1)))
    return pad, arp, bass, drums


def chord_at(t):
    """Номер аккорда по времени: до сетки — Dmaj9, дальше по тактам."""
    if t < GRID0:
        return CHORDS[0]
    return CHORDS[int((t - GRID0) // BAR) % 4]


def pad_voice(freq, n, detune_cents=7):
    t = T(n)
    s = np.zeros(n)
    for d in (-detune_cents, 0, detune_cents):
        f = freq * 2 ** (d / 1200)
        for h in range(1, 7):
            s += np.sin(2 * np.pi * f * h * t + rng.uniform(0, 6.28)) / h ** 1.6
    return s


def make_music():
    music = Bus()
    t_all = T(N)
    pad_g, arp_g, bass_g, drum_g = section(t_all)

    # пэд: аккорды с плавной сменой (перекрытие 0,6 с), до сетки один аккорд, в финале большой Dmaj9
    slots = [(0.0, GRID0, CHORDS[0])]
    tb = GRID0
    while tb < R(38380):
        slots.append((tb, tb + BAR, chord_at(tb + 0.01)))
        tb += BAR
    pad = np.zeros((2, N))
    xf = 0.6
    for a, b, notes in slots:
        b = min(b, R(38380) + 0.3)
        n = int((b - a + 2 * xf) * SR)
        if n <= 0:
            continue
        t = T(n)
        e = np.clip(t / xf, 0, 1) * np.clip((n / SR - t) / xf, 0, 1)
        for k, m in enumerate(notes):
            v = pad_voice(hz(m + 12 if k > 0 else m), n) * e * (0.55 if k == 0 else 0.32)
            p = -0.6 + 1.2 * k / (len(notes) - 1)
            i = int((a - xf) * SR)
            seg = np.vstack([v * np.cos((p + 1) * np.pi / 4), v * np.sin((p + 1) * np.pi / 4)])
            j0 = max(0, -i)
            i = max(0, i)
            mm = min(n - j0, N - i)
            pad[:, i:i + mm] += seg[:, j0:j0 + mm]
    pad = np.vstack([lp(pad[0], 1800), lp(pad[1], 1800)])
    music.x += pad * pad_g * 0.05

    # финальный аккорд со слоганом
    fa = F(30900)
    n = N - int(fa * SR)
    t = T(n)
    e = np.clip(t / 0.25, 0, 1) * np.clip((DURATION - fa - t) / 1.6, 0, 1)
    fin = sum(pad_voice(hz(m + 12), n) * (0.5 if k == 0 else 0.3) for k, m in enumerate(FINAL))
    fin = lp(fin, 2400) * e * 0.05
    music.add(fa, fin, 1.0, 0)
    # бас финала
    bn = np.sin(2 * np.pi * hz(38) * t) * e
    music.add(fa, bn, 0.10, 0)

    # арпеджио: восьмые, тоны аккорда вверх-вниз, щипок с эхом
    step = BEAT / 2
    k = int(np.floor((3.6 - GRID0) / step))
    order = [0, 2, 4, 3, 5, 3, 4, 2]
    while GRID0 + k * step < R(38380):
        at = GRID0 + k * step
        if at >= 0:
            g = arp_g[min(int(at * SR), N - 1)]
            if g > 0.01:
                notes = chord_at(at)
                m = notes[1:][order[k % 8] % (len(notes) - 1)] + 12
                f = hz(m)
                nn = int(0.6 * SR)
                tt = T(nn)
                s = (np.sin(2 * np.pi * f * tt) + 0.35 * np.sin(4 * np.pi * f * tt) * np.exp(-tt / 0.05)) * env_ad(nn, 0.002, 0.16)
                acc = 1.0 if k % 2 == 0 else 0.7
                music.add(at, s, 0.06 * g * acc, -0.25 if k % 2 else 0.25)
        k += 1

    # бас: корень аккорда на 1 и 3 долю, мягкий синус
    k = 0
    while GRID0 + k * BEAT < R(38380):
        at = GRID0 + k * BEAT
        if k % 2 == 0:
            g = bass_g[min(int(at * SR), N - 1)]
            if g > 0.01:
                f = hz(chord_at(at)[0] - 12)
                nn = int(1.0 * SR)
                tt = T(nn)
                s = (np.sin(2 * np.pi * f * tt) + 0.25 * np.sin(4 * np.pi * f * tt)) * env_ad(nn, 0.01, 0.35)
                music.add(at, s, 0.16 * g)
        k += 1

    # бочка на каждую долю после входа в «Работает везде», до этого на 1 и 3; хэт на слабые восьмые с 12,5 с
    k = 0
    while GRID0 + k * BEAT < R(38380) - 0.05:
        at = GRID0 + k * BEAT
        g = drum_g[min(int(at * SR), N - 1)]
        if g > 0.01 and (k % 2 == 0 or at > 26.6):
            music.add(at, thump(52, 0.14, 1.0, 0.15), 0.16 * g)
        if at > 12.5 and g > 0.01:
            hn = int(0.05 * SR)
            h = hp(noise(hn), 7000) * env_ad(hn, 0.0005, 0.012)
            music.add(at + BEAT / 2, h, 0.035 * g, 0.3)
        k += 1
    return music


# ---------- Звуки событий ----------

def make_sfx():
    fx = Bus()
    # заставка: вспышка молнии, знак, буквы, «ИИ-консультант», вылет знака в шапку
    fx.add(0.0, riser(0.58, 300, 2400), 0.35)
    fx.add(0.58, thump(48, 0.45, 1.0, 0.6), 0.55)
    fx.add(0.58, shimmer(1.6, 1480), 0.10)
    fx.add(1.05, bell(hz(81), 1.0), 0.10, 0.2)
    fx.add(2.40, bell(hz(86), 1.4), 0.08, -0.2)
    fx.add(2.40, shimmer(1.2, 2200), 0.05)
    fx.add(R(4400) - 0.55, whoosh(0.6, up=False, bright=0.9, move=-0.5), 0.16)
    fx.add(R(4400), pop(520, 0.08), 0.20)

    # поле вопроса и набор
    fx.add(R(3900) - 0.25, whoosh(0.7, up=True, bright=0.7), 0.10)
    q = 50  # len(QUESTION)
    for i in range(q):
        if i % 7 == 6:
            continue  # паузы набора: часть знаков без щелчка, чтобы ряд не жужжал
        at = R(4700) + 1.55 * (i + 0.5) / q + rng.uniform(-0.006, 0.006)
        fx.add(at, key(), 0.13 * rng.uniform(0.7, 1.0), rng.uniform(-0.15, 0.15))
    fx.add(R(6350), tick(1800, 0.02), 0.30)
    fx.add(R(6350), thump(120, 0.06, 1.0, 0.2), 0.12)
    fx.add(R(6600), whoosh(0.75, up=True, bright=1.0, move=0.4), 0.20)

    # диалог: реплика, ответ, этапы, текст ответа
    fx.add(R(6850), pop(740, 0.08), 0.16, 0.2)
    fx.add(R(7200), pop(980, 0.08), 0.13, -0.1)
    fx.add(R(7550), tick(2600, 0.01), 0.12)
    fx.add(R(7950), tick(2900, 0.01), 0.12)
    fx.add(R(8400), bell(hz(78), 0.8), 0.08, 0.1)

    # подбор: три карточки, столбики цен, таблица
    for i, m in enumerate([74, 78, 81]):
        fx.add(R(9800 + 180 + i * 140), pop(hz(m), 0.07), 0.15, -0.3 + 0.3 * i)
    for i, m in enumerate([69, 73, 76, 81]):
        fx.add(R(11500 + 250) + i * 0.22, pop(hz(m), 0.11), 0.10, -0.3 + 0.2 * i)
    fx.add(R(13200), pop(620, 0.09), 0.15)
    fx.add(R(13200) + 0.18, tick(2400, 0.01), 0.10)
    fx.add(R(13200) + 0.32, tick(2600, 0.01), 0.08)

    # переход на страницу: реплика, три ссылки, переворот, подсветка источника, гид
    fx.add(R(15000), pop(980, 0.08), 0.12)
    for i, m in enumerate([76, 79, 83]):
        fx.add(R(15500 + 200 + i * 140), pop(hz(m), 0.06), 0.12, 0.2)
    fx.add(R(16100), whoosh(1.0, up=True, bright=1.1, move=0.7), 0.26)
    fx.add(R(17400), shimmer(0.8, 1760), 0.07, 0.2)
    fx.add(R(17950), bell(hz(83), 0.7), 0.08, 0.2)
    fx.add(R(18800), pop(880, 0.08), 0.11)
    fx.add(R(21000), whoosh(1.0, up=False, bright=1.0, move=-0.7), 0.24)

    # заявка: быстрые ответы, выбор «Завод», ответ, карточка, строки, печать
    for i in range(4):
        fx.add(R(21400 + i * 110), tick(2200 + 200 * i, 0.01), 0.08, -0.2 + 0.15 * i)
    fx.add(R(22500), tick(1700, 0.02), 0.26)
    fx.add(R(22500) + 0.02, pop(700, 0.08), 0.13)
    fx.add(R(23000), pop(980, 0.08), 0.12)
    fx.add(R(23500), whoosh(0.4, up=True, bright=0.8), 0.10)
    fx.add(R(23500), pop(560, 0.1), 0.12)
    for r in range(4):
        a = R(23500 + 300 + r * 380)
        for j in range(5):
            fx.add(a + j * 0.068 + rng.uniform(-0.005, 0.005), key(), 0.07)
    fx.add(R(24600) + 0.27, stamp(), 0.34)
    fx.add(R(24600) + 0.30, bell(hz(81), 0.9), 0.06)

    # голосовой ввод: плашка, микрофон, слова по очереди
    fx.add(R(25350), whoosh(0.5, up=True, bright=0.8), 0.08)
    fx.add(R(25350) + 0.3, mic_on(), 0.14)
    for i, m in enumerate([62, 66, 64, 69]):
        fx.add(R(25350 + 600 + i * 144), voice_blip(hz(m)), 0.08, -0.1 + 0.07 * i)

    # «Работает везде»: отъезд в телефон, морф, подписи, разворот, ноутбук
    fx.add(R(27200), whoosh(1.1, up=False, bright=1.2), 0.22)
    fx.add(R(28000), whoosh(0.45, up=True, bright=0.7), 0.10)
    fx.add(R(28450), pop(660, 0.09), 0.12)
    for at in (28150, 30200, 32200, 34140):
        fx.add(R(at), tick(3000, 0.012), 0.08, -0.4)
    fx.add(R(29840), whoosh(0.8, up=True, bright=1.0, move=0.9), 0.24)
    fx.add(R(30640) - 0.05, pop(520, 0.08), 0.08)
    fx.add(R(31890), whoosh(0.45, up=False, bright=0.6), 0.14)
    fx.add(R(32330) - 0.02, thump(80, 0.12, 1.0, 0.3), 0.18)
    fx.add(R(32080), sweep_noise(0.45, 200, 700, width=0.5), 0.08)
    fx.add(R(32380), tick(1200, 0.015), 0.16)
    fx.add(R(32400), hinge(0.68), 0.20)
    fx.add(R(34400), toggle(), 0.24)
    fx.add(R(34500), sweep_noise(0.8, 2600, 300, width=0.6), 0.07)
    fx.add(R(36230), whoosh(0.5, up=False, bright=0.9), 0.13)
    fx.add(R(36730), pop(740, 0.08), 0.09)

    # финал: красная шторка, знак, слоган, имена, подпись, линия
    fx.add(R(38380) - 0.2, whoosh(0.75, up=True, bright=1.3), 0.30)
    fx.add(R(38380) + 0.5, thump(46, 0.5, 1.0, 0.4), 0.42)
    fx.add(F(30900), shimmer(1.4, 1480), 0.07)
    fx.add(F(30900), bell(hz(86), 2.0), 0.09)
    for i in range(5):
        fx.add(F(31500 + i * 220), pop(hz([74, 78, 81, 85, 86][i]), 0.1), 0.07, 0.4)
    fx.add(F(32500), tick(2000, 0.015), 0.07)
    fx.add(F(34000), bell(hz(74), 2.4), 0.10)
    fx.add(F(34000), bell(hz(81), 2.4), 0.07, 0.2)
    return fx


def reverb(x, seconds=1.6, mix=0.18):
    """Простой реверб: свёртка с затухающим шумом, своим для каждого канала."""
    n = int(seconds * SR)
    t = T(n)
    out = np.zeros_like(x)
    for c in range(2):
        ir = noise(n) * np.exp(-t / (seconds / 6.9 * 2.2))
        ir = lp(ir, 6000)
        ir[: int(0.012 * SR)] = 0
        ir /= np.sqrt(np.sum(ir ** 2))
        out[c] = fftconvolve(x[c], ir)[: x.shape[1]]
    return x + mix * out


def main():
    music = make_music().x
    fx = make_sfx().x
    music = reverb(music, 2.2, 0.35)
    fx = reverb(fx, 1.2, 0.16)
    # музыка уступает звукам: лёгкое приглушение по огибающей звуков
    env = np.abs(fx).max(axis=0)
    env = lp(env, 8, 1)
    duck = 1 - 0.35 * np.clip(env / (env.max() + 1e-9) * 3, 0, 1)
    mix = 0.45 * music * duck + fx  # музыка тихо под звуками: около -7 дБ к прежнему
    mix = hp(mix[0], 30), hp(mix[1], 30)
    mix = np.vstack(mix)
    # затухание в конце и мягкий ограничитель
    t = T(N)
    mix *= np.clip((DURATION - t) / 0.6, 0, 1)
    mix *= np.clip(t / 0.01, 0, 1)
    peak = np.max(np.abs(mix))
    mix = mix / peak * 1.8
    mix = np.tanh(mix) / np.tanh(1.8) * 0.8  # около -2 дБ пика: запас под истинный пик после AAC
    data = (mix.T * 32767).astype(np.int16)
    wavfile.write(OUT, SR, data)
    print(f'{OUT} {N / SR:.2f} c, пик {20 * np.log10(np.max(np.abs(mix))):.1f} дБ')


if __name__ == '__main__':
    main()
