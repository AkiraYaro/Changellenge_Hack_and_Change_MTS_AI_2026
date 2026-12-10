// Тряска входа в экран телефона: с шагом 1/120 с (в четыре раза плотнее кадра ролика) берём getBoundingClientRect устойчивых элементов внутри кадра,
// вычитаем гладкую траекторию (локальная квадратичная аппроксимация по 9 кадрам) и печатаем максимум отклонения, px экрана.
//   node shake.mjs [--from 27.0] [--to 28.45]   (время сцены st, с; вход в экран телефона и морф; время ролика = st - сдвиг сцен, берётся со страницы)
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
const args = process.argv.slice(2)
const v = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? Number(args[i + 1]) : d }
function launch() {
  const base = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright')
  if (existsSync(base)) for (const d of readdirSync(base).filter((n) => /^chromium-\d+$/.test(n)).sort().reverse()) for (const s of ['chrome-win64', 'chrome-win']) { const e = join(base, d, s, 'chrome.exe'); if (existsSync(e)) return { executablePath: e } }
  return { channel: 'chrome' }
}
const browser = await chromium.launch({ ...launch(), args: ['--hide-scrollbars', '--force-color-profile=srgb'] })
const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })).newPage()
await page.goto('http://localhost:5173/showreel.html?render=1', { waitUntil: 'networkidle' })
await page.waitForFunction(() => typeof window.__seek === 'function')
const shift = await page.evaluate(() => window.__timing.shift)
// границы заданы по времени сцены st (27,0–28,45 с = вход в экран и морф), в ролике это st - shift
const from = v('from', 27.0) - shift / 1000, to = v('to', 28.45) - shift / 1000
const SEL = { 'шапка окна': '.reel-dev__screen .asst__head', 'реплика': '.reel-dev__screen .msg--user', 'окно': '.reel-dev__screen .asst__panel' }
const series = {}
for (let ms = from * 1000; ms <= to * 1000 + 1; ms += 1000 / 120) {
  const r = await page.evaluate(async ([t, sel]) => {
    await window.__seek(t)
    const out = {}
    for (const [k, s] of Object.entries(sel)) {
      // во время морфа в экране два слоя окна с разной раскладкой (слой окна и слой телефона); отдаём все видимые
      // (суммарная непрозрачность предков >= 0,5 и не закрыты сверху) элементы, а ниже следим за тем, который ближе к прошлому отсчёту,
      // иначе замер перескакивает между слоями и показывает ложный скачок
      const alpha = (e) => { let o = 1; for (; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o }
      // не закрыт другим слоем: у предков нет более позднего соседа-слоя (.reel-dev__fit) с непрозрачностью >= 0,5, лежащего поверх
      const top = (e) => { for (let n = e; n && n.parentElement; n = n.parentElement) for (let m = n.nextElementSibling; m; m = m.nextElementSibling) if (m.classList.contains('reel-dev__fit') && alpha(m) >= 0.5) return false; return true }
      const els = [...document.querySelectorAll(s)].filter((e) => alpha(e) >= 0.5 && top(e))
      out[k] = els.map((e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height] })
    }
    return out
  }, [ms, SEL])
  for (const k of Object.keys(r)) {
    if (!r[k].length) continue
    const prev = series[k]?.[series[k].length - 1]?.v
    const dist = (a) => (prev ? Math.hypot(a[0] - prev[0], a[1] - prev[1]) : 0)
    const v = prev ? r[k].reduce((best, a) => (dist(a) < dist(best) ? a : best)) : r[k][r[k].length - 1]
    ;(series[k] ??= []).push({ ms, v })
  }
}
function solve(M) {
  const n = M.length
  for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; [M[c], M[p]] = [M[p], M[c]]; const d = M[c][c]; for (let k = c; k <= n; k++) M[c][k] /= d; for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k] } }
  return M.map((row) => row[n])
}
// отклонение от кубической аппроксимации по окну из 9 отсчётов (шаг 1/120 с, 67 мс): гладкое движение камеры и морфа ею описывается, дрожание — нет
function resid(a, lo = 0, hi = a.length) {
  const out = []
  const h = 4
  for (let i = Math.max(h, lo); i < Math.min(a.length - h, hi); i++) {
    const xs = [], ys = []
    for (let j = -h; j <= h; j++) { xs.push(j); ys.push(a[i + j]) }
    const S = (p) => xs.reduce((s, x) => s + x ** p, 0)
    const T = (p) => xs.reduce((s, x, k) => s + x ** p * ys[k], 0)
    const M = [0, 1, 2, 3].map((r) => [0, 1, 2, 3].map((c) => S(r + c)).concat(T(r)))
    const c = solve(M)
    out.push(Math.abs(a[i] - c[0]))
    if (globalThis.TRACE) globalThis.TRACE.push([i, a[i] - c[0]])
  }
  return Math.max(...out)
}
if (args.includes('--trace')) { globalThis.TRACE = []; const arr = series['шапка окна']; const col = arr.map((f) => f.v[0]); resid(col); const big = TRACE.map(([i, d]) => [Math.round(arr[i].ms), +d.toFixed(2)]).filter((x) => Math.abs(x[1]) > 0.1); console.log('x>0.1:', JSON.stringify(big)) }
for (const [k, arr] of Object.entries(series)) {
  const col = (i) => arr.map((f) => f.v[i])
  const t0 = arr.findIndex((f) => f.ms >= 28050 - shift)
  console.log(`${k} до морфа (до морфа): x ${resid(col(0), 0, t0).toFixed(3)} y ${resid(col(1), 0, t0).toFixed(3)} | морф и после: x ${resid(col(0), t0).toFixed(3)} y ${resid(col(1), t0).toFixed(3)}`)
  console.log(`${k}: кадров ${arr.length}  x(лево) ${resid(col(0)).toFixed(3)}  y(верх) ${resid(col(1)).toFixed(3)}  ширина ${resid(col(2)).toFixed(3)}  высота ${resid(col(3)).toFixed(3)}`)
}
if (args.includes('--dump')) console.log(JSON.stringify(series['окно']?.map((f) => [Math.round(f.ms), ...f.v.map((n) => +n.toFixed(2))])))
await browser.close()
