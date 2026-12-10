/** Чистые функции времени: вся анимация ролика — функция от миллисекунд. */

export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k

/** Доля пути t между a и b, 0..1. */
export const seg = (t: number, a: number, b: number) => clamp((t - a) / (b - a))

export const easeOut = (x: number) => 1 - Math.pow(1 - clamp(x), 3)
export const easeOutExpo = (x: number) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp(x)))
export const easeInOut = (x: number) => {
  const k = clamp(x)
  return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2
}

/** Быстрый выход с лёгким перелётом и возвратом: для переходов между устройствами. */
export const easeOutBack = (x: number, c = 1.25) => {
  const k = clamp(x) - 1
  return 1 + (c + 1) * k * k * k + c * k * k
}

/** Мягкая пружина с лёгким перелётом: 0 -> 1 за x от 0 до 1. */
export const spring = (x: number) => {
  const k = clamp(x)
  if (k >= 1) return 1
  return 1 - Math.exp(-7 * k) * Math.cos(10 * k)
}

/** Показать часть строки: печать от a до b. */
export const typed = (text: string, t: number, a: number, b: number) =>
  text.slice(0, Math.round(text.length * seg(t, a, b)))

export interface Key {
  t: number
  x: number
  y: number
  s: number
}

/** Камера: плавный переход между ключами (x, y — сдвиг мира, s — масштаб). */
export function camera(keys: Key[], t: number): Key {
  if (t <= keys[0].t) return keys[0]
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1]
    const b = keys[i]
    if (t <= b.t) {
      const k = easeInOut(seg(t, a.t, b.t))
      return { t, x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), s: lerp(a.s, b.s, k) }
    }
  }
  return keys[keys.length - 1]
}
