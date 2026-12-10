import { useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Link } from '../router'
import { askAssistant } from './assistantBus'
import { CATEGORY_LABEL, CATALOG, PRICING_LABEL, formatPrice } from './catalog.ts'
import type { Product } from './catalog.ts'
import { CompareToggle } from './Compare'
import { armShopRestore, shopUrl } from './compareStore.ts'
import { useDocumentTitle } from './ContentPage'
import { ArrowIcon, ChatIcon, ExternalIcon } from './icons'

/** Другие товары той же категории, чтобы было куда пойти дальше. */
function neighbours(product: Product): Product[] {
  return CATALOG.filter((item) => item.kind === product.kind && item.key !== product.key).slice(0, 3)
}

function Photo({ product, frame }: { product: Product; frame: RefObject<HTMLDivElement | null> }) {
  const [broken, setBroken] = useState(false)
  if (broken || !product.image) {
    return (
      <div className="pdp__photo pdp__photo--empty" role="img" aria-label="Фото товара не загружено" ref={frame}>
        <span>{product.kind}</span>
      </div>
    )
  }
  return (
    <div className="pdp__photo" ref={frame}>
      <img src={product.image} alt={product.name} onError={() => setBroken(true)} />
    </div>
  )
}

export function ProductPage({ product }: { product: Product }) {
  useDocumentTitle(`${product.name} — магазин МТС Energytool`)
  const question = `Расскажите про «${product.name}»: подойдёт ли для моего объекта и как заказать?`
  const more = neighbours(product)
  const frame = useRef<HTMLDivElement>(null)
  const shop = shopUrl()

  return (
    <>
      <article className="pdp">
        <div className="wrap">
          <nav className="crumbs" data-tour="crumbs" aria-label="Где вы находитесь">
            <ol>
              <li>
                <Link href="/site">Главная</Link>
              </li>
              <li>
                <Link href={shop} onClick={armShopRestore}>
                  Магазин
                </Link>
              </li>
              <li aria-current="page">{product.name}</li>
            </ol>
          </nav>

          <div className="pdp__grid">
            <Photo product={product} frame={frame} />

            <div className="pdp__info" data-tour="product-info">
              <p className="pdp__kind">
                <span className="tag">{CATEGORY_LABEL[product.category]}</span>
                {product.kind !== CATEGORY_LABEL[product.category] && <span className="tag">{product.kind}</span>}
                {product.connection && <span className="tag">Связь: {product.connection}</span>}
              </p>
              <h1 className="pdp__name">{product.name}</h1>

              <div className="pdp__buy">
                <p className={`pdp__price ${product.price === undefined ? 'pdp__price--ask' : ''}`}>{formatPrice(product)}</p>
                <p className="pdp__price-type">Оплата: {PRICING_LABEL[product.pricing].toLowerCase()}</p>
                {product.offer && <p className="product__offer-text">Акция: {product.offer}</p>}
              </div>

              {product.description && <p className="pdp__desc">{product.description}</p>}

              <div className="pdp__actions" data-tour="product-ask">
                <button type="button" className="btn-solid" onClick={() => askAssistant(question)}>
                  <ChatIcon />
                  Спросить об этом товаре
                </button>
                <CompareToggle product={product} source={() => frame.current} className="cmp-toggle--big" />
                <Link href={shop} className="btn-line" onClick={armShopRestore}>
                  В магазин
                </Link>
              </div>

              {product.docs.length > 0 && (
                <section className="pdp__docs" data-tour="product-docs" aria-labelledby="pdp-docs">
                  <h2 id="pdp-docs" className="pdp__h2">
                    Документация
                  </h2>
                  <ul>
                    {product.docs.map((doc) => (
                      <li key={doc.url}>
                        <a className="link-ext" href={doc.url} target="_blank" rel="noreferrer">
                          {doc.title}
                          <ExternalIcon />
                          <span className="visually-hidden">(откроется в новой вкладке)</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          </div>

          {more.length > 0 && (
            <section className="pdp__more" data-tour="product-more" aria-labelledby="pdp-more">
              <h2 id="pdp-more" className="pdp__h2">
                Ещё в категории «{product.kind}»
              </h2>
              <ul className="pdp__related">
                {more.map((item) => (
                  <li key={item.key}>
                    <Link href={`/site/shop/${item.key}`}>
                      <span className="pdp__thumb" aria-hidden="true">
                        {item.image && <img src={item.image} alt="" loading="lazy" />}
                      </span>
                      <span className="pdp__rel-body">
                        <span className="pdp__rel-name">{item.name}</span>
                        <small>{formatPrice(item)}</small>
                      </span>
                      <ArrowIcon />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </article>
    </>
  )
}
