import { clamp } from './anim'

/** Фокальная плоскость и перспектива сцены, px. */
export const PERSPECTIVE = 1500

/** Камера: fx, fy — точка мира в центре кадра, s — приближение, rx, ry — наклоны в градусах, fz — глубина плоскости фокуса. */
export interface Cam {
  fx: number
  fy: number
  s: number
  rx: number
  ry: number
  fz: number
}

/** Ключ пути камеры: время, затем значения в порядке Cam. */
export type CamKey = [number, number, number, number, number, number, number]

const read = (key: CamKey): Cam => ({ fx: key[1], fy: key[2], s: key[3], rx: key[4], ry: key[5], fz: key[6] })

/** Кубический сплайн Катмулла и Рома по ключам: скорость непрерывна, на концах стоит. */
function path(keys: CamKey[], t: number): Cam {
  const last = keys.length - 1
  if (t <= keys[0][0]) return read(keys[0])
  if (t >= keys[last][0]) return read(keys[last])
  let i = 1
  while (keys[i][0] < t) i++
  const a = keys[i - 1]
  const b = keys[i]
  const before = keys[Math.max(0, i - 2)]
  const after = keys[Math.min(last, i + 1)]
  const dt = b[0] - a[0]
  const u = (t - a[0]) / dt
  const u2 = u * u
  const u3 = u2 * u
  const h00 = 2 * u3 - 3 * u2 + 1
  const h10 = u3 - 2 * u2 + u
  const h01 = -2 * u3 + 3 * u2
  const h11 = u3 - u2
  const out = [] as number[]
  for (let c = 1; c <= 6; c++) {
    const m0 = i - 1 === 0 ? 0 : (b[c] - before[c]) / (b[0] - before[0])
    const m1 = i === last ? 0 : (after[c] - a[c]) / (after[0] - a[0])
    out.push(h00 * a[c] + h10 * dt * m0 + h01 * b[c] + h11 * dt * m1)
  }
  return { fx: out[0], fy: out[1], s: out[2], rx: out[3], ry: out[4], fz: out[5] }
}

const SIGMA = 240
const TAPS = [-3, -2.5, -2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 2.5, 3]

/** Путь, сглаженный по времени гауссовым окном: непрерывны скорость и ускорение. */
export function camAt(keys: CamKey[], t: number): Cam {
  let weight = 0
  const sum: Cam = { fx: 0, fy: 0, s: 0, rx: 0, ry: 0, fz: 0 }
  for (const tap of TAPS) {
    const w = Math.exp(-0.5 * tap * tap)
    const c = path(keys, t + tap * SIGMA)
    sum.fx += c.fx * w
    sum.fy += c.fy * w
    sum.s += c.s * w
    sum.rx += c.rx * w
    sum.ry += c.ry * w
    sum.fz += c.fz * w
    weight += w
  }
  return { fx: sum.fx / weight, fy: sum.fy / weight, s: sum.s / weight, rx: sum.rx / weight, ry: sum.ry / weight, fz: sum.fz / weight }
}

/** Та же математика, что у CSS-преобразования мира: куда на экране попадает точка мира. */
export function project(cam: Cam, x: number, y: number, z: number): { x: number; y: number } {
  const rad = Math.PI / 180
  const px = (x - cam.fx) * cam.s
  const py = (y - cam.fy) * cam.s
  const pz = z * cam.s
  const cb = Math.cos(cam.ry * rad)
  const sb = Math.sin(cam.ry * rad)
  const ca = Math.cos(cam.rx * rad)
  const sa = Math.sin(cam.rx * rad)
  const x1 = px * cb + pz * sb
  const z1 = -px * sb + pz * cb
  const y2 = py * ca - z1 * sa
  const z2 = py * sa + z1 * ca
  const k = PERSPECTIVE / Math.max(80, PERSPECTIVE - z2)
  return { x: 960 + x1 * k, y: 540 + y2 * k }
}

/** Скорость точки на экране, px/с: по центральной разности камеры. */
export function screenSpeed(keys: CamKey[], t: number, x: number, y: number, z: number): { x: number; y: number } {
  const h = 20
  const a = project(camAt(keys, t - h), x, y, z)
  const b = project(camAt(keys, t + h), x, y, z)
  return { x: ((b.x - a.x) / (2 * h)) * 1000, y: ((b.y - a.y) / (2 * h)) * 1000 }
}

/** Строка transform для мира: центр кадра в (fx, fy), наклоны и приближение вокруг этой точки. */
export function worldTransform(cam: Cam): { transformOrigin: string; transform: string } {
  return {
    transformOrigin: `${cam.fx}px ${cam.fy}px`,
    transform: `translate(${960 - cam.fx}px, ${540 - cam.fy}px) rotateX(${cam.rx}deg) rotateY(${cam.ry}deg) scale3d(${cam.s}, ${cam.s}, ${cam.s})`,
  }
}

/** Размытие по глубине, px на экране: нуль в плоскости фокуса и небольшой запас вокруг. */
export function depthBlur(z: number, fz: number): number {
  return clamp(Math.abs(z - fz) * 0.026 - 0.4, 0, 14)
}
