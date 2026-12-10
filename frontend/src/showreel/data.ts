import { CATALOG, formatPrice } from '../site/catalog'
import type { Product } from '../site/catalog'

/** Длительность ролика, мс. */
export const DURATION = 43480
export const FPS = 30

/**
  Участники команды для финала ролика: имя и фамилия, по одному на строку. Правится только здесь
  (те же люди, что в presentation/deck/team.mjs). От 3 до 5 строк выглядят ровно.
*/
export const TEAM: string[] = ['Владислав Григорьев', 'Павел Кузнецов', 'Арина Соколова', 'Иван Островский', 'Дмитрий Хусаинов']

/**
  Заставка: быстрая вспышка и знак, затем кадр медленно замедляется, чтобы «ИИ-консультант» успели прочитать (OPEN_EXTRA, мс сверх прежних 3,0 с).
  Сцены после заставки (Stage, Devices, Finale) считают время по сцене: st = t + SHIFT; прежняя раскладка была со сдвигом 1400,
  а заставка стала длиннее на OPEN_EXTRA, поэтому у сцен прежняя нумерация, а в ролике они идут позже, чем раньше.
*/
export const OPEN_EXTRA = 853
export const SHIFT = 1400 - OPEN_EXTRA

/** Ударные точки (время ролика, мс): на них монтаж делает заметное событие, под них потом ляжет звук. Пересчитаны после удлинения заставки и сцены «Работает везде». */
export const HITS = [
  600, 1050, 2953, 3853, 4453, 5053, 6453, 7853, 9553, 11253, 13053, 15053, 17053, 19453, 21553, 22653, 22953, 24453, 24753,
  26653, 27903, 30143, 31343, 32093, 32343, 33853, 35383, 37833, 38633, 41733,
]

const byId = (id: string): Product => {
  const product = CATALOG.find((item) => item.id === id)
  if (!product) throw new Error(`Нет товара ${id}`)
  return product
}

export const QUESTION = 'Нужно снизить расходы на электроэнергию на заводе'
export const SLOGAN = 'Подберу решение, сравню цены и покажу всё прямо на странице.'
export const STAGES = ['Разбираю задачу', 'Ищу в базе знаний', 'Сверяю цены']

/** Подбор: счётчик, модем для связи и облачная система учёта. */
export const PICKS = [byId('23'), byId('7'), byId('11')]
export const price = formatPrice

export const BARS = [byId('23'), byId('20'), byId('19'), byId('14')].map((product) => ({
  label: product.name.replace('Mеркурий', 'Меркурий'),
  value: product.price ?? 0,
}))

const TABLE_PRODUCTS = [byId('23'), byId('19'), byId('14')]
export const TABLE = {
  title: 'Сравнение счётчиков',
  columns: ['234 ARTX2-02', '234 ARTMX2-02 G1', '234 ARTM(X)2-00 G5'],
  rows: [
    { label: 'Цена', values: TABLE_PRODUCTS.map((product) => formatPrice(product)) },
    { label: 'Связь', values: TABLE_PRODUCTS.map((product) => product.connection ?? 'Проводная') },
  ],
}

export const PAGE_TITLE = 'Как система АСКУЭ снижает потери бизнеса'
export const PAGE_POINTS = [
  'Как снизить потери электроэнергии до 20%',
  'Где бизнес теряет деньги при ручном учёте',
  'Как выявить неучтённое потребление',
]
export const PAGE_QUOTE = PAGE_POINTS[0]

export const LINKS = [
  { title: 'Как АСКУЭ снижает потери бизнеса', place: 'Фраза', name: '«Как снизить потери электроэнергии до 20%»', kind: 'quote' },
  { title: 'Каталог счётчиков для АСКУЭ', place: 'Раздел', name: 'Магазин оборудования', kind: 'section' },
  { title: 'АСКУЭ: цена от 60 рублей в месяц', place: 'Страница', name: 'Тарифы', kind: 'page' },
]

export const CHIPS = ['Завод', 'Склад', 'Офис', 'Магазин']

export const LEAD_ROWS = [
  { label: 'Объект', value: 'Завод' },
  { label: 'Задача', value: 'Снизить расходы на электроэнергию' },
  { label: 'Подобрано', value: 'Счётчик, модем, облако' },
  { label: 'Контакт', value: '+7 ··· ··· ·· ··' },
]

/** Моменты появления элементов в ленте консультанта, мс. */
export const AT = {
  user: 6850,
  answer: 7200,
  answerText: 8400,
  products: 9800,
  chart: 11500,
  table: 13200,
  bot2: 15000,
  links: 15500,
  bot3: 21000,
  chips: 21400,
  user2: 22500,
  bot4: 23000,
  lead: 23500,
}
