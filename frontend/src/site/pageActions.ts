/**
 * Действия консультанта на странице витрины: переход на другую страницу с возвратом на прежнее место,
 * выделение фразы-источника в тексте страницы, подсветка элемента страницы и запуск гида.
 *
 * Переход без согласия клиента выполняется только если его попросили прямо (`auto` от правил сервиса);
 * иначе показывается карточка с кнопкой. При выключенных «Действиях на странице» действий нет вовсе.
 */
import { useSyncExternalStore } from 'react'
import type { PageAction, PlaceLinkItem } from '../types'
import { navigate, subscribeToLocation } from '../router'
import { productByKey } from './catalog'
import { pageElements, pageKindOf, startTour } from './tour'

export interface PageLink {
  path: string
  title: string
}

export interface SourceQuote extends PageLink {
  quote: string
}

/** Элемент страницы, который подсвечивает консультант: метка `data-tour` или `product:<ключ>`. */
export interface SpotlightTarget extends PageLink {
  target: string
  text: string
}

export interface ReturnPoint extends PageLink {
  scrollY: number
}

export interface PageActionsState {
  /** Предложенный переход, который клиент ещё не принял. */
  suggestion: PageLink | null
  /** Фраза-источник ответа; выделяется, когда открыта её страница. */
  source: SourceQuote | null
  /** Удалось ли выделить источник на текущей странице. */
  sourceShown: boolean
  /** Куда вернуться после перехода по решению консультанта. */
  back: ReturnPoint | null
  /** Элемент для подсветки; показывается, когда открыта его страница. */
  spotlight: SpotlightTarget | null
  /** Найден ли элемент подсветки на текущей странице (есть и виден). */
  spotlightShown: boolean
}

const EMPTY: PageActionsState = {
  suggestion: null,
  source: null,
  sourceShown: false,
  back: null,
  spotlight: null,
  spotlightShown: false,
}

let state: PageActionsState = EMPTY
const listeners = new Set<() => void>()

function commit(next: Partial<PageActionsState>) {
  state = { ...state, ...next }
  for (const listener of listeners) listener()
}

// --- «место показано»: окно консультанта сворачивается, чтобы клиент увидел страницу ---

const placeListeners = new Set<() => void>()

/** Вызывается, когда консультант ведёт клиента к месту на странице: переход, подсветка, выделение, возврат. */
export function onPlaceShown(listener: () => void) {
  placeListeners.add(listener)
  return () => {
    placeListeners.delete(listener)
  }
}

export function announcePlaceShown() {
  for (const listener of placeListeners) listener()
}

const HIGHLIGHT_NAME = 'assistant-source'
const FALLBACK_CLASS = 'assistant-source-block'
/** Служебные области не участвуют в поиске фразы: виджет, диалог режима страницы, гид. */
const SKIP = '[data-assistant], [data-tour-ui], script, style, button, input, textarea'

function currentPath(): string {
  const path = window.location.pathname
  return path.length > 1 ? path.replace(/\/+$/, '') : path
}

function titleOfPage(): string {
  const heading = document.querySelector('#main h1')
  return heading?.textContent?.replace(/\s+/g, ' ').trim() || document.title || 'Предыдущая страница'
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

// --- выделение ---

/** Для сравнения: строчные, «ё» как «е», единые кавычки и тире, без повторных пробелов. */
function fold(char: string): string {
  const lower = char.toLowerCase()
  if (lower === 'ё') return 'е'
  if ('«»„“”"'.includes(lower)) return '"'
  if ('–—‑'.includes(lower)) return '-'
  return lower
}

interface Position {
  node: Text
  offset: number
}

let marked: Element | null = null

export function clearSourceMark() {
  if (typeof CSS !== 'undefined' && 'highlights' in CSS) CSS.highlights.delete(HIGHLIGHT_NAME)
  marked?.classList.remove(FALLBACK_CLASS)
  marked = null
}

function findRange(quote: string): Range | null {
  const main = document.getElementById('main')
  if (!main) return null
  const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.parentElement?.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  })
  let haystack = ''
  const positions: Position[] = []
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const value = node.data
    for (let offset = 0; offset < value.length; offset++) {
      const space = /\s/.test(value[offset])
      if (space && (haystack === '' || haystack.endsWith(' '))) continue
      haystack += space ? ' ' : fold(value[offset])
      positions.push({ node, offset })
    }
    // граница блоков: слова соседних абзацев не склеиваются
    if (haystack && !haystack.endsWith(' ')) {
      haystack += ' '
      positions.push({ node, offset: value.length })
    }
  }
  const needle = [...quote.replace(/\s+/g, ' ').trim()].map(fold).join('')
  // фраза могла разойтись с разметкой в конце: тогда ищется её начало
  for (const candidate of [needle, needle.slice(0, 80), needle.slice(0, 40)]) {
    if (candidate.length < 20) continue
    const at = haystack.indexOf(candidate)
    if (at < 0) continue
    const start = positions[at]
    const end = positions[at + candidate.length - 1]
    const range = document.createRange()
    range.setStart(start.node, start.offset)
    range.setEnd(end.node, Math.min(end.offset + 1, end.node.data.length))
    return range
  }
  return null
}

/** Выделяет фразу на текущей странице и подводит к ней; false — фразы на странице нет. */
export function markSource(quote: string): boolean {
  clearSourceMark()
  const range = findRange(quote)
  if (!range) return false
  const supported = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined'
  if (supported) {
    CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(range))
  }
  const holder = range.startContainer.parentElement?.closest('p, li, td, th, dd, blockquote, h2, h3, h4') ?? range.startContainer.parentElement
  if (holder && !supported) {
    holder.classList.add(FALLBACK_CLASS)
    marked = holder
  }
  const rect = range.getBoundingClientRect()
  const top = rect.top + window.scrollY - window.innerHeight / 3
  window.scrollTo({ top: Math.max(0, top), behavior: reducedMotion() ? 'auto' : 'smooth' })
  return true
}

/** Источник на открытой странице выделяется после отрисовки: страница могла только что смениться. */
function markWhenRendered() {
  const source = state.source
  if (!source || source.path !== currentPath()) {
    if (state.sourceShown) commit({ sourceShown: false })
    clearSourceMark()
    return
  }
  let tries = 0
  const attempt = () => {
    if (state.source !== source) return
    if (markSource(source.quote)) {
      commit({ sourceShown: true })
      return
    }
    // страница может дорисовываться (ленивые блоки): несколько попыток, затем отказ без ошибок
    if (++tries < 6) window.setTimeout(attempt, 150)
    else commit({ sourceShown: false })
  }
  window.requestAnimationFrame(() => window.requestAnimationFrame(attempt))
}

// --- подсветка элемента ---

/** Элемент страницы по метке подсветки или null, если его нет или он скрыт (например, фильтры на телефоне). */
export function findSpotlightElement(target: string): HTMLElement | null {
  const selector = target.startsWith('product:')
    ? `[data-product-key="${CSS.escape(target.slice('product:'.length))}"]`
    : `[data-tour="${CSS.escape(target)}"]`
  const element = document.querySelector<HTMLElement>(selector)
  if (!element) return null
  const rect = element.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return null
  const style = window.getComputedStyle(element)
  if (style.visibility === 'hidden' || style.display === 'none') return null
  return element
}

/** Подсветка на открытой странице — после отрисовки; элемента нет — подсветки нет, без ошибок. */
function spotlightWhenRendered() {
  const spot = state.spotlight
  if (!spot || spot.path !== currentPath()) {
    if (state.spotlightShown) commit({ spotlightShown: false })
    return
  }
  let tries = 0
  const attempt = () => {
    if (state.spotlight !== spot) return
    const element = findSpotlightElement(spot.target)
    if (element) {
      const rect = element.getBoundingClientRect()
      // высокий элемент подводится к верху экрана, низкий — к середине
      const block = rect.height > window.innerHeight * 0.6 ? 'start' : 'center'
      element.scrollIntoView({ block, behavior: reducedMotion() ? 'auto' : 'smooth' })
      commit({ spotlightShown: true })
      return
    }
    if (++tries < 6) window.setTimeout(attempt, 150)
    else commit({ spotlightShown: false })
  }
  window.requestAnimationFrame(() => window.requestAnimationFrame(attempt))
}

/** Снять подсветку (крестик, Escape). */
export function dismissSpotlight() {
  commit({ spotlight: null, spotlightShown: false })
}

/** «Показать на странице»: открыть страницу элемента и подсветить его. */
export function showSpotlight() {
  const spot = state.spotlight
  if (!spot) return
  if (spot.path === currentPath()) {
    announcePlaceShown()
    spotlightWhenRendered()
  }
  else goTo(spot)
}

// --- раздел страницы (заголовок h2/h3) ---

const FLASH_CLASS = 'place-flash'
const FLASH_MS = 2500
let section: { path: string; text: string } | null = null
let flashed: Element | null = null
let flashTimer = 0

function foldText(value: string): string {
  return [...value.replace(/\s+/g, ' ').trim()].map(fold).join('')
}

function clearFlash() {
  window.clearTimeout(flashTimer)
  flashed?.classList.remove(FLASH_CLASS)
  flashed = null
}

function findSection(text: string): HTMLElement | null {
  const needle = foldText(text)
  for (const heading of document.querySelectorAll<HTMLElement>('#main h2, #main h3')) {
    if (heading.closest('[data-assistant], [data-tour-ui]')) continue
    if (foldText(heading.textContent ?? '') === needle) return heading
  }
  return null
}

/** Раздел на открытой странице — после отрисовки: прокрутка к заголовку и короткая вспышка; нет заголовка — страница просто открыта. */
function sectionWhenRendered() {
  const wanted = section
  if (!wanted || wanted.path !== currentPath()) return
  let tries = 0
  const attempt = () => {
    if (section !== wanted) return
    const heading = findSection(wanted.text)
    if (heading) {
      section = null
      clearFlash()
      heading.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' })
      heading.classList.add(FLASH_CLASS)
      flashed = heading
      flashTimer = window.setTimeout(clearFlash, FLASH_MS)
      return
    }
    if (++tries < 6) window.setTimeout(attempt, 150)
    else section = null
  }
  window.requestAnimationFrame(() => window.requestAnimationFrame(attempt))
}

/** Подпись места для карточки подсветки: название элемента страницы или товара. */
function placeLabel(item: PlaceLinkItem): string {
  const target = item.target
  if (!target) return item.title
  if (target.startsWith('product:')) return productByKey(target.slice('product:'.length))?.name ?? item.title
  return pageElements(pageKindOf(item.path)).find((element) => element.target === target)?.title ?? item.title
}

/**
 * Ссылка из блока `links`: страница и место на ней (элемент, фраза или заголовок раздела).
 * Страница открывается всегда; места нет на странице — просто открыта, без ошибок.
 */
export function openPlace(item: PlaceLinkItem) {
  clearSourceMark()
  clearFlash()
  const source = item.quote ? { path: item.path, title: item.title, quote: item.quote } : null
  const spotlight = item.target ? { path: item.path, title: placeLabel(item), target: item.target, text: '' } : null
  section = item.section ? { path: item.path, text: item.section } : null
  commit({ suggestion: null, source, sourceShown: false, spotlight, spotlightShown: false })
  announcePlaceShown()
  goTo(item)
  // места не нашлось: карточка «Показать на странице» не должна висеть без дела
  window.setTimeout(() => {
    if (source && state.source === source && !state.sourceShown) commit({ source: null })
    if (spotlight && state.spotlight === spotlight && !state.spotlightShown) commit({ spotlight: null })
  }, 1600)
}

// --- переходы ---

/** Переход по решению консультанта: прежнее место запоминается для кнопки «Вернуться». */
export function goTo(link: PageLink) {
  const from = currentPath()
  announcePlaceShown()
  if (link.path === from) {
    commit({ suggestion: null })
    markWhenRendered()
    spotlightWhenRendered()
    sectionWhenRendered()
    return
  }
  commit({
    suggestion: null,
    back: state.back && state.back.path === link.path ? null : { path: from, title: titleOfPage(), scrollY: window.scrollY },
  })
  navigate(link.path)
}

/** Возврат туда, откуда консультант увёл: тот же адрес и та же прокрутка. */
export function goBack() {
  const back = state.back
  if (!back) return
  commit({ back: null })
  announcePlaceShown()
  navigate(back.path)
  const restore = (tries: number) => {
    if (document.documentElement.scrollHeight >= back.scrollY + window.innerHeight * 0.5 || tries > 10) {
      window.scrollTo({ top: back.scrollY, behavior: 'auto' })
      return
    }
    window.setTimeout(() => restore(tries + 1), 60)
  }
  window.requestAnimationFrame(() => restore(0))
}

export function dismissSuggestion() {
  commit({ suggestion: null })
}

export function dismissBack() {
  commit({ back: null })
}

/** «Показать на странице»: переход к странице источника, выделение после отрисовки. */
export function showSource() {
  const source = state.source
  if (!source) return
  if (source.path === currentPath()) {
    announcePlaceShown()
    markWhenRendered()
  }
  else goTo(source)
}

export function hideSource() {
  clearSourceMark()
  commit({ source: null, sourceShown: false })
}

/** Новый вопрос или новый диалог: прежние предложения и выделение больше не относятся к ответу. */
export function clearAnswerActions() {
  clearSourceMark()
  clearFlash()
  section = null
  commit({ suggestion: null, source: null, sourceShown: false, spotlight: null, spotlightShown: false })
}

/** Полный сброс («Новый диалог», «Вернуть как было»). */
export function resetPageActions() {
  clearSourceMark()
  clearFlash()
  section = null
  commit(EMPTY)
}

/** Исполняет действия ответа. */
export function applyPageActions(actions: PageAction[]) {
  if (actions.length === 0) return
  const tour = actions.find((action) => action.kind === 'tour')
  const go = actions.find((action) => action.kind === 'navigate')
  const highlight = actions.find((action) => action.kind === 'highlight')
  const spot = actions.find((action) => action.kind === 'spotlight')

  const source = highlight ? { path: highlight.path, title: highlight.title, quote: highlight.quote } : null
  const spotlight = spot ? { path: spot.path, title: spot.title, target: spot.target, text: spot.text } : null
  commit({ source, sourceShown: false, spotlight, spotlightShown: false })

  if (go?.auto) {
    goTo(go)
  } else {
    commit({ suggestion: go ? { path: go.path, title: go.title } : null })
    markWhenRendered()
    spotlightWhenRendered()
    // выделение или подсветка на открытой странице видны за окном: оно сворачивается
    if ((source && source.path === currentPath()) || (spotlight && spotlight.path === currentPath())) announcePlaceShown()
  }
  if (tour) startTour()
}

// после любого перехода — выделить источник, если его страница открыта
if (typeof window !== 'undefined') {
  subscribeToLocation(() => {
    if (state.suggestion?.path === currentPath()) commit({ suggestion: null })
    if (state.back?.path === currentPath()) commit({ back: null })
    markWhenRendered()
    spotlightWhenRendered()
    sectionWhenRendered()
  })
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function usePageActions(): PageActionsState {
  return useSyncExternalStore(subscribe, () => state, () => EMPTY)
}
