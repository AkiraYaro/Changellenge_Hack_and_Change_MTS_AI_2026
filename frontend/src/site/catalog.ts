/**
 * Каталог магазина: адаптер над `data/catalog.json` — открытым каталогом energytool.mts.ru
 * (собран `tools/build_site_data.py`). Поля приводятся к виду, удобному поиску и карточкам.
 */
import raw from './data/catalog.json' with { type: 'json' }

export type CategoryId = 'meters' | 'communication' | 'services'
export type PricingId = 'fixed' | 'monthly' | 'request'

export interface ProductDoc {
  title: string
  url: string
}

export interface Product {
  id: string
  /** Уникальная часть адреса `/site/shop/<key>`. */
  key: string
  name: string
  category: CategoryId
  /** Название категории на настоящем сайте: «Модемы», «Услуги и лицензии» и т. п. */
  kind: string
  /** Вид связи: «NB-IoT», «GSM/GPRS». */
  connection?: string
  description: string
  docs: ProductDoc[]
  /** Путь к картинке от корня сайта. */
  image: string
  /** Цена в рублях; для «Ежемесячной» — в месяц. Нет — «по запросу». */
  price?: number
  pricing: PricingId
  /** Тексты акций: «+ АСКУЭ 12 МЕСЯЦЕВ». */
  offer?: string
  /** Время добавления, мс: больше — новее. */
  added: number
}

interface RawProduct {
  id: number
  slug: string
  name: string
  category: string
  categoryId: string
  connection: string | null
  description: string
  docs: Record<string, string>
  image: string
  price: number | null
  priceType: string
  promotions: { promotion_bubble?: string }[]
  added: string
}

export const CATEGORY_LABEL: Record<CategoryId, string> = {
  meters: 'Счётчики',
  communication: 'Связь и сбор данных',
  services: 'Услуги и лицензии',
}

export const PRICING_LABEL: Record<PricingId, string> = {
  fixed: 'Фиксированная',
  monthly: 'Ежемесячная',
  request: 'По запросу',
}

const PRICING_BY_TYPE: Record<string, PricingId> = {
  Фиксированная: 'fixed',
  Ежемесячная: 'monthly',
}

const rubles = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 })

/** «20 990 ₽», «от 60 ₽/мес», «Цена по запросу». */
export function formatPrice(product: Pick<Product, 'price' | 'pricing'>): string {
  if (product.price === undefined) return 'Цена по запросу'
  const value = `${rubles.format(product.price)} ₽`
  return product.pricing === 'monthly' ? `от ${value}/мес` : value
}

const items = raw as unknown as RawProduct[]

// у двух тарифов «Энергосфера в облаке МТС» одинаковый адрес на настоящем сайте: различаем по номеру
const slugCount = new Map<string, number>()
for (const item of items) slugCount.set(item.slug, (slugCount.get(item.slug) ?? 0) + 1)

export const CATALOG: Product[] = items.map((item) => {
  const price = item.price ?? undefined
  const offers = item.promotions.map((promo) => promo.promotion_bubble).filter((text): text is string => Boolean(text))
  return {
    id: String(item.id),
    key: (slugCount.get(item.slug) ?? 0) > 1 ? `${item.slug}-${item.id}` : item.slug,
    name: item.name,
    category: item.categoryId as CategoryId,
    kind: item.category,
    connection: item.connection ?? undefined,
    description: item.description,
    docs: Object.entries(item.docs).map(([title, url]) => ({ title, url })),
    image: item.image,
    price,
    pricing: price === undefined ? 'request' : (PRICING_BY_TYPE[item.priceType] ?? 'fixed'),
    offer: offers.length ? offers.join(', ') : undefined,
    added: Date.parse(item.added) || 0,
  }
})

export function productByKey(key: string): Product | undefined {
  return CATALOG.find((product) => product.key === key)
}
