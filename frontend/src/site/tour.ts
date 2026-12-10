/**
 * Гид по странице: короткий проход по основным элементам открытой страницы витрины.
 *
 * Шаги заданы заранее для каждого вида страницы и указывают на элементы с атрибутом `data-tour`.
 * Шаг, элемента которого на странице нет или он скрыт (например, фильтры на телефоне), пропускается.
 * Гид запускается кнопкой «Гид по странице» или просьбой к консультанту («проведи по странице»).
 */
import { useSyncExternalStore } from 'react'
import { subscribeToLocation } from '../router'
import elementsJson from './data/page-elements.json'

export interface TourStep {
  /** Значение атрибута `data-tour` у элемента страницы. */
  target: string
  title: string
  text: string
}

export type PageKind = 'landing' | 'shop' | 'product' | 'content'

interface PageElement extends TourStep {
  words: string[]
  /** false — элемент только для подсветки консультантом, в гид не входит. */
  tour?: boolean
}

const ELEMENTS = elementsJson as unknown as Record<PageKind | 'common', PageElement[]>

const asStep = ({ target, title, text }: PageElement): TourStep => ({ target, title, text })

/** Элементы страницы этого вида, которые консультант может подсветить (свои и общие для всех страниц). */
export function pageElements(kind: PageKind): TourStep[] {
  return [...ELEMENTS[kind], ...ELEMENTS.common].map(asStep)
}

const KINDS: PageKind[] = ['landing', 'shop', 'product', 'content']

/** Шаги гида — из общего с сервисом списка элементов `data/page-elements.json`. */
export const TOUR_STEPS = Object.fromEntries(
  KINDS.map((kind) => [kind, [...ELEMENTS[kind], ...ELEMENTS.common].filter((item) => item.tour !== false).map(asStep)]),
) as Record<PageKind, TourStep[]>

export function pageKindOf(path: string): PageKind {
  const clean = path.replace(/\/+$/, '')
  if (clean === '/site' || clean === '') return 'landing'
  if (clean === '/site/shop') return 'shop'
  if (clean.startsWith('/site/shop/')) return 'product'
  return 'content'
}

export function tourTarget(step: TourStep): HTMLElement | null {
  const element = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`)
  if (!element) return null
  const rect = element.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return null
  const style = window.getComputedStyle(element)
  if (style.visibility === 'hidden' || style.display === 'none') return null
  return element
}

export interface TourState {
  active: boolean
  steps: TourStep[]
  index: number
}

const IDLE: TourState = { active: false, steps: [], index: 0 }

let state: TourState = IDLE
const listeners = new Set<() => void>()

function commit(next: TourState) {
  state = next
  for (const listener of listeners) listener()
}

/** Запускает гид по открытой странице; шаги без элемента на странице выбрасываются сразу. */
export function startTour(): boolean {
  const steps = TOUR_STEPS[pageKindOf(window.location.pathname)].filter((step) => tourTarget(step) !== null)
  if (steps.length === 0) return false
  commit({ active: true, steps, index: 0 })
  return true
}

export function nextStep() {
  if (!state.active) return
  if (state.index >= state.steps.length - 1) stopTour()
  else commit({ ...state, index: state.index + 1 })
}

export function prevStep() {
  if (state.active && state.index > 0) commit({ ...state, index: state.index - 1 })
}

export function stopTour() {
  if (state.active) commit(IDLE)
}

// переход на другую страницу завершает гид: его шаги относились к прежней странице
if (typeof window !== 'undefined') subscribeToLocation(stopTour)

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useTour(): TourState {
  return useSyncExternalStore(subscribe, () => state, () => IDLE)
}
