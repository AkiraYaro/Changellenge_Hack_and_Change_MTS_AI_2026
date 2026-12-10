/**
 * Где сейчас окно консультанта: «docked» — колонка справа, страница сужается; иначе страница не меняется.
 * Хранится отдельно от окна, чтобы оболочка и страница подстраивались, не зная про его внутренности.
 */
import { useSyncExternalStore } from 'react'

export type DockMode = 'none' | 'docked'

let mode: DockMode = 'none'
const listeners = new Set<() => void>()

export function setDock(next: DockMode) {
  if (next === mode) return
  mode = next
  if (next === 'docked') document.documentElement.dataset.assistant = 'docked'
  else delete document.documentElement.dataset.assistant
  for (const listener of listeners) listener()
}

export function useDock(): DockMode {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => mode,
    () => 'none',
  )
}
