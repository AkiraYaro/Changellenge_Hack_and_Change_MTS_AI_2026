import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Link, navigate } from '../router'
import { askAssistant } from './assistantBus'
import { BoltIcon, ChatIcon, ChevronIcon, CloseIcon, MenuIcon, RouteIcon } from './icons'
import { SERVICE_BY_ID, SERVICE_GROUPS, SOLUTION_HREFS } from './nav'
import { ThemeButton, ThemeSwitch } from './ThemeSwitch'

interface Props {
  path: string
  /** Достаточно места для полной строки меню; иначе остаётся кнопка «Меню». */
  wide: boolean
  onTour: () => void
}

const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
const isIn = (href: string, path: string) => path === href || path.startsWith(`${href}/`)

/** Переход к разделу главной: на главной прокрутка, с другой страницы — переход и прокрутка после отрисовки. */
export function goToSection(path: string, id: string) {
  if (path === '/site') {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    document.getElementById(id)?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' })
    window.history.replaceState(null, '', `/site#${id}`)
  } else {
    navigate(`/site#${id}`)
  }
}

export function Header({ path, wide, onTour }: Props) {
  const [solutionsOpen, setSolutionsOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const solutionsButton = useRef<HTMLButtonElement>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const sheet = useRef<HTMLDivElement>(null)

  const solutionsCurrent = SOLUTION_HREFS.some((href) => isIn(href, path))
  const shopCurrent = isIn('/site/shop', path)

  useEffect(() => {
    setSolutionsOpen(false)
    setMenuOpen(false)
  }, [path])

  // ширина изменилась: ненужное в новой раскладке закрывается
  useEffect(() => {
    if (wide) setMenuOpen(false)
    else setSolutionsOpen(false)
  }, [wide])

  // выпадающий список решений: Escape возвращает фокус на кнопку, нажатие или фокус вне закрывают
  useEffect(() => {
    if (!solutionsOpen) return
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setSolutionsOpen(false)
      solutionsButton.current?.focus()
    }
    const outside = (event: Event) => {
      if (!(event.target as HTMLElement).closest('.header__solutions')) setSolutionsOpen(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', outside)
    window.addEventListener('focusin', outside)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', outside)
      window.removeEventListener('focusin', outside)
    }
  }, [solutionsOpen])

  // меню телефона: страница под ним стоит, фокус внутри
  useEffect(() => {
    if (!menuOpen) return
    const root = document.documentElement
    const before = root.style.overflow
    root.style.overflow = 'hidden'
    root.dataset.menu = 'open'
    closeButton.current?.focus()
    return () => {
      root.style.overflow = before
      delete root.dataset.menu
    }
  }, [menuOpen])

  const closeMenu = (returnFocus = true) => {
    setMenuOpen(false)
    if (returnFocus) window.requestAnimationFrame(() => menuButton.current?.focus())
  }

  const onSheetKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      closeMenu()
      return
    }
    if (event.key !== 'Tab' || !sheet.current) return
    const items = [...sheet.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => item.offsetParent !== null)
    const first = items[0]
    const last = items[items.length - 1]
    if (!first || !last) return
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  const ask = () => askAssistant()

  return (
    <header className="header">
      <div className="header__bar wrap">
        <Link href="/site" className="brand" aria-label="МТС Energytool, главная страница">
          <span className="brand__mark">
            <BoltIcon />
          </span>
          <span className="brand__name">Energytool</span>
          <span className="brand__owner">МТС</span>
        </Link>

        {/* слот всегда на экране: на него ссылается гид по странице */}
        <div className="header__slot" data-tour="nav">
          {wide ? (
            <nav className="topnav" aria-label="Разделы сайта">
              <div className="header__solutions">
                <button
                  ref={solutionsButton}
                  type="button"
                  className="topnav__item"
                  aria-expanded={solutionsOpen}
                  aria-controls="solutions-panel"
                  aria-current={solutionsCurrent ? 'true' : undefined}
                  onClick={() => setSolutionsOpen((value) => !value)}
                >
                  Решения
                  <ChevronIcon />
                </button>
                <div id="solutions-panel" className="mega" hidden={!solutionsOpen}>
                  <div className="wrap mega__grid">
                    {SERVICE_GROUPS.map((group) => (
                      <div key={group.id} className="mega__group">
                        <p className="mega__title">{group.title}</p>
                        <ul>
                          {group.services.map((id) => {
                            const service = SERVICE_BY_ID[id]
                            return (
                              <li key={id}>
                                <Link href={service.href} className="mega__link" aria-current={isIn(service.href, path) ? 'page' : undefined}>
                                  <span className="mega__name">{service.title}</span>
                                  <span className="mega__text">{service.text}</span>
                                </Link>
                              </li>
                            )
                          })}
                        </ul>
                      </div>
                    ))}
                    <div className="mega__aside">
                      <p className="mega__title">Не знаете, что выбрать</p>
                      <p className="mega__text">Опишите задачу своими словами: консультант подскажет подходящее направление</p>
                      <button type="button" className="btn-solid btn-solid--small" onClick={ask}>
                        <ChatIcon />
                        Спросить консультанта
                      </button>
                      <a
                        href="/site#services"
                        className="link-btn"
                        onClick={(event) => {
                          event.preventDefault()
                          setSolutionsOpen(false)
                          goToSection(path, 'services')
                        }}
                      >
                        Все направления на главной
                      </a>
                    </div>
                  </div>
                </div>
              </div>
              <Link href="/site/shop" className="topnav__item" aria-current={shopCurrent ? 'page' : undefined}>
                Оборудование
              </Link>
            </nav>
          ) : (
            <button
              ref={menuButton}
              type="button"
              className="header__menu"
              aria-label="Меню"
              aria-expanded={menuOpen}
              aria-controls="site-menu"
              onClick={() => setMenuOpen(true)}
            >
              <MenuIcon />
              <span>Меню</span>
            </button>
          )}
        </div>

        <div className="header__tools">
          <button
            type="button"
            className="icon-btn header__tour"
            data-tour="guide"
            aria-label="Гид по странице"
            title="Гид по странице"
            onClick={onTour}
          >
            <RouteIcon />
          </button>
          <ThemeButton className="header__theme" />
          <button type="button" className="btn-ask header__ask" data-tour="ask" onClick={ask}>
            <ChatIcon />
            <span>
              Спросить<span className="header__ask-long"> консультанта</span>
            </span>
          </button>
        </div>
      </div>

      {menuOpen && !wide && (
        <div
          id="site-menu"
          ref={sheet}
          className="sheet"
          role="dialog"
          aria-modal="true"
          aria-label="Меню сайта"
          onKeyDown={onSheetKey}
          onClick={(event) => {
            if ((event.target as HTMLElement).closest('a')) closeMenu(false)
          }}
        >
          <div className="sheet__top wrap">
            <p className="sheet__label">Меню</p>
            <button ref={closeButton} type="button" className="icon-btn" aria-label="Закрыть меню" onClick={() => closeMenu()}>
              <CloseIcon />
            </button>
          </div>
          <div className="sheet__body wrap">
            <section className="sheet__block" aria-labelledby="sheet-solutions">
              <h2 id="sheet-solutions" className="sheet__h">
                Решения
              </h2>
              {SERVICE_GROUPS.map((group) => (
                <div key={group.id} className="sheet__group">
                  <p className="sheet__group-title">{group.title}</p>
                  <ul>
                    {group.services.map((id) => {
                      const service = SERVICE_BY_ID[id]
                      return (
                        <li key={id}>
                          <Link href={service.href} className="sheet__link" aria-current={isIn(service.href, path) ? 'page' : undefined}>
                            {service.title}
                          </Link>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ))}
            </section>
            <ul className="sheet__main">
              <li>
                <Link href="/site/shop" className="sheet__big" aria-current={shopCurrent ? 'page' : undefined}>
                  Оборудование
                </Link>
              </li>
              <li>
                <button
                  type="button"
                  className="sheet__big"
                  onClick={() => {
                    setMenuOpen(false)
                    onTour()
                  }}
                >
                  Гид по странице
                </button>
              </li>
            </ul>
            <div className="sheet__foot">
              <ThemeSwitch />
              <button
                type="button"
                className="btn-ask"
                onClick={() => {
                  setMenuOpen(false)
                  ask()
                }}
              >
                <ChatIcon />
                Спросить консультанта
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  )
}
