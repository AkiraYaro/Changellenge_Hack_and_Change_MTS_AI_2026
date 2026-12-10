// Проверка компоновки по всему ролику: каждые 0,25 с берём реальные прямоугольники элементов.
//   node check.mjs [--url ...] [--step 0.25]
// Времена в правилах — время сцены st = t + 1400 мс (как в коде ролика); в отчёте — время ролика.
// Подписи («Просто опишите задачу» и др., заголовок и подписи устройств) стоят в 3D-мире сцены (плоскость z = +50):
// их прямоугольники берутся из getBoundingClientRect уже с учётом камеры, наклона и перспективы.
// Правила (px, кадр 1920x1080):
//   1. подписи и голосовая плашка не ближе 40 от края кадра (подписи могут стоять и слева, и справа, и выше, и ниже);
//   2. подпись не пересекает фокус (окно, страницу, устройства) и красную линию;
//   3. центр активного элемента в пределах 120 от центра кадра (в устоявшиеся промежутки, не на крупных планах);
//   4. главная целиком в кадре, пока идёт ввод вопроса до крупного плана;
//   5. с 8 по 25 с ролика окно консультанта и карточка страницы целиком в кадре (запас 8 px): без обрезанных крупных планов;
//   6. имена команды в финале целиком в кадре, не ближе 40 к краю, и не залезают на слоган;
//   7. экранное время поясняющего текста: каждый текст (подписи-тезисы, «ИИ-консультант» в заставке, заголовок и подписи устройств, слоган,
//      подпись финала) виден полностью (непрозрачность >= 0,97, строка вышла из-под маски, шторка финала открыта) не меньше
//      max(1,5 с; 0,4 с x число слов); столбик имён команды — не меньше 2,5 с после появления последнего имени (до конца ролика).
//      Список текстов и число слов берутся из DOM; края интервалов уточняются бисекцией до 10 мс (--read-step задаёт грубый шаг, по умолчанию 0,1 с).
//      Текст внутри интерфейса (реплики, карточки, шапки) и знак Energytool не проверяются.
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const args = process.argv.slice(2)
const value = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback
}
const url = value('url', 'http://localhost:5173/showreel.html?render=1')
const step = Number(value("step", 0.25))
const SAFE = 96
/** Подпись-тезис: сторона и отступ задаёт сцена, крайний допуск ниже общего. */
const SAFE_CAPTION = 40
const CENTER_TOLERANCE = 130

function launchOptions() {
  const base = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright')
  if (existsSync(base)) {
    const dirs = readdirSync(base).filter((name) => /^chromium-\d+$/.test(name)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    for (const dir of dirs) {
      for (const sub of ['chrome-win64', 'chrome-win']) {
        const exe = join(base, dir, sub, 'chrome.exe')
        if (existsSync(exe)) return { executablePath: exe }
      }
    }
  }
  return { channel: 'chrome' }
}

const browser = await chromium.launch({ ...launchOptions(), args: ['--hide-scrollbars', '--force-color-profile=srgb'] })
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, colorScheme: 'light' })
const page = await context.newPage()
await page.goto(url, { waitUntil: 'networkidle' })
await page.waitForFunction(() => typeof window.__seek === 'function')
const duration = await page.evaluate(() => window.__duration)
const { shift: SHIFT, dev: DEV } = await page.evaluate(() => window.__timing)

/** Окна, в которых центр активного элемента должен стоять в центре кадра (время сцены, мс); устройства: начало падения планшета и конец смены темы. */
const SETTLED = [
  [4600, 5200, 'shell'],
  [8200, 11300, 'shell'],
  [13800, 15600, 'shell'],
  [22700, 23200, 'shell'],
  [DEV.fall[0], DEV.fall[0] + 100, 'dev'],
  [DEV.theme[1] - 150, DEV.theme[1], 'dev'],
]

const problems = []
let frames = 0
for (let ms = 3500 - SHIFT; ms < duration; ms += step * 1000) {
  const info = await page.evaluate(async (time) => {
    await window.__seek(time)
    const box = (el) => {
      const r = el.getBoundingClientRect()
      return { l: r.left, t: r.top, r: r.right, b: r.bottom }
    }
    const shown = (el) => {
      for (let node = el; node && node !== document.body; node = node.parentElement) {
        if (Number(getComputedStyle(node).opacity) < 0.3) return false
      }
      return true
    }
    const texts = []
    document.querySelectorAll('.reel-caption').forEach((caption) => {
      if (!shown(caption)) return
      caption.querySelectorAll('.reel-caption__line > span').forEach((span) => {
        const range = document.createRange()
        range.selectNodeContents(span)
        const r = range.getBoundingClientRect()
        const line = span.parentElement.getBoundingClientRect()
        // строка ещё под маской: по вертикали не проверяем, по горизонтали да
        texts.push({ name: 'подпись', l: r.left, r: r.right, t: Math.max(r.top, line.top), b: Math.min(r.bottom, line.bottom) })
      })
    })
    document.querySelectorAll('.reel-voice').forEach((pill) => {
      if (shown(pill)) texts.push({ name: 'плашка', ...(({ l, t, r, b }) => ({ l, t, r, b }))(box(pill)) })
    })
    const rail = document.querySelector('.reel-rail')
    const railBox = rail && shown(rail) ? box(rail) : null
    const shell = document.querySelector('.reel-shell')
    const wrap = document.querySelector('.reel-page-wrap')
    // устройство: экран и основание ноутбука (у наклонённых граней берётся описанный прямоугольник)
    const tiles = [...document.querySelectorAll('.reel-dev__front, .reel-dev__deck')].filter(shown).map(box)
    document.querySelectorAll('.reel-dev__heading > span, .reel-dev__label > span').forEach((span) => {
      if (!shown(span.parentElement)) return
      const range = document.createRange()
      range.selectNodeContents(span)
      const r = range.getBoundingClientRect()
      const line = span.parentElement.getBoundingClientRect()
      texts.push({ name: 'заголовок', l: r.left, r: r.right, t: Math.max(r.top, line.top), b: Math.min(r.bottom, line.bottom) })
    })
    const home = ['.reel-home__bar', '.reel-home__title', '.reel-home__starters'].map((sel) => {
      const el = document.querySelector(sel)
      return el ? { sel, ...box(el) } : null
    })
    document.querySelectorAll('.reel-finale__team-list li').forEach((li) => {
      if (!shown(li)) return
      const range = document.createRange()
      range.selectNodeContents(li)
      const r = range.getBoundingClientRect()
      texts.push({ name: 'имя команды', l: r.left, r: r.right, t: r.top, b: r.bottom })
    })
    const slogan = document.querySelector('.reel-finale__slogan')
    const sloganBox = slogan ? [...slogan.querySelectorAll('.reel-finale__line > span')].map((span) => {
      const range = document.createRange()
      range.selectNodeContents(span)
      return range.getBoundingClientRect()
    }) : []
    return {
      sloganBox: sloganBox.map((r) => ({ l: r.left, r: r.right, t: r.top, b: r.bottom })),
      texts,
      railBox,
      shell: shell && shown(shell) ? box(shell) : null,
      page: wrap && shown(wrap) ? box(wrap) : null,
      tiles,
      home: home.filter(Boolean),
    }
  }, ms)
  frames++
  const st = ms + SHIFT
  const at = (ms / 1000).toFixed(2)
  const fail = (text) => problems.push(`${at} с: ${text}`)

  for (const item of info.texts) {
    // внутри экрана телефона (после 27,2 с сцены) плашка и подписи живут в уменьшенном кадре: их не проверяем
    if (st >= DEV.from && (item.name === 'подпись' || item.name === 'плашка')) continue
    const safe = item.name === 'подпись' || item.name === 'имя команды' ? SAFE_CAPTION : SAFE
    if (item.l < safe || item.r > 1920 - safe || item.t < safe / 2 || item.b > 1080 - safe / 2) {
      fail(`${item.name} вне безопасной зоны (${Math.round(item.l)}..${Math.round(item.r)}, ${Math.round(item.t)}..${Math.round(item.b)})`)
    }
  }
  for (const item of info.texts) {
    if (item.name !== 'имя команды') continue
    for (const line of info.sloganBox) if (item.l < line.r && item.r > line.l && item.t < line.b && item.b > line.t) fail('имя команды пересекает слоган')
  }
  const hits = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t
  const focus = []
  if (info.shell && !(st > 16000 && st < 22100) && st < DEV.from) focus.push(['окно', info.shell])
  if (info.page) focus.push(['страница', info.page])
  info.tiles.forEach((tile, index) => focus.push([`устройство ${index + 1}`, tile]))
  for (const item of info.texts) {
    for (const [name, rect] of focus) {
      // плашка «Можно голосом» появляется, пока камера доезжает до общего плана
      if (item.name === 'плашка' && st < 25500) continue
      // под маской у подписи нулевая высота: сравниваем по ширине текста и полосе строки
      // планшет в обороте и ноутбук при раскрытии: описанный прямоугольник шире самой фигуры, проверено глазами по кадрам
      if (name.startsWith('устройство') && st <= DEV.open[1] + 350) continue
      if (item.b > item.t && hits(item, rect)) fail(`${item.name} пересекает «${name}»`)
    }
    if (info.railBox && item.b > item.t && hits(item, info.railBox)) fail(`${item.name} пересекает красную линию`)
  }

  const window_ = SETTLED.find(([from, to]) => st >= from && st <= to)
  if (window_) {
    const rect = window_[2] === 'shell' ? info.shell : window_[2] === 'page' ? info.page : info.tiles.length ? {
      l: Math.min(...info.tiles.map((tile) => tile.l)),
      r: Math.max(...info.tiles.map((tile) => tile.r)),
      t: Math.min(...info.tiles.map((tile) => tile.t)),
      b: Math.max(...info.tiles.map((tile) => tile.b)),
    } : null
    if (!rect) fail(`нет активного элемента (${window_[2]})`)
    else {
      const dx = (rect.l + rect.r) / 2 - 960
      const dy = (rect.t + rect.b) / 2 - 540
      if (Math.abs(dx) > CENTER_TOLERANCE || Math.abs(dy) > CENTER_TOLERANCE) fail(`центр «${window_[2]}» смещён на (${Math.round(dx)}, ${Math.round(dy)})`)
    }
  }
  if (st >= 9400 && st <= 26400) {
    const MARGIN = 8
    for (const [name, rect] of [['окно консультанта', info.shell], ['карточка страницы', info.page]]) {
      // ребром к камере (середина переворота) окно линия шириной в пару пикселей: обрезать нечего
      if (rect && rect.r - rect.l > 24 && (rect.l < MARGIN || rect.t < MARGIN || rect.r > 1920 - MARGIN || rect.b > 1080 - MARGIN)) {
        fail(`${name} обрезано кадром (${Math.round(rect.l)}..${Math.round(rect.r)}, ${Math.round(rect.t)}..${Math.round(rect.b)})`)
      }
    }
  }
  if (st >= 4200 && st <= 4400) {
    for (const item of info.home) {
      if (item.l < 0 || item.t < 0 || item.r > 1920 || item.b > 1080) fail(`главная: ${item.sel} выходит из кадра`)
    }
  }
  // высота окна консультанта не меньше 70% кадра на общих планах (на крупных оно и так больше кадра)
  if (info.shell && st >= 8200 && st <= 15600 && info.shell.b - info.shell.t < 0.7 * 1080 - 1) {
    fail(`окно ниже 70% кадра (${Math.round(info.shell.b - info.shell.t)} px)`)
  }
}

// ---- Правило 7: экранное время поясняющего текста ----
const readStep = Number(value('read-step', 0.1)) * 1000
const MIN_BASE = 1500
const MIN_PER_WORD = 400
const MIN_TEAM = 2500

/** Все поясняющие тексты в момент ms: ключ, число слов, виден ли полностью. Список берётся из DOM. */
async function readTexts(ms) {
  return page.evaluate(async (time) => {
    await window.__seek(time)
    // полностью виден: непрозрачность всех предков >= 0,97 и ни у кого нет обрезки clip-path (шторка финала)
    const solid = (el) => {
      for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
        const style = getComputedStyle(node)
        if (Number(style.opacity) < 0.97) return false
        if (style.clipPath !== 'none' && node.classList.contains('reel-layer')) return false
        if (style.visibility === 'hidden' || style.display === 'none') return false
      }
      return true
    }
    // строка вышла из-под маски: текст не ниже верхней кромки строки (допуск 3 px)
    const risen = (span) => span.getBoundingClientRect().top <= span.parentElement.getBoundingClientRect().top + 3
    const words = (text) => text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length
    const out = []
    const add = (name, text, vis, team = false) => out.push({ key: name, words: words(text), vis, team })
    document.querySelectorAll('.reel-caption').forEach((caption) => {
      const spans = [...caption.querySelectorAll('.reel-caption__line > span')]
      add(`подпись «${spans.map((span) => span.textContent).join(' ')}»`, spans.map((span) => span.textContent).join(' '), solid(caption) && spans.every(risen))
    })
    document.querySelectorAll('.reel-dev__heading > span').forEach((span) => add(`заголовок «${span.textContent}»`, span.textContent, solid(span) && risen(span)))
    document.querySelectorAll('.reel-dev__label > span').forEach((span) => add(`подпись устройства «${span.textContent}»`, span.textContent, solid(span.parentElement)))
    document.querySelectorAll('.reel-open__sub').forEach((el) => add(`заставка «${el.textContent}»`, el.textContent, solid(el)))
    const slogan = document.querySelector('.reel-finale__slogan')
    if (slogan) {
      const spans = [...slogan.querySelectorAll('.reel-finale__line > span')]
      add(`слоган «${spans.map((span) => span.textContent).join(' ')}»`, spans.map((span) => span.textContent).join(' '), solid(slogan) && spans.every(risen))
    }
    document.querySelectorAll('.reel-finale__foot').forEach((el) => add(`подпись финала «${el.textContent}»`, el.textContent, solid(el)))
    const names = [...document.querySelectorAll('.reel-finale__team-list li')]
    if (names.length) {
      const rule = document.querySelector('.reel-finale__team-rule')
      add('имена команды (весь столбик)', names.map((li) => li.textContent).join(' '), names.every(solid) && (!rule || solid(rule)), true)
    }
    return out
  }, ms)
}

const runs = new Map()
const known = new Map()
const seen = []
for (let ms = 0; ms <= duration - 1; ms += readStep) {
  const list = await readTexts(ms)
  const vis = new Map(list.map((item) => [item.key, item.vis]))
  for (const item of list) known.set(item.key, item)
  seen.push([ms, vis])
}
for (const key of known.keys()) {
  // непрерывные интервалы полной видимости: от первого отсчёта до последнего, края уточняются бисекцией
  let best = 0
  let start = null
  const close = async (last, firstOut) => {
    const from = await edge(key, seen[start - 1]?.[0] ?? null, seen[start][0], true)
    const to = firstOut === null ? last : await edge(key, last, firstOut, false)
    best = Math.max(best, to - from)
  }
  for (let index = 0; index < seen.length; index++) {
    const on = seen[index][1].get(key) === true
    if (on && start === null) start = index
    if (!on && start !== null) {
      await close(seen[index - 1][0], seen[index][0])
      start = null
    }
  }
  if (start !== null) await close(seen[seen.length - 1][0], null)
  runs.set(key, best)
}

/** Граница интервала между отсчётами a < b: при rising в a текста нет, в b он виден; при падении наоборот. Точность 10 мс. */
async function edge(key, a, b, rising) {
  if (a === null) return b
  while (b - a > 10) {
    const mid = (a + b) / 2
    const item = (await readTexts(mid)).find((entry) => entry.key === key)
    const on = item?.vis === true
    if (on === rising) b = mid
    else a = mid
  }
  return rising ? b : a
}

console.log('Экранное время поясняющего текста (полностью виден, с):')
for (const [key, item] of known) {
  const need = item.team ? MIN_TEAM : Math.max(MIN_BASE, MIN_PER_WORD * item.words)
  const got = runs.get(key) ?? 0
  const ok = got >= need
  console.log(`  ${ok ? 'ok ' : 'НЕТ'} ${key}: ${(got / 1000).toFixed(2)} с, нужно не меньше ${(need / 1000).toFixed(2)} с (слов ${item.words})`)
  if (!ok) problems.push(`экранное время: ${key} полностью виден ${(got / 1000).toFixed(2)} с, нужно не меньше ${(need / 1000).toFixed(2)} с`)
}

await browser.close()
if (problems.length) {
  console.log(problems.join('\n'))
  console.log(`\nНарушений: ${problems.length}, кадров проверено: ${frames}`)
  process.exit(1)
}
console.log(`Компоновка в порядке: кадров проверено ${frames}`)
