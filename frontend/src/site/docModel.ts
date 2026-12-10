/**
 * Разбор блоков страницы (`pages.json`) в дерево для вёрстки.
 * Блоки идут плоским списком в порядке документа: шапка отрезана, подвал и служебные кнопки срезаются здесь.
 * Чистые функции без React — их можно проверять из Node.
 */
import { headingText, resolveHref } from './pages.ts'
import FAQ_ANSWERS from './data/faq-answers.json'
import type { PageData, RawBlock } from './pages.ts'

/** Плитка с цифрой: значение, единица измерения отдельно, подпись целым предложением; `was` — прежнее значение («раньше → теперь»). */
export interface Stat {
  value: string
  unit?: string
  label: string
  was?: { value: string; unit?: string; label: string }
}

export interface Card {
  /** Перед заголовком был значок: показываем свой, по теме карточки (см. topicIcon в icons.tsx). */
  icon?: boolean
  title: string
  body: DocNode[]
}

export interface Section {
  id: string
  title?: string
  /** Номер шага: одиночная цифра в конце раздела в данных страницы (например, «1»). */
  step?: string
  nodes: DocNode[]
}

export type DocNode =
  | { k: 'h2'; text: string }
  | { k: 'h3'; text: string }
  | { k: 'p'; text: string }
  | { k: 'label'; text: string }
  | { k: 'tags'; items: string[] }
  | { k: 'list'; items: string[]; ordered: boolean }
  | { k: 'table'; head: string[]; rows: string[][] }
  | { k: 'img'; src: string; alt: string }
  | { k: 'action'; label: string; question: string }
  | { k: 'link'; text: string; href: string; external: boolean }
  | { k: 'stats'; items: Stat[] }
  | { k: 'numbered'; items: { n: string; title: string; text: string }[] }
  | { k: 'cards'; items: Card[] }
  | { k: 'faq'; items: { question: string; answer: string }[]; docs: string[] }

export interface TocItem {
  text: string
  id?: string
}

export interface Doc {
  title: string
  meta: string[]
  lead?: string
  toc: TocItem[]
  sections: Section[]
}

export interface EquipmentGroup {
  title: string
  rows: [string, string][]
}

export interface Equipment {
  title: string
  lead?: string
  groups: EquipmentGroup[]
}

// ---------- Подготовка блоков ----------

const FOOTER_MARKERS = ['Остались вопросы?', 'EnergyTool']

/** Блоки без подвала: он начинается с «Остались вопросы?» или заголовка «EnergyTool» с перечнем разделов. */
export function trimTail(blocks: RawBlock[]): RawBlock[] {
  let cut = blocks.length
  blocks.forEach((block, index) => {
    if (block.t === 'text' && block.text && FOOTER_MARKERS.includes(block.text.trim()) && index < cut) cut = index
  })
  return blocks.slice(0, cut)
}

const ACTION_LABELS = new Set([
  'Заказать консультацию',
  'Связаться с нами',
  'Сократить потери',
  'Попробовать Демо',
  'Подключить',
  'Оставить заявку',
  'Получить предложение',
  'Оставить заявку на консультацию',
  'Расчитать выгоду',
  'Запросить расчет',
  'Попробовать',
  'Зарегистрироваться как абонент',
])

const JUNK_TEXT = new Set(['…', '© Яндекс', 'Открыть в Яндекс Картах', 'Поделиться'])

/** Призывы к QR-коду и Telegram-боту: самих кодов и кнопок на витрине нет, текст остался бы без смысла. */
const DANGLING_TEXT = /qr|^Передавайте показания через Telegram|^Просто, быстро, удобно|^Оцените возможности чат/i

/** Страница, где фото товаров допустимы: каталог оборудования. */
const PRODUCT_PATH = '/shop'

const flat = (text: string) => text.replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim()

function isJunk(block: RawBlock, path: string): boolean {
  const text = (block.text ?? '').trim()
  switch (block.t) {
    case 'button':
      return !ACTION_LABELS.has(text)
    case 'text':
      return JUNK_TEXT.has(text) || text === '' || DANGLING_TEXT.test(text)
    case 'a':
      return !resolveHref(block.href ?? '') || /yandex\.ru|cookies-agreement/.test(block.href ?? '') || text === 'Поделиться'
    case 'img':
      return !keepImage(block.src ?? '', path)
    default:
      return text === '' && block.t !== 'img'
  }
}

const MEDIA_PREFIX = '/energytool/media/'

/**
 * Чужие картинки (скачаны с energytool.mts.ru) на страницах не показываются; фото товаров остаются только в каталоге.
 * Значки `*.svg` пока остаются в потоке как признак «перед заголовком был значок»: makeCards заменяет их своими,
 * остальные убирает dropForeignMedia.
 */
function keepImage(src: string, path: string): boolean {
  if (!src) return false
  if (!src.startsWith(MEDIA_PREFIX)) return true
  if (/\.svg$/i.test(src)) return true
  return path === PRODUCT_PATH && !/(^|[/_.-])bg|bg[-_.\d]|banner|promo-section|video-preview|img-pilot/i.test(src.split('/').pop() ?? '')
}

const isForeignMedia = (src: string, path: string) => src.startsWith(MEDIA_PREFIX) && !(path === PRODUCT_PATH && !/\.svg$/i.test(src))

/** Убирает оставшиеся чужие картинки (значки вне карточек) после сборки карточек. */
function dropForeignMedia(nodes: DocNode[], path: string): DocNode[] {
  return nodes.filter((node) => !(node.k === 'img' && isForeignMedia(node.src, path)))
}

// ---------- Числа и нумерованные карточки ----------

const STAT_VALUE = /^[>≥<~]?\s?\d[\d\s.,–-]*\s?(?:\+|%|[A-Za-zА-Яа-я]{1,6}\.?)?(?:\s?[A-Za-zА-Яа-я/]{1,6})?$/

const isStatValue = (text: string) => text.length <= 14 && /\d/.test(text) && STAT_VALUE.test(text.trim())

const PRICE_VALUE = /^[~>]?\s?\d[\d\s.,]*\s?(?:млн|тыс\.?|млрд)\s?₽\*?$/
const PRICE_PER_UNIT = /^[~>]?\s?\d[\d\s.,]*\s?₽\/[А-Яа-я]{1,4}\*?$/

const isTextValue = (block?: RawBlock) => block?.t === 'text' && isStatValue((block.text ?? '').trim())

/** Подпись из заглавных букв («ДЛЯ МАЛОГО БИЗНЕСА»): в плитке пишется обычным предложением. */
const isCaps = (text: string) => {
  const value = flat(text)
  return value.length <= 40 && /\p{L}/u.test(value) && value === value.toUpperCase()
}

const RANGE_DASH = /(\d)\s*[–-]\s*(\d)/g

/** «10 – 50 кВт» → значение «10–50» и единица «кВт»; значения без мощности остаются как есть. */
function powerStat(text: string): { value: string; unit?: string } {
  const match = /^(.*\d)\s*(кВт|МВт)$/.exec(flat(text))
  if (!match) return { value: flat(text) }
  return { value: match[1].replace(RANGE_DASH, '$1–$2').replace(/^([>≥<~])\s/, '$1'), unit: match[2] }
}

/** Диапазон без единицы на страницах про ОРЭМ — это месяцы; подпись из данных («Сроки проекта») раскрывается до понятного пояснения. */
const BARE_RANGE = /^\d+–\d+$/
const MONTH_LABELS: [RegExp, string][] = [
  [/^Сроки проекта$/i, 'Срок проекта: от расчёта выгоды до первого счёта на ОРЭМ'],
  [/^Под ключ$/i, 'Срок проекта «под ключ»: учёт, документы и согласование с АТС'],
]
function monthsStat(value: string, label: string): Stat | undefined {
  if (!BARE_RANGE.test(value)) return undefined
  const hit = MONTH_LABELS.find(([pattern]) => pattern.test(label))
  return hit ? { value, unit: 'мес.', label: hit[1] } : undefined
}

/** Подпись порога: «Порог выхода на ОРЭМ» без пояснения, о чём число. */
const THRESHOLD_LABEL = /^Порог выхода на ОРЭМ$/i

function makeStat(value: string, label: string): Stat {
  const months = monthsStat(value, label)
  if (months) return months
  const power = powerStat(value)
  if (power.unit) return { ...power, label: THRESHOLD_LABEL.test(label) ? 'Минимальная мощность для прямого выхода на ОРЭМ' : label }
  return { value, label }
}

type Item = RawBlock | ({ t: 'stat' } & Stat) | { t: 'num'; n: string; title: string; text: string }

/**
 * Цепочка «название, пояснение, 01, название, пояснение, 02…» (цифра после своей пары): ряд двухзначных цифр раздела,
 * который заканчивается последним блоком раздела и начинается не сразу после заголовка. Возвращает индексы цифр.
 */
function trailingDigits(blocks: RawBlock[]): Set<number> {
  const result = new Set<number>()
  const isDigit = (block?: RawBlock) => block?.t === 'text' && /^\d{2}$/.test((block.text ?? '').trim())
  let start = 0
  for (let end = 0; end <= blocks.length; end++) {
    if (end < blocks.length && blocks[end].t !== 'h2') continue
    const run: number[] = []
    for (let i = start; i < end; i++) if (isDigit(blocks[i])) run.push(i)
    const first = run[0]
    const pairs = run.every((d, k) => d - 2 >= (k === 0 ? start : run[k - 1] + 1) && blocks[d - 1]?.t === 'text' && blocks[d - 2]?.t === 'text')
    if (run.length >= 2 && run[run.length - 1] === end - 1 && first - 2 >= start && blocks[first - 1]?.t !== 'h2' && pairs && !isDigit(blocks[start + 1])) {
      run.forEach((d) => result.add(d))
    }
    start = end
  }
  return result
}

function groupFigures(blocks: RawBlock[]): Item[] {
  const out: Item[] = []
  const trailing = trailingDigits(blocks)
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]
    const text = (block.text ?? '').trim()
    const next = blocks[i + 1]
    const after = blocks[i + 2]
    if (trailing.has(i + 2)) {
      out.push({ t: 'num', n: (after?.text ?? '').trim(), title: flat(block.text ?? ''), text: flat(next?.text ?? '') })
      i += 2
      continue
    }
    // «(522-ФЗ)» сразу после номера — не заголовок, а уточнение к тексту этого же пункта: встаёт после первой аббревиатуры
    if (block.t === 'text' && /^\d{2}$/.test(text) && next?.t === 'text' && /^\(.{1,30}\)$/.test((next.text ?? '').trim())) {
      const note = flat(next.text ?? '').trim()
      const body = after?.t === 'text' ? flat(after.text ?? '') : ''
      const acronym = /(?<![\p{L}])\p{Lu}{2,}(?![\p{L}])/u.exec(body)
      const at = acronym ? acronym.index + acronym[0].length : body.length
      out.push({ t: 'num', n: text, title: '', text: `${body.slice(0, at)} ${note}${body.slice(at)}`.trim() })
      i += after?.t === 'text' ? 2 : 1
      continue
    }
    if (block.t === 'text' && /^\d{2}$/.test(text) && next?.t === 'text') {
      const hasText = after?.t === 'text' && (after.text ?? '').length >= 20
      out.push({ t: 'num', n: text, title: flat(next.text ?? ''), text: hasText ? flat(after?.text ?? '') : '' })
      i += hasText ? 2 : 1
      continue
    }
    // цены со знаком ₽: «~ 70 ₽/Вт*» (подпись слева — название решения) и «СЭС мощностью 15 кВт», затем «1 млн ₽» (подпись перед значением)
    if (block.t === 'text' && PRICE_PER_UNIT.test(text)) {
      const label = out[out.length - 1] as RawBlock | undefined
      const title = out[out.length - 2] as RawBlock | undefined
      const parens = label?.t === 'text' && /^\(.+\)$/.test((label.text ?? '').trim())
      if (parens && title?.t === 'text' && isShort(flat(title.text ?? ''))) {
        out.splice(-2, 2)
        out.push({ t: 'stat', value: flat(text), label: `${flat(title.text ?? '')} ${flat(label?.text ?? '')}` })
        continue
      }
    }
    if (block.t === 'text' && /^СЭС мощностью/i.test(text) && next?.t === 'text' && PRICE_VALUE.test((next.text ?? '').trim())) {
      out.push({ t: 'stat', value: flat(next.text ?? ''), label: flat(text) })
      i += 1
      continue
    }
    if (
      (block.t === 'text' || block.t === 'h2') &&
      isStatValue(text) &&
      next &&
      (next.t === 'text' || next.t === 'p') &&
      !isStatValue((next.text ?? '').trim()) &&
      (next.text ?? '').length <= 140
    ) {
      out.push({ t: 'stat', ...makeStat(flat(text), flat(next.text ?? '')) })
      i += 1
      continue
    }
    // «ДЛЯ МАЛОГО БИЗНЕСА», затем один-два диапазона: подпись стоит перед значением
    if (block.t === 'text' && isCaps(text) && isTextValue(next)) {
      let end = i + 1
      while (end < i + 3 && isTextValue(blocks[end])) end++
      // подпись у второго диапазона на странице не объяснена: пишем только то, что видно из чисел, — он лежит внутри первого
      const segment = flat(text).toLowerCase()
      const values = blocks.slice(i + 1, end).map((value) => powerStat(value.text ?? ''))
      values.forEach((value, k) => {
        const label = k === 0 ? `Мощность СЭС ${segment}` : `Диапазон внутри ${values[0].value.replace('–', '⁠–⁠')} ${values[0].unit ?? ''}, ${segment}`.replace(' ,', ',')
        out.push({ t: 'stat', ...value, label })
      })
      i = end - 1
      continue
    }
    // значения без подписи справа: подпись — короткий блок слева или пара «было → стало» (срок, мес.)
    if (block.t === 'text' && isStatValue(text)) {
      let end = i
      while (isTextValue(blocks[end + 1])) end++
      const run = blocks.slice(i, end + 1).map((value) => flat(value.text ?? ''))
      const prev = out[out.length - 1]
      if (run.length === 1) {
        if (prev && 't' in prev && prev.t === 'text' && isShort(flat(prev.text ?? '')) && !isStatValue((prev.text ?? '').trim())) {
          out.pop()
          out.push({ t: 'stat', ...makeStat(run[0], flat(prev.text ?? '')) })
          continue
        }
      } else {
        // «9–12» и «3–6» подряд: прежний срок (создание АИИС КУЭ) и срок по упрощению 2025 (совокупность СИ и ТУ), оба в месяцах
        const [was, now] = [...run].sort((a, b) => parseInt(b, 10) - parseInt(a, 10))
        if (prev && 't' in prev && prev.t === 'num' && !prev.text) prev.text = `Раньше: ${was} мес. Теперь: ${now} мес. Так изменился срок, за который учёт допускают к работе на оптовом рынке`
        else {
          out.push({
            t: 'stat',
            value: now,
            unit: 'мес.',
            label: 'Теперь: срок до допуска учёта на ОРЭМ по упрощённому порядку',
            was: { value: was, unit: 'мес.', label: 'Раньше: срок для полноценной АИИС КУЭ' },
          })
        }
        i = end
        continue
      }
    }
    out.push(block)
  }
  return out
}

// ---------- Вопрос консультанту по кнопке ----------

function questionFor(label: string, context: string, title: string): string {
  if (/подключ/i.test(label)) return `Хочу подключить «${context}». С чего начать?`
  if (/расч[её]т|выгод|потер/i.test(label)) return `Нужен расчёт по теме «${title}». Какие данные вам понадобятся?`
  if (/демо|попроб|зарегистр/i.test(label)) return `Хочу попробовать «${title}». Как это сделать?`
  return `Расскажите про «${title}»: подойдёт ли это нам и с чего начать?`
}

// ---------- Таблицы ----------

/** Таблицы, где первая колонка — подписи строк без своего заголовка. */
const LEADING_LABEL_COLUMN = new Set(['/orem/malyye_tochki'])

function buildTable(cells: RawBlock[], path: string): DocNode {
  const head = cells.filter((cell) => cell.t === 'th').map((cell) => flat(cell.text ?? ''))
  const body = cells.filter((cell) => cell.t === 'td').map((cell) => cell.text?.trim() ?? '')
  let header = head
  let values = body
  if (header.length === 0) {
    const cols = body.length % 2 === 0 ? 2 : 1
    header = body.slice(0, cols).map(flat)
    values = body.slice(cols)
  } else if (
    LEADING_LABEL_COLUMN.has(path) ||
    (body.length % (header.length + 1) === 0 && body.length % header.length !== 0)
  ) {
    header = ['', ...header]
  }
  const cols = Math.max(header.length, 1)
  const rows: string[][] = []
  for (let i = 0; i < values.length; i += cols) {
    const row = values.slice(i, i + cols)
    while (row.length < cols) row.push('')
    rows.push(row)
  }
  return { k: 'table', head: header, rows }
}

// ---------- Основной разбор ----------

const isShort = (text: string) => text.length <= 60 && !/[.!?]$/.test(text) && !/^\d+$/.test(text)

function toNodes(items: Item[], page: PageData, title: string): DocNode[] {
  const nodes: DocNode[] = []
  let context = title
  for (let i = 0; i < items.length; i++) {
    const item = items[i] as RawBlock & Partial<Stat> & { n?: string; title?: string }
    const text = (item.text ?? '').trim()
    switch (item.t) {
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6': {
        const value = headingText(text)
        nodes.push({ k: item.t === 'h2' ? 'h2' : 'h3', text: value })
        context = value
        break
      }
      case 'stat':
        nodes.push({ k: 'stats', items: [{ value: item.value ?? '', unit: item.unit, label: item.label ?? '', was: item.was }] })
        break
      case 'num':
        nodes.push({ k: 'numbered', items: [{ n: item.n ?? '', title: item.title ?? '', text: item.text ?? '' }] })
        break
      case 'p':
        nodes.push({ k: 'p', text })
        break
      case 'text':
        nodes.push(isShort(flat(text)) ? { k: 'label', text: flat(text) } : { k: 'p', text })
        break
      case 'li': {
        const ordered = /^\d+\.\s*\n/.test(text)
        const last = nodes[nodes.length - 1]
        const value = text.replace(/^\d+\.\s*\n/, '').trim()
        if (last?.k === 'list' && last.ordered === ordered) last.items.push(value)
        else nodes.push({ k: 'list', items: [value], ordered })
        break
      }
      case 'th':
      case 'td': {
        const cells: RawBlock[] = []
        while (items[i] && (items[i].t === 'th' || items[i].t === 'td')) {
          // новая шапка после данных начинает новую таблицу
          if (items[i].t === 'th' && cells.some((cell) => cell.t === 'td')) break
          cells.push(items[i] as RawBlock)
          i++
        }
        i--
        nodes.push(buildTable(cells, page.path))
        break
      }
      case 'img':
        nodes.push({ k: 'img', src: item.src ?? '', alt: flat(item.alt ?? '') })
        break
      case 'a': {
        const resolved = resolveHref(item.href ?? '')
        if (resolved) nodes.push({ k: 'link', text: flat(text), ...resolved })
        break
      }
      case 'button':
        nodes.push({ k: 'action', label: text, question: questionFor(text, context, title) })
        break
    }
  }
  return nodes
}

/** Склеивает подряд идущие плитки цифр и нумерованные карточки; три и более коротких подписи подряд — это теги. */
function mergeRuns(nodes: DocNode[]): DocNode[] {
  const out: DocNode[] = []
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    const last = out[out.length - 1]
    if (node.k === 'stats' && last?.k === 'stats') last.items.push(...node.items)
    else if (node.k === 'numbered' && last?.k === 'numbered') last.items.push(...node.items)
    else if (node.k === 'label') {
      let end = i
      while (nodes[end + 1]?.k === 'label') end++
      if (end - i >= 2) {
        out.push({ k: 'tags', items: nodes.slice(i, end + 1).map((item) => (item as { text: string }).text) })
        i = end
      } else out.push(node)
    } else out.push(node)
  }
  return out
}

const bodyChars = (nodes: DocNode[]) =>
  nodes.reduce((sum, node) => sum + ('text' in node ? node.text.length : 0) + ('items' in node && node.k === 'list' ? node.items.join('').length : 0), 0)

/** Три и более коротких блока «заголовок — пояснение» подряд превращаются в сетку карточек. */
function makeCards(nodes: DocNode[]): DocNode[] {
  const pre: DocNode[] = []
  const items: Card[] = []
  let pending: { src: string; alt: string } | undefined
  let current: Card | undefined
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    const next = nodes[i + 1]
    if (node.k === 'img' && next?.k === 'h3') {
      pending = { src: node.src, alt: node.alt }
      continue
    }
    if (node.k === 'h3') {
      const media = pending
      pending = undefined
      current = { title: node.text, body: [] }
      if (media && /\.svg$/i.test(media.src)) current.icon = true
      items.push(current)
      continue
    }
    if (current) current.body.push(node)
    else {
      if (pending) pre.push({ k: 'img', ...pending })
      pending = undefined
      pre.push(node)
    }
  }
  const simple = (card: Card) =>
    bodyChars(card.body) <= 650 &&
    card.body.length <= 5 &&
    card.body.every((node) => ['p', 'label', 'list', 'action', 'link', 'tags'].includes(node.k))
  if (items.length < 3 || !items.every(simple)) return nodes

  // кнопки после последней карточки к ней не относятся
  const tail: DocNode[] = []
  const last = items[items.length - 1]
  while (last.body.length > 0 && last.body[last.body.length - 1].k === 'action') tail.unshift(last.body.pop() as DocNode)
  return [...pre, { k: 'cards', items }, ...tail]
}

function toSections(nodes: DocNode[], path: string): Section[] {
  const sections: Section[] = []
  let current: Section = { id: 'start', nodes: [] }
  const flush = () => {
    if (current.title || current.nodes.length > 0) sections.push(current)
  }
  for (const node of nodes) {
    if (node.k === 'h2') {
      flush()
      current = { id: `s${sections.length + 1}`, title: node.text, nodes: [] }
    } else current.nodes.push(node)
  }
  flush()

  return sections.map((rawSection) => {
    let section = rawSection
    const tail = section.nodes[section.nodes.length - 1]
    const lone = (node?: DocNode) => node?.k === 'p' && /^\s*0?\d{1,2}\s*$/.test(node.text)
    // номер шага — единственная цифра раздела: ряд цифр («01»…«05») это цепочка, а не номер раздела
    if (section.title && lone(tail) && section.nodes.filter(lone).length === 1 && !section.nodes.some((node) => node.k === 'numbered')) {
      section = { ...section, step: String(parseInt((tail as { text: string }).text, 10)), nodes: section.nodes.slice(0, -1) }
    }
    if (/^вопросы и ответы$/i.test(section.title ?? '')) {
      const answers = (FAQ_ANSWERS as Record<string, Record<string, string>>)[path] ?? {}
      const items: { question: string; answer: string }[] = []
      const docs: string[] = []
      for (const node of section.nodes) {
        if (node.k !== 'h3') continue
        const question = node.text.replace(/ /g, ' ').replace(/\s+/g, ' ').trim()
        const answer = answers[question]
        if (answer) items.push({ question, answer })
        else docs.push(question)
      }
      const rest = dropForeignMedia(section.nodes.filter((node) => node.k !== 'h3'), path)
      return { ...section, nodes: [{ k: 'faq', items, docs } as DocNode, ...rest] }
    }
    return { ...section, nodes: dropForeignMedia(makeCards(mergeRuns(section.nodes)), path) }
  })
}

export function parseDoc(page: PageData): Doc {
  const blocks = trimTail(page.blocks).filter((block) => !isJunk(block, page.path))
  const h1Index = blocks.findIndex((block) => block.t === 'h1')
  const pre = h1Index > 0 ? blocks.slice(0, h1Index) : []
  const post = h1Index >= 0 ? blocks.slice(h1Index + 1) : blocks
  const title = h1Index >= 0 ? headingText(blocks[h1Index].text ?? '') : headingText(page.title)

  const meta: string[] = []
  const tocRaw: string[] = []
  let inToc = false
  for (const block of pre) {
    if (block.t === 'text' && (block.text ?? '').trim() === 'Содержание') inToc = true
    else if (block.t === 'li' && inToc) tocRaw.push(flat(block.text ?? ''))
    else if (block.t === 'text') meta.push(flat(block.text ?? ''))
  }

  const items = groupFigures(post)
  let nodes = toNodes(items, page, title)

  // первый абзац сразу под заголовком — вводный
  let lead: string | undefined
  const first = nodes[0]
  if (first && (first.k === 'p' || first.k === 'label') && first.text.length > 40) {
    lead = first.text
    nodes = nodes.slice(1)
  }

  const sections = toSections(nodes, page.path)
  const toc: TocItem[] = tocRaw.map((text) => {
    const hit = sections.find((section) => section.title && flat(section.title).toLowerCase() === text.toLowerCase())
    return { text, id: hit?.id }
  })
  return { title, meta, lead, toc, sections }
}

// ---------- Страница «Поддерживаемые виды связи и оборудование» ----------

/** Список «производитель — модели» по группам оборудования; фильтры и счётчик сайта в разборе не нужны. */
export function parseEquipment(page: PageData): Equipment {
  const blocks = trimTail(page.blocks)
  const title = headingText(blocks.find((block) => block.t === 'h1')?.text ?? page.title)
  const lead = blocks.find((block) => block.t === 'text')?.text
  const groups: EquipmentGroup[] = []
  let group: EquipmentGroup | undefined
  let cells: string[] = []
  const close = () => {
    if (!group) return
    for (let i = 0; i + 1 < cells.length; i += 2) group.rows.push([cells[i], cells[i + 1]])
    groups.push(group)
  }
  for (const block of blocks) {
    if (block.t === 'h2') {
      close()
      group = { title: flat(block.text ?? ''), rows: [] }
      cells = []
    } else if (group && block.t === 'text' && (block.text ?? '').trim() !== 'Модель') cells.push(flat(block.text ?? ''))
  }
  close()
  return { title, lead, groups }
}
