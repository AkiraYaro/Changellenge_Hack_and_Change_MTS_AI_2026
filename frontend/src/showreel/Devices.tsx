import type { CSSProperties, ReactNode } from 'react'
import { BoltIcon, MoonIcon, SunIcon } from '../site/icons'
import { TASKS } from '../site/content'
import { clamp, easeInOut, easeOut, easeOutBack, easeOutExpo, lerp, seg, spring } from './anim'
import { LEAD_ROWS } from './data'
import { Panel } from './Panel'
import { Stage } from './Stage'
import { Backdrop } from './Backdrop'

/**
  «Работает везде»: одно устройство, которое переходит само в себя. Кадр сцены с окном консультанта целиком становится
  экраном телефона, лежащего на боку (камера отъезжает от экрана, без стыка), телефон встаёт, растёт в планшет, планшет
  ложится на бок, становится толще и раскрывается, как ноутбук: половина толщины — основание с клавиатурой, половина —
  крышка. Затем тема переключается на тёмную, камера входит в экран, и экран становится кабинетом менеджера.
  Всё — настоящий CSS 3D (preserve-3d), толщина — стопка срезов. Фон — размытая витрина, как под консультантом в начале.
*/

/** Размеры корпусов (px сцены): ширина, высота, радиус, рамка вокруг экрана, толщина. */
interface Dim {
  w: number
  h: number
  r: number
  b: number
  th: number
}
const PHONE: Dim = { w: 400, h: 810, r: 62, b: 13, th: 16 }
const TABLET: Dim = { w: 600, h: 820, r: 46, b: 22, th: 18 }
const LID: Dim = { w: 1080, h: 690, r: 26, b: 16, th: 15 }
const BASE_THICK = 17
/** Ширина логической страницы на экране: размер текста растёт вместе с устройством. */
const LOGICAL_W = 1000
/** Масштаб устройств в кадре: телефон и планшет, затем ноутбук. */
const BASE_SCALE = 0.96
const LID_SCALE = 0.72
/** Раскрытие: ноутбук на 4% меньше и на 28 px ниже, затем одна кривая наезда приводит его к +3% к размеру ноутбука. */
const ZOOM_DIP = 0.04
const ZOOM_END = 0.03
const YC_DIP = 28

/**
  Время событий (время сцены, мс). Подписи устройств идут одна за другой, каждая полностью видна не меньше 1,5 с (подробнее в LABELS),
  поэтому телефон и планшет стоят на месте с медленным дрейфом камеры, а тема и наезд в кабинет ждут своей подписи.
*/
export const DEV = {
  from: 27200,
  /** Камера отъезжает от экрана вертикального телефона: кадр сцены уменьшается внутри экрана, виден корпус. */
  intro: [27200, 28300],
  /** Морф: окно консультанта из кадра сцены перетекает в интерфейс телефона (размеры, положение, скругления), остальное кадра растворяется. */
  morph: [28000, 28450],
  /** Телефон держится 1,4 с (подпись «Телефон»), затем делает один разворот на 180° вокруг вертикальной оси и по ходу становится планшетом (ландшафт): с обратной стороны виден экран планшета. */
  spin: [29840, 30640],
  toTablet: [29940, 30540],
  /** Планшет ложится экраном вверх, в плоскость основания: клавиатуры ещё нет. */
  fall: [31890, 32330],
  /** Корпус растёт в размер ноутбука и становится толще на толщину основания. */
  grow: [32080, 32520],
  /** Толщина делится: нижняя часть становится основанием с клавиатурой, верхняя остаётся крышкой. */
  split: [32380, 32640],
  open: [32400, 33080],
  /** Тема переключается, пока читается подпись «Светлая и тёмная тема». */
  theme: [34400, 35200],
  bg: [34500, 35300],
  push: [35930, 36730],
  cabinet: [36230, 36730],
  end: 38380,
}

/**
  Подписи устройств: from — начало въезда (250 мс), to — начало ухода (150 мс). Полностью видна подпись примерно с from + 130 мс
  (непрозрачность 0,97): «Телефон» 1,56 с, «Планшет» 1,56 с, «Компьютер» 1,56 с, «Светлая и тёмная тема» 1,66 с (минимум 1,5 с, у четырёх слов 1,6 с).
  Подписи сменяют друг друга без наложения: следующая появляется после ухода предыдущей.
*/
export const LABELS = {
  phone: [28150, 29840],
  tablet: [30200, 31890],
  laptop: [32200, 33890],
  theme: [34140, 35930],
}
const LABEL_IN = 250
const LABEL_OUT = 150

/** Экран телефона по короткой стороне, px. Кадр 1920 px шириной вписывается в него, камера 1920/374 = вровень с кадром. */
const SCREEN_SHORT = PHONE.w - 2 * PHONE.b
const FRAME_K0 = SCREEN_SHORT / 1920
/** Конец отъезда: окно консультанта (на общем плане около 749 px в кадре) по ширине вписано в экран с запасом, ничего не обрезано. */
const FRAME_K1 = (SCREEN_SHORT * 0.92) / 749
const START_SCALE = 1920 / SCREEN_SHORT
/** Момент сцены, на котором кадр замирает внутри экрана телефона. */
const FRAME_T = 27200
/** Центр окна консультанта в кадре сцены на общем плане (камера 1257, 540, наезд 0,8). */
const WINDOW_X = 1033

const mix = (a: Dim, b: Dim, k: number): Dim => ({
  w: lerp(a.w, b.w, k),
  h: lerp(a.h, b.h, k),
  r: lerp(a.r, b.r, k),
  b: lerp(a.b, b.b, k),
  th: lerp(a.th, b.th, k),
})
const swap = (d: Dim): Dim => ({ ...d, w: d.h, h: d.w })
const range = (t: number, [a, b]: number[]) => seg(t, a, b)

const toTabletK = (t: number) => easeInOut(range(t, DEV.toTablet))

/** Всё состояние устройства в момент t. */
function pose(t: number) {
  const toTablet = toTabletK(t)
  const spin = easeInOut(range(t, DEV.spin))
  const grow = easeInOut(range(t, DEV.grow))
  const intro = easeInOut(range(t, DEV.intro))
  const split = easeInOut(range(t, DEV.split))
  const fall = easeInOut(range(t, DEV.fall))
  const open = easeOutBack(range(t, DEV.open), 0.5)
  // пока крышка поднимается, ноутбук слегка уменьшается и опускается: поднятая крышка не залезает на заголовок;
  // назад он не возвращается: дальше одна плавная кривая наезда (zoom) до конца сцены
  const dip = easeInOut(range(t, [DEV.open[0] - 100, DEV.open[0] + 500]))
  const zoom = easeInOut(range(t, [DEV.open[1] - 200, DEV.end]))
  // поворот крышки к камере и наезд в кабинет отменены: после раскрытия ноутбук остаётся в той же позе, меняются только размер и высота
  const push = 0
  const baked = t >= DEV.toTablet[1]

  // телефон -> планшет в ландшафте: размеры меняются по ходу оборота, без поворота в плоскости
  let dim = mix(PHONE, swap(TABLET), toTablet)
  dim = mix(dim, LID, grow)
  // толщина: планшет растёт до крышки плюс основание, затем нижняя часть отделяется основанием
  if (baked) dim = { ...dim, th: lerp(TABLET.th, LID.th + BASE_THICK, grow) - BASE_THICK * split }

  let theta = -90 * fall + 102 * open
  theta = lerp(theta, 0, push)
  const lay = easeInOut(range(t, [DEV.fall[0] - 100, DEV.grow[1] + 200]))
  const tilt = -lerp(0, 24 - 12 * open, lay) * (1 - push)

  // медленный дрейф камеры между движениями устройств: орбита на несколько градусов и едва заметный наезд
  // пока идёт разворот, орбиты нет: кроме самого разворота ничего не качается
  // телефон до разворота тоже не замирает: орбита включается после морфа и гаснет перед разворотом
  const phoneCalm = easeInOut(range(t, [DEV.morph[1], DEV.morph[1] + 700])) * (1 - easeInOut(range(t, [DEV.spin[0] - 450, DEV.spin[0]])))
  const calm = (easeInOut(range(t, [DEV.spin[1], DEV.spin[1] + 800])) + phoneCalm) * (1 - push)
  // фаза дрейфа сдвинута на 2700 мс: ко времени смены темы она та же, что была при прежней раскладке (подпись «Светлая и тёмная тема» не задевает ноутбук)
  const ot = t - 2700
  const yaw = (-5 * easeInOut(range(t, [DEV.open[0] + 200, DEV.open[1]])) + 4.2 * Math.sin(ot / 1500) * calm) * (1 - push)
  const tiltDrift = 1.4 * Math.sin(ot / 2100 + 1) * calm
  
  const phoneScale = START_SCALE * Math.pow(BASE_SCALE / START_SCALE, intro)
  // камера не приближается: после раскрытия ноутбук остаётся того же размера до конца сцены, наезда в кабинет нет
  const scale = lerp(phoneScale, LID_SCALE, grow) * (1 - ZOOM_DIP * dip + (ZOOM_DIP + ZOOM_END) * zoom)
  // закрытый ноутбук поднимаем, чтобы крышка с логотипом не обрезалась снизу
  const lift = 190 * easeInOut(range(t, DEV.fall)) * (1 - easeInOut(range(t, [DEV.open[0], DEV.open[1] + 200])))
  const yc = lerp(lerp(lerp(540, 565, intro), 505, grow), 520, push) - lift + (YC_DIP * dip - YC_DIP * zoom)
  const cx = 960
  // один разворот на 180°: до середины экран уходит от камеры, на ребре (±90°, корпус симметричен вокруг оси на половине толщины)
  // показываем ту же фигуру с другой стороны — спереди, и угол доходит до нуля. Для глаза это один непрерывный полуоборот.
  const rotY = spin < 0.5 ? -180 * spin : 180 - 180 * spin
  return { dim, theta, tilt: tilt + tiltDrift, tiltDrift, yaw, scale, yc, cx, rotY, intro, spin, push, open, fall, base: split, grow, baked }
}

/* ---------- Содержимое экранов ---------- */

function SiteView({ w, h, dark }: { w: number; h: number; dark?: boolean }) {
  return (
    <div className="reel-site" style={{ width: w, height: h }}>
      <div className="reel-site__bar">
        <span className="brand">
          <span className="brand__mark">
            <BoltIcon />
          </span>
          <span className="brand__name">Energytool</span>
          <span className="brand__owner">МТС</span>
        </span>
        <span className="reel-site__nav">
          <span>Решения</span>
          <span>Магазин</span>
          <span>Тарифы</span>
          <span>О сервисе</span>
        </span>
        <span className="reel-site__theme">{dark ? <MoonIcon /> : <SunIcon />}</span>
      </div>
      <div className="reel-site__hero">
        <h1 className="reel-site__title">Разберёмся с энергией вашего бизнеса</h1>
        <p className="reel-site__lead">Опишите задачу своими словами: консультант подскажет решение и подберёт оборудование.</p>
        <p className="reel-site__label">Или начните с готового запроса</p>
        <ul className="starters__list reel-site__chips">
          {TASKS.slice(0, 4).map((task) => (
            <li key={task.id}>
              <span className="starter">{task.label}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="reel-site__panel">
        <Panel t={0} width={372} height={h - 84 - 28} items={['user', 'answer', 'products']} live={false} />
      </div>
    </div>
  )
}

const REQUESTS = [
  { who: 'Завод', what: 'Снизить расходы на электроэнергию', state: 'Новая', time: 'только что', hot: true },
  { who: 'Склад', what: 'Счётчик и связь', state: 'В работе', time: '12 минут назад', hot: false },
  { who: 'Офис', what: 'Тарифы с 1 октября', state: 'В работе', time: '1 час назад', hot: false },
  { who: 'Магазин', what: 'Облачная система учёта', state: 'Передана', time: 'вчера', hot: false },
  { who: 'Склад', what: 'Поиск потерь', state: 'Передана', time: 'вчера', hot: false },
]

/** Кабинет менеджера: список заявок и карточка выбранной. Строки заезжают после того, как экран стал кабинетом. */
function CabinetView({ t, w, h }: { t: number; w: number; h: number }) {
  const at0 = DEV.cabinet[0] + 250
  const card = spring(seg(t, at0 + 250, at0 + 800))
  return (
    <div className="reel-site reel-cabv" style={{ width: w, height: h }}>
      <div className="reel-site__bar">
        <span className="brand">
          <span className="brand__mark">
            <BoltIcon />
          </span>
          <span className="brand__name">Energytool</span>
          <span className="brand__owner">Кабинет</span>
        </span>
        <span className="reel-site__nav">
          <span className="reel-cabv__tab">Заявки</span>
          <span>Клиенты</span>
          <span>Отчёты метрик</span>
        </span>
      </div>
      <div className="reel-cabv__body">
        <section className="reel-cabv__list">
          <header className="reel-cab__head">
            <h3>Заявки</h3>
            <span className="chip">Новые</span>
            <span className="chip">В работе</span>
          </header>
          <ul className="reel-cab__list">
            {REQUESTS.map((row, index) => {
              const at = at0 + index * 110
              const k = spring(seg(t, at, at + 520))
              const flash = row.hot ? 1 - seg(t, at0 + 400, at0 + 1200) : 0
              return (
                <li
                  key={row.what}
                  className="reel-cab__row"
                  style={{
                    opacity: easeOut(seg(t, at, at + 240)),
                    transform: `translateY(${(1 - k) * 30}px)`,
                    borderColor: row.hot ? 'var(--c-red)' : undefined,
                    boxShadow: row.hot ? `0 0 0 ${6 * flash}px var(--c-red-soft)` : undefined,
                  }}
                >
                  <span className="reel-cab__who">{row.who}</span>
                  <span className="reel-cab__what">{row.what}</span>
                  <span className="reel-cab__meta">
                    <b data-hot={row.hot ? '1' : '0'}>{row.state}</b>
                    {row.time}
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
        <aside className="reel-cabv__card" style={{ opacity: easeOut(seg(t, at0 + 250, at0 + 500)), transform: `translateY(${(1 - card) * 34}px)` }}>
          <h3>Заявка: завод</h3>
          <dl className="reel-lead__rows">
            {LEAD_ROWS.map((row) => (
              <div key={row.label} className="reel-lead__row">
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
          <span className="btn-solid btn-solid--small">Взять в работу</span>
        </aside>
      </div>
    </div>
  )
}

/* ---------- Корпус ---------- */

/** Цвет среза: гладкий металлический торец, светлее в середине толщины. */
const sliceColor = (u: number) => {
  const l = 26 + 20 * Math.sin(Math.PI * u)
  return `hsl(210 7% ${l.toFixed(1)}%)`
}

function Slices({ w, h, r, th, step = 1.4, flat, left = 0 }: { left?: number; w: number; h: number; r: number; th: number; step?: number; flat?: boolean }) {
  const n = Math.max(2, Math.round(th / step))
  const items: ReactNode[] = []
  for (let i = 1; i <= n; i++) {
    const d = (i / n) * th
    items.push(
      <div
        key={i}
        className="reel-dev__slice"
        style={{ left, width: w, height: h, borderRadius: r, background: flat ? '#aeb4ba' : sliceColor(i / n), transform: `translateZ(${(-d).toFixed(2)}px)` }}
      />,
    )
  }
  return <>{items}</>
}

interface SlabProps {
  dim: Dim
  screen: ReactNode
  /** Крупные детали на обороте: модуль камеры у телефона. */
  phone: boolean
}

function Slab({ dim, screen, phone }: SlabProps) {
  const inner = Math.max(8, dim.r - dim.b)
  const mark = Math.min(dim.w, dim.h) * 0.2
  return (
    <div className="reel-dev__slab" style={{ width: dim.w, height: dim.h, transform: `translate(${(-dim.w / 2).toFixed(3)}px, ${(-dim.h).toFixed(3)}px)` }}>
      <Slices w={dim.w} h={dim.h} r={dim.r} th={dim.th} />
      <div className="reel-dev__front" style={{ borderRadius: dim.r, padding: dim.b }}>
        <div className="reel-dev__screen" style={{ borderRadius: inner }}>
          {screen}
        </div>
        {phone && <span className="reel-dev__island" style={{ top: dim.b + 14, opacity: clamp(1 - (dim.w - PHONE.w) / 60) }} />}
        {!phone && <span className="reel-dev__cam" style={{ top: dim.b / 2 - 3 }} />}
      </div>
      <div className="reel-dev__back" style={{ borderRadius: dim.r, transform: `translateZ(${(-dim.th - 0.6).toFixed(2)}px) rotateY(180deg)` }}>
        {phone && (
          <span className="reel-dev__lens">
            <i />
            <i />
            <i />
          </span>
        )}
        <span className="reel-dev__logo" style={{ width: mark, height: mark, borderRadius: mark * 0.26 }}>
          <BoltIcon />
        </span>
      </div>
    </div>
  )
}

/** Основание ноутбука: тот же контур, что у корпуса планшета (ширина и глубина = размеры корпуса), шарнир — задняя кромка.
    Толщина выдавливается вниз из-под корпуса по мере того, как он ложится; клавиши лежат на верхней грани и закрыты крышкой. */
function Base({ k, w, d, r }: { k: number; w: number; d: number; r: number }) {
  if (k <= 0.001) return null
  const th = BASE_THICK * k
  return (
    <div className="reel-dev__base">
      <Slices w={w} h={d} r={r} th={th} flat step={1.6} left={-w / 2} />
      <div className="reel-dev__deck" style={{ left: -w / 2, top: 0, width: w, height: d, borderRadius: r }}>
        <span className="reel-dev__keys" />
        <span className="reel-dev__pad" />
        <span className="reel-dev__notch" />
      </div>
    </div>
  )
}

/* ---------- Сцена ---------- */

/** Ширина растушёвки кромки шторки кабинета, % высоты экрана. */
const CURTAIN_FEATHER = 8


/** Подпись устройства: одна за раз, плавное появление снизу и уход вниз, без маски: ни одна буква не режется. */
function Label({ t, span: [from, to], children }: { t: number; span: number[]; children: ReactNode }) {
  if (t < from || t > to + LABEL_OUT) return null
  const inK = easeOutExpo(seg(t, from, from + LABEL_IN))
  const outK = easeInOut(seg(t, to, to + LABEL_OUT))
  // уход — вниз и в прозрачность: вверх подпись упёрлась бы в заголовок «Работает везде»
  const dy = outK > 0 ? outK * 14 : (1 - inK) * 26
  return (
    <div className="reel-dev__label" style={{ opacity: outK > 0 ? 1 - outK : inK, transform: `translateY(${dy.toFixed(2)}px)` }}>
      <span>{children}</span>
    </div>
  )
}

export function Devices({ t }: { t: number }) {
  const p = pose(t)
  const { dim } = p
  const sw = dim.w - dim.b * 2
  const sh = dim.h - dim.b * 2
  const hingeY = p.yc + (dim.h * p.scale) / 2
  const rigX = p.cx

  const bgK = easeInOut(range(t, DEV.bg))
  const sweep = easeInOut(range(t, DEV.theme))
  const cab = easeInOut(range(t, DEV.cabinet))
  const shadowIn = easeOut(seg(t, 28000, 28800))
  // кромка шторки: непрозрачное выше линии, прозрачное ниже, между ними полоса в CURTAIN_FEATHER % высоты; к концу линия уходит за нижний край
  const curtainEdge = cab * (100 + CURTAIN_FEATHER)
  const curtainMask = `linear-gradient(to bottom, #000 ${(curtainEdge - CURTAIN_FEATHER).toFixed(2)}%, transparent ${curtainEdge.toFixed(2)}%)`
  const curtain: CSSProperties = { maskImage: curtainMask, WebkitMaskImage: curtainMask }

  // содержимое экрана
  const kPanel = 1.2
  // у телефона над окном консультанта полоса статуса под вырезом камеры
  const bar = 36 * (1 - toTabletK(t))
  const panelW = sw / kPanel
  const panelH = (sh - bar) / kPanel
  const ks = sw / LOGICAL_W
  const logicalH = sh / ks

  // морф метрик: окно консультанта в кадре сцены (положение, размер) перетекает в интерфейс телефона на весь экран;
  // окно перерисовывается каждый кадр с промежуточной шириной и высотой, поэтому элементы внутри перетекают, а не подменяются
  const m = easeInOut(range(t, DEV.morph))
  const fade = (8 * p.intro).toFixed(2)
  // подпись и голосовая плашка сцены гаснут сразу, как кадр оказался в экране: обрезанных краем остатков нет
  const hud = 1 - clamp(p.intro / 0.2)
  // оборот: на середине оборота экран отвёрнут от камеры, там содержимое меняется на страницу сайта
  const phase = t < (DEV.spin[0] + DEV.spin[1]) / 2
  const lidSite = !phase
  let screen: ReactNode
  const fk = FRAME_K0 * Math.pow(FRAME_K1 / FRAME_K0, p.intro)
  const fx = lerp(960, WINDOW_X, p.intro)
  // окно в кадре сцены, в пикселях экрана: центр и размер (PANEL 520x560, масштаб 1,8, камера 0,8)
  const winW = 520 * 1.8 * 0.8 * fk
  const winH = 560 * 1.8 * 0.8 * fk
  const winX = sw / 2 + (WINDOW_X - fx) * fk
  const winY = sh / 2
  const narrowEnd = panelW < 360
  // рамка морфа в пикселях экрана: от окна в кадре сцены до всего экрана; внутри два слоя с неизменной раскладкой,
  // каждый только масштабируется и сдвигается целиком, поэтому текст не переносится заново и реплики едут плавно
  const rectW = lerp(winW, sw, m)
  const rectH = lerp(winH, sh - bar, m)
  const rectX = lerp(winX - winW / 2, 0, m)
  const rectY = lerp(winY - winH / 2, bar, m)
  const radius = lerp(16, 0, m)
  // слой окна (раскладка 520x560, как в кадре сцены) уступает слою телефона (узкая раскладка): тот проявляется поверх, без провала яркости
  const phoneK = easeInOut(seg(m, 0.3, 0.75))
  const panel = (
    <div
      className="reel-dev__fit reel-dev__morph"
      style={{
        width: rectW,
        height: rectH,
        transform: `translate(${rectX.toFixed(3)}px, ${rectY.toFixed(3)}px)`,
        borderRadius: radius,
        opacity: easeOut(seg(t, DEV.morph[0], DEV.morph[0] + 120)),
        boxShadow: m < 1 ? `0 ${18 * (1 - m)}px ${40 * (1 - m)}px -14px rgba(29,32,35,${0.4 * (1 - m)})` : undefined,
      }}
    >
      {m < 1 && (
        <div className="reel-dev__fit" style={{ width: 520, height: 560, transform: `scale(${(rectW / 520).toFixed(5)})` }}>
          <Panel t={FRAME_T} width={520} height={560} voice={1} />
        </div>
      )}
      <div className="reel-dev__fit" style={{ width: panelW, height: panelH, opacity: m < 1 ? phoneK : 1, transform: `scale(${(rectW / panelW).toFixed(5)})` }}>
        <Panel t={FRAME_T} width={panelW} height={panelH} voice={1} narrow={narrowEnd} />
      </div>
    </div>
  )
  // остальное кадра растворяется мягко, а не одним кадром
  const frameAlpha = 1 - easeInOut(seg(t, DEV.morph[0] + 40, DEV.morph[1]))
  const frame = frameAlpha > 0 && (
    <div className="reel-dev__fit" style={{ width: 1920, height: 1080, opacity: frameAlpha, transform: `translate(${(sw / 2 - fx * fk).toFixed(3)}px, ${(sh / 2 - 540 * fk).toFixed(3)}px) scale(${fk})`, ['--hud' as string]: hud, WebkitMaskImage: `linear-gradient(to bottom, transparent, #000 ${fade}%, #000 ${(100 - Number(fade)).toFixed(2)}%, transparent)` }}>
      <Stage t={t} />
    </div>
  )
  if (phase) {
    screen = (
      <>
        {frame}
        {t >= DEV.morph[0] && panel}
      </>
    )
  } else if (lidSite) {
    const site = (dark: boolean) => (
      <div className={dark ? 'site tone-dark reel-dev__fit' : 'reel-dev__fit'} style={{ width: LOGICAL_W, height: logicalH, transform: `scale(${ks})`, background: 'var(--c-paper)', color: 'var(--c-ink)' }}>
        <SiteView w={LOGICAL_W} h={logicalH} dark={dark} />
      </div>
    )
    const darkLayer = sweep > 0 && (
      <div className="reel-dev__sweep" style={{ clipPath: `inset(0 0 0 ${((1 - sweep) * 100).toFixed(2)}%)` }}>
        {site(true)}
      </div>
    )
    screen = (
      <>
        <div style={{ display: cab >= 1 ? 'none' : undefined }}>
          {site(false)}
          {darkLayer}
          {sweep > 0 && sweep < 1 && <span className="reel-dev__edge" style={{ left: `${((1 - sweep) * 100).toFixed(2)}%` }} />}
        </div>
        {/* кабинет открывается шторкой сверху вниз с мягкой кромкой: полоса растушёвки узкая, две шапки одновременно не читаются */}
        {cab > 0 && (
          <div className="site tone-dark reel-dev__fit" style={{ width: LOGICAL_W, height: logicalH, transform: `scale(${ks})`, ...curtain, background: 'var(--c-paper)', color: 'var(--c-ink)' }}>
            <CabinetView t={t} w={LOGICAL_W} h={logicalH} />
          </div>
        )}
      </>
    )
  }

  // положение — через transform, а не left/top: слои с дробным left/top привязываются к целому пикселю в своей системе координат,
  // а при увеличении ×5 это даёт дрожание на 2–3 экранных пикселя
  const rig: CSSProperties = { transform: `translate(${rigX.toFixed(3)}px, ${hingeY.toFixed(3)}px)`, perspective: 2600, perspectiveOrigin: `${960 - rigX}px ${540 - hingeY}px` }
  const shadowY = hingeY + (p.base > 0 ? (dim.h * Math.sin((-p.tilt * Math.PI) / 180) + 24) * p.scale : 36)
  const shadowW = (p.base > 0 ? dim.w * 1.05 : dim.w * 1.1) * p.scale

  const veil = `color-mix(in srgb, #1d2023 ${(bgK * 100).toFixed(1)}%, var(--c-paper))`
  return (
    <div className="reel-dev" style={{ background: veil, color: `color-mix(in srgb, #fff ${(bgK * 100).toFixed(1)}%, var(--c-ink))` }}>
      <div className="reel-dev__bg">
        <Backdrop t={t} />
        {bgK > 0 && (
          <div className="reel-dev__bg-dark" style={{ opacity: bgK }}>
            <Backdrop t={t} dark />
          </div>
        )}
        <div className="reel-dev__veil" style={{ background: veil }} />
      </div>
      <div className="reel-dev__shadow" style={{ left: rigX - shadowW / 2, top: shadowY - 22, width: shadowW, opacity: (0.22 + 0.3 * bgK) * shadowIn * (1 - p.push) }} />
      <div className="reel-dev__rig" style={rig}>
        <div className="reel-dev__scale" style={{ transform: `scale3d(${p.scale.toFixed(4)}, ${p.scale.toFixed(4)}, ${p.scale.toFixed(4)})` }}>
          <div className="reel-dev__tilt" style={{ transform: `rotateX(${p.tilt.toFixed(3)}deg) rotateY(${p.yaw.toFixed(3)}deg)` }}>
            <Base k={p.base} w={dim.w} d={dim.h} r={dim.r} />
            <div className="reel-dev__pivot" style={{ transform: `rotateX(${p.theta.toFixed(3)}deg)` }}>
              <div
                className="reel-dev__turn"
                style={{ transform: `translateY(${(-dim.h / 2).toFixed(2)}px) rotateY(${p.rotY.toFixed(3)}deg) translateY(${(dim.h / 2).toFixed(2)}px)` }}
              >
                <Slab dim={dim} screen={screen} phone={t < DEV.toTablet[1] + 100} />
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="reel-dev__rig" style={rig}>
        <div className="reel-dev__world" style={{ transform: `rotateX(${(p.tiltDrift).toFixed(3)}deg) rotateY(${p.yaw.toFixed(3)}deg)` }}>
          <div className="reel-dev__title" style={{ opacity: 1 - easeInOut(seg(t, DEV.push[0] + 150, DEV.push[0] + 550)), color: `color-mix(in srgb, #fff ${(bgK * 100).toFixed(1)}%, #1d2023)`, transform: `translate3d(${(150 - rigX).toFixed(2)}px, ${(72 - hingeY).toFixed(2)}px, 50px) rotateY(7deg)` }}>
            <div className="reel-dev__heading">
              <span style={{ transform: `translateY(${(1 - easeOutExpo(seg(t, 28100, 28700))) * 110}%)` }}>Работает везде</span>
            </div>
            <Label t={t} span={LABELS.phone}>
              Телефон
            </Label>
            <Label t={t} span={LABELS.tablet}>
              Планшет
            </Label>
            <Label t={t} span={LABELS.laptop}>
              Компьютер
            </Label>
            <Label t={t} span={LABELS.theme}>
              Светлая и тёмная тема
            </Label>
          </div>
        </div>
      </div>
    </div>
  )
}
