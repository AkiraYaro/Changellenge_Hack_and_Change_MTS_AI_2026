import type { ReactNode } from 'react'
import { PERSPECTIVE, depthBlur, screenSpeed } from './camera'
import type { Cam, CamKey } from './camera'

interface PlaneProps {
  keys: CamKey[]
  name: string
  z: number
  cam: Cam
  t: number
  /** Точка плоскости (мир), по которой считается скорость на экране. */
  at?: [number, number]
  /** Размытие по глубине. */
  dof?: boolean
  /** Доля размытия движением. */
  motion?: number
  /** Запас области фильтра, px. */
  pad?: number
  style?: React.CSSProperties
  defs: ReactNode[]
  children: ReactNode
}

/** Плоскость сцены на своей глубине: размытие по глубине и от движения камеры — один SVG-фильтр. */
export function Plane({ keys, name, z, cam, t, at = [960, 540], dof = true, motion = 1, pad = 80, style, defs, children }: PlaneProps) {
  const k = (cam.s * PERSPECTIVE) / Math.max(200, PERSPECTIVE - z * cam.s)
  const d = dof ? depthBlur(z, cam.fz) : 0
  const v = screenSpeed(keys, t, at[0], at[1], z)
  const near = Math.abs(z - cam.fz) < 90 ? 0.3 : 1
  const mx = Math.min(12, Math.abs(v.x) * 0.012 * motion * near)
  const my = Math.min(12, Math.abs(v.y) * 0.012 * motion * near)
  const sx = Math.sqrt(d * d + mx * mx) / k
  const sy = Math.sqrt(d * d + my * my) / k
  const on = sx > 0.3 || sy > 0.3
  if (on) {
    defs.push(
      <filter key={name} id={`blur-${name}`} filterUnits="userSpaceOnUse" x={-pad} y={-pad} width={1920 + pad * 2} height={1080 + pad * 2} colorInterpolationFilters="sRGB">
        <feGaussianBlur stdDeviation={`${sx.toFixed(2)} ${sy.toFixed(2)}`} />
      </filter>,
    )
  }
  return (
    <div className="reel-plane" style={{ transform: `translateZ(${z.toFixed(2)}px)`, filter: on ? `url(#blur-${name})` : undefined, ...style }}>
      {children}
    </div>
  )
}

/** Мягкие круги-боке: задают глубину, не отвлекая от центра. */
export const BOKEH_BACK = [
  { x: 120, y: 160, r: 170, c: 'var(--c-red)', a: 0.1 },
  { x: 1500, y: 90, r: 230, c: 'var(--c-ink)', a: 0.07 },
  { x: 2250, y: 640, r: 200, c: 'var(--c-red)', a: 0.09 },
  { x: 780, y: 1080, r: 260, c: 'var(--c-ink)', a: 0.06 },
  { x: -320, y: 700, r: 220, c: 'var(--c-red)', a: 0.08 },
  { x: 1700, y: 1200, r: 190, c: 'var(--c-red)', a: 0.07 },
  { x: 420, y: -230, r: 210, c: 'var(--c-ink)', a: 0.06 },
]
export const BOKEH_FRONT = [
  { x: 40, y: 900, r: 120, c: 'var(--c-red)', a: 0.1 },
  { x: 1800, y: 230, r: 150, c: 'var(--c-ink)', a: 0.07 },
  { x: 1000, y: 1180, r: 130, c: 'var(--c-red)', a: 0.08 },
  { x: 2100, y: 960, r: 110, c: 'var(--c-red)', a: 0.07 },
]

export function Bokeh({ items, t, drift }: { items: typeof BOKEH_BACK; t: number; drift: number }) {
  return (
    <>
      {items.map((item, index) => (
        <span
          key={index}
          className="reel-bokeh"
          style={{
            left: item.x + Math.sin(t / 5200 + index * 1.7) * drift - item.r,
            top: item.y + Math.cos(t / 6100 + index) * drift - item.r,
            width: item.r * 2,
            height: item.r * 2,
            background: item.c,
            opacity: item.a * 0.5,
          }}
        />
      ))}
    </>
  )
}

