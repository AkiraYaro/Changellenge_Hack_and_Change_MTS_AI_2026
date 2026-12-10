// Сборка презентации: deck/slides/*.html + deck/index.html -> deck/dist.html -> PDF через Chrome.
// Запуск: node presentation/build.mjs   (Node 22, без зависимостей)
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { chart13 } from './deck/charts.mjs';
import { teamCards } from './deck/team.mjs';
import { surveyCharts } from './deck/survey.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const DECK = join(ROOT, 'deck');
const SHOTS = join(ROOT, 'shots');
const OUT_HTML = join(DECK, 'dist.html');
const OUT_PDF = join(ROOT, 'Energytool-MTS-AI-consultant.pdf');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const TOTAL = 25;
const EXTS = ['png', 'jpg', 'jpeg', 'webp'];

const esc = (s) => s.replace(/&(?!amp;|lt;|gt;|quot;|#)/g, '&amp;');

// 1. Скриншоты: <shot slot="..." x y w h caption="..." dark="1" offset="dx,dy" />
const slotsFound = [];
function resolveShot(attrsSrc) {
  const a = {};
  for (const m of attrsSrc.matchAll(/([\w-]+)="([^"]*)"/g)) a[m[1]] = m[2];
  const slot = a.slot;
  if (!slot) throw new Error('<shot> без slot: ' + attrsSrc);
  const ext = EXTS.find((e) => existsSync(join(SHOTS, `${slot}.${e}`)));
  slotsFound.push([slot, ext ? `${slot}.${ext}` : null]);
  const dark = a.dark === '1';
  const sm = Number(a.w) < 700 ? ' sm' : '';
  const style = `--x:${a.x};--y:${a.y};--w:${a.w};--h:${a.h}`;
  let off = '';
  if (a.offset) {
    const [dx, dy] = a.offset.split(',').map(Number);
    off = `<div class="shotoffset" style="left:${Number(a.x) + dx}px;top:${Number(a.y) + dy}px;width:${a.w}px;height:${a.h}px"></div>`;
  }
  const bar = '<div class="shot-bar"><i></i><i></i><i></i><b></b></div>';
  if (ext) {
    return `${off}<div class="shot has-img${dark ? ' dark' : ''}" data-slot="${slot}" style="${style}">${bar}<div class="shot-body"><img src="../shots/${slot}.${ext}" alt="${esc(a.caption || slot)}"></div></div>`;
  }
  return `${off}<div class="shot ph${dark ? ' dark' : ''}${sm}" data-slot="${slot}" style="${style}">${bar}<div class="shot-body"><div class="plus"></div><div class="ph-t">Место под скриншот</div><div class="ph-c">${a.caption || ''}</div><div class="ph-f">${slot}</div></div></div>`;
}

// 1б. Устройства: <device kind="phone|tablet|desktop" slot="..." x y z caption="..." /> — рамка на CSS, кадр внутри экрана.
// Координаты x, y — внутри родителя (.stage). Без файла кадра в экране остаётся пунктирная заглушка.
const DEVICE_KINDS = new Set(['phone', 'tablet', 'desktop']);
function resolveDevice(attrsSrc) {
  const a = {};
  for (const m of attrsSrc.matchAll(/([\w-]+)="([^"]*)"/g)) a[m[1]] = m[2];
  if (!a.slot || !DEVICE_KINDS.has(a.kind)) throw new Error('<device> без slot или с неверным kind: ' + attrsSrc);
  const ext = EXTS.find((e) => existsSync(join(SHOTS, `${a.slot}.${e}`)));
  slotsFound.push([a.slot, ext ? `${a.slot}.${ext}` : null]);
  const screen = ext
    ? `<div class="scr"><img src="../shots/${a.slot}.${ext}" alt="${esc(a.caption || a.slot)}"></div>`
    : `<div class="scr ph"><b>Место под скриншот</b><span>${a.slot}</span></div>`;
  const base = a.kind === 'desktop' ? '<i class="foot-base"></i>' : '';
  return `<div class="dev ${a.kind}" data-slot="${a.slot}" style="left:${a.x}px;top:${a.y}px;z-index:${a.z || 1}">${screen}${base}</div>`;
}

// 2. Сборка страницы
let slidesHtml = readdirSync(join(DECK, 'slides'))
  .filter((f) => f.endsWith('.html'))
  .sort()
  .map((f) => readFileSync(join(DECK, 'slides', f), 'utf8'))
  .join('\n');

slidesHtml = slidesHtml.replace('<!-- @chart13 -->', chart13());
slidesHtml = slidesHtml.replace('<!-- @team -->', teamCards());
slidesHtml = slidesHtml.replace('<!-- @survey -->', surveyCharts());
// QR-коды: <qr name="stand" /> -> встроенный SVG с тихой зоной в 4 модуля (белую подложку задаёт слайд)
slidesHtml = slidesHtml.replace(/<qr\s+name="(\w+)"\s*\/>/g, (_, name) => {
  const raw = readFileSync(join(DECK, 'qr', `${name}.svg`), 'utf8');
  const vb = Number(raw.match(/viewBox="0 0 (\d+) \d+"/)[1]);
  const pad = 4;
  const body = raw.replace(/^[\s\S]*?<svg[^>]*>/, '').replace('</svg>', '');
  const full = vb + 2 * pad;
  return `<svg viewBox="${-pad} ${-pad} ${full} ${full}" width="100%" height="100%" shape-rendering="crispEdges" role="img" aria-label="QR-код: ${name}">${body}</svg>`;
});
slidesHtml = slidesHtml.replace(/<device\s+([^>]*?)\/>/g, (_, attrs) => resolveDevice(attrs));
slidesHtml = slidesHtml.replace(/<shot\s+([^>]*?)\/>/g, (_, attrs) => resolveShot(attrs));

// Обвязка: метка раздела, колонтитул, номер
slidesHtml = slidesHtml.replace(/<section class="slide([^"]*)" data-n="(\d+)" data-label="([^"]*)"[^>]*>/g, (m, cls, n, label) => {
  const chrome = `<div class="sec"><i></i><span>${label}</span></div><div class="foot">МТС Energytool · ИИ-консультант · Hack&amp;Change 2026</div><div class="pn">${String(n).padStart(2, '0')} / ${TOTAL}</div>`;
  return `<section class="slide${cls}" id="s${n}">${chrome}`;
});

const count = (slidesHtml.match(/<section class="slide/g) || []).length;
if (count !== TOTAL && !process.env.PARTIAL) throw new Error(`Ожидалось ${TOTAL} слайдов, найдено ${count}`);

const shell = readFileSync(join(DECK, 'index.html'), 'utf8');
writeFileSync(OUT_HTML, shell.replace('<!-- @slides -->', slidesHtml));
console.log(`HTML: ${OUT_HTML}`);
for (const [slot, file] of slotsFound) console.log(`  слот ${slot}: ${file ?? 'нет файла, заглушка'}`);

// 3. Печать в PDF
if (!existsSync(CHROME)) throw new Error('Chrome не найден: ' + CHROME);
const profile = mkdtempSync(join(tmpdir(), 'deck-chrome-'));
const r = spawnSync(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    `--user-data-dir=${profile}`,
    '--no-pdf-header-footer',
    '--run-all-compositor-stages-before-draw',
    '--virtual-time-budget=20000',
    `--print-to-pdf=${OUT_PDF}`,
    pathToFileURL(OUT_HTML).href,
  ],
  { stdio: 'pipe', encoding: 'utf8', timeout: 180000 },
);
rmSync(profile, { recursive: true, force: true });
if (!existsSync(OUT_PDF)) {
  console.error(r.stderr);
  throw new Error('PDF не создан');
}
console.log(`PDF: ${OUT_PDF} (${Math.round(statSync(OUT_PDF).size / 1024)} КБ)`);
