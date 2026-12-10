import type { CSSProperties } from 'react'
import { plural } from '../../format'
import { Link } from '../../router'
import { formatPrice, productByKey } from '../catalog'
import type { Product } from '../catalog'
import type { ContentBlock } from '../pageBlocks'

type Props = Extract<ContentBlock, { kind: 'products' }>

const VISIBLE = 4

/** Карточки товаров из каталога; в панели не больше четырёх, остальные — в магазине. */
export function ProductsBlock({ keys }: Props) {
  const products = keys.map(productByKey).filter((product): product is Product => Boolean(product))
  const shown = products.slice(0, VISIBLE)
  const rest = products.length - shown.length
  return (
    <>
      <ul className="pb-products">
        {shown.map((product, index) => (
          <li key={product.key} className="pb-product" style={{ '--i': Math.min(index, 5) } as CSSProperties}>
            {product.image && (
              <span className="pb-product__photo" aria-hidden="true">
                <img src={product.image} alt="" loading="lazy" />
              </span>
            )}
            <span className="pb-product__body">
              <span className="pb-product__kind">{product.kind}</span>
              <Link href={`/site/shop/${product.key}`} className="pb-product__name">
                {product.name}
              </Link>
              <span className="pb-product__price">{formatPrice(product)}</span>
            </span>
          </li>
        ))}
      </ul>
      {rest > 0 && (
        <p className="pb__more">
          <Link href="/site/shop" className="link-btn">
            ещё {rest} {plural(rest, ['позиция', 'позиции', 'позиций'])} в магазине
          </Link>
        </p>
      )}
    </>
  )
}
