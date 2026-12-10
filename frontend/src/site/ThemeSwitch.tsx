import { MoonIcon, SunIcon } from './icons'
import { setSiteTheme, useSiteTheme } from './theme'

/** Одна кнопка: переключает тему и называет то, что произойдёт. */
export function ThemeButton({ className = '' }: { className?: string }) {
  const theme = useSiteTheme()
  const dark = theme === 'dark'
  return (
    <button
      type="button"
      className={`icon-btn ${className}`.trim()}
      aria-pressed={dark}
      aria-label="Тёмная тема"
      title={dark ? 'Включить светлую тему' : 'Включить тёмную тему'}
      onClick={() => setSiteTheme(dark ? 'light' : 'dark')}
    >
      {dark ? <MoonIcon /> : <SunIcon />}
    </button>
  )
}

/** Два варианта подписью: для меню телефона и подвала. */
export function ThemeSwitch() {
  const theme = useSiteTheme()
  return (
    <div className="theme-switch" role="radiogroup" aria-label="Тема оформления">
      {(['light', 'dark'] as const).map((value) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={theme === value}
          className="theme-switch__option"
          onClick={() => setSiteTheme(value)}
        >
          {value === 'light' ? <SunIcon /> : <MoonIcon />}
          {value === 'light' ? 'Светлая' : 'Тёмная'}
        </button>
      ))}
    </div>
  )
}
