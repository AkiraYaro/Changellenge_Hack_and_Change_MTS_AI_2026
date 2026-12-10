/**
 * Настройка «Действия на странице»: может ли консультант работать с содержимым страницы
 * (блоки, подсветка, выделение источника, переходы, гид). По умолчанию включена; выключение хранится в браузере.
 * Выключенная — консультант только отвечает в чате: вопрос уходит без пути страницы, блоки не применяются.
 */
import { useSyncExternalStore } from 'react'
import { resetPageActions } from './pageActions'
import { clearShopFilter } from './pageBlocks'
import { stopTour } from './tour'

const KEY = 'energytool.site.page-actions'
const listeners = new Set<() => void>()

function read(): boolean {
  try {
    return window.localStorage.getItem(KEY) !== 'off'
  } catch {
    return true
  }
}

let enabled = typeof window === 'undefined' ? true : read()

export function arePageActionsOn(): boolean {
  return enabled
}

export function setPageActionsOn(value: boolean) {
  if (value === enabled) return
  enabled = value
  try {
    if (value) window.localStorage.removeItem(KEY)
    else window.localStorage.setItem(KEY, 'off')
  } catch {
    // хранилище недоступно: настройка действует до перезагрузки
  }
  if (!value) {
    // всё, что консультант уже показал на странице, снимается сразу; блоки прежних ответов в окне остаются
    stopTour()
    clearShopFilter()
    resetPageActions()
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function usePageActionsOn(): boolean {
  return useSyncExternalStore(subscribe, arePageActionsOn, () => true)
}
