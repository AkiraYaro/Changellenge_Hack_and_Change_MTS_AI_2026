// Съёмка кадров интерфейса для слотов <shot> презентации (слайды 4–7, 16–18).
// Запуск: node presentation/shots/capture-slides.mjs [слот ...]   (без аргументов — все слоты)
// Снимает живой стенд с настоящей моделью: SITE_URL (по умолчанию https://energytool.armacode.org).
// Ответы модели каждый раз немного разные — проверьте кадры глазами перед сборкой PDF.
// Заявка для кабинета отправляется с вымышленными данными (LEAD ниже).
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '../showreel/node_modules/playwright-core/index.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const SITE = (process.env.SITE_URL || 'https://energytool.armacode.org').replace(/\/$/, '')
const LEAD = { name: 'Сергей Петров', phone: '+7 900 000-12-34', company: 'ООО «Пример-Завод»' }

function launchOptions() {
  const base = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright')
  if (existsSync(base)) {
    const dirs = readdirSync(base)
      .filter((name) => /^chromium-\d+$/.test(name))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    for (const dir of dirs) {
      for (const sub of ['chrome-win64', 'chrome-win']) {
        const exe = join(base, dir, sub, 'chrome.exe')
        if (existsSync(exe)) return { executablePath: exe }
      }
    }
  }
  return { channel: 'chrome' }
}

let browser

/** Новая вкладка с чистым диалогом: размер окна, плотность пикселей, тема. */
async function open(path, { width, height, scale = 2, theme = 'light' }) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, colorScheme: theme, reducedMotion: 'reduce' })
  await context.addInitScript((t) => window.localStorage.setItem('energytool.site.theme', t), theme)
  const page = await context.newPage()
  page.on('pageerror', (error) => console.error('Ошибка страницы:', error.message))
  await page.goto(`${SITE}${path}`, { waitUntil: 'load' })
  await page.waitForTimeout(2000)
  return page
}

const field = (page) => page.getByPlaceholder('Напишите вопрос')

async function openWidget(page) {
  await page.locator('[data-tour="ask"]').first().click()
  await field(page).waitFor()
}

/** Ждёт конца ответа: под новой репликой появились кнопки оценки, блоки дорисованы. */
async function waitAnswer(page, before) {
  await page
    .waitForFunction(
      (n) => {
        const bots = document.querySelectorAll('.asst__feed [data-role="bot"]')
        return bots.length > n && bots[bots.length - 1].querySelector('[aria-label="Полезно"]') !== null
      },
      before,
      { timeout: 90000 },
    )
    .catch(async (error) => {
      // кадр для разбора: что на экране, когда ответ не дождались
      await page.screenshot({ path: join(here, '_failed.png') })
      throw error
    })
  await page.waitForTimeout(2500)
}

async function ask(page, text, expect) {
  const before = await page.locator('.asst__feed [data-role="bot"]').count()
  await field(page).fill(text)
  await field(page).press('Enter')
  await waitAnswer(page, before)
  // блоки под ответом (товары, диаграмма, таблица) приходят отдельным запросом после текста
  if (expect) {
    await page.locator('.asst__feed').getByText(expect).first().waitFor({ timeout: 60000 })
    await page.waitForTimeout(1500)
  }
}

async function reply(page, label) {
  const before = await page.locator('.asst__feed [data-role="bot"]').count()
  await page.locator('.asst__feed').getByRole('button', { name: label, exact: true }).last().click()
  await waitAnswer(page, before)
}

const hideChrome = (page) => page.addStyleTag({ content: '.asst__down{display:none!important} *{caret-color:transparent!important}' })

/** Прокрутка ленты так, чтобы элемент оказался у верхнего края (с отступом). */
async function scrollFeedTo(page, selector, pad = 12) {
  await page.evaluate(
    ([sel, p]) => {
      const feed = document.querySelector('.asst__feed')
      const el = typeof sel === 'string' ? [...feed.querySelectorAll(sel)].pop() : null
      if (!el) return
      feed.scrollTop += el.getBoundingClientRect().top - feed.getBoundingClientRect().top - p
    },
    [selector, pad],
  )
  await page.waitForTimeout(400)
}

async function scrollFeedToText(page, text, pad = 12) {
  await page.locator('.asst__feed').getByText(text).first().evaluate((el, p) => {
    const feed = document.querySelector('.asst__feed')
    const box = el.closest('section, article, div') ?? el
    feed.scrollTop += box.getBoundingClientRect().top - feed.getBoundingClientRect().top - p
  }, pad)
  await page.waitForTimeout(400)
}

async function shot(page, slot, clip) {
  await hideChrome(page)
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(here, `${slot}.png`), ...(clip ? { clip } : {}) })
  console.log(`${slot}.png`)
}

const PRODUCT = 'Расскажи про модем iRZ ATM21'
const COMPARE = 'Сравни модем iRZ ATM21 и антенну Антей'

const SCENES = {
  // Слайд 4: расширенный режим, тёмная тема; слот 960×830 → кадр 960×782.
  async '04-killer-feature'() {
    const page = await open('/site/shop', { width: 1380, height: 1124, theme: 'dark' })
    await openWidget(page)
    await ask(page, COMPARE, 'Сравнение по каталогу')
    await page.getByRole('button', { name: 'Развернуть на весь экран' }).click()
    await page.waitForTimeout(1200)
    await scrollFeedTo(page, '[data-role="user"]')
    await shot(page, '04-killer-feature')
    await page.context().close()
  },

  // Слайд 5: светлая тема, расширенный режим, диаграмма цен и таблица; слот 740×534 → 740×486.
  async '05-compare-chart'() {
    const page = await open('/site/shop', { width: 1000, height: 657 })
    await openWidget(page)
    await ask(page, COMPARE, 'Сравнение по каталогу')
    await page.getByRole('button', { name: 'Развернуть на весь экран' }).click()
    await page.waitForTimeout(1200)
    await scrollFeedToText(page, 'Цены по каталогу', 24)
    await shot(page, '05-compare-chart')
    await page.context().close()
  },

  // Слайд 6: «Где фильтры?» — переход в магазин, фильтры подсвечены с подписью, в окне «Вернуться»; слот 840×410 → 840×362.
  async '06-page-link'() {
    const page = await open('/site', { width: 1440, height: 900 })
    await openWidget(page)
    await ask(page, 'Где на сайте фильтры по товарам?')
    await page.getByRole('button', { name: /Открыть страницу/ }).last().click()
    await page.getByRole('button', { name: 'Вернуться', exact: true }).waitFor()
    await page.waitForTimeout(2500)
    await shot(page, '06-page-link', { x: 0, y: 236, width: 1440, height: 621 })
    await page.context().close()
  },

  // Слайд 7: один товар назван — карточка под ответом в мини-чате и подсвеченная карточка в магазине.
  // Слоты 740×310 → 740×262 (2,82 : 1).
  async '07-mini-chat-cards'() {
    // Окно 1100 px: в одной полосе подсказка «Консультант показывает» на странице и карточка в мини-чате.
    const page = await open('/site/shop', { width: 1100, height: 700, scale: 3 })
    await openWidget(page)
    await ask(page, PRODUCT, 'Модемы')
    const measure = () => page.locator('.spot__label').first().evaluate((el) => {
      const box = el.parentElement.getBoundingClientRect()
      return { top: box.top, left: box.left }
    })
    const block = page.locator('.asst__feed').getByText('Модемы', { exact: true }).last()
    const cardTop = () => block.evaluate((el) => (el.closest('section, article') ?? el.parentElement.parentElement.parentElement).getBoundingClientRect().top)
    // лента чата уже внизу: выравниваем, прокручивая страницу (подсказка едет вместе с карточкой каталога)
    await page.evaluate((dy) => window.scrollBy(0, dy), (await measure()).top - (await cardTop()))
    await page.waitForTimeout(800)
    const tip = await measure()
    const w = 1100 - tip.left + 12
    await shot(page, '07-mini-chat-cards', { x: 1100 - w, y: tip.top - 14, width: w, height: Math.round(w / 2.825) })
    await page.context().close()
  },

  async '07-shop-filter'() {
    const page = await open('/site/shop', { width: 1440, height: 900 })
    await openWidget(page)
    await ask(page, PRODUCT, 'Модемы')
    await page.waitForTimeout(1500)
    const top = await page.locator('[data-product-key]').first().evaluate((el) => el.getBoundingClientRect().top + window.scrollY)
    await page.evaluate((y) => window.scrollTo(0, y - 236), top)
    await page.waitForTimeout(800)
    await shot(page, '07-shop-filter', { x: 0, y: 68, width: 1006, height: 356 })
    await page.context().close()
  },

  // Слайд 18, пример 1: сравнение; слот 540×390 → 540×342.
  async '17-example-compare'() {
    const page = await open('/site/shop', { width: 900, height: 570 })
    await openWidget(page)
    await ask(page, COMPARE, 'Сравнение по каталогу')
    await page.getByRole('button', { name: 'Развернуть на весь экран' }).click()
    await page.waitForTimeout(1200)
    await scrollFeedTo(page, '[data-role="user"]')
    await shot(page, '17-example-compare')
    await page.context().close()
  },

  // Слайд 18, пример 2: вопрос вне базы — честный отказ и предложение специалиста.
  async '17-example-refusal'() {
    const page = await open('/site', { width: 900, height: 570 })
    await openWidget(page)
    await ask(page, 'Какой сегодня курс доллара?')
    await page.getByRole('button', { name: 'Развернуть на весь экран' }).click()
    await page.waitForTimeout(1200)
    await scrollFeedTo(page, '[data-role="user"]')
    await shot(page, '17-example-refusal')
    await page.context().close()
  },

  // Слайд 18, пример 3 и слайд 16: уточняющий вопрос с кнопками, форма заявки; заявка уходит в кабинет.
  async '17-example-lead'() {
    const page = await open('/site', { width: 900, height: 570 })
    await openWidget(page)
    await ask(page, 'Как выйти на оптовый рынок электроэнергии?')
    await ask(page, 'Мощность около 2 МВт')
    await ask(page, 'У нас завод в Татарстане')
    await page.getByRole('button', { name: 'Развернуть на весь экран' }).click()
    await page.getByRole('button', { name: 'Связаться со мной' }).click()
    await page.waitForTimeout(1200)
    const form = page.locator('.asst__feed form').last()
    await form.locator('input').nth(0).fill(LEAD.name)
    await form.locator('input').nth(1).fill(LEAD.phone)
    await form.locator('input').nth(2).fill(LEAD.company)
    await page.locator('.asst__feed [data-role="user"]').last().evaluate((el) => {
      const feed = document.querySelector('.asst__feed')
      feed.scrollTop += el.getBoundingClientRect().top - feed.getBoundingClientRect().top - 12
    })
    await page.waitForTimeout(400)
    await page.locator('*:focus').evaluate((el) => el.blur()).catch(() => {})
    await shot(page, '17-example-lead')
    if (process.env.SEND_LEAD !== '0') {
      await page.getByRole('button', { name: 'Отправить заявку' }).click()
      await page.waitForTimeout(8000)
    }
    await page.context().close()
  },

  // Слайд 16: кабинет менеджера, свежая заявка сверху; слот 940×520 → 940×472.
  async '15-manager-cabinet'() {
    const page = await open('/history', { width: 1440, height: 723 })
    await page.getByText(LEAD.company).first().waitFor({ timeout: 30000 })
    // стенд открыт всем: в кадре оставляем только нашу вымышленную заявку, чужие тестовые карточки прячем
    await page.getByText(LEAD.company).first().evaluate((el) => {
      const card = el.closest('.lead-card')
      for (const other of document.querySelectorAll('.lead-card')) if (other !== card) other.style.visibility = 'hidden'
    })
    await page.waitForTimeout(300)
    await shot(page, '15-manager-cabinet')
    await page.context().close()
  },

  // Слайд 17: режим отладки в чате, тёмная тема; слот 1000×600 → 1000×552.
  async '16-debug-mode'() {
    const page = await open('/site', { width: 1400, height: 773, theme: 'dark' })
    await openWidget(page)
    await page.getByRole('button', { name: 'Развернуть на весь экран' }).click()
    await page.getByText('Режим отладки', { exact: true }).click()
    await ask(page, 'Выросли счета за электричество, что проверить?')
    await scrollFeedTo(page, '[data-role="user"]')
    await shot(page, '16-debug-mode')
    await page.context().close()
  },
}

browser = await chromium.launch({ ...launchOptions(), args: ['--hide-scrollbars', '--force-color-profile=srgb'] })
const wanted = process.argv.slice(2)
try {
  for (const name of wanted.length ? wanted : Object.keys(SCENES)) {
    if (!SCENES[name]) throw new Error(`Нет сцены ${name}`)
    await SCENES[name]()
  }
} finally {
  await browser.close()
}
