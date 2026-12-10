import { useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { BoltIcon, CheckIcon, MicIcon, SendIcon } from '../site/icons'
import { clamp, easeInOut, easeOut, easeOutBack, easeOutExpo, lerp, seg, spring, typed } from './anim'
import { PERSPECTIVE, camAt, project, worldTransform } from './camera'
import type { Cam, CamKey } from './camera'
import { BOKEH_BACK, BOKEH_FRONT, Bokeh, Plane } from './planes'
import { Backdrop } from './Backdrop'
import { PAGE_POINTS, PAGE_TITLE, QUESTION } from './data'
import { TASKS } from '../site/content'
import { Panel } from './Panel'

/**
  Световая сцена: поле вопроса, окно консультанта, страница сайта. По времени сцены идёт с 3,5 с; с 27,2 с её кадр целиком
  становится содержимым экрана телефона (см. Devices), поэтому сцена рисуется и там, в рамке 1920x1080.
*/

const PANEL = { x: 880, y: 36, w: 520, h: 560, k: 1.8 }
/** Поворот карточки окно → страница и обратно, мс. */
const FLIP_IN = [16100, 17100]
const FLIP_OUT = [21000, 22000]
/** Голосовая плашка и «слушаю» в окне: с этого момента до перехода в телефон (27,2 с) идёт не меньше 1,5 с читаемого кадра. */
const VOICE_AT = 25350
/** Момент, когда летящий знак из заставки садится на место бренда в шапке главной. */
export const BRAND_AT = 4400
/** Левый край всех подписей-тезисов на экране, px. */
const SX = 120
const ASK = { x: 384, y: 390, w: 1152, h: 350, k: 1.8, native: 640 }

/** Центр окна консультанта в мире. */
export const SHELL_END = { x: PANEL.x + (PANEL.w * PANEL.k) / 2, y: PANEL.y + (PANEL.h * PANEL.k) / 2 }

/**
  Путь камеры: время, центр кадра в мире (x, y), приближение, наклоны X и Y (градусы), глубина фокуса.
  Планы чередуются: общий (0,8–0,9), средний (1,0), крупный (1,4–1,5) на вопросе, ценах, источнике и печати.
*/
const KEYS: CamKey[] = [
  [3500, 960, 565, 0.88, 2.5, 5, 0],
  [4700, 960, 565, 0.96, 1.2, 2.5, 0],
  // крупно: набор вопроса
  [5300, 930, 555, 1.22, 0.6, 1.2, 0],
  [6200, 900, 550, 1.42, 0, 0, 0],
  [6600, 920, 550, 1.34, 0, -0.5, 0],
  [7300, 1160, 548, 1.0, -1, -3.5, 0],
  // общий план: окно, облёт
  [8100, 1257, 540, 0.86, -2.5, -6, 0],
  [9800, 1257, 540, 0.8, 1.5, -9, 0],
  [11000, 1290, 590, 0.9, 2, -6, 0],
  // 8-25 с: окно консультанта и карточка страницы всегда в кадре целиком, камера только плывёт и меняет масштаб в пределах «окно видно»
  [11900, 1330, 545, 0.93, 0.5, -4, 0],
  [12900, 1330, 545, 0.9, 0.2, -4.5, 0],
  [13700, 1290, 550, 0.94, -1, -7, 0],
  [14600, 1257, 540, 0.84, -1.5, -8, 0],
  [15300, 1290, 540, 0.9, 0, -3, 0],
  // переворот окна и карточки: в наклоне перспектива раздувает фигуру, камера отъезжает, чтобы края оставались в кадре
  [16300, 1290, 540, 0.76, 0, -3, 0],
  [17100, 1290, 540, 0.78, 0, -3, 0],
  [17700, 1300, 540, 0.95, 0, -3.5, 0],
  [18600, 1300, 540, 0.93, 0, -3.5, 0],
  [19300, 1270, 545, 0.9, 0.3, -4, 0],
  [20600, 1275, 545, 0.88, 0.3, -4.5, 0],
  [21200, 1290, 540, 0.76, 0, -3, 0],
  [22000, 1290, 540, 0.78, 0, -3, 0],
  [22600, 1257, 540, 0.9, 0, -5, 0],
  [23300, 1257, 540, 0.9, 0.5, -5, 0],
  [24300, 1300, 540, 0.93, 0.4, -4, 0],
  [24900, 1300, 540, 0.9, 0.2, -4, 0],
  // общий план: голосовая плашка слева, дальше кадр уходит в экран телефона
  [25450, 1257, 540, 0.8, 0.5, -5, 0],
  [27300, 1257, 540, 0.8, 0.5, -5, 0],
  // кадр уже внутри экрана телефона: наклон камеры плавно уходит в нуль до начала морфа (28 с), морф стартует с прямого окна
  [27800, 1257, 540, 0.8, 0, 0, 0],
  [28500, 1257, 540, 0.8, 0, 0, 0],
]

/** Путь камеры сцены, для проверок и подсказок. */
export const STAGE_KEYS = KEYS

interface CaptionProps {
  lines: string[]
  from: number
  to: number
  t: number
  cam: Cam
  /** Левый край подписи на экране, px кадра: подпись стоит в мире (плоскость z = +50, масштабируется и наклоняется камерой), а мировой x подбирается так, чтобы камера не уводила её с места. */
  sx: number
  /** Высота подписи в мире. */
  y: number
  size: number
  /** Наклон вокруг вертикали, градусы: подпись «смотрит» на окно; у отрицательного наклона ось на правом краю. */
  tilt: number
}

/** Мировой x точки плоскости z = +50, которая при камере cam попадает на экран в sx (проекция почти линейна: три шага секущей). */
function worldX(cam: Cam, sx: number, y: number): number {
  let x = cam.fx + (sx - 960) / cam.s
  for (let step = 0; step < 3; step++) x += (sx - project(cam, x, y, 50).x) / cam.s
  return x
}

/**
  Подпись-тезис: стоит в мире перед окном, строки выезжают из-под маски, уходят вверх. Без контура и подложки.
  Полностью читается от from + ~0,5 с до to; уход занимает 380 мс.
*/
function Caption({ lines, from, to, t, cam, sx, y, size, tilt }: CaptionProps) {
  if (t < from || t > to + 400) return null
  const out = easeInOut(seg(t, to, to + 380))
  return (
    <div
      className="reel-caption"
      style={{
        left: worldX(cam, sx, y),
        top: y,
        fontSize: size,
        opacity: 1 - out,
        transformOrigin: tilt < 0 ? '100% 50%' : '0 50%',
        transform: `rotateY(${tilt}deg) translateY(${-out * 40}px)`,
      }}
    >
      {lines.map((line, index) => {
        const k = easeOutExpo(seg(t, from + index * 140, from + index * 140 + 640))
        return (
          <div key={line} className="reel-caption__line">
            <span style={{ transform: `translateY(${(1 - k) * 110}%)` }}>{line}</span>
          </div>
        )
      })}
    </div>
  )
}

function AskField({ t }: { t: number }) {
  const text = typed(QUESTION, t, 4700, 6250)
  const press = seg(t, 6350, 6480) * (1 - seg(t, 6480, 6650))
  const caret = text.length < QUESTION.length && Math.floor(t / 450) % 2 === 0
  return (
    <div className="hero__ask reel-ask" style={{ width: ASK.native, transform: `scale(${ASK.k})` }}>
      <div className="ask">
        <form className="ask__form" onSubmit={(event) => event.preventDefault()}>
          <label className="ask__label">Опишите вашу задачу</label>
          <textarea
            className="ask__input"
            rows={2}
            readOnly
            value={text + (caret ? '|' : '')}
            placeholder="Например: счета за электричество выросли, а причину мы не знаем"
          />
          <div className="ask__row">
            <p className="ask__hint">Ответит консультант Energytool. Разговор можно продолжить на любой странице.</p>
            <button
              type="button"
              className="btn-ask ask__send"
              disabled={!text}
              style={press > 0 ? { transform: `scale(${1 - press * 0.08})`, background: 'var(--c-red-hover)' } : undefined}
            >
              Спросить
              <SendIcon />
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}


/** Главная Energytool вокруг поля вопроса: шапка, заголовок, готовые запросы. Уходит вместе с началом морфа. */
function Home({ t }: { t: number }) {
  const fade = (from: number, span = 600) => easeOut(seg(t, from, from + span))
  const bar = fade(3900, 500)
  const title = (index: number) => easeOutExpo(seg(t, 4000 + index * 160, 4000 + index * 160 + 700))
  const lead = fade(4350)
  const out = easeInOut(seg(t, 6600, 7000))
  const lines = ['Разберёмся с энергией', 'вашего бизнеса']
  return (
    <div className="reel-home" style={{ opacity: 1 - out, transform: `translateY(${out * -24}px)`, display: out >= 1 ? 'none' : undefined }}>
      <div className="reel-home__bar" style={{ opacity: bar }}>
        <span className="brand">
          <span className="brand__mark" style={{ visibility: t < BRAND_AT ? 'hidden' : undefined }}>
            <BoltIcon />
          </span>
          <span className="brand__name" style={{ visibility: t < BRAND_AT ? 'hidden' : undefined }}>
            Energytool
          </span>
          <span className="brand__owner" style={{ opacity: fade(BRAND_AT - 100, 450) }}>МТС</span>
        </span>
        <span className="reel-home__nav">
          <span>Решения</span>
          <span>Магазин</span>
          <span>Тарифы</span>
          <span>О сервисе</span>
        </span>
      </div>
      <h1 className="hero__title reel-home__title">
        {lines.map((line, index) => (
          <span key={line} className="reel-home__mask">
            <span style={{ transform: `translateY(${(1 - title(index)) * 110}%)` }}>{line}</span>
          </span>
        ))}
      </h1>
      <p className="hero__lead reel-home__lead" style={{ opacity: lead, transform: `translateY(${(1 - lead) * 14}px)` }}>
        Опишите задачу своими словами: консультант подскажет решение и подберёт оборудование.
      </p>
      <div className="starters reel-home__starters">
        <p className="starters__label" style={{ opacity: fade(4700, 400) }}>
          Или начните с готового запроса
        </p>
        <ul className="starters__list">
          {TASKS.slice(0, 4).map((task, index) => {
            const k = fade(4800 + index * 120, 450)
            return (
              <li key={task.id} style={{ opacity: k, transform: `translateY(${(1 - k) * 16}px)` }}>
                <span className="starter">{task.label}</span>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}

function PageMock({ t }: { t: number }) {
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const first = useRef<HTMLLIElement>(null)
  const ring = useRef<HTMLSpanElement>(null)
  const spot = useRef<HTMLSpanElement>(null)
  const card = useRef<HTMLDivElement>(null)

  const mark = easeInOut(seg(t, 17400, 18100))
  const ringK = spring(seg(t, 17950, 18500)) * (1 - seg(t, 18500, 18800))
  const tour = easeOut(seg(t, 18800, 19200)) * (1 - easeOut(seg(t, 20800, 21000)))

  useLayoutEffect(() => {
    const ul = list.current
    const li = first.current
    if (!ul || !li) return
    const pad = 8
    if (ring.current) {
      Object.assign(ring.current.style, {
        left: `${li.offsetLeft - pad}px`,
        top: `${li.offsetTop - 4}px`,
        width: `${li.offsetWidth + pad * 2}px`,
        height: `${li.offsetHeight + 8}px`,
      })
    }
    if (spot.current) {
      Object.assign(spot.current.style, {
        left: `${ul.offsetLeft - 12}px`,
        top: `${ul.offsetTop - 12}px`,
        width: `${ul.offsetWidth + 24}px`,
        height: `${ul.offsetHeight + 24}px`,
      })
    }
    if (card.current) {
      Object.assign(card.current.style, { left: '24px', top: `${ul.offsetTop + ul.offsetHeight + 36}px` })
    }
  })

  return (
    <div ref={box} className="reel-page" aria-hidden="true">
      <div className="reel-page__bar">
        <span className="brand">
          <span className="brand__mark">
            <BoltIcon />
          </span>
          <span className="brand__name">Energytool</span>
          <span className="brand__owner">МТС</span>
        </span>
        <span className="reel-page__nav">
          <i />
          <i />
          <i />
        </span>
      </div>
      <div className="reel-page__body">
        <p className="reel-page__meta">12 апреля 2026 · 7 минут</p>
        <h1 className="reel-page__title">{PAGE_TITLE}</h1>
        <p className="reel-page__lead">Вы узнаете:</p>
        <ul ref={list} className="reel-page__list">
          {PAGE_POINTS.map((point, index) => (
            <li key={point} ref={index === 0 ? first : undefined}>
              <CheckIcon />
              {index === 0 ? (
                <span className="reel-mark" style={{ backgroundSize: `${mark * 100}% 100%` }}>
                  {point}
                </span>
              ) : (
                <span>{point}</span>
              )}
            </li>
          ))}
        </ul>
        <h2 className="reel-page__h2">Почему учёт энергоресурсов требует автоматизации</h2>
        <div className="reel-page__skel">
          <i />
          <i />
          <i style={{ width: '62%' }} />
        </div>
      </div>
      <span ref={ring} className="spot__ring" style={{ position: 'absolute', animation: 'none', opacity: ringK }} />
      <div className="tour" style={{ position: 'absolute', opacity: tour, pointerEvents: 'none' }}>
        <span ref={spot} className="tour__spot" />
        <div ref={card} className="tour__card" style={{ position: 'absolute', animation: 'none' }}>
          <div className="tour__top">
            <p className="tour__count">Шаг 2 из 4</p>
          </div>
          <div className="tour__bar" aria-hidden="true">
            {[0, 1, 2, 3].map((index) => (
              <i key={index} className={index <= 1 ? 'tour__bar-on' : undefined} />
            ))}
          </div>
          <div>
            <h2 className="tour__title">Главное за десять секунд</h2>
            <p className="tour__text">Гид ведёт по странице и подсвечивает нужное место.</p>
          </div>
          <div className="tour__actions">
            <span className="btn-line btn-line--small">Назад</span>
            <span className="btn-solid btn-solid--small">Далее</span>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Длительность выхода голосовых подсказок, мс: плашка, затем столбики, строка «Слушаю» и слова фразы по очереди. */
export const VOICE_IN = 1200

/** v — прогресс выхода 0–1: плашка всплывает и растёт (0–0,5), микрофон мягко пульсирует, столбики просыпаются (0,35–0,75). */
export function VoicePill({ t, v }: { t: number; v: number }) {
  const rise = easeOutBack(seg(v, 0, 0.5), 0.6)
  const fade = easeOut(seg(v, 0, 0.3))
  const wake = easeInOut(seg(v, 0.35, 0.75))
  return (
    <div className="reel-voice" style={{ opacity: fade, transform: `translateY(${((1 - rise) * 44).toFixed(2)}px) scale(${(0.82 + 0.18 * rise).toFixed(4)})`, transformOrigin: '0 50%' }}>
      <span className="reel-voice__mic" style={{ transform: `scale(${(0.7 + 0.3 * easeOutBack(seg(v, 0.1, 0.5), 1.2)).toFixed(4)})` }}>
        <MicIcon />
      </span>
      <span className="level" aria-hidden="true">
        {Array.from({ length: 9 }, (_, index) => {
          const own = easeOut(seg(wake, index * 0.06, 0.5 + index * 0.06))
          const amp = 0.25 + 0.75 * Math.abs(Math.sin(t / 130 + index * 0.9) * Math.cos(t / 310 + index))
          return <i key={index} style={{ transform: `scaleY(${(0.08 + (amp - 0.08) * own).toFixed(4)})` }} />
        })}
      </span>
      <span className="reel-voice__text" style={{ opacity: easeOut(seg(v, 0.15, 0.55)) }}>Можно голосом</span>
    </div>
  )
}

export function Stage({ t }: { t: number }) {
  const cam = camAt(KEYS, t)
  const defs: ReactNode[] = []

  const morph = easeInOut(seg(t, 6600, 7300))
  const rect = {
    x: lerp(ASK.x, PANEL.x, morph),
    y: lerp(ASK.y, PANEL.y, morph),
    w: lerp(ASK.w, PANEL.w * PANEL.k, morph),
    h: lerp(ASK.h, PANEL.h * PANEL.k, morph),
  }
  const enterAsk = easeOut(seg(t, 3900, 4700))
  const askAlpha = 1 - clamp(seg(morph, 0, 0.3))
  const panelAlpha = clamp(seg(morph, 0.1, 0.5))
  const shellShadow = 0.25 + 0.75 * morph

  const rail = easeInOut(seg(t, 3700, 4700))
  const voice = seg(t, VOICE_AT, VOICE_AT + VOICE_IN)
  const store = easeInOut(seg(t, 6400, 7400))
  /** Поворот карточки: лицо — окно консультанта, оборот — страница. Туда 16100–17100, обратно 21000–22000. */
  const flipIn = easeInOut(seg(t, FLIP_IN[0], FLIP_IN[1]))
  const flipOut = easeInOut(seg(t, FLIP_OUT[0], FLIP_OUT[1]))
  const angle = 180 * flipIn + 180 * flipOut
  /** Подъём к камере в середине поворота: карточка отрывается от плоскости и садится обратно. */
  const lift = Math.sin(Math.PI * seg(t, FLIP_IN[0], FLIP_IN[1])) + Math.sin(Math.PI * seg(t, FLIP_OUT[0], FLIP_OUT[1]))
  const flipping = t > FLIP_IN[0] - 100 && t < FLIP_OUT[1] + 100
  const pageFace = flipping
  const cardX = SHELL_END.x
  const cardY = SHELL_END.y

  const world = worldTransform(cam)

  return (
    <div className="reel-stage" style={{ perspective: PERSPECTIVE }}>
      <div className="reel-world" style={world}>
        {t < 7500 && (
          <Plane keys={KEYS} name="back" z={-460} cam={cam} t={t} defs={defs} pad={700}>
            <Bokeh items={BOKEH_BACK} t={t} drift={46} />
          </Plane>
        )}

        {store > 0 && (
          <Plane keys={KEYS} name="store" z={-460} cam={cam} t={t} defs={defs} pad={800} style={{ transform: 'translateZ(-460px) scale(1.31)', opacity: store }}>
            <Backdrop t={t} wide />
          </Plane>
        )}

        {t < 7100 && (
          <Plane keys={KEYS} name="home" z={-160} cam={cam} t={t} defs={defs} style={{ transform: 'translateZ(-160px) scale(1.107)' }}>
            <Home t={t} />
          </Plane>
        )}

        {t < 7400 && (
          <Plane keys={KEYS} name="rail" z={-60} cam={cam} t={t} at={[93, 540]} defs={defs} pad={200} style={{ opacity: 1 - easeInOut(seg(t, 6700, 7300)) }}>
            <span className="reel-rail" style={{ transform: `scaleY(${rail})` }} />
          </Plane>
        )}

        <Plane keys={KEYS} name="shell" z={0} cam={cam} t={t} at={[rect.x + rect.w / 2, rect.y + rect.h / 2]} motion={flipping ? 0 : 1} defs={defs}>
          <div className="reel-flip" style={{ left: cardX, top: cardY }}>
            <div className="reel-flip__card" style={{ transform: `translateZ(${(lift * 150).toFixed(2)}px) rotateY(${angle.toFixed(3)}deg)` }}>
              <div
                className="reel-shell reel-flip__face"
                style={{
                  left: rect.x - cardX,
                  top: rect.y - cardY,
                  width: rect.w,
                  height: rect.h,
                  borderRadius: 43,
                  opacity: easeOut(seg(t, 3900, 4300)),
                  transform: t < 6600 ? `scale(${0.94 + 0.06 * enterAsk})` : undefined,
                  boxShadow: `0 ${30 * shellShadow}px ${80 * shellShadow}px -30px rgba(29,32,35,${0.45 * shellShadow})`,
                }}
              >
                <div className="reel-shell__in" style={{ opacity: askAlpha, display: askAlpha > 0 ? 'block' : 'none' }}>
                  <AskField t={t} />
                </div>
                <div
                  className="reel-shell__in"
                  style={{ opacity: panelAlpha, transform: `scale(${PANEL.k})`, transformOrigin: '0 0', display: panelAlpha > 0 ? 'block' : 'none' }}
                >
                  <Panel t={t} width={rect.w / PANEL.k} height={rect.h / PANEL.k} voice={voice} />
                </div>
              </div>
              <div
                className="reel-shell__line reel-flip__face"
                style={{
                  left: rect.x - cardX,
                  top: rect.y - cardY,
                  width: rect.w,
                  height: rect.h,
                  borderRadius: 43,
                  opacity: easeOut(seg(t, 3900, 4300)) * askAlpha,
                  transform: t < 6600 ? `scale(${0.94 + 0.06 * enterAsk})` : undefined,
                }}
              />
              {pageFace && (
                <div className="reel-flip__face reel-flip__back" style={{ left: -350, top: -375 }}>
                  <div className="reel-page-wrap">
                    <PageMock t={t} />
                  </div>
                </div>
              )}
            </div>
          </div>
        </Plane>

        {/* Подписи стоят в мире (плоскость z = +50): камера двигает и наклоняет их вместе со сценой */}
        <Plane keys={KEYS} name="caption" z={50} cam={cam} t={t} at={[600, 540]} dof={false} motion={0.3} defs={defs} pad={200} style={{ transform: 'translateZ(50px)', opacity: 'var(--hud, 1)' }}>
          <Caption t={t} cam={cam} from={7300} to={9500} sx={SX} y={460} size={52} tilt={15} lines={['Просто опишите', 'задачу']} />
          <Caption t={t} cam={cam} from={9900} to={12000} sx={SX} y={460} size={52} tilt={15} lines={['Подбирает', 'и сравнивает']} />
          <Caption t={t} cam={cam} from={16300} to={18500} sx={SX} y={460} size={52} tilt={15} lines={['Показывает ответ', 'на странице']} />
          <Caption t={t} cam={cam} from={22100} to={24200} sx={SX} y={460} size={52} tilt={15} lines={['Доводит', 'до заявки']} />
          {t > VOICE_AT - 100 && (
            <div className="reel-abs" style={{ left: 200, top: 815, transform: 'scale(0.95)', transformOrigin: '0 0' }}>
              <VoicePill t={t} v={voice} />
            </div>
          )}
        </Plane>

        <Plane keys={KEYS} name="front" z={560} cam={cam} t={t} defs={defs} pad={700}>
          <Bokeh items={BOKEH_FRONT} t={t} drift={70} />
        </Plane>
      </div>
      <svg className="reel-defs" width="0" height="0" aria-hidden="true">
        <defs>{defs}</defs>
      </svg>
    </div>
  )
}
