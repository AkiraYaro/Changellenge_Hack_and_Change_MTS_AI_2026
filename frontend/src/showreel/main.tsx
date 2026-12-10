import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import '@fontsource/golos-text/cyrillic-400.css'
import '@fontsource/golos-text/cyrillic-500.css'
import '@fontsource/golos-text/cyrillic-700.css'
import '@fontsource/golos-text/latin-400.css'
import '@fontsource/golos-text/latin-500.css'
import '@fontsource/golos-text/latin-700.css'
import '../styles.css'
import '../site/tokens.css'
import '../site/base.css'
import '../site/shell.css'
import '../site/landing.css'
import '../site/assistant.css'
import '../site/spotlight.css'
import '../site/blocks/blocks.css'
import './reel.css'
import './devices.css'
import tokens from '../site/tokens.css?raw'
import { DURATION, SHIFT } from './data'
import { DEV } from './Devices'
import { Reel, FINALE_SHIFT } from './Reel'

declare global {
  interface Window {
    __seek: (ms: number) => Promise<void>
    __duration: number
    /** Тайминги для проверок: сдвиг сцен относительно заставки, события устройств и сдвиг финала (время сцены, мс). */
    __timing: { shift: number; dev: typeof DEV; finaleShift: number }
    __ready: Promise<void>
  }
}

// Тёмная палитра витрины для отдельных плиток: те же значения, что в tokens.css, но по классу, а не по атрибуту <html>.
const dark = /:root\[data-theme='dark'\]\s*\{([\s\S]*?)\n\}/.exec(tokens)
if (dark) {
  const style = document.createElement('style')
  style.textContent = `.reel .tone-dark {${dark[1]}}`
  document.head.append(style)
}

const params = new URLSearchParams(location.search)
const rendering = params.get('render') === '1'
document.documentElement.dataset.theme = 'light'
document.documentElement.classList.toggle('is-render', rendering)

const host = document.getElementById('root')!
const root = createRoot(host)

let now = 0
function draw(ms: number) {
  now = Math.min(DURATION, Math.max(0, ms))
  flushSync(() => root.render(<Reel t={now} />))
}

async function preload() {
  const weights = ['400', '500', '700']
  await Promise.all(weights.flatMap((weight) => ['Аб', 'Ab'].map((text) => document.fonts.load(`${weight} 40px "Golos Text"`, text))))
  await document.fonts.ready
}

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

async function settle() {
  document.body.offsetHeight
  await document.fonts.ready
  const pending = [...document.images].filter((image) => !image.complete || image.naturalWidth === 0)
  await Promise.all(pending.map((image) => image.decode().catch(() => undefined)))
  await frame()
}

window.__duration = DURATION
window.__timing = { shift: SHIFT, dev: DEV, finaleShift: FINALE_SHIFT }
window.__ready = preload()
window.__seek = async (ms: number) => {
  await window.__ready
  draw(ms)
  await settle()
  // картинки блоков могут появиться только после первой отрисовки
  if ([...document.images].some((image) => !image.complete)) {
    draw(ms)
    await settle()
  }
}

// Обычное открытие: проигрывание в реальном времени и полоса перемотки.
if (!rendering) {
  const bar = document.createElement('div')
  bar.className = 'reel-ui'
  bar.innerHTML = `<button type="button" aria-label="Пауза">Пауза</button><input type="range" min="0" max="${DURATION}" step="1" value="0" aria-label="Перемотка" /><output>0.0 с</output>`
  document.body.append(bar)
  const button = bar.querySelector('button')!
  const range = bar.querySelector('input')!
  const out = bar.querySelector('output')!
  let playing = true
  let last = performance.now()
  const fit = () => {
    const k = Math.min(window.innerWidth / 1920, (window.innerHeight - 56) / 1080)
    host.style.transform = `scale(${k})`
  }
  fit()
  window.addEventListener('resize', fit)
  button.addEventListener('click', () => {
    playing = !playing
    button.textContent = playing ? 'Пауза' : 'Играть'
    last = performance.now()
  })
  range.addEventListener('input', () => {
    playing = false
    button.textContent = 'Играть'
    draw(Number(range.value))
  })
  const tick = (time: number) => {
    if (playing) {
      const next = now + (time - last)
      draw(next >= DURATION ? 0 : next)
    }
    last = time
    range.value = String(now)
    out.textContent = `${(now / 1000).toFixed(1)} с`
    requestAnimationFrame(tick)
  }
  window.__ready.then(() => requestAnimationFrame(tick))
} else {
  window.__ready.then(() => draw(0))
}
