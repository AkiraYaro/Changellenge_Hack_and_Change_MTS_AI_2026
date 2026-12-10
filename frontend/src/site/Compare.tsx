import { useEffect, useMemo } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { Link, navigate } from '../router'
import { askAssistant } from './assistantBus'
import { BarChartBlock } from './blocks/BarChartBlock'
import { PRICING_LABEL, CATEGORY_LABEL, formatPrice } from './catalog.ts'
import type { Product } from './catalog.ts'
import {
  COMPARE_MAX,
  COMPARE_MIN,
  COMPARE_PATH,
  armShopRestore,
  clearCompare,
  comparedProducts,
  goToShop,
  flyToTray,
  removeCompare,
  rememberShopScroll,
  shopUrl,
  toggleCompare,
  useCompare,
  useCompareNotice,
} from './compareStore.ts'
import { useDocumentTitle } from './ContentPage'
import { ArrowIcon, BackIcon, ChatIcon, CheckIcon, CloseIcon, CompareIcon, ExternalIcon, PlusIcon } from './icons'

/** Кнопка «Сравнить» на карточке товара и на его странице. */
export function CompareToggle({ product, source, className = '' }: { product: Product; source?: () => Element | null; className?: string }) {
  const selected = useCompare()
  const on = selected.includes(product.key)
  const click = () => {
    const added = toggleCompare(product.key)
    if (added && !on && product.image) flyToTray(source?.() ?? null, product.image)
  }
  return (
    <button type="button" className={`cmp-toggle ${on ? 'cmp-toggle--on' : ''} ${className}`} aria-pressed={on} onClick={click}>
      <span className="cmp-toggle__box" aria-hidden="true">
        {on ? <CheckIcon /> : <PlusIcon />}
      </span>
      {on ? 'В сравнении' : 'Сравнить'}
      <span className="visually-hidden">: {product.name}</span>
    </button>
  )
}

/**
 * Лоток выбранных товаров у нижнего края. Слоты нанизаны на красную линию: каждый выбранный товар — узел линии,
 * который ведёт к экрану сравнения.
 */
export function CompareTray() {
  const keys = useCompare()
  const notice = useCompareNotice()
  const products = comparedProducts(keys)
  const shown = products.length > 0
  useEffect(() => {
    if (!shown) return
    document.documentElement.dataset.tray = 'on'
    return () => {
      delete document.documentElement.dataset.tray
    }
  }, [shown])
  if (!shown) return null
  const ready = products.length >= COMPARE_MIN
  return (
    <section className="tray" data-tour="compare-tray" aria-label="Выбранные для сравнения товары">
      <div className="tray__inner">
        <ul className="tray__slots">
          {Array.from({ length: COMPARE_MAX }, (_, index) => {
            const product = products[index]
            return product ? (
              <li key={product.key} className="tray__slot tray__slot--full" data-tray-slot>
                {product.image ? <img src={product.image} alt="" /> : <span aria-hidden="true">{index + 1}</span>}
                <button type="button" className="tray__x" aria-label={`Убрать из сравнения: ${product.name}`} onClick={() => removeCompare(product.key)}>
                  <CloseIcon />
                </button>
              </li>
            ) : (
              <li key={`empty-${index}`} className="tray__slot" aria-hidden="true" />
            )
          })}
        </ul>
        <p className="tray__text" role="status" aria-live="polite">
          {notice ? notice : ready ? `Выбрано ${products.length} из ${COMPARE_MAX}` : 'Добавьте ещё один товар, чтобы сравнить'}
        </p>
        <div className="tray__actions">
          <button type="button" className="link-btn tray__clear" onClick={clearCompare}>
            Очистить
          </button>
          <button
            type="button"
            className="btn-solid btn-solid--small"
            disabled={!ready}
            onClick={() => {
              if (window.location.pathname.replace(/\/+$/, '') === '/site/shop') rememberShopScroll(shopUrl())
              navigate(COMPARE_PATH)
            }}
          >
            <CompareIcon />
            Сравнить
          </button>
        </div>
      </div>
    </section>
  )
}

const none = <span className="cmp__none">Не указано</span>

function Photo({ product }: { product: Product }) {
  return product.image ? (
    <img src={product.image} alt="" loading="lazy" />
  ) : (
    <span className="cmp__nophoto" aria-hidden="true">
      {product.kind}
    </span>
  )
}

/** Экран сравнения: таблица в духе блока консультанта; метки слева закреплены, колонки товаров листаются. */
export function CompareView() {
  const keys = useCompare()
  const products = useMemo(() => comparedProducts(keys), [keys])
  useDocumentTitle('Сравнение товаров — магазин МТС Energytool')
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  const back = goToShop
  const reset = () => {
    clearCompare()
    goToShop()
  }

  const priced = products.filter((product) => product.price !== undefined)
  const unpriced = products.filter((product) => product.price === undefined)
  const mixed = new Set(priced.map((product) => product.pricing)).size > 1
  const names = products.map((product) => `«${product.name}»`).join(', ')
  const ask = () => askAssistant(`Сравните товары ${names}: чем они отличаются и что выбрать для моего объекта?`)

  const crumbs = (
    <nav className="crumbs" data-tour="crumbs" aria-label="Где вы находитесь">
      <ol>
        <li>
          <Link href="/site">Главная</Link>
        </li>
        <li>
          <Link href={shopUrl()} onClick={armShopRestore}>
            Магазин
          </Link>
        </li>
        <li aria-current="page">Сравнение</li>
      </ol>
    </nav>
  )

  if (products.length < COMPARE_MIN) {
    return (
      <section className="cmp cmp--empty" data-tour="compare-view">
        <div className="wrap">
          {crumbs}
          <div className="empty">
            <h1 className="empty__title">Для сравнения нужно минимум два товара</h1>
            <p className="empty__text">
              {products.length === 1
                ? `Сейчас выбран один товар: «${products[0].name}». Добавьте ещё один в каталоге`
                : 'Отметьте «Сравнить» на карточках в каталоге: до четырёх товаров, цены и документы подтянутся из каталога'}
            </p>
            <div className="empty__actions">
              <button type="button" className="btn-solid" onClick={back}>
                <BackIcon />
                Вернуться в каталог
              </button>
              <button type="button" className="btn-line" onClick={() => askAssistant('Помогите выбрать оборудование для сравнения')}>
                <ChatIcon />
                Спросить консультанта
              </button>
            </div>
          </div>
        </div>
      </section>
    )
  }

  const rows: { label: string; cell: (product: Product) => ReactNode; strong?: boolean }[] = [
    { label: 'Вид', cell: (p) => p.kind || CATEGORY_LABEL[p.category] },
    { label: 'Связь', cell: (p) => p.connection ?? none },
    { label: 'Цена', cell: (p) => <span className={p.price === undefined ? 'cmp__ask' : 'cmp__price'}>{formatPrice(p)}</span>, strong: true },
    { label: 'Оплата', cell: (p) => PRICING_LABEL[p.pricing] },
    { label: 'Акция', cell: (p) => (p.offer ? <span className="cmp__offer">{p.offer}</span> : none) },
    { label: 'Описание', cell: (p) => (p.description ? <span className="cmp__desc">{p.description}</span> : none) },
    {
      label: 'Документы',
      cell: (p) =>
        p.docs.length ? (
          <ul className="cmp__docs">
            {p.docs.map((doc) => (
              <li key={doc.url}>
                <a className="link-ext" href={doc.url} target="_blank" rel="noreferrer">
                  {doc.title}
                  <ExternalIcon />
                  <span className="visually-hidden">(откроется в новой вкладке)</span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          none
        ),
    },
  ]

  const note = [
    mixed ? 'Ежемесячная плата и разовая цена измеряются по-разному: смотрите вид оплаты в таблице' : '',
    unpriced.length ? `Цена по запросу: ${unpriced.map((product) => product.name).join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('. ')

  return (
    <section className="cmp" data-tour="compare-view">
      <div className="wrap">
        {crumbs}
        <header className="cmp__head">
          <h1 className="cmp__title">Сравнение товаров</h1>
          <p className="cmp__lead">
            Выбрано {products.length} из {COMPARE_MAX}. Цены, акции и документы взяты из каталога магазина
          </p>
          <div className="cmp__actions">
            <button type="button" className="btn-solid" onClick={ask}>
              <ChatIcon />
              Что выбрать?
            </button>
            <button type="button" className="btn-line" onClick={back}>
              <BackIcon />
              Вернуться в каталог
            </button>
            <button type="button" className="link-btn" onClick={reset}>
              Сбросить сравнение
            </button>
          </div>
        </header>

        <div className="cmp__scroll" role="region" aria-label="Таблица сравнения, прокручивается по горизонтали" tabIndex={0}>
          <table className="cmp__table" style={{ '--cols': products.length } as CSSProperties}>
            <thead>
              <tr>
                <td>
                  <span className="visually-hidden">Параметр</span>
                </td>
                {products.map((product) => (
                  <th key={product.key} scope="col" className="cmp__col">
                    <span className="cmp__photo">
                      <Photo product={product} />
                    </span>
                    <Link href={`/site/shop/${product.key}`} className="cmp__name">
                      {product.name}
                    </Link>
                    <button type="button" className="link-btn cmp__remove" onClick={() => removeCompare(product.key)}>
                      <CloseIcon />
                      Убрать
                      <span className="visually-hidden"> из сравнения: {product.name}</span>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.label} className={row.strong ? 'cmp__row--strong' : undefined}>
                  <th scope="row">{row.label}</th>
                  {products.map((product) => (
                    <td key={product.key}>{row.cell(product)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {priced.length >= 1 && (
          <section className="cmp__chart" aria-labelledby="cmp-chart">
            <h2 id="cmp-chart" className="cmp__h2">
              Цены
            </h2>
            <div className="pb cmp__bars">
              <BarChartBlock
                kind="bar_chart"
                title="Цены"
                unit="₽"
                items={priced.map((product) => ({ label: product.name, value: product.price as number }))}
                note={note || null}
              />
            </div>
          </section>
        )}

        <p className="cmp__more">
          <button type="button" className="link-btn" onClick={back}>
            <ArrowIcon />
            Добавить другие товары
          </button>
        </p>
      </div>
    </section>
  )
}
