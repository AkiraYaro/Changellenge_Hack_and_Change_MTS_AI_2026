/**
 * Тема витрины: «светлая», «тёмная» или не выбрана (тогда следуем системной настройке).
 * Выбор хранится в браузере; на <html> ставится атрибут data-theme, чтобы тему получили вся витрина,
 * окно консультанта и наложения. Атрибут есть только пока открыта витрина: чат и кабинет следуют системе.
 * До первой отрисовки атрибут ставит короткий скрипт в index.html (иначе страница мигнула бы светлой).
 */
import { useSyncExternalStore } from 'react'

export type ThemeChoice = 'light' | 'dark'

const KEY = 'energytool.site.theme'
const listeners = new Set<() => void>()
const systemQuery = typeof window === 'undefined' ? null : window.matchMedia('(prefers-color-scheme: dark)')

function read(): ThemeChoice | null {
  try {
    const value = window.localStorage.getItem(KEY)
    return value === 'light' || value === 'dark' ? value : null
  } catch {
    return null
  }
}

let choice: ThemeChoice | null = typeof window === 'undefined' ? null : read()

function notify() {
  for (const listener of listeners) listener()
}

/** Тема, которую человек видит сейчас: выбранная или системная. */
function effective(): ThemeChoice {
  return choice ?? (systemQuery?.matches ? 'dark' : 'light')
}

/** Ставит атрибут на <html>; вызывается, пока открыта витрина. */
export function applySiteTheme() {
  const root = document.documentElement
  if (choice) root.dataset.theme = choice
  else delete root.dataset.theme
}

/** Снимает атрибут при уходе с витрины. */
export function releaseSiteTheme() {
  delete document.documentElement.dataset.theme
}

export function setSiteTheme(value: ThemeChoice) {
  if (value === choice) return
  choice = value
  try {
    window.localStorage.setItem(KEY, value)
  } catch {
    // хранилище недоступно: выбор действует до перезагрузки
  }
  applySiteTheme()
  notify()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  systemQuery?.addEventListener('change', listener)
  return () => {
    listeners.delete(listener)
    systemQuery?.removeEventListener('change', listener)
  }
}

export function useSiteTheme(): ThemeChoice {
  return useSyncExternalStore(subscribe, effective, () => 'light')
}
