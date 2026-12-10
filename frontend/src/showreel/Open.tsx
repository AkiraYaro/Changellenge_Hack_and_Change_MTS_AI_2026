import type { ReactNode } from 'react'
import { clamp, easeInOut, easeOut, easeOutExpo, lerp, seg } from './anim'
import { camAt, depthBlur, project } from './camera'
import { STAGE_KEYS } from './Stage'

/**
  Заставка 0–3 с (быстрая вспышка и сразу знак; внутри считает по прежней шкале через openTime): сгусток энергии (искры по спирали, электрические разряды) собирается в ядро,
  ядро переходит в знак Energytool, из-под знака выезжают буквы слова, затем знак со словом
  уменьшается и садится на место бренда в шапке главной. Всё — функция времени, случайность посеяна.
*/

const WORD = 'Energytool'
/** Мера большой раскладки, px сцены. */
const MARK = 210
const FONT = 210
const GAP = 36
const CX = 960
const CY = 500
const SPACING_BIG = -0.045
const SPACING_BRAND = -0.02

/** Время (мс) ключевых событий. */
const T = {
  burst: 1700,
  morph: [1700, 2200],
  bolt: [2000, 2450],
  boltFill: [2300, 2600],
  letters: 2250,
  sub: [2400, 2700],
  subOut: [3520, 3700],
  fly: [3500, 4400],
}

const hash = (n: number) => {
  let x = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b)
  x ^= x >>> 13
  x = Math.imul(x, 0xc2b2ae35)
  x ^= x >>> 16
  return (x >>> 0) / 4294967296
}

/** Накопленные ширины слова без межбуквенного интервала, при шрифте FONT: сдвиги букв с учётом пар. */
let advances: number[] | null = null
function wordAdvances(): number[] {
  if (advances) return advances
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) return WORD.split('').map((_, index) => index * FONT * 0.55)
  ctx.font = `700 ${FONT}px "Golos Text"`
  const list = Array.from({ length: WORD.length + 1 }, (_, index) => ctx.measureText(WORD.slice(0, index)).width)
  if (list[WORD.length] > 100) advances = list
  return list
}

/** Где на экране окажется бренд шапки главной: центр знака, его размер, левый край слова, кегль слова, размытие по глубине. */
function brandTarget(t: number) {
  const cam = camAt(STAGE_KEYS, Math.max(3500, t))
  const at = (x: number, y: number) => project(cam, 960 + (x - 960) * 1.107, 540 + (y - 540) * 1.107, -160)
  const c = at(176, 52)
  const a = at(150, 52)
  const b = at(250, 52)
  const k = (b.x - a.x) / 100
  return { x: c.x, y: c.y, size: 52 * k, left: at(216, 52).x, font: 34 * k, blur: depthBlur(-160, cam.fz) }
}

/** Молния: ломаная от (x0, y0) к (x1, y1) с боковым смещением, затухающим к концам. */
function bolt(x0: number, y0: number, x1: number, y1: number, seed: number, amp: number) {
  const n = 15
  const dx = x1 - x0
  const dy = y1 - y0
  const len = Math.hypot(dx, dy) || 1
  const nx = -dy / len
  const ny = dx / len
  const pts: string[] = []
  for (let i = 0; i <= n; i++) {
    const u = i / n
    const env = Math.sin(Math.PI * u) * (0.35 + 0.65 * u)
    const off = (hash(seed + i * 31) - 0.5) * 2 * amp * env
    pts.push(`${(x0 + dx * u + nx * off).toFixed(1)},${(y0 + dy * u + ny * off).toFixed(1)}`)
  }
  return pts.join(' ')
}

const SPARKS = 120
const ARCS = 10

function Energy({ t }: { t: number }) {
  const grow = easeInOut(seg(t, 0, T.burst))
  const live = t < T.burst + 80
  const core = (24 + 30 * grow) * (1 + 0.08 * Math.sin(t / 37) + 0.05 * Math.sin(t / 91)) * (1 - seg(t, 2150, 2250))
  const sparks: ReactNode[] = []
  if (live) {
    for (let i = 0; i < SPARKS; i++) {
      const L = 900 + hash(i * 5 + 1) * 700
      const t0 = -L + hash(i * 5 + 2) * (L + 1400)
      const cycle = Math.floor((t - t0) / L)
      if (cycle < 0) continue
      const spawn = t0 + cycle * L
      if (spawn > 1450) continue
      const id = i + cycle * 211
      const R0 = 240 + hash(id * 3 + 4) * 720
      const a0 = hash(id * 3 + 5) * Math.PI * 2
      const swirl = 1.4 + hash(id * 3 + 6) * 1.6
      const at = (u: number) => {
        const r = R0 * Math.pow(1 - u, 1.7)
        const a = a0 + swirl * Math.pow(u, 0.8)
        return { x: CX + Math.cos(a) * r, y: CY + Math.sin(a) * r * 0.82 }
      }
      const u = (t - spawn) / L
      if (u >= 1) continue
      const head = at(u)
      const tail = at(Math.max(0, u - 70 / L))
      const near = 1 - Math.min(1, Math.hypot(head.x - CX, head.y - CY) / 420)
      const hot = near > 0.35
      sparks.push(
        <line
          key={i}
          x1={tail.x.toFixed(1)}
          y1={tail.y.toFixed(1)}
          x2={head.x.toFixed(1)}
          y2={head.y.toFixed(1)}
          stroke={hot ? '#fff' : '#ff4a68'}
          strokeWidth={2 + near * 3}
          strokeLinecap="round"
          opacity={0.35 + 0.65 * Math.min(1, u * 4)}
        />,
      )
    }
  }

  const arcs: ReactNode[] = []
  if (live) {
    for (let j = 0; j < ARCS; j++) {
      const start = j * 80
      if (t < start) continue
      const p = 200 + j * 27
      const shifted = t + j * 113
      const k = Math.floor(shifted / p)
      const within = (shifted % p) / p
      if (within > 0.64) continue
      const ang = hash(j * 17 + k * 3) * Math.PI * 2
      const far = 520 + hash(j * 19 + k * 5) * 460
      const x0 = CX + Math.cos(ang) * far
      const y0 = CY + Math.sin(ang) * far * 0.8
      const x1 = CX + Math.cos(ang) * core * 0.7
      const y1 = CY + Math.sin(ang) * core * 0.7
      const points = bolt(x0, y0, x1, y1, k * 977 + Math.floor(t / 55) * 13 + j, 34 + 20 * hash(j + k))
      const head = easeOut(seg(within, 0, 0.22))
      const fade = 1 - seg(within, 0.42, 0.64)
      const w = 1 + 0.9 * grow
      arcs.push(
        <g key={j} opacity={fade}>
          <polyline points={points} pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - head} fill="none" stroke="#ff0032" strokeWidth={10 * w} strokeLinejoin="round" strokeLinecap="round" opacity={0.55} filter="url(#open-glow)" />
          <polyline points={points} pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - head} fill="none" stroke="#fff" strokeWidth={2.6 * w} strokeLinejoin="round" strokeLinecap="round" />
        </g>,
      )
    }
  }

  const flash = easeOut(seg(t, T.burst, T.burst + 120)) * (1 - easeInOut(seg(t, T.burst + 60, T.burst + 360)))
  const ringA = seg(t, 1760, 2500)
  const ringB = seg(t, 1900, 2650)
  const halo = (0.16 + 0.34 * grow) * (1 - easeInOut(seg(t, 2200, 3300)) * 0.7)
  return (
    <svg className="reel-open__fx" width="1920" height="1080" viewBox="0 0 1920 1080" aria-hidden="true">
      <defs>
        <filter id="open-glow" x="-20%" y="-20%" width="140%" height="140%" colorInterpolationFilters="sRGB">
          <feGaussianBlur stdDeviation="7" />
        </filter>
        <filter id="open-glow-big" x="-50%" y="-50%" width="200%" height="200%" colorInterpolationFilters="sRGB">
          <feGaussianBlur stdDeviation="26" />
        </filter>
        <radialGradient id="open-flash">
          <stop offset="0" stopColor="#fff" stopOpacity="1" />
          <stop offset="0.3" stopColor="#fff" stopOpacity="0.85" />
          <stop offset="0.6" stopColor="#ff4a68" stopOpacity="0.35" />
          <stop offset="1" stopColor="#ff0032" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="open-halo">
          <stop offset="0" stopColor="#ff0032" stopOpacity="0.9" />
          <stop offset="0.45" stopColor="#ff0032" stopOpacity="0.28" />
          <stop offset="1" stopColor="#ff0032" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx={CX} cy={CY} r={150 + 330 * grow} fill="url(#open-halo)" opacity={halo * 1.6} />
      <g filter="url(#open-glow)" opacity={0.9}>
        {sparks}
      </g>
      <g>{sparks}</g>
      {arcs}
      {t < 2250 && (
        <>
          <circle cx={CX} cy={CY} r={core * 2.2} fill="#ff0032" opacity={0.65} filter="url(#open-glow-big)" />
          <circle cx={CX} cy={CY} r={core} fill="#fff" />
        </>
      )}
      {flash > 0 && <circle cx={CX} cy={CY} r={lerp(620, 120, flash)} fill="url(#open-flash)" opacity={flash} />}
      {ringA > 0 && ringA < 1 && (
        <circle cx={CX} cy={CY} r={lerp(110, 820, easeOut(ringA))} fill="none" stroke="#ff0032" strokeWidth={lerp(9, 1.5, ringA)} opacity={1 - ringA} />
      )}
      {ringB > 0 && ringB < 1 && (
        <circle cx={CX} cy={CY} r={lerp(100, 620, easeOut(ringB))} fill="none" stroke="#fff" strokeWidth={lerp(4, 1, ringB)} opacity={(1 - ringB) * 0.7} />
      )}
    </svg>
  )
}

/** Контур молнии из знака (путь иконки), рисуется штрихом, затем заливается. */
const BOLT_PATH = 'M13.5 2 5 13.5h6L10 22l9-12h-6z'

/** Реальное время (мс), с которого кадр замедляется: «ИИ-консультант» к этому моменту стоит на месте целиком. */
const SLOW_FROM = 1433
/** Длительность замедления до посадки знака в шапку; вместе с прежними 2,1 с даёт OPEN_EXTRA = SLOW_FROM + SLOW_SPAN - 2100. */
const SLOW_SPAN = 1520

/**
  Время заставки сжато: сначала короткий сгусток (последние 600 мс прежней сборки), вспышка на 0,6 с,
  затем знак и буквы чуть быстрее. Когда подпись «ИИ-консультант» встала на место, кадр плавно замедляется
  (последние буквы, лёгкий наезд) на SLOW_SPAN мс, подпись остаётся полностью видимой, и только потом знак летит в шапку.
  Возвращает время прежней раскладки событий.
*/
export function openTime(real: number): number {
  if (real < 600) return real + 1100
  const slowFrom = 1700 + (SLOW_FROM - 600) * 1.2
  if (real < SLOW_FROM) return 1700 + (real - 600) * 1.2
  if (real < SLOW_FROM + SLOW_SPAN) return slowFrom + ((real - SLOW_FROM) * (3500 - slowFrom)) / SLOW_SPAN
  return 3500 + (real - SLOW_FROM - SLOW_SPAN)
}

export function Open({ t: real }: { t: number }) {
  const t = openTime(real)
  const bgAlpha = 1 - easeInOut(seg(t, 3700, 4000))
  const pull = 1 + 0.04 * (1 - easeInOut(seg(t, 0, 3400)))

  // большая раскладка
  const morph = easeInOut(seg(t, T.morph[0], T.morph[1]))
  const white = 1 - easeOut(seg(t, 1750, 2150))
  const adv = wordAdvances()
  const n = WORD.length
  const wordBig = adv[n] + SPACING_BIG * FONT * n
  const letters = easeInOut(seg(t, T.letters, T.letters + 900))
  const rowW = MARK + (GAP + wordBig) * letters
  const bigX = CX - rowW / 2 + MARK / 2
  const markBig = lerp(104, MARK, morph)

  // полёт в шапку
  const f = easeInOut(seg(t, T.fly[0], T.fly[1]))
  const target = brandTarget(t)
  const mx = lerp(bigX, target.x, f)
  const my = lerp(CY, target.y, f)
  const size = lerp(markBig, target.size, f)
  const radius = lerp(lerp(50, 24, morph), 26.9, f)
  const fs = lerp(FONT, target.font, f)
  const spacing = lerp(SPACING_BIG, SPACING_BRAND, f)
  const left = lerp(bigX + MARK / 2 + GAP, target.left, f)
  const blur = target.blur * f
  // слово остаётся белым, пока фон тёмный, и становится чернильным, когда фон уже светлее половины
  const wordColor = `color-mix(in srgb, var(--c-ink) ${(easeInOut(seg(bgAlpha, 0.55, 0.4)) * 100).toFixed(1)}%, #fff)`

  const glow = 90 * (1 - seg(t, 1800, 3000)) * (1 - f)
  const boltDraw = easeInOut(seg(t, T.bolt[0], T.bolt[1]))
  const boltFill = easeOut(seg(t, T.boltFill[0], T.boltFill[1]))
  const sub = easeOut(seg(t, T.sub[0], T.sub[1])) * (1 - easeInOut(seg(t, T.subOut[0], T.subOut[1])))
  const markShown = t >= T.morph[0] - 40

  return (
    <div className="reel-open" style={{ background: `rgba(29, 32, 35, ${bgAlpha.toFixed(3)})` }}>
      <div className="reel-open__world" style={{ transform: `scale(${pull.toFixed(4)})`, transformOrigin: `${CX}px ${CY}px` }}>
        {bgAlpha > 0.02 && <Energy t={t} />}
        <div className="reel-open__group" style={{ filter: blur > 0.3 ? `blur(${blur.toFixed(2)}px)` : undefined }}>
          <div className="reel-open__word" style={{ left, top: my - fs * 0.55, fontSize: fs, height: fs * 1.1, color: wordColor }}>
            {WORD.split('').map((letter, index) => {
              const x = (adv[index] * fs) / FONT + spacing * fs * index
              // буква выезжает из знака недалеко и проявляется, поэтому соседние не налезают друг на друга
              const at = T.letters + index * 75
              const e = easeOutExpo(seg(t, at, at + 560))
              const dx = (1 - e) * 70 * (fs / FONT)
              const out = clamp(seg(t, at, at + 220))
              return (
                <span key={index} style={{ left: x, transform: `translateX(${(-dx).toFixed(2)}px)`, opacity: out }}>
                  {letter}
                </span>
              )
            })}
          </div>
          {markShown && (
            <span
              className="reel-open__mark"
              style={{
                left: mx - size / 2,
                top: my - size / 2,
                width: size,
                height: size,
                borderRadius: `${radius}%`,
                background: `color-mix(in srgb, #fff ${(white * 100).toFixed(1)}%, var(--c-red))`,
                boxShadow: glow > 1 ? `0 0 ${glow}px ${glow / 4}px rgba(255, 0, 50, 0.75)` : undefined,
              }}
            >
              <svg viewBox="0 0 24 24" style={{ width: size * 0.575, height: size * 0.575 }} aria-hidden="true">
                <path
                  d={BOLT_PATH}
                  pathLength={1}
                  fill="#fff"
                  fillOpacity={boltFill}
                  stroke="#fff"
                  strokeWidth={0.9}
                  strokeLinejoin="round"
                  strokeDasharray="1 1"
                  strokeDashoffset={1 - boltDraw}
                  strokeOpacity={1 - boltFill}
                />
              </svg>
            </span>
          )}
        </div>
        <p className="reel-open__sub" style={{ opacity: sub, transform: `translateY(${(1 - sub) * 26}px)`, top: CY + MARK / 2 + 70 }}>
          ИИ-консультант
        </p>
      </div>
    </div>
  )
}
