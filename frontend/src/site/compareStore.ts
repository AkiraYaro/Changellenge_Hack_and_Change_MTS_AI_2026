/**
 * Ручное сравнение товаров без консультанта: выбор (2-4 позиции), память о каталоге (адрес с фильтрами и прокрутка),
 * полёт миниатюры в лоток. Выбор живёт в sessionStorage: переживает переходы и перезагрузку вкладки.
 */
import { useSyncExternalStore } from 'react'
import { navigate } from '../router'
import { CATALOG } from './catalog.ts'
import type { Product } from './catalog.ts'

export const COMPARE_PATH = '/site/shop/compare'
export const COMPARE_MIN = 2
export const COMPARE_MAX = 4

const KEY = 'site:compare'
const SHOP_KEY = 'site:shop-view'

const listeners = new Set<() => void>()
const known = new Set(CATALOG.map((product) => product.key))

function read(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter((key): key is string => typeof key === 'string' && known.has(key)).slice(0, COMPARE_MAX)
  } catch {
    return []
  }
}

let selected: string[] = typeof window === 'undefined' ? [] : read()
let notice = ''
let noticeTimer = 0

function commit(next: string[]) {
  selected = next
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    /* хранилище недоступно: выбор живёт до перезагрузки */
  }
  for (const listener of listeners) listener()
}

function setNotice(text: string) {
  notice = text
  window.clearTimeout(noticeTimer)
  if (text) noticeTimer = window.setTimeout(() => setNotice(''), 3600)
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useCompare(): string[] {
  return useSyncExternalStore(subscribe, () => selected, () => [])
}

export function useCompareNotice(): string {
  return useSyncExternalStore(subscribe, () => notice, () => '')
}

export const isSelected = (key: string) => selected.includes(key)

/** Добавить или убрать товар. `false` — выбор уже полный и товар не добавлен. */
export function toggleCompare(key: string): boolean {
  if (selected.includes(key)) {
    commit(selected.filter((item) => item !== key))
    return true
  }
  if (selected.length >= COMPARE_MAX) {
    setNotice(`Сравнить можно до ${COMPARE_MAX} товаров. Уберите один, чтобы добавить другой`)
    return false
  }
  commit([...selected, key])
  setNotice('')
  return true
}

export function removeCompare(key: string) {
  commit(selected.filter((item) => item !== key))
}

export function clearCompare() {
  commit([])
}

export function comparedProducts(keys: string[]): Product[] {
  return keys.map((key) => CATALOG.find((product) => product.key === key)).filter((item): item is Product => Boolean(item))
}

// ---------- Каталог: адрес с фильтрами и положение прокрутки ----------

interface ShopView {
  url: string
  y: number
}

function readView(): ShopView | null {
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(SHOP_KEY) ?? 'null') as ShopView | null
    return parsed && typeof parsed.url === 'string' && typeof parsed.y === 'number' ? parsed : null
  } catch {
    return null
  }
}

/** Адрес каталога с последними фильтрами и поиском; без них — просто `/site/shop`. */
export function shopUrl(): string {
  return readView()?.url ?? '/site/shop'
}

export function rememberShopUrl(url: string) {
  const view = readView()
  try {
    window.sessionStorage.setItem(SHOP_KEY, JSON.stringify({ url, y: view && view.url === url ? view.y : 0 }))
  } catch {
    /* не страшно */
  }
}

/** Запомнить прокрутку каталога перед уходом с него. */
export function rememberShopScroll(url: string) {
  try {
    window.sessionStorage.setItem(SHOP_KEY, JSON.stringify({ url, y: Math.round(window.scrollY) }))
  } catch {
    /* не страшно */
  }
}

/**
 * Прокрутка возвращается только при возврате (кнопка «Назад», выход из сравнения, «В магазин» из карточки):
 * новый заход в каталог из меню открывается сверху. Отметка о возврате живёт недолго.
 */
let restoreUntil = 0
export const armShopRestore = () => {
  restoreUntil = Date.now() + 1500
}
if (typeof window !== 'undefined') window.addEventListener('popstate', armShopRestore)

/** Вернуться в каталог с прежними фильтрами и положением. */
export function goToShop() {
  armShopRestore()
  navigate(shopUrl())
}

/** Прокрутка, сохранённая для этого адреса каталога; `null` — это не возврат или другой вид каталога. */
export function savedShopScroll(url: string): number | null {
  if (Date.now() > restoreUntil) return null
  restoreUntil = 0
  const view = readView()
  return view && view.url === url && view.y > 0 ? view.y : null
}

// ---------- Полёт миниатюры в лоток ----------

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Миниатюра летит от карточки к свободному месту в лотке; без движения при reduced motion. */
export function flyToTray(from: Element | null, imageSrc: string) {
  if (!from || reduced() || typeof Element.prototype.animate !== 'function') return
  window.requestAnimationFrame(() => {
    const slots = document.querySelectorAll<HTMLElement>('[data-tray-slot]')
    const target = slots[slots.length - 1]
    if (!target) return
    const a = from.getBoundingClientRect()
    const b = target.getBoundingClientRect()
    if (a.width === 0 || b.width === 0) return
    const ghost = document.createElement('img')
    ghost.src = imageSrc
    ghost.alt = ''
    ghost.setAttribute('aria-hidden', 'true')
    Object.assign(ghost.style, {
      position: 'fixed',
      left: `${a.left}px`,
      top: `${a.top}px`,
      width: `${a.width}px`,
      height: `${a.height}px`,
      objectFit: 'contain',
      background: '#fff',
      border: '2px solid var(--c-red)',
      borderRadius: '10px',
      zIndex: 'var(--z-menu)',
      pointerEvents: 'none',
      boxShadow: '0 12px 30px -10px rgba(224,0,26,.5)',
    })
    document.body.appendChild(ghost)
    target.style.setProperty('opacity', '0')
    const dx = b.left + b.width / 2 - (a.left + a.width / 2)
    const dy = b.top + b.height / 2 - (a.top + a.height / 2)
    const scale = Math.min(b.width / a.width, b.height / a.height)
    const run = ghost.animate(
      [
        { transform: 'translate(0,0) scale(1)', opacity: 1 },
        { transform: `translate(${dx}px,${dy}px) scale(${scale})`, opacity: 0.9 },
      ],
      { duration: 520, easing: 'cubic-bezier(0.22, 0.7, 0.2, 1)' },
    )
    const done = () => {
      ghost.remove()
      target.style.removeProperty('opacity')
    }
    run.onfinish = done
    run.oncancel = done
  })
}
