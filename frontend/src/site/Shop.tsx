import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { plural } from '../format'
import { Link } from '../router'
import { askAssistant } from './assistantBus'
import { CATALOG, PRICING_LABEL, formatPrice } from './catalog.ts'
import type { CategoryId, PricingId } from './catalog.ts'
import { CompareToggle } from './Compare'
import { useDocumentTitle } from './ContentPage'
import { rememberShopScroll, rememberShopUrl, savedShopScroll } from './compareStore.ts'
import { CheckIcon, ChatIcon, ChevronIcon, CloseIcon, FilterIcon, SearchIcon } from './icons'
import {
  FIELD_LABEL,
  activeFilterCount,
  availableSorts,
  fromSearchParams,
  highlight,
  search,
  toSearchParams,
} from './search.ts'
import type { FacetOption, Hit, ShopQuery } from './search.ts'
import { clearShopFilter, useShopFilter } from './pageBlocks'
import { SortMenu } from './SortMenu'

const EXAMPLES = ['меркурий 234', 'модем', 'водоканал', 'лицензия']
const SORTS = availableSorts(CATALOG)
const wordsOfProducts = (n: number) => `${n} ${plural(n, ['товар', 'товара', 'товаров'])}`

function Marked({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlight(text, query).map((segment, index) =>
        segment.match ? <mark key={index}>{segment.text}</mark> : <span key={index}>{segment.text}</span>,
      )}
    </>
  )
}

function FilterGroup<T extends string>({
  title,
  options,
  selected,
  onToggle,
  bare,
}: {
  title: string
  options: FacetOption<T>[]
  selected: T[]
  onToggle: (value: T) => void
  /** Заголовок виден только программам чтения: в выпадающей панели его заменяет подпись кнопки. */
  bare?: boolean
}) {
  if (options.length === 0) return null
  return (
    <fieldset className={`fgroup ${bare ? 'fgroup--bare' : ''}`}>
      <legend>{title}</legend>
      {options.map((option) => {
        const checked = selected.includes(option.value)
        const disabled = option.count === 0 && !checked
        return (
          <label key={option.value} className={`check ${disabled ? 'check--off' : ''}`}>
            <input type="checkbox" checked={checked} disabled={disabled} onChange={() => onToggle(option.value)} />
            <span className="check__box" aria-hidden="true">
              <CheckIcon />
            </span>
            <span className="check__label">{option.label}</span>
            <span className="check__count">{option.count}</span>
          </label>
        )
      })}
    </fieldset>
  )
}

/** Кнопка фильтра в строке над сеткой: по нажатию раскрывает панель с отметками и счётчиками. */
function FacetMenu<T extends string>({
  title,
  options,
  selected,
  onToggle,
}: {
  title: string
  options: FacetOption<T>[]
  selected: T[]
  onToggle: (value: T) => void
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panelId = useId()

  // Escape возвращает фокус на кнопку; нажатие и фокус вне панели закрывают её
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setOpen(false)
      button.current?.focus()
    }
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])

  if (options.length === 0) return null
  return (
    <div className="facet" ref={root}>
      <button
        ref={button}
        type="button"
        className={`fbtn ${selected.length > 0 ? 'fbtn--on' : ''}`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        {title}
        {selected.length > 0 && (
          <>
            <span className="fbtn__badge" aria-hidden="true">
              {selected.length}
            </span>
            <span className="visually-hidden"> выбрано: {selected.length}</span>
          </>
        )}
        <ChevronIcon />
      </button>
      <div id={panelId} className="facet__panel" hidden={!open}>
        <FilterGroup title={title} options={options} selected={selected} onToggle={onToggle} bare />
      </div>
    </div>
  )
}

function ProductCard({ hit, queryText }: { hit: Hit; queryText: string }) {
  const { product } = hit
  const foundElsewhere = hit.field !== null && hit.field !== 'name'
  const photo = useRef<HTMLSpanElement>(null)
  return (
    <article className="product">
      <span className="product__photo" aria-hidden="true" ref={photo}>
        {product.image ? <img src={product.image} alt="" loading="lazy" /> : <span>{product.kind}</span>}
      </span>
      <div className="product__top">
        <p className="product__kind">{product.kind}</p>
        {product.offer && <p className="product__offer">Акция</p>}
      </div>
      <h3 className="product__name">
        <Link href={`/site/shop/${product.key}`}>
          <Marked text={product.name} query={queryText} />
        </Link>
      </h3>
      {product.connection && <p className="product__maker">Связь: {product.connection}</p>}
      {product.description && (
        <p className="product__desc">
          <Marked text={product.description} query={queryText} />
        </p>
      )}
      {product.offer && <p className="product__offer-text">{product.offer}</p>}
      {foundElsewhere && hit.field && <p className="product__hint">Найдено {FIELD_LABEL[hit.field]}</p>}
      <p className={`product__price ${product.price === undefined ? 'product__price--ask' : ''}`}>{formatPrice(product)}</p>
      <div className="product__foot">
        <CompareToggle product={product} source={() => photo.current?.querySelector('img') ?? photo.current} />
        <button
          type="button"
          className="link-btn product__ask"
          onClick={() => askAssistant(`Интересует «${product.name}». Подойдёт ли для моего объекта?`)}
        >
          <ChatIcon />
          Спросить
          <span className="visually-hidden"> консультанта про {product.name}</span>
        </button>
      </div>
    </article>
  )
}

function toggleIn<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value]
}

export function Shop() {
  useDocumentTitle('Магазин оборудования — МТС Energytool')
  const [query, setQuery] = useState<ShopQuery>(() => fromSearchParams(window.location.search))
  const [sheetOpen, setSheetOpen] = useState(false)
  const [wide, setWide] = useState(false)
  const filterButton = useRef<HTMLButtonElement>(null)
  const sheetClose = useRef<HTMLButtonElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const wasOpen = useRef(false)

  const filter = useShopFilter()
  const countRef = useRef<HTMLParagraphElement>(null)

  const result = useMemo(() => search(CATALOG, query), [query])
  // выбор консультанта накладывается на результаты поиска и фильтров: берётся пересечение
  const hits = useMemo(() => {
    if (!filter) return result.hits
    const keys = new Set(filter.keys)
    return result.hits.filter((hit) => keys.has(hit.product.key) === (filter.mode === 'only'))
  }, [result, filter])
  const filters = activeFilterCount(query)
  const count = hits.length
  const hiddenWord = filter ? `${filter.keys.length} ${plural(filter.keys.length, ['позицию', 'позиции', 'позиций'])}` : ''
  const showAll = () => {
    clearShopFilter()
    window.requestAnimationFrame(() => countRef.current?.focus())
  }

  // адрес отражает запрос, но не засоряет историю при каждой букве; вид каталога запоминается для возврата
  useEffect(() => {
    const next = `${window.location.pathname}${toSearchParams(query)}`
    if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, '', next)
    rememberShopUrl(next)
  }, [query])

  // возврат в каталог (кнопка «Назад», крошки, выход из сравнения): прежнее положение прокрутки
  useLayoutEffect(() => {
    const y = savedShopScroll(`${window.location.pathname}${window.location.search}`)
    if (y !== null) window.scrollTo(0, y)
  }, [])

  // прокрутка запоминается при каждом клике: переход со страницы сбрасывает её раньше, чем каталог закроется
  useEffect(() => {
    const save = () => rememberShopScroll(`${window.location.pathname}${window.location.search}`)
    document.addEventListener('click', save, true)
    window.addEventListener('pagehide', save)
    return () => {
      document.removeEventListener('click', save, true)
      window.removeEventListener('pagehide', save)
    }
  }, [])

  useEffect(() => {
    const onPop = () => setQuery(fromSearchParams(window.location.search))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // раскладка следует за шириной страницы (а не окна): на широкой фильтры стоят строкой над сеткой, на узкой уходят в шторку
  useLayoutEffect(() => {
    const page = document.querySelector<HTMLElement>('.site__page')
    if (!page) return
    const read = () => setWide(page.dataset.w === 'l' || page.dataset.w === 'xl')
    read()
    const observer = new MutationObserver(read)
    observer.observe(page, { attributes: true, attributeFilter: ['data-w'] })
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (wide) setSheetOpen(false)
  }, [wide])

  // нижняя шторка фильтров на узком экране
  useEffect(() => {
    if (sheetOpen) {
      wasOpen.current = true
      sheetClose.current?.focus()
      const previous = document.body.style.overflow
      document.body.style.overflow = 'hidden'
      const onKey = (event: KeyboardEvent) => {
        if (event.key === 'Escape') setSheetOpen(false)
      }
      window.addEventListener('keydown', onKey)
      return () => {
        document.body.style.overflow = previous
        window.removeEventListener('keydown', onKey)
      }
    }
    if (wasOpen.current) {
      wasOpen.current = false
      filterButton.current?.focus()
    }
  }, [sheetOpen])

  const patch = (change: Partial<ShopQuery>) => setQuery((current) => ({ ...current, ...change }))
  const resetFilters = () =>
    setQuery((current) => ({
      ...current,
      categories: [],
      kinds: [],
      connections: [],
      pricing: [],
      offersOnly: false,
    }))

  const chips: { key: string; label: string; remove: () => void }[] = []
  const { facets } = result
  query.categories.forEach((value) =>
    chips.push({
      key: `c-${value}`,
      label: facets.categories.find((option) => option.value === value)?.label ?? value,
      remove: () => patch({ categories: query.categories.filter((item) => item !== value) }),
    }),
  )
  query.kinds.forEach((value) =>
    chips.push({ key: `k-${value}`, label: value, remove: () => patch({ kinds: query.kinds.filter((item) => item !== value) }) }),
  )
  query.connections.forEach((value) =>
    chips.push({
      key: `m-${value}`,
      label: value,
      remove: () => patch({ connections: query.connections.filter((item) => item !== value) }),
    }),
  )
  query.pricing.forEach((value) =>
    chips.push({
      key: `p-${value}`,
      label: PRICING_LABEL[value],
      remove: () => patch({ pricing: query.pricing.filter((item) => item !== value) }),
    }),
  )
  if (query.offersOnly) chips.push({ key: 'offers', label: 'Только с акцией', remove: () => patch({ offersOnly: false }) })

  const hasText = query.text.trim().length > 0

  const filtersBody: ReactNode = (
    <>
      <label className={`switch ${facets.offers === 0 && !query.offersOnly ? 'switch--off' : ''}`}>
        <input
          type="checkbox"
          role="switch"
          checked={query.offersOnly}
          disabled={facets.offers === 0 && !query.offersOnly}
          onChange={(event) => patch({ offersOnly: event.target.checked })}
        />
        <span className="switch__track" aria-hidden="true" />
        <span className="switch__label">Только с акцией</span>
        <span className="check__count">{facets.offers}</span>
      </label>
      <FilterGroup<CategoryId>
        title="Категория"
        options={facets.categories}
        selected={query.categories}
        onToggle={(value) => patch({ categories: toggleIn(query.categories, value) })}
      />
      <FilterGroup
        title="Тип товара"
        options={facets.kinds}
        selected={query.kinds}
        onToggle={(value) => patch({ kinds: toggleIn(query.kinds, value) })}
      />
      <FilterGroup
        title="Вид связи"
        options={facets.connections}
        selected={query.connections}
        onToggle={(value) => patch({ connections: toggleIn(query.connections, value) })}
      />
      <FilterGroup<PricingId>
        title="Оплата"
        options={facets.pricing}
        selected={query.pricing}
        onToggle={(value) => patch({ pricing: toggleIn(query.pricing, value) })}
      />
    </>
  )

  const filterBar: ReactNode = (
    <div className="fbar" data-tour="filters" role="group" aria-label="Фильтры">
      <FacetMenu<CategoryId>
        title="Категория"
        options={facets.categories}
        selected={query.categories}
        onToggle={(value) => patch({ categories: toggleIn(query.categories, value) })}
      />
      <FacetMenu
        title="Тип товара"
        options={facets.kinds}
        selected={query.kinds}
        onToggle={(value) => patch({ kinds: toggleIn(query.kinds, value) })}
      />
      <FacetMenu
        title="Вид связи"
        options={facets.connections}
        selected={query.connections}
        onToggle={(value) => patch({ connections: toggleIn(query.connections, value) })}
      />
      <FacetMenu<PricingId>
        title="Оплата"
        options={facets.pricing}
        selected={query.pricing}
        onToggle={(value) => patch({ pricing: toggleIn(query.pricing, value) })}
      />
      <button
        type="button"
        className={`fbtn ${query.offersOnly ? 'fbtn--on' : ''}`}
        aria-pressed={query.offersOnly}
        disabled={facets.offers === 0 && !query.offersOnly}
        onClick={() => patch({ offersOnly: !query.offersOnly })}
      >
        Только с акцией
        <span className="fbtn__count">{facets.offers}</span>
      </button>
      {filters > 0 && (
        <button type="button" className="link-btn fbar__reset" onClick={resetFilters}>
          Сбросить
        </button>
      )}
    </div>
  )

  return (
    <>
      <section className="shophead">
        <div className="wrap">
          <h1 className="shophead__title">Магазин оборудования</h1>
          <p className="shophead__lead">Счётчики, модемы, датчики и лицензии для облачной платформы учёта, с ценами и документацией</p>
          <form className="searchbar" data-tour="search" role="search" onSubmit={(event) => event.preventDefault()}>
            <label htmlFor="shop-search" className="visually-hidden">
              Поиск по магазину
            </label>
            <SearchIcon />
            <input
              id="shop-search"
              ref={searchInput}
              type="search"
              autoComplete="off"
              spellCheck={false}
              placeholder="Меркурий 234, модем, водоканал…"
              value={query.text}
              onChange={(event) => patch({ text: event.target.value })}
            />
            {query.text && (
              <button
                type="button"
                className="searchbar__clear"
                aria-label="Очистить поиск"
                onClick={() => {
                  patch({ text: '' })
                  searchInput.current?.focus()
                }}
              >
                <CloseIcon />
              </button>
            )}
          </form>
          <div className="examples">
            <span className="examples__label">Например:</span>
            {EXAMPLES.map((example) => (
              <button key={example} type="button" className="chip" onClick={() => patch({ text: example })}>
                {example}
              </button>
            ))}
          </div>
        </div>
      </section>

      <div className="wrap shop">
        {!wide && (
          <>
            {sheetOpen && <div className="shop__backdrop" onClick={() => setSheetOpen(false)} aria-hidden="true" />}
            <aside data-tour="filters" className={`filters ${sheetOpen ? 'filters--open' : ''}`} aria-label="Фильтры">
              <div className="filters__head">
                <h2>Фильтры</h2>
                <button
                  ref={sheetClose}
                  type="button"
                  className="icon-btn filters__close"
                  aria-label="Закрыть фильтры"
                  onClick={() => setSheetOpen(false)}
                >
                  <CloseIcon />
                </button>
              </div>
              <div className="filters__body">{filtersBody}</div>
              <div className="filters__foot">
                {filters > 0 && (
                  <button type="button" className="btn-line" onClick={resetFilters}>
                    Сбросить
                  </button>
                )}
                <button type="button" className="btn-solid" onClick={() => setSheetOpen(false)}>
                  Показать {wordsOfProducts(count)}
                </button>
              </div>
            </aside>
          </>
        )}

        <div className="shop__main">
          {wide && filterBar}
          <div className="toolbar" data-tour="toolbar">
            {!wide && (
              <button
                ref={filterButton}
                type="button"
                className="btn-line toolbar__filters"
                aria-haspopup="dialog"
                onClick={() => setSheetOpen(true)}
              >
                <FilterIcon />
                Фильтры
                {filters > 0 && <span className="toolbar__badge">{filters}</span>}
                {filters > 0 && <span className="visually-hidden"> выбрано</span>}
              </button>
            )}
            <p ref={countRef} tabIndex={-1} className="toolbar__count" role="status" aria-live="polite">
              Найдено {wordsOfProducts(count)}
              {count !== result.total && <span className="toolbar__of"> из {result.total}</span>}
            </p>
            <SortMenu value={query.sort} options={SORTS} onChange={(sort) => patch({ sort })} />
          </div>

          {filter && (
            <div className="curated">
              <ChatIcon />
              <p className="curated__text">
                {filter.mode === 'only' ? (
                  <>
                    Показаны позиции от консультанта: <strong>{filter.title}</strong>
                  </>
                ) : (
                  <>Консультант скрыл {hiddenWord}</>
                )}
              </p>
              <button type="button" className="btn-line btn-line--small" onClick={showAll}>
                Показать все
              </button>
            </div>
          )}

          {chips.length > 0 && (
            <div className="active">
              <ul className="active__list" aria-label="Выбранные фильтры">
                {chips.map((chip) => (
                  <li key={chip.key}>
                    <button type="button" className="chip chip--active" onClick={chip.remove}>
                      {chip.label}
                      <CloseIcon />
                      <span className="visually-hidden"> — убрать фильтр</span>
                    </button>
                  </li>
                ))}
              </ul>
              <button type="button" className="link-btn" onClick={resetFilters}>
                Сбросить всё
              </button>
            </div>
          )}

          {count > 0 ? (
            <ul className="products" data-tour="products">
              {hits.map((hit) => (
                <li key={hit.product.id} data-product-key={hit.product.key}>
                  <ProductCard hit={hit} queryText={query.text} />
                </li>
              ))}
            </ul>
          ) : (
            <div className="empty">
              <h2 className="empty__title">
                {filter && result.hits.length > 0
                  ? filter.mode === 'only'
                    ? 'Среди позиций консультанта нет подходящих под ваш поиск и фильтры'
                    : 'Консультант скрыл все найденные позиции'
                  : hasText
                    ? `По запросу «${query.text.trim()}» ничего не нашлось`
                    : 'С такими фильтрами товаров нет'}
              </h2>
              <p className="empty__text">
                Попробуйте убрать часть фильтров или сформулировать иначе. Консультант подскажет, что подойдёт для вашего
                объекта
              </p>
              <div className="empty__actions">
                {filter && (
                  <button type="button" className="btn-line" onClick={showAll}>
                    Показать все
                  </button>
                )}
                {filters > 0 && (
                  <button type="button" className="btn-line" onClick={resetFilters}>
                    Сбросить фильтры
                  </button>
                )}
                {hasText && filters === 0 && (
                  <button type="button" className="btn-line" onClick={() => patch({ text: '' })}>
                    Очистить поиск
                  </button>
                )}
                <button
                  type="button"
                  className="btn-solid"
                  onClick={() => askAssistant(`Ищу в магазине: ${query.text.trim() || 'оборудование'}. Что посоветуете?`)}
                >
                  <ChatIcon />
                  Спросить консультанта
                </button>
              </div>
            </div>
          )}

        </div>
      </div>
    </>
  )
}
