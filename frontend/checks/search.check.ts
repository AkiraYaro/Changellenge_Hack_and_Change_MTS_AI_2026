/**
 * Проверка поиска сценариями спецификации shop-search на данных открытого каталога energytool.mts.ru.
 * Запуск из каталога frontend: node --experimental-strip-types checks/search.check.ts
 */
import { CATALOG, formatPrice, productByKey } from '../src/site/catalog.ts'
import { EMPTY_QUERY, fromSearchParams, highlight, search, toSearchParams } from '../src/site/search.ts'
import type { ShopQuery } from '../src/site/search.ts'

let failed = 0

function check(name: string, condition: boolean, detail = '') {
  if (!condition) failed++
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}

const run = (patch: Partial<ShopQuery>) => search(CATALOG, { ...EMPTY_QUERY, ...patch })
const ids = (patch: Partial<ShopQuery>) => run(patch).hits.map((hit) => hit.product.id)

const modems = CATALOG.filter((p) => p.kind === 'Модемы')

// каталог и адреса
check('каталог: 23 товара', CATALOG.length === 23, `${CATALOG.length}`)
check('адреса: ключ товара уникален', new Set(CATALOG.map((p) => p.key)).size === CATALOG.length)
check('адреса: два тарифа «Энергосфера в облаке МТС» различаются', productByKey('Energosfera-v-oblake-MTS-11')?.price === 60 && productByKey('Energosfera-v-oblake-MTS-12')?.price === 90)

// цена
const byName = (name: string) => CATALOG.find((p) => p.name === name)!
check('цена: «20 990 ₽» с пробелом-разделителем', formatPrice(byName('Меркурий 234 ARTM(X)2-03 (D)PBR.G5')).replace(/\s/g, ' ') === '20 990 ₽')
check('цена: ежемесячная «от 60 ₽/мес»', formatPrice(productByKey('Energosfera-v-oblake-MTS-11')!).replace(/\s/g, ' ') === 'от 60 ₽/мес')
check('цена: без цены «Цена по запросу»', formatPrice(productByKey('Poisk-kommercheskih-poter')!) === 'Цена по запросу')

// запросы
const found234 = ids({ text: 'меркурий 234' })
check(
  '«меркурий 234» находит все счётчики Меркурий 234, включая названия с латинской «M»',
  found234.length >= 9 && ['20', '21'].every((id) => found234.includes(id)),
  `${found234.length}`,
)
check('«меркурий 234» не выдаёт Меркурий 204', !found234.includes('8'))
check('регистр и «ё»: «МЕРКУРИЙ 234» = «меркурий 234»', ids({ text: 'МЕРКУРИЙ 234' }).join() === found234.join())
check('опечатка: «меркурй 234» находит Меркурий 234', ['14', '15'].every((id) => ids({ text: 'меркурй 234' }).includes(id)))
check('латиница вместо кириллицы: «Mеркурий» (с английской M)', ids({ text: 'Mеркурий 234' }).join() === found234.join())

const modemHits = ids({ text: 'модем' })
check('«модем» находит все модемы', modems.every((p) => modemHits.includes(p.id)), `${modemHits.length}`)
check('«модемы» (словоформа) = «модем»', ids({ text: 'модемы' }).join() === modemHits.join())
check('название выше описания: первым идёт товар с «модем» в названии', run({ text: 'модем' }).hits[0]?.product.name.startsWith('Модем') === true)

check('«водоканал» первым выдаёт «Цифровой водоканал»', run({ text: 'водоканал' }).hits[0]?.product.key === 'vodokanal')
check('«сподэс» ищет по тексту описаний и документам', ids({ text: 'сподэс' }).length > 0)
check('ничего не найдено: «бетономешалка»', run({ text: 'бетономешалка' }).hits.length === 0)
check('пустой запрос: весь каталог', run({}).hits.length === CATALOG.length)

// фильтры
const nb = run({ connections: ['NB-IoT'] }).hits
check('фильтр по виду связи: только NB-IoT', nb.length > 0 && nb.every((h) => h.product.connection === 'NB-IoT'), `${nb.length}`)
check('фильтр вместе с запросом', run({ text: 'меркурий', connections: ['GSM/GPRS'] }).hits.every((h) => h.product.connection === 'GSM/GPRS'))
check('«только с акцией» оставляет товары с акцией', run({ offersOnly: true }).hits.every((h) => h.product.offer))
check('оплата «по запросу»: только товары без цены', run({ pricing: ['request'] }).hits.every((h) => h.product.price === undefined))
const withoutKind = run({ text: 'меркурий', kinds: ['Специальные предложения'] }).facets
check('число у значений считается без самого фильтра', (withoutKind.kinds.find((o) => o.value === 'Счетчики учета электроэнергии')?.count ?? 0) > 0)

// сортировка по цене
const asc = run({ sort: 'price_asc' }).hits.map((h) => h.product)
const desc = run({ sort: 'price_desc' }).hits.map((h) => h.product)
const priced = (list: typeof asc) => list.filter((p) => p.price !== undefined).map((p) => p.price as number)
const sorted = (list: number[], dir: 1 | -1) => list.every((v, i) => i === 0 || (list[i - 1] - v) * dir <= 0)
check('сортировка «дешевле»: цены растут', sorted(priced(asc), 1))
check('сортировка «дороже»: цены убывают', sorted(priced(desc), -1))
const tail = (list: typeof asc) => list.slice(list.findIndex((p) => p.price === undefined))
check('без цены — в конце при обеих сортировках', tail(asc).every((p) => p.price === undefined) && tail(desc).every((p) => p.price === undefined))

// адрес страницы
const query: ShopQuery = {
  text: 'модем',
  categories: ['communication'],
  kinds: ['Модемы'],
  connections: ['GSM/GPRS'],
  pricing: ['fixed'],
  offersOnly: true,
  sort: 'price_asc',
}
check('адрес страницы: запрос и фильтры восстанавливаются', JSON.stringify(fromSearchParams(toSearchParams(query))) === JSON.stringify(query))
check('адрес страницы: пустой запрос без параметров', toSearchParams(EMPTY_QUERY) === '')

const marked = highlight('Модем для счётчиков', 'модемы')
check('подсветка: отмечено слово «Модем»', marked.filter((s) => s.match).map((s) => s.text).join() === 'Модем')

console.log(failed ? `\nНе прошло: ${failed}` : '\nВсе проверки поиска прошли')
process.exit(failed ? 1 : 0)
