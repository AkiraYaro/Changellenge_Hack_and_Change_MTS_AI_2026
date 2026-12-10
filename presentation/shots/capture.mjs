// Съёмка кадров интерфейса для слайда «Интерфейс на устройствах».
// Запуск: node presentation/shots/capture.mjs [phone|tablet|desktop ...]
// Нужны: сервис диалога (заглушка прокси подойдёт) и Vite dev-сервер витрины. Адреса — переменные окружения:
//   SITE_URL (по умолчанию http://localhost:5173), см. frontend/vite.config.ts (прокси /api на сервис).
// Режим разработки нужен: блоки без модели подставляет window.energytoolPageBlocks.
// Файлы пишутся рядом: 08-device-phone.png, 08-device-tablet.png, 08-device-desktop.png.
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '../showreel/node_modules/playwright-core/index.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const SITE = (process.env.SITE_URL || 'http://localhost:5173').replace(/\/$/, '')

/** Установленный Chromium из кэша Playwright, иначе системный Chrome. */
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

// Блоки под ответом (вымышленных данных клиента нет: цены и названия из открытого каталога демо-витрины).
const CATALOG_KEYS = [
  'Modem-iRZ-ATM21B-RS232-RS485-Bluetooth-220V',
  'Antenna-GSM-Ante-915-SMA-5Db-na-magnite-3m',
  'Merkuri-234-ARTX2-03-DPBR',
]
const BLOCKS = [
  {
    kind: 'bar_chart',
    title: 'Цена по каталогу',
    unit: '₽',
    items: [
      { label: 'iRZ ATM21.B', value: 7628 },
      { label: 'Антей 915', value: 1060 },
      { label: 'Меркурий 234', value: 9864 },
    ],
  },
  {
    kind: 'table',
    title: 'Сравнение',
    columns: ['Модель', 'Связь', 'Цена'],
    rows: [
      { label: 'iRZ ATM21.B', values: ['iRZ ATM21.B', 'GSM/GPRS', '7 628 ₽'] },
      { label: 'Антей 915', values: ['Антей 915', 'GSM/GPRS', '1 060 ₽'] },
    ],
  },
  { kind: 'products', title: 'Подходящие товары', keys: CATALOG_KEYS, filter: false },
]
const QUESTION = 'Сравни модем iRZ ATM21 и антенну Антей'
// Текст ответа заглушки прокси («[Заглушка модели] ...») в кадр не годится: подменяем его на связный ответ.
// Всё остальное в кадре (вопрос, блоки, карточки товаров, ссылки, нижняя панель) — настоящий интерфейс.
const ANSWER =
  'Это разные вещи: iRZ ATM21.B — модем, он передаёт показания счётчика по GSM/GPRS, а Антей 915 — внешняя антенна, которая улучшает приём. Если сигнал слабый, ставят оба. Ниже сравнение цен и подходящие товары каталога.'

/** Устройства: ширина и высота окна, плотность пикселей, как открыть кадр. */
const DEVICES = {
  phone: { file: '08-device-phone.png', width: 390, height: 727, scale: 3, touch: true, mode: 'chat', path: '/site' },
  tablet: { file: '08-device-tablet.png', width: 820, height: 1000, scale: 2, touch: true, mode: 'page', path: '/site' },
  desktop: { file: '08-device-desktop.png', width: 1440, height: 900, scale: 2, touch: false, mode: 'chat', path: '/site/shop', filter: true },
}

async function openChatWithAnswer(page, filter) {
  await page.locator('[data-tour="ask"]').first().click()
  const field = page.getByPlaceholder('Напишите вопрос')
  await field.waitFor()
  await field.fill(QUESTION)
  await field.press('Enter')
  await page.locator('.asst__panel').getByText(/./).first().waitFor()
  // ждём, пока ответ допишется: поле снова доступно, ответ непустой
  await page.waitForTimeout(6000)
  {
    await page.evaluate((raw) => window.energytoolPageBlocks.apply(raw), filter ? BLOCKS.map((b) => (b.kind === 'products' ? { ...b, filter: true } : b)) : BLOCKS)
    await page.waitForTimeout(1200)
  }
  await field.fill('')
  await page.addStyleTag({ content: '.asst__down{display:none!important}' })
  await page.evaluate((text) => {
    const bot = [...document.querySelectorAll('.asst__feed [data-role="bot"] p')].find((el) => el.textContent.includes('Заглушка'))
    if (bot) bot.textContent = text
  }, ANSWER)
  // Лента — с вопроса клиента вверху; страница под окном — с самого верха.
  await page.evaluate(() => {
    const feed = document.querySelector('.asst__feed')
    const user = [...feed.querySelectorAll('[data-role="user"]')].pop()
    feed.scrollTop = user ? user.offsetTop - feed.offsetTop - 12 : 0
    window.scrollTo(0, 0)
  })
}

async function capture(name) {
  const d = DEVICES[name]
  const browser = await chromium.launch({ ...launchOptions(), args: ['--hide-scrollbars', '--force-color-profile=srgb'] })
  const context = await browser.newContext({
    viewport: { width: d.width, height: d.height },
    deviceScaleFactor: d.scale,
    colorScheme: 'light',
    hasTouch: d.touch,
    reducedMotion: 'reduce',
  })
  await context.addInitScript(() => window.localStorage.setItem('energytool.site.theme', 'light'))
  const page = await context.newPage()
  page.on('pageerror', (error) => console.error('Ошибка страницы:', error.message))
  await page.goto(`${SITE}${d.path}`, { waitUntil: 'networkidle' })
  if (d.mode === 'chat') await openChatWithAnswer(page, d.filter)
  await page.waitForTimeout(500)
  await page.screenshot({ path: join(here, d.file) })
  console.log(`${name}: ${d.file} (${d.width}x${d.height} @${d.scale}x) ${page.url()}`)
  await browser.close()
}

const wanted = process.argv.slice(2)
for (const name of wanted.length ? wanted : Object.keys(DEVICES)) await capture(name)
