import { useCallback, useState } from 'react'

/** Режим отладки: одна настройка на чат и виджет витрины (localStorage, '1' / '0'). */
const DEBUG_KEY = 'energytool.debug'

export function readDebugSetting(): boolean {
  try {
    return localStorage.getItem(DEBUG_KEY) === '1'
  } catch {
    return false
  }
}

export function writeDebugSetting(value: boolean) {
  try {
    localStorage.setItem(DEBUG_KEY, value ? '1' : '0')
  } catch {
    // хранилище недоступно — настройка живёт до перезагрузки
  }
}

export function useDebugSetting(): [boolean, (value: boolean) => void] {
  const [value, setValue] = useState(readDebugSetting)
  const update = useCallback((next: boolean) => {
    setValue(next)
    writeDebugSetting(next)
  }, [])
  return [value, update]
}
