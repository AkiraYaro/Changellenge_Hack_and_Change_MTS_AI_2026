import { CATEGORY_LABEL, PRICING_LABEL } from './catalog.ts'
import type { CategoryId, PricingId, Product } from './catalog.ts'

/**
 * Поиск по каталогу: название, тип, категория, вид связи, документация, описание.
 * Учитывает регистр, «ё/е», окончания слов, синонимы и одну опечатку в длинном слове.
 */

export type SortId = 'relevance' | 'name' | 'newest' | 'price_asc' | 'price_desc'

export const SORT_LABEL: Record<SortId, string> = {
  relevance: 'По соответствию',
  name: 'По названию',
  newest: 'Сначала новые',
  price_asc: 'Сначала дешевле',
  price_desc: 'Сначала дороже',
}

export interface ShopQuery {
  text: string
  categories: CategoryId[]
  kinds: string[]
  connections: string[]
  pricing: PricingId[]
  offersOnly: boolean
  sort: SortId
}

export const EMPTY_QUERY: ShopQuery = {
  text: '',
  categories: [],
  kinds: [],
  connections: [],
  pricing: [],
  offersOnly: false,
  sort: 'relevance',
}

export type MatchField = 'name' | 'kind' | 'category' | 'connection' | 'docs' | 'description'

export const FIELD_LABEL: Record<MatchField, string> = {
  name: 'в названии',
  kind: 'в типе товара',
  category: 'в категории',
  connection: 'в виде связи',
  docs: 'в документации',
  description: 'в описании',
}

export interface Hit {
  product: Product
  score: number
  /** Поле с самым сильным совпадением; null, если запрос пуст. */
  field: MatchField | null
}

export interface FacetOption<T extends string = string> {
  value: T
  label: string
  count: number
}

export interface Facets {
  categories: FacetOption<CategoryId>[]
  kinds: FacetOption[]
  connections: FacetOption[]
  pricing: FacetOption<PricingId>[]
  offers: number
}

export interface SearchResult {
  hits: Hit[]
  facets: Facets
  total: number
}

// ---------- Нормализация ----------

const ENDINGS = [
  'иями', 'ями', 'ами', 'ого', 'его', 'ому', 'ему', 'ыми', 'ими', 'иях',
  'ов', 'ев', 'ей', 'ой', 'ий', 'ый', 'ая', 'яя', 'ое', 'ее', 'ые', 'ие', 'ом', 'ем', 'ам', 'ям', 'ах', 'ях',
  'ую', 'юю', 'а', 'я', 'ы', 'и', 'у', 'ю', 'е', 'о', 'ь',
]

/** Синонимы-фразы: приводятся к одному слову до разбиения на слова. */
const PHRASES: [RegExp, string][] = [
  [/прибор[а-я]* учет[а-я]*/g, 'счетчик'],
  [/электросчетчик/g, 'счетчик'],
  [/модул[а-я]* связи/g, 'модем'],
  [/облачн[а-я]* учет[а-я]*/g, 'аскуэ'],
  [/оптов[а-я]* рын[а-я]*/g, 'орэм'],
  [/солнечн[а-я]* (панел|станци|батаре|электростанци)[а-я]*/g, 'сэс'],
  [/(^| )1 ?ф[а-я]*( |$)/g, ' однофазный '],
  [/(^| )3 ?ф[а-я]*( |$)/g, ' трехфазный '],
  [/сим[ -]?карт[а-я]*/g, 'sim карта'],
]

/** Синонимы-слова (после отсечения окончаний). */
const WORDS: Record<string, string> = {
  пу: 'счетчик',
  подписк: 'лицензи',
  установк: 'монтаж',
  энергосфер: 'аскуэ',
}

/** Латинские буквы, похожие на русские: в каталоге есть «Mеркурий» с латинской M. */
const LATIN_TO_CYRILLIC: Record<string, string> = { a: 'а', c: 'с', e: 'е', o: 'о', p: 'р', x: 'х', y: 'у', m: 'м', k: 'к', t: 'т', b: 'в', h: 'н' }
const CYRILLIC_TO_LATIN: Record<string, string> = Object.fromEntries(
  Object.entries(LATIN_TO_CYRILLIC).map(([latin, cyrillic]) => [cyrillic, latin]),
)

/** В слове из двух алфавитов подобные буквы приводятся к тому, которого в слове больше. */
function unmix(word: string): string {
  const cyrillic = (word.match(/[а-я]/g) ?? []).length
  const latin = (word.match(/[a-z]/g) ?? []).length
  if (cyrillic === 0 || latin === 0) return word
  return cyrillic >= latin
    ? word.replace(/[a-z]/g, (char) => LATIN_TO_CYRILLIC[char] ?? char)
    : word.replace(/[а-я]/g, (char) => CYRILLIC_TO_LATIN[char] ?? char)
}

function clean(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^a-zа-я0-9]+/g, ' ')
    .trim()
    .split(' ')
    .map(unmix)
    .join(' ')
}

function stem(word: string): string {
  if (word.length <= 4 || /\d/.test(word) || /^[a-z]+$/.test(word)) return word
  for (const ending of ENDINGS) {
    if (word.endsWith(ending) && word.length - ending.length >= 4) return word.slice(0, -ending.length)
  }
  return word
}

/** Слова текста в сравнимом виде: без окончаний, синонимы сведены к одному слову. */
export function terms(text: string): string[] {
  let value = clean(text)
  for (const [pattern, replacement] of PHRASES) value = value.replace(pattern, replacement)
  return value
    .split(' ')
    .filter(Boolean)
    .map((word) => {
      const base = stem(word)
      return WORDS[base] ?? base
    })
}

// ---------- Сравнение слов ----------

/** Расстояние редактирования не больше одной правки (вставка, пропуск, замена, перестановка соседних). */
function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true
  const diff = a.length - b.length
  if (diff > 1 || diff < -1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  const restA = a.slice(i)
  const restB = b.slice(i)
  if (diff === 0) {
    if (restA.slice(1) === restB.slice(1)) return true
    return restA.length >= 2 && restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2)
  }
  return diff > 0 ? restA.slice(1) === restB : restB.slice(1) === restA
}

/** Насколько слово запроса совпало со словом товара: от 0 до 1. */
function similarity(query: string, word: string): number {
  if (query === word) return 1
  if (query.length >= 2 && word.startsWith(query)) return 0.8
  if (query.length >= 4 && word.includes(query)) return 0.6
  if (query.length >= 5 && /^[а-я]+$/.test(query)) {
    if (withinOneEdit(query, word)) return 0.4
    // опечатка в начале более длинного слова: «счетчек» ~ «счетчики»
    if (word.length > query.length && withinOneEdit(query, word.slice(0, query.length))) return 0.35
  }
  return 0
}

// ---------- Индекс ----------

const FIELD_WEIGHT: Record<MatchField, number> = {
  name: 10,
  kind: 6,
  category: 6,
  connection: 6,
  docs: 3,
  description: 2,
}

const FIELDS = Object.keys(FIELD_WEIGHT) as MatchField[]

type Indexed = Record<MatchField, string[]>

const cache = new WeakMap<Product, Indexed>()

function indexOf(product: Product): Indexed {
  let entry = cache.get(product)
  if (!entry) {
    entry = {
      name: terms(product.name),
      kind: terms(product.kind),
      category: terms(CATEGORY_LABEL[product.category]),
      connection: terms(product.connection ?? ''),
      docs: terms(`${product.docs.map((doc) => doc.title).join(' ')} ${product.offer ?? ''}`),
      description: terms(product.description),
    }
    cache.set(product, entry)
  }
  return entry
}

function scoreProduct(product: Product, query: string[]): { score: number; field: MatchField | null } {
  if (query.length === 0) return { score: 0, field: null }
  const index = indexOf(product)
  let total = 0
  let bestField: MatchField | null = null
  let bestValue = 0
  for (const token of query) {
    let tokenBest = 0
    let tokenField: MatchField | null = null
    for (const field of FIELDS) {
      let match = 0
      for (const word of index[field]) {
        const value = similarity(token, word)
        if (value > match) match = value
        if (match === 1) break
      }
      const weighted = match * FIELD_WEIGHT[field]
      if (weighted > tokenBest) {
        tokenBest = weighted
        tokenField = field
      }
    }
    // каждое слово запроса обязано найтись в товаре
    if (tokenBest === 0) return { score: 0, field: null }
    total += tokenBest
    if (tokenBest > bestValue) {
      bestValue = tokenBest
      bestField = tokenField
    }
  }
  return { score: total, field: bestField }
}

// ---------- Фильтры ----------

type FilterKey = 'categories' | 'kinds' | 'connections' | 'pricing' | 'offersOnly'

function passes(product: Product, query: ShopQuery, skip?: FilterKey): boolean {
  if (skip !== 'categories' && query.categories.length && !query.categories.includes(product.category)) return false
  if (skip !== 'kinds' && query.kinds.length && !query.kinds.includes(product.kind)) return false
  if (
    skip !== 'connections' &&
    query.connections.length &&
    !(product.connection && query.connections.includes(product.connection))
  ) {
    return false
  }
  if (skip !== 'pricing' && query.pricing.length && !query.pricing.includes(product.pricing)) return false
  if (skip !== 'offersOnly' && query.offersOnly && !product.offer) return false
  return true
}

function count<T extends string>(
  items: Product[],
  pick: (product: Product) => T | undefined,
  label: (value: T) => string,
  selected: T[],
): FacetOption<T>[] {
  const counts = new Map<T, number>()
  for (const product of items) {
    const value = pick(product)
    if (value !== undefined) counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  // выбранное значение остаётся в списке, даже если под остальные фильтры ничего не подошло
  for (const value of selected) if (!counts.has(value)) counts.set(value, 0)
  return [...counts.entries()]
    .map(([value, total]) => ({ value, label: label(value), count: total }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ru'))
}

const collator = new Intl.Collator('ru', { numeric: true })

function compare(sort: SortId, hasText: boolean) {
  return (a: Hit, b: Hit): number => {
    const byName = collator.compare(a.product.name, b.product.name)
    switch (sort) {
      case 'name':
        return byName
      case 'newest':
        return b.product.added - a.product.added || byName
      case 'price_asc':
      case 'price_desc': {
        // товары без цены всегда в конце
        const pa = a.product.price
        const pb = b.product.price
        if (pa === undefined && pb === undefined) return byName
        if (pa === undefined) return 1
        if (pb === undefined) return -1
        return (sort === 'price_asc' ? pa - pb : pb - pa) || byName
      }
      default:
        return hasText ? b.score - a.score || byName : 0
    }
  }
}

const STOP_WORDS = new Set(['и', 'в', 'во', 'на', 'для', 'с', 'со', 'по', 'к', 'от', 'до', 'из', 'или', 'а', 'у'])

/** Слова запроса без служебных: предлог не должен отсекать товары. */
function queryTerms(text: string): string[] {
  const all = terms(text)
  const meaningful = all.filter((word) => !STOP_WORDS.has(word))
  return meaningful.length ? meaningful : all
}

export function search(catalog: Product[], query: ShopQuery): SearchResult {
  const tokens = queryTerms(query.text)
  const hasText = tokens.length > 0

  const matched: Hit[] = []
  for (const product of catalog) {
    if (!hasText) {
      matched.push({ product, score: 0, field: null })
      continue
    }
    const { score, field } = scoreProduct(product, tokens)
    if (score > 0) matched.push({ product, score, field })
  }

  // число товаров у значения считается при прочих включённых фильтрах, но без своего
  const pool = (skip: FilterKey) => matched.filter((hit) => passes(hit.product, query, skip)).map((hit) => hit.product)

  const facets: Facets = {
    categories: count(pool('categories'), (p) => p.category, (v) => CATEGORY_LABEL[v], query.categories),
    kinds: count(pool('kinds'), (p) => p.kind, (v) => v, query.kinds),
    connections: count(pool('connections'), (p) => p.connection, (v) => v, query.connections),
    pricing: count(pool('pricing'), (p) => p.pricing, (v) => PRICING_LABEL[v], query.pricing),
    offers: pool('offersOnly').filter((product) => product.offer).length,
  }

  const hits = matched.filter((hit) => passes(hit.product, query)).sort(compare(query.sort, hasText))
  return { hits, facets, total: catalog.length }
}

/** Доступные сортировки: по цене — только если в каталоге есть цены. */
export function availableSorts(catalog: Product[]): SortId[] {
  const priced = catalog.some((product) => product.price !== undefined)
  return priced ? ['relevance', 'price_asc', 'price_desc', 'name', 'newest'] : ['relevance', 'name', 'newest']
}

export function activeFilterCount(query: ShopQuery): number {
  return (
    query.categories.length +
    query.kinds.length +
    query.connections.length +
    query.pricing.length +
    (query.offersOnly ? 1 : 0)
  )
}

// ---------- Подсветка ----------

export interface Segment {
  text: string
  match: boolean
}

/** Делит текст на части, отмечая слова, совпавшие с запросом. */
export function highlight(text: string, queryText: string): Segment[] {
  const tokens = queryTerms(queryText)
  if (tokens.length === 0) return [{ text, match: false }]
  const segments: Segment[] = []
  const push = (value: string, match: boolean) => {
    if (!value) return
    const last = segments[segments.length - 1]
    if (last && last.match === match) last.text += value
    else segments.push({ text: value, match })
  }
  for (const part of text.split(/([A-Za-zА-Яа-яЁё0-9]+)/)) {
    if (!part) continue
    const isWord = /^[A-Za-zА-Яа-яЁё0-9]+$/.test(part)
    const word = isWord ? terms(part)[0] : undefined
    push(part, word !== undefined && tokens.some((token) => similarity(token, word) > 0))
  }
  return segments
}

// ---------- Адрес страницы ----------

const SORTS = Object.keys(SORT_LABEL) as SortId[]
const CATEGORIES = Object.keys(CATEGORY_LABEL) as CategoryId[]
const PRICINGS = Object.keys(PRICING_LABEL) as PricingId[]

export function toSearchParams(query: ShopQuery): string {
  const params = new URLSearchParams()
  if (query.text.trim()) params.set('q', query.text.trim())
  query.categories.forEach((value) => params.append('category', value))
  query.kinds.forEach((value) => params.append('kind', value))
  query.connections.forEach((value) => params.append('conn', value))
  query.pricing.forEach((value) => params.append('pricing', value))
  if (query.offersOnly) params.set('offers', '1')
  if (query.sort !== 'relevance') params.set('sort', query.sort)
  const text = params.toString()
  return text ? `?${text}` : ''
}

export function fromSearchParams(searchString: string): ShopQuery {
  const params = new URLSearchParams(searchString)
  const sort = params.get('sort') as SortId | null
  return {
    text: params.get('q') ?? '',
    categories: params.getAll('category').filter((value): value is CategoryId => CATEGORIES.includes(value as CategoryId)),
    kinds: params.getAll('kind'),
    connections: params.getAll('conn'),
    pricing: params.getAll('pricing').filter((value): value is PricingId => PRICINGS.includes(value as PricingId)),
    offersOnly: params.get('offers') === '1',
    sort: sort && SORTS.includes(sort) ? sort : 'relevance',
  }
}
