/**
 * Блоки консультанта: проверка присланных данных и фильтр сетки магазина.
 *
 * Сервис уже проверил схему (`backend/page_blocks.py`); здесь проверка повторяется, чтобы интерфейс
 * никогда не рисовал непредусмотренное. Неверный блок отбрасывается целиком.
 */
import { useSyncExternalStore } from 'react'
import type { PageAction, PageBlock, PlaceLinkItem } from '../types'
import { CATALOG } from './catalog'
import { pageByPath, realPathOf } from './pages'
import { pageElements, pageKindOf } from './tour'

const KNOWN_KEYS = new Set(CATALOG.map((product) => product.key))
const MAX_BLOCKS = 3
const MAX_PRODUCTS = 12

type Raw = Record<string, unknown>

function text(value: unknown, limit: number): string {
  if (typeof value !== 'string') throw new Error('строка')
  const clean = value.replace(/\s+/g, ' ').trim()
  if (!clean || clean.length > limit) throw new Error('длина строки')
  return clean
}

function optionalText(value: unknown, limit: number): string | null {
  return value === undefined || value === null || value === '' ? null : text(value, limit)
}

function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e10) throw new Error('число')
  return value
}

function list(value: unknown, low: number, high: number): unknown[] {
  if (!Array.isArray(value) || value.length < low || value.length > high) throw new Error('число элементов')
  return value
}

function record(value: unknown): Raw {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('объект')
  return value as Raw
}

function keys(value: unknown): string[] {
  const found = [
    ...new Set(list(value, 1, MAX_PRODUCTS).filter((key): key is string => typeof key === 'string' && KNOWN_KEYS.has(key))),
  ]
  if (found.length === 0) throw new Error('нет товаров каталога')
  return found
}

/** Адрес страницы витрины: главная, магазин, карточка товара каталога или страница из `pages.json`. */
export function isSitePath(path: string): boolean {
  if (path === '/site' || path === '/site/shop' || path === '/site/shop/compare') return true
  if (path.startsWith('/site/shop/')) return KNOWN_KEYS.has(decodeURIComponent(path.slice('/site/shop/'.length)))
  const real = realPathOf(path)
  return real !== undefined && pageByPath(real) !== undefined
}

function sitePath(value: unknown): string {
  if (typeof value !== 'string') throw new Error('адрес')
  const path = value.trim().replace(/(.)\/+$/, '$1')
  if (!isSitePath(path)) throw new Error('адрес вне витрины')
  return path
}

const ACTION_KINDS = new Set<PageBlock['kind']>(['navigate', 'highlight', 'tour', 'spotlight'])

/** Метка подсветки: элемент из списка элементов вида страницы или карточка товара каталога в магазине. */
function spotlightTarget(value: unknown, path: string): string {
  const target = text(value, 80)
  if (target.startsWith('product:')) {
    if (path !== '/site/shop' || !KNOWN_KEYS.has(target.slice('product:'.length))) throw new Error('карточка товара')
    return target
  }
  if (!pageElements(pageKindOf(path)).some((item) => item.target === target)) throw new Error('элемент страницы')
  return target
}

/** Подпись места на странице: одно из target, quote, section; негодное место убирается, ссылка остаётся. */
function parsePlace(raw: Raw, path: string): Pick<PlaceLinkItem, 'target' | 'quote' | 'section'> {
  const attempts: [keyof PlaceLinkItem, () => string][] = [
    ['target', () => spotlightTarget(raw.target, path)],
    ['quote', () => {
      const quote = text(raw.quote, 320)
      if (quote.length < 20) throw new Error('фраза короче 20 знаков')
      return quote
    }],
    ['section', () => text(raw.section, 160)],
  ]
  for (const [name, read] of attempts) {
    if (raw[name] === undefined || raw[name] === null || raw[name] === '') continue
    try {
      return { [name]: read() }
    } catch {
      // место не прошло проверку: ссылка остаётся без него
    }
  }
  return {}
}

function parseLinkItems(value: unknown): PlaceLinkItem[] {
  if (!Array.isArray(value)) throw new Error('ссылки')
  const items: PlaceLinkItem[] = []
  for (const entry of value.slice(0, 4)) {
    try {
      const row = record(entry)
      const path = sitePath(row.path)
      items.push({ path, title: text(row.title, 120), ...parsePlace(row, path) })
    } catch {
      // ссылка вне схемы пропускается
    }
  }
  if (items.length === 0) throw new Error('нет годных ссылок')
  return items
}

export function isAction(block: PageBlock): block is PageAction {
  return ACTION_KINDS.has(block.kind)
}

/** Блок в каноническом виде или исключение. */
export function parseBlock(input: unknown): PageBlock {
  const raw = record(input)
  switch (raw.kind) {
    case 'reset':
      return { kind: 'reset' }
    case 'products':
      return {
        kind: 'products',
        title: optionalText(raw.title, 80) ?? 'Подходящие товары',
        keys: keys(raw.keys),
        filter: raw.filter === true,
      }
    case 'hide_products':
      return { kind: 'hide_products', keys: keys(raw.keys) }
    case 'bar_chart':
      return {
        kind: 'bar_chart',
        title: text(raw.title, 80),
        unit: optionalText(raw.unit, 12) ?? '',
        items: list(raw.items, 2, 6).map((item) => {
          const row = record(item)
          return { label: text(row.label, 40), value: number(row.value) }
        }),
        note: optionalText(raw.note, 160),
      }
    case 'progress':
      return {
        kind: 'progress',
        title: text(raw.title, 80),
        items: list(raw.items, 1, 6).map((item) => {
          const row = record(item)
          const value = number(row.value)
          const max = number(row.max ?? 100)
          if (max <= 0 || value > max) throw new Error('значение больше предела')
          return { label: text(row.label, 40), value, max, unit: optionalText(row.unit, 12) ?? '' }
        }),
      }
    case 'table': {
      const columns = list(raw.columns, 2, 4).map((column) => text(column, 40))
      return {
        kind: 'table',
        title: text(raw.title, 80),
        columns,
        rows: list(raw.rows, 1, 8).map((item) => {
          const row = record(item)
          return {
            label: text(row.label, 40),
            values: list(row.values, columns.length, columns.length).map((value) => text(value, 60)),
          }
        }),
      }
    }
    case 'checklist':
      return { kind: 'checklist', title: text(raw.title, 80), items: list(raw.items, 2, 7).map((item) => text(item, 140)) }
    case 'term':
      return { kind: 'term', term: text(raw.term, 60), text: text(raw.text, 400) }
    case 'links':
      return {
        kind: 'links',
        title: optionalText(raw.title, 80) ?? 'Где посмотреть на сайте',
        items: parseLinkItems(raw.items),
      }
    case 'tour':
      return { kind: 'tour' }
    case 'navigate':
      return { kind: 'navigate', path: sitePath(raw.path), title: text(raw.title, 120), auto: raw.auto === true }
    case 'highlight':
      return { kind: 'highlight', path: sitePath(raw.path), title: text(raw.title, 120), quote: text(raw.quote, 320) }
    case 'spotlight': {
      const path = sitePath(raw.path)
      return { kind: 'spotlight', path, target: spotlightTarget(raw.target, path), title: text(raw.title, 120), text: text(raw.text, 240) }
    }
    default:
      throw new Error('неизвестный вид блока')
  }
}

/** Годные блоки события: не больше трёх содержательных и по одному действию каждого вида; негодные отбрасываются по одному. */
export function parseBlocks(input: unknown): PageBlock[] {
  if (!Array.isArray(input)) return []
  const content: PageBlock[] = []
  const actions: PageAction[] = []
  for (const item of input.slice(0, MAX_BLOCKS * 3)) {
    let block: PageBlock
    try {
      block = parseBlock(item)
    } catch {
      continue // блок вне схемы не показывается
    }
    if (isAction(block)) {
      if (!actions.some((action) => action.kind === block.kind)) actions.push(block)
    } else if (content.length < MAX_BLOCKS) {
      content.push(block)
    }
  }
  return [...content, ...actions]
}

// --- разбор набора блоков ---

export type ContentBlock = Exclude<PageBlock, { kind: 'reset' } | { kind: 'hide_products' } | PageAction>

export interface SplitBlocks {
  /** Содержательные блоки: показываются в окне консультанта под ответом. */
  content: ContentBlock[]
  /** Действия на странице: исполняет pageActions.ts. */
  actions: PageAction[]
}

function isContent(block: PageBlock): block is ContentBlock {
  return block.kind !== 'reset' && block.kind !== 'hide_products' && !isAction(block)
}

export function splitBlocks(blocks: PageBlock[]): SplitBlocks {
  return { content: blocks.filter(isContent), actions: blocks.filter(isAction) }
}

// --- фильтр сетки магазина (единственное, что блоки меняют на самой странице) ---

/** Фильтр сетки магазина: показать только эти позиции или скрыть эти. */
export interface ShopFilter {
  mode: 'only' | 'hide'
  keys: string[]
  /** Заголовок для плашки над сеткой. */
  title: string
}

let filter: ShopFilter | null = null
const listeners = new Set<() => void>()

function commit(next: ShopFilter | null) {
  filter = next
  for (const listener of listeners) listener()
}

/** `products` с `filter` и `hide_products` задают фильтр, `reset` снимает его; история блоков в окне не трогается. */
export function applyShopFilter(blocks: PageBlock[]) {
  if (blocks.some((block) => block.kind === 'reset')) {
    commit(null)
    return
  }
  let next = filter
  for (const block of blocks) {
    if (block.kind === 'hide_products') next = { mode: 'hide', keys: block.keys, title: 'Скрыты неподходящие позиции' }
    else if (block.kind === 'products' && block.filter) next = { mode: 'only', keys: block.keys, title: block.title }
  }
  if (next !== filter) commit(next)
}

export function clearShopFilter() {
  if (filter !== null) commit(null)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useShopFilter(): ShopFilter | null {
  return useSyncExternalStore(subscribe, () => filter, () => null)
}
