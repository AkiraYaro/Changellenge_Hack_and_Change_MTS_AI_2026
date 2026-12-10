/**
 * Подсветка одного элемента страницы по решению консультанта: рамка вокруг элемента и подпись рядом.
 * Не модальная: затемнения нет, страница остаётся рабочей, кликабельна только подпись.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CloseIcon } from './icons'
import { dismissSpotlight, findSpotlightElement, usePageActions } from './pageActions'
import { useTour } from './tour'
import './spotlight.css'

const PAD = 6
const GAP = 12
const EDGE = 12

interface Layout {
  ring: { top: number; left: number; width: number; height: number }
  /** null — подпись ещё не измерена. */
  tag: { top: number; left: number; width: number | null } | null
}

const trimPath = (path: string) => (path.length > 1 ? path.replace(/\/+$/, '') : path)
const isNarrow = () => window.matchMedia('(max-width: 639.98px)').matches

const overlaps = (a: DOMRect | { top: number; left: number; right: number; bottom: number }, b: DOMRect) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

/** Прямоугольник закреплённого элемента виджета, если он сейчас показан (у fixed-элементов offsetParent пуст). */
function visibleRect(selector: string): DOMRect | null {
  const node = document.querySelector<HTMLElement>(selector)
  if (!node || window.getComputedStyle(node).visibility === 'hidden') return null
  const rect = node.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0 ? rect : null
}

export function SpotlightOverlay({ path }: { path: string }) {
  const { spotlight, spotlightShown } = usePageActions()
  const tour = useTour()
  const visible = Boolean(spotlight && spotlightShown && trimPath(spotlight.path) === trimPath(path) && !tour.active)
  const [layout, setLayout] = useState<Layout | null>(null)
  const [announce, setAnnounce] = useState('')
  const caption = useRef<HTMLDivElement>(null)
  const element = useRef<HTMLElement | null>(null)
  const frame = useRef(0)
  const target = visible ? spotlight!.target : null

  const measure = useCallback(() => {
    if (!target) return
    if (!element.current?.isConnected) element.current = findSpotlightElement(target)
    const el = element.current
    if (!el) {
      setLayout(null)
      return
    }
    const rect = el.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const ring = { top: rect.top - PAD, left: rect.left - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 }
    const box = caption.current
    if (!box) {
      setLayout({ ring, tag: null })
      return
    }

    const narrow = isNarrow()
    const width = narrow ? vw - EDGE * 2 : Math.min(box.offsetWidth || 340, vw - EDGE * 2)
    const height = box.offsetHeight
    const minTop = (document.querySelector<HTMLElement>('.header')?.offsetHeight ?? 0) + EDGE
    const launcherRect = visibleRect('.asst__launcher')
    // на телефоне кнопка консультанта лежит поверх всей ширины: подпись остаётся над ней
    const maxBottom = Math.min(vh - EDGE, narrow && launcherRect ? launcherRect.top - 8 : Infinity)

    let top: number
    if (ring.top + ring.height + GAP + height <= maxBottom) top = ring.top + ring.height + GAP
    else if (ring.top - GAP - height >= minTop) top = ring.top - GAP - height
    else top = maxBottom - height // элемент не оставляет места ни сверху, ни снизу: подпись у нижней границы видимой области
    top = Math.max(top, minTop)

    let left = Math.min(Math.max(ring.left, EDGE), vw - width - EDGE)
    // высокий элемент: подпись сбоку от него, а не поверх
    const covers = top < ring.top + ring.height && top + height > ring.top
    if (!narrow && covers) {
      if (ring.left + ring.width + GAP + width <= vw - EDGE) {
        left = ring.left + ring.width + GAP
        top = Math.min(Math.max(ring.top, minTop), maxBottom - height)
      } else if (ring.left - GAP - width >= EDGE) {
        left = ring.left - GAP - width
        top = Math.min(Math.max(ring.top, minTop), maxBottom - height)
      }
    }
    if (narrow) left = EDGE
    else {
      // открытая панель консультанта справа: подпись уходит левее неё
      const panelRect = visibleRect('.asst__panel')
      const blocker = [panelRect, launcherRect].find((r) => r && r.width > 0 && overlaps({ top, left, right: left + width, bottom: top + height }, r))
      if (blocker) left = Math.max(EDGE, blocker.left - width - EDGE)
    }
    setLayout({ ring, tag: { top, left, width: narrow ? width : null } })
  }, [target])

  const schedule = useCallback(() => {
    window.cancelAnimationFrame(frame.current)
    frame.current = window.requestAnimationFrame(measure)
  }, [measure])

  // подсветка включилась: найти элемент и следить за ним, пока идёт плавная прокрутка
  useLayoutEffect(() => {
    if (!target) {
      element.current = null
      setLayout(null)
      return
    }
    element.current = findSpotlightElement(target)
    measure()
    const until = performance.now() + 1100
    let raf = 0
    const follow = () => {
      measure()
      if (performance.now() < until) raf = window.requestAnimationFrame(follow)
    }
    raf = window.requestAnimationFrame(follow)
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null
    if (element.current) observer?.observe(element.current)
    observer?.observe(document.documentElement)
    return () => {
      window.cancelAnimationFrame(raf)
      observer?.disconnect()
    }
  }, [target, measure, schedule])

  // подпись только что появилась в разметке: теперь её размер известен
  useLayoutEffect(() => {
    if (layout && !layout.tag) measure()
  }, [layout, measure])

  useEffect(() => {
    if (!visible) return
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismissSpotlight()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('keydown', onKey)
      window.cancelAnimationFrame(frame.current)
    }
  }, [visible, schedule])

  // постоянная область для скринридера: сообщение появляется в уже существующем узле
  const title = visible ? spotlight!.title : ''
  useEffect(() => {
    setAnnounce(title ? `Консультант подсветил: ${title}` : '')
  }, [title, target])

  return (
    <>
      <p className="visually-hidden" role="status" aria-live="polite">
        {announce}
      </p>
      {visible && layout && (
        <div className="spot" data-tour-ui style={{ clipPath: `inset(${document.querySelector<HTMLElement>('.header')?.offsetHeight ?? 0}px 0 0 0)` }}>
          <div
            className="spot__ring"
            aria-hidden="true"
            style={{ top: layout.ring.top, left: layout.ring.left, width: layout.ring.width, height: layout.ring.height }}
          />
          <div
            ref={caption}
            className={`spot__tag ${layout.tag ? '' : 'spot__tag--wait'}`}
            style={layout.tag ? { top: layout.tag.top, left: layout.tag.left, width: layout.tag.width ?? undefined } : undefined}
            role="group"
            aria-label="Подсказка консультанта"
          >
            <div className="spot__head">
              <p className="spot__label">
                <i aria-hidden="true" />
                Консультант показывает
              </p>
              <button type="button" className="icon-btn spot__x" aria-label="Убрать подсветку" title="Убрать (Esc)" onClick={dismissSpotlight}>
                <CloseIcon />
              </button>
            </div>
            <p className="spot__title">{spotlight!.title}</p>
            {spotlight!.text && <p className="spot__text">{spotlight!.text}</p>}
          </div>
        </div>
      )}
    </>
  )
}
