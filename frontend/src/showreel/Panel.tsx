import { useLayoutEffect, useRef } from 'react'
import type { CSSProperties } from 'react'
import { BarChartBlock } from '../site/blocks/BarChartBlock'
import { BlockFrame } from '../site/blocks/BlockFrame'
import { TableBlock } from '../site/blocks/TableBlock'
import {
  ArrowIcon,
  BackIcon,
  CheckIcon,
  CloseIcon,
  ElementPlaceIcon,
  ExpandIcon,
  MicIcon,
  PagePlaceIcon,
  QuotePlaceIcon,
  RestartIcon,
  SectionPlaceIcon,
  SendIcon,
} from '../site/icons'
import { AT, BARS, CHIPS, LEAD_ROWS, LINKS, PICKS, QUESTION, SLOGAN, STAGES, TABLE, price } from './data'
import { easeInOut, easeOut, seg, spring, typed } from './anim'

/** Идентификаторы элементов ленты: порядок совпадает с порядком в окне. */
export type Item =
  | 'user'
  | 'answer'
  | 'products'
  | 'chart'
  | 'table'
  | 'bot2'
  | 'links'
  | 'bot3'
  | 'chips'
  | 'user2'
  | 'bot4'
  | 'lead'

const ORDER: Item[] = ['user', 'answer', 'products', 'chart', 'table', 'bot2', 'links', 'bot3', 'chips', 'user2', 'bot4', 'lead']
const START: Record<Item, number> = {
  user: AT.user,
  answer: AT.answer,
  products: AT.products,
  chart: AT.chart,
  table: AT.table,
  bot2: AT.bot2,
  links: AT.links,
  bot3: AT.bot3,
  chips: AT.chips,
  user2: AT.user2,
  bot4: AT.bot4,
  lead: AT.lead,
}

/** Показ элемента: пружина по времени, до старта невидим. */
function enter(t: number, at: number, delay = 0): CSSProperties {
  const k = seg(t, at + delay, at + delay + 520)
  const lift = 1 - spring(k)
  return {
    opacity: easeOut(seg(t, at + delay, at + delay + 260)),
    transform: `translateY(${lift * 46}px) scale(${0.96 + 0.04 * spring(k)})`,
    transformOrigin: '0 0',
  }
}

interface Props {
  t: number
  width: number
  height: number
  /** Какие элементы ленты показывать; по умолчанию все. */
  items?: Item[]
  /** Телефон: вместо кнопок окна кнопка «На сайт». */
  narrow?: boolean
  /** Ленту ведёт время; у мозаики всё уже на месте, лента просто в конце. */
  live?: boolean
  /** Показ голосового ввода вместо поля, 0..1. */
  voice?: number
}

function Products({ t }: { t: number }) {
  return (
    <BlockFrame kind="products" label="Что подойдёт" title="Что подойдёт">
      <ul className="pb-products">
        {PICKS.map((product, index) => (
          <li key={product.key} className="pb-product" style={enter(t, AT.products, 180 + index * 140)}>
            <span className="pb-product__photo" aria-hidden="true">
              <img src={product.image} alt="" />
            </span>
            <span className="pb-product__body">
              <span className="pb-product__kind">{product.kind}</span>
              <span className="pb-product__name">{product.name}</span>
              <span className="pb-product__price">{price(product)}</span>
            </span>
          </li>
        ))}
      </ul>
    </BlockFrame>
  )
}

function Links({ t }: { t: number }) {
  const icons = { quote: <QuotePlaceIcon />, section: <SectionPlaceIcon />, page: <PagePlaceIcon /> } as const
  const press = seg(t, 16600, 16900) * (1 - seg(t, 17000, 17300))
  return (
    <BlockFrame kind="links" label="Где посмотреть" title="Где посмотреть">
      <ul className="pb-links">
        {LINKS.map((item, index) => (
          <li key={item.title} style={enter(t, AT.links, 200 + index * 140)}>
            <a
              className="pb-link"
              href="#"
              style={
                index === 0 && press > 0
                  ? { borderColor: 'var(--c-red)', background: 'var(--c-red-soft)', transform: `scale(${1 - press * 0.03})` }
                  : undefined
              }
            >
              <span className="pb-link__icon" aria-hidden="true">
                {icons[item.kind as keyof typeof icons] ?? <ElementPlaceIcon />}
              </span>
              <span className="pb-link__body">
                <span className="pb-link__title">{item.title}</span>
                <span className="pb-link__place">{item.name}</span>
              </span>
              <span className="pb-link__go">
                <ArrowIcon />
              </span>
            </a>
          </li>
        ))}
      </ul>
    </BlockFrame>
  )
}

function Lead({ t }: { t: number }) {
  const done = seg(t, 24600, 24900)
  return (
    <article className="pb pb--lead reel-lead" aria-label="Заявка менеджеру">
      <h3 className="pb__title">Заявка менеджеру</h3>
      <dl className="reel-lead__rows">
        {LEAD_ROWS.map((row, index) => {
          const from = AT.lead + 300 + index * 380
          return (
            <div key={row.label} className="reel-lead__row">
              <dt>{row.label}</dt>
              <dd>
                {typed(row.value, t, from, from + 340)}
                {t >= from && t < from + 340 && <i className="reel-caret" />}
              </dd>
            </div>
          )
        })}
      </dl>
      <p className="reel-lead__state" data-done={done > 0 ? '1' : '0'} style={{ ['--k' as string]: done }}>
        <span className="reel-lead__check" aria-hidden="true">
          <CheckIcon />
        </span>
        <span className="reel-lead__text">{done > 0 ? 'Заявка передана менеджеру' : 'Заполняю заявку'}</span>
      </p>
    </article>
  )
}

function Body({ item, t }: { item: Item; t: number }) {
  switch (item) {
    case 'user':
      return (
        <div className="msg msg--user">
          <p>{QUESTION}</p>
        </div>
      )
    case 'answer': {
      const stage = t < 7550 ? 0 : t < 7950 ? 1 : 2
      if (t < AT.answerText) {
        return (
          <div className="msg msg--bot msg--wait">
            <ol className="stages">
              {STAGES.map((name, index) => (
                <li key={name} className={index < stage ? 'stages__done' : index === stage ? 'stages__now' : ''}>
                  <span className="stages__dot" />
                  {name}
                </li>
              ))}
            </ol>
          </div>
        )
      }
      return (
        <div className="msg msg--bot">
          <p>{typed(SLOGAN, t, AT.answerText, AT.answerText + 1100)}</p>
        </div>
      )
    }
    case 'products':
      return (
        <div className="pbs">
          <Products t={t} />
        </div>
      )
    case 'chart': {
      const grow = easeOut(seg(t, AT.chart + 250, AT.chart + 1300))
      return (
        <div className="pbs reel-grow" style={{ ['--k' as string]: grow }}>
          <BlockFrame kind="bar_chart" label="Сколько стоит" title="Сколько стоит, ₽">
            <BarChartBlock kind="bar_chart" title="Сколько стоит, ₽" items={BARS} unit="₽" note={null} />
          </BlockFrame>
        </div>
      )
    }
    case 'table':
      return (
        <div className="pbs">
          <BlockFrame kind="table" label={TABLE.title} title={TABLE.title}>
            <TableBlock kind="table" {...TABLE} />
          </BlockFrame>
        </div>
      )
    case 'bot2':
      return (
        <div className="msg msg--bot">
          <p>{typed('Всё это уже написано на сайте. Покажу, где именно.', t, AT.bot2, AT.bot2 + 700)}</p>
        </div>
      )
    case 'links':
      return (
        <div className="pbs">
          <Links t={t} />
        </div>
      )
    case 'bot3':
      return (
        <div className="msg msg--bot">
          <p>{typed('Оставим заявку менеджеру? Для начала выберите объект.', t, AT.bot3, AT.bot3 + 800)}</p>
        </div>
      )
    case 'chips': {
      const pick = t >= 22300 ? 0 : -1
      return (
        <ul className="asst__chips">
          {CHIPS.map((name, index) => {
            const hot = pick === index
            return (
              <li key={name} style={enter(t, AT.chips, index * 110)}>
                <span
                  className="chip"
                  style={
                    hot
                      ? { background: 'var(--c-ink)', color: 'var(--c-paper)', borderColor: 'var(--c-ink)' }
                      : pick >= 0
                        ? { opacity: 0.45 }
                        : undefined
                  }
                >
                  {name}
                </span>
              </li>
            )
          })}
        </ul>
      )
    }
    case 'user2':
      return (
        <div className="msg msg--user">
          <p>Завод</p>
        </div>
      )
    case 'bot4':
      return (
        <div className="msg msg--bot">
          <p>{typed('Готово. Менеджер получит резюме нашего разговора.', t, AT.bot4, AT.bot4 + 700)}</p>
        </div>
      )
    case 'lead':
      return (
        <div className="pbs">
          <Lead t={t} />
        </div>
      )
  }
}

/** Окно консультанта: разметка и классы настоящего виджета, содержимое ленты — функция времени. */
export function Panel({ t, width, height, items, narrow, live = true, voice = 0 }: Props) {
  const feed = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const shown = ORDER.filter((id) => !items || items.includes(id))
  const clock = live ? t : 1e9

  // лента едет вверх за последним появившимся блоком; смещение считается по реальной раскладке
  useLayoutEffect(() => {
    const box = feed.current
    const list = inner.current
    if (!box || !list) return
    let scroll = 0
    shown.forEach((id) => {
      const node = list.querySelector<HTMLElement>(`[data-item="${id}"]`)
      if (!node) return
      const target = Math.max(0, Math.min(node.offsetTop + node.offsetHeight + 18 - box.clientHeight, node.offsetTop - 6))
      const at = live ? START[id] : -1e9
      scroll += (target - scroll) * easeInOut(seg(clock, at, at + 700))
    })
    list.style.transform = `translateY(${-scroll}px)`
  })

  const wrapStyle = (id: Item): CSSProperties | undefined =>
    live && id !== 'products' && id !== 'links' && id !== 'chips' ? enter(clock, START[id]) : undefined

  return (
    <section className="asst__panel reel-panel" style={{ width, height }} role="presentation">
      <header className="asst__head">
        {narrow && (
          <span className="asst__back">
            <BackIcon />
            На сайт
          </span>
        )}
        <div className="asst__heading">
          <h2 className="asst__title">Консультант Energytool</h2>
          <p className="asst__status">Готов помочь</p>
        </div>
        <span className="icon-btn">
          <RestartIcon />
        </span>
        {!narrow && (
          <>
            <span className="icon-btn">
              <ExpandIcon />
            </span>
            <span className="icon-btn">
              <CloseIcon />
            </span>
          </>
        )}
      </header>
      <div className="asst__debugbar asst__modes">
        <label className="switch pactions">
          <input type="checkbox" role="switch" checked readOnly />
          <span className="switch__track" aria-hidden="true" />
          <span>Действия на странице</span>
        </label>
      </div>
      <div className="asst__body">
        <div ref={feed} className="asst__feed">
          <div ref={inner} className="reel-feed">
            {shown.map((id) => (
              <div key={id} data-item={id} style={live && clock < START[id] ? { opacity: 0 } : undefined}>
                <div style={wrapStyle(id)}>
                  <Body item={id} t={clock} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      {voice > 0.01 ? (
        // прогресс выхода 0–1: строка раскрывается слева направо (0,1–0,45), столбики просыпаются (0,3–0,6), слова фразы идут по очереди (0,5–1)
        <div
          className="listen"
          style={{ opacity: easeOut(seg(voice, 0.05, 0.3)), clipPath: `inset(0 ${((1 - easeOut(seg(voice, 0.1, 0.45))) * 70).toFixed(2)}% 0 0)` }}
        >
          <div className="listen__row">
            <span className="level" aria-hidden="true">
              {Array.from({ length: 14 }, (_, index) => {
                const own = easeOut(seg(voice, 0.3 + index * 0.012, 0.5 + index * 0.012))
                const amp = 0.25 + 0.75 * Math.abs(Math.sin(t / 130 + index * 0.9) * Math.cos(t / 310 + index))
                return <i key={index} style={{ transform: `scaleY(${(0.08 + (amp - 0.08) * own).toFixed(4)})` }} />
              })}
            </span>
            <p className="listen__text">
              Слушаю:{' '}
              {['«Нужен', 'счётчик', 'на', 'склад»'].map((word, index) => {
                const k = easeOut(seg(voice, 0.5 + index * 0.12, 0.64 + index * 0.12))
                return (
                  <span key={word} style={{ display: 'inline-block', opacity: k, transform: `translateY(${((1 - k) * 8).toFixed(2)}px)`, marginRight: index < 3 ? '0.28em' : 0 }}>
                    {word}
                  </span>
                )
              })}
            </p>
          </div>
        </div>
      ) : (
        <div className="composer">
          <div className="reel-field">Напишите вопрос</div>
          <span className="icon-btn composer__mic">
            <MicIcon />
          </span>
          <span className="composer__send">
            <SendIcon />
          </span>
        </div>
      )}
    </section>
  )
}
