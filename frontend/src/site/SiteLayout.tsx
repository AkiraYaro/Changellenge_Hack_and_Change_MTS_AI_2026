import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Assistant } from './Assistant'
import { CompareTray } from './Compare'
import { Footer } from './Footer'
import { Header } from './Header'
import { applySiteTheme, releaseSiteTheme } from './theme'
import { startTour, useTour } from './tour'
import { SpotlightOverlay } from './SpotlightOverlay'
import { TourOverlay } from './TourOverlay'
import './tokens.css'
import './base.css'
import './shell.css'
import './landing.css'
import './shop.css'
import './compare.css'
import './pages.css'
import './assistant.css'

interface Props {
  /** Текущий адрес: оболочка одна на все страницы витрины и перерисовывается при переходе. */
  path: string
  children: ReactNode
}

/** Ширина области страницы (не окна: справа может стоять панель консультанта) -> размерный класс раскладки. */
type Size = 's' | 'm' | 'l' | 'xl'
const sizeOf = (width: number): Size => (width >= 1120 ? 'xl' : width >= 900 ? 'l' : width >= 640 ? 'm' : 's')

export function SiteLayout({ path, children }: Props) {
  const [notice, setNotice] = useState('')
  const [size, setSize] = useState<Size>(() => sizeOf(window.innerWidth))
  const page = useRef<HTMLDivElement>(null)
  const tour = useTour()

  // тема витрины действует, пока открыта витрина; чат и кабинет её не получают
  useEffect(() => {
    applySiteTheme()
    return releaseSiteTheme
  }, [])

  // раскладка следует за шириной самой страницы: когда справа открыта панель, страница уже окна
  useLayoutEffect(() => {
    const node = page.current
    if (!node) return
    const measure = () => setSize(sizeOf(node.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  // переход на /site#how с другой страницы: прокрутка к разделу после отрисовки
  useEffect(() => {
    const id = window.location.hash.slice(1)
    if (!id) return
    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById(id)
      if (target) target.scrollIntoView({ behavior: 'auto' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [path])

  // короткое сообщение, если гиду на странице показывать нечего
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 3500)
    return () => window.clearTimeout(timer)
  }, [notice])
  useEffect(() => setNotice(''), [path])

  const runTour = () => {
    if (!startTour()) setNotice('На этой странице гид не нужен')
  }

  return (
    <div className="site">
      <a className="site__skip" href="#main">
        К содержимому
      </a>
      <div className="site__page" ref={page} data-w={size}>
        <Header path={path} wide={size === 'xl'} onTour={runTour} />
        <main id="main">{children}</main>
        <Footer />
      </div>

      {(path === '/site/shop' || (path.startsWith('/site/shop/') && !path.startsWith('/site/shop/compare'))) && <CompareTray />}
      <Assistant />
      <SpotlightOverlay path={path} />
      {tour.active && <TourOverlay />}
      <p className="toast" role="status" aria-live="polite">
        {notice}
      </p>
    </div>
  )
}
