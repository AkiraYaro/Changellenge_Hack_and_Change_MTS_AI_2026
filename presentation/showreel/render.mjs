// Покадровый рендер ролика: страница showreel.html отдаёт window.__seek(ms), кадры идут в ffmpeg.
// Примеры:
//   node render.mjs                       полный рендер -> showreel.mp4
//   node render.mjs --stills              контрольные кадры в stills/ (по умолчанию каждые 1,5 с)
//   node render.mjs --stills --from 8 --to 12 --step 0.5
//   node render.mjs --from 5 --to 10 --out part.mp4
//   node render.mjs --mute                без звука (по умолчанию звук берётся из sound.wav)
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const here = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const value = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback
}

const FPS = 30
const url = value('url', 'http://localhost:5173/showreel.html?render=1')
const out = join(here, value('out', 'showreel.mp4'))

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

const browser = await chromium.launch({ ...launchOptions(), args: ['--hide-scrollbars', '--force-color-profile=srgb'] })
const context = await browser.newContext({
  viewport: { width: 1920, height: 1080 },
  deviceScaleFactor: 1,
  colorScheme: 'light',
  reducedMotion: 'no-preference',
})
const page = await context.newPage()
page.on('pageerror', (error) => console.error('Ошибка страницы:', error.message))
page.on('console', (message) => message.type() === 'error' && console.error('Консоль:', message.text()))
await page.goto(url, { waitUntil: 'networkidle' })
await page.waitForFunction(() => typeof window.__seek === 'function')
const duration = await page.evaluate(() => window.__duration)

const from = Number(value('from', 0))
const to = Math.min(Number(value('to', duration / 1000)), duration / 1000)
const shot = async (ms) => {
  await page.evaluate((time) => window.__seek(time), ms)
  return page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: 1920, height: 1080 } })
}

if (flag('stills')) {
  const step = Number(value('step', 1.5))
  const dir = join(here, 'stills')
  mkdirSync(dir, { recursive: true })
  const times = []
  for (let time = from; time <= to + 1e-6; time += step) times.push(Math.round(time * 1000))
  if (flag('end') || !args.includes('--to')) times.push(Math.round(to * 1000) - 1)
  for (const ms of times) {
    const png = await shot(ms)
    const name = `still-${String(ms).padStart(5, '0')}.png`
    writeFileSync(join(dir, name), png)
    console.log(name, createHash('sha1').update(png).digest('hex').slice(0, 10))
  }
  await browser.close()
  process.exit(0)
}

const total = Math.round((to - from) * FPS)
// звук: sound.wav (собирает sound.py) кладётся в mp4 дорожкой AAC с того же места, что и кадры; без файла ролик немой
const sound = join(here, 'sound.wav')
const audio = existsSync(sound) && !flag('mute')
  ? ['-ss', String(from), '-t', String(to - from), '-i', sound, '-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-b:a', '192k']
  : ['-an']
if (!audio.includes('-i')) console.log('Без звука: нет sound.wav (.venv/Scripts/python presentation/showreel/sound.py) или --mute')
const ffmpeg = spawn(
  'ffmpeg',
  [
    '-y', '-loglevel', 'error',
    '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-',
    ...audio,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p',
    '-r', String(FPS), '-movflags', '+faststart', '-shortest', out,
  ],
  { stdio: ['pipe', 'inherit', 'inherit'] },
)
const done = new Promise((resolve, reject) => {
  ffmpeg.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg завершился с кодом ${code}`))))
  ffmpeg.on('error', reject)
})
const started = Date.now()
for (let frame = 0; frame < total; frame++) {
  const ms = from * 1000 + (frame * 1000) / FPS
  const png = await shot(ms)
  if (!ffmpeg.stdin.write(png)) await new Promise((resolve) => ffmpeg.stdin.once('drain', resolve))
  if (frame % 60 === 0) console.log(`кадр ${frame}/${total}, ${((Date.now() - started) / 1000).toFixed(0)} с`)
}
ffmpeg.stdin.end()
await done
await browser.close()
console.log(`Готово: ${out}, кадров ${total}`)
