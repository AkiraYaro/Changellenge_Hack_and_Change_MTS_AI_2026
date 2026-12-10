/**
 * Оверлей гида по странице: затемнение с «окном» вокруг элемента текущего шага и карточка-подсказка рядом.
 * На телефоне карточка прижата к низу экрана, а элемент прокручивается в видимую часть над ней.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { CloseIcon } from './icons'
import { nextStep, prevStep, stopTour, tourTarget, useTour } from './tour'

const PAD = 8
const GAP = 14
const EDGE = 12

interface Layout {
  spot: { top: number; left: number; width: number; height: number }
  card: { top: number; left: number } | null
}

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const isSheet = () => window.matchMedia('(max-width: 639.98px)').matches

function headerHeight(): number {
  return document.querySelector<HTMLElement>('.header')?.offsetHeight ?? 0
}

export function TourOverlay() {
  const { steps, index } = useTour()
  const step = steps[index]
  const [layout, setLayout] = useState<Layout | null>(null)
  const card = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const frame = useRef(0)
  const returnTo = useRef<Element | null>(null)

  // фокус уходит в карточку и возвращается туда, где был
  useLayoutEffect(() => {
    returnTo.current = document.activeElement
    card.current?.focus({ preventScroll: true })
    return () => {
      const node = returnTo.current
      if (node instanceof HTMLElement && node.isConnected) node.focus({ preventScroll: true })
    }
  }, [])

  // кнопка «Назад» гаснет на первом шаге: фокус не должен пропасть вместе с ней
  useEffect(() => {
    if (!card.current?.contains(document.activeElement)) card.current?.focus({ preventScroll: true })
  }, [index])

  const measure = useCallback(() => {
    if (!step) return
    const target = tourTarget(step)
    const box = card.current
    if (!target || !box) return
    const rect = target.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const cardW = box.offsetWidth
    const cardH = box.offsetHeight

    const spot = {
      top: rect.top - PAD,
      left: rect.left - PAD,
      width: rect.width + PAD * 2,
      height: rect.height + PAD * 2,
    }
    if (isSheet()) {
      setLayout({ spot, card: null })
      return
    }
    const left = Math.min(Math.max(spot.left, EDGE), vw - cardW - EDGE)
    let top: number
    if (spot.top + spot.height + GAP + cardH <= vh - EDGE) top = spot.top + spot.height + GAP
    else if (spot.top - GAP - cardH >= EDGE) top = spot.top - GAP - cardH
    else top = vh - cardH - EDGE // цель выше экрана: карточка внизу поверх неё
    setLayout({ spot, card: { top: Math.max(top, EDGE), left } })
  }, [step])

  const schedule = useCallback(() => {
    window.cancelAnimationFrame(frame.current)
    frame.current = window.requestAnimationFrame(measure)
  }, [measure])

  // новый шаг: цель пропала — пропустить; иначе показать её и следить за положением, пока идёт прокрутка
  useLayoutEffect(() => {
    if (!step) return
    const target = tourTarget(step)
    if (!target) {
      nextStep()
      return
    }
    const inHeader = target.closest('.header') !== null
    if (!inHeader) {
      const box = card.current
      const reserve = isSheet() ? (box?.offsetHeight ?? 220) + 24 : (box?.offsetHeight ?? 200) + GAP + EDGE
      const top = headerHeight() + 12
      const rect = target.getBoundingClientRect()
      const room = window.innerHeight - top - reserve
      if (rect.top < top || rect.bottom > window.innerHeight - reserve) {
        const lead = rect.height < room ? (room - rect.height) / 2 : 0
        window.scrollBy({
          top: rect.top - top - lead,
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        })
      }
    }
    measure()
    const until = performance.now() + 900
    let raf = 0
    const follow = () => {
      measure()
      if (performance.now() < until) raf = window.requestAnimationFrame(follow)
    }
    raf = window.requestAnimationFrame(follow)
    return () => window.cancelAnimationFrame(raf)
  }, [step, measure])

  useEffect(() => {
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      window.cancelAnimationFrame(frame.current)
    }
  }, [schedule])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null
      const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
      if (event.key === 'Escape') {
        event.preventDefault()
        stopTour()
      } else if (!typing && event.key === 'ArrowRight') {
        event.preventDefault()
        nextStep()
      } else if (!typing && event.key === 'ArrowLeft') {
        event.preventDefault()
        prevStep()
      } else if (event.key === 'Tab') {
        // фокус не уходит из карточки, пока гид открыт
        const items = card.current?.querySelectorAll<HTMLElement>('button:not([disabled])')
        if (!items || items.length === 0) return
        const first = items[0]
        const lastItem = items[items.length - 1]
        const active = document.activeElement
        if (!card.current?.contains(active)) {
          event.preventDefault()
          first.focus()
        } else if (event.shiftKey && (active === first || active === card.current)) {
          event.preventDefault()
          lastItem.focus()
        } else if (!event.shiftKey && active === lastItem) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (!step) return null
  const isLast = index === steps.length - 1
  const sheet = layout?.card === null
  const style = layout?.card ? { top: layout.card.top, left: layout.card.left } : undefined

  return (
    <div className="tour" data-tour-ui>
      {layout && (
        <div
          className="tour__spot"
          aria-hidden="true"
          style={{ top: layout.spot.top, left: layout.spot.left, width: layout.spot.width, height: layout.spot.height }}
        />
      )}
      <div
        ref={card}
        className={`tour__card ${sheet ? 'tour__card--sheet' : ''} ${layout ? '' : 'tour__card--wait'}`}
        style={style}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="tour__top">
          <p className="tour__count">
            Шаг {index + 1} из {steps.length}
          </p>
          <button type="button" className="icon-btn tour__x" aria-label="Закрыть гид" title="Закрыть (Esc)" onClick={stopTour}>
            <CloseIcon />
          </button>
        </div>
        <div className="tour__bar" aria-hidden="true">
          {steps.map((item, i) => (
            <i key={item.target} className={i <= index ? 'tour__bar-on' : undefined} />
          ))}
        </div>
        <div aria-live="polite">
          <h2 id={titleId} className="tour__title">
            {step.title}
          </h2>
          <p className="tour__text">{step.text}</p>
        </div>
        <div className="tour__actions">
          <button type="button" className="btn-line btn-line--small" disabled={index === 0} aria-disabled={index === 0} onClick={prevStep}>
            Назад
          </button>
          <button type="button" className="btn-solid btn-solid--small" onClick={nextStep}>
            {isLast ? 'Готово' : 'Далее'}
          </button>
        </div>
      </div>
    </div>
  )
}
