/**
 * Страницы услуг и статей: адаптер над `data/pages.json` — открытыми страницами energytool.mts.ru
 * (собраны `tools/build_site_data.py`). Здесь только данные и правила адресов; разбор блоков — в `docModel.ts`.
 */
import raw from './data/pages.json' with { type: 'json' }

export interface RawBlock {
  t: string
  text?: string
  href?: string
  src?: string
  alt?: string
}

export interface PageData {
  slug: string
  /** Путь на настоящем сайте: `/askue/price`. */
  path: string
  section: string
  title: string
  description: string
  blocks: RawBlock[]
}

export const REAL_SITE = 'https://energytool.mts.ru'

export const PAGES: PageData[] = (raw as unknown as PageData[]).filter((page) => page.path !== '/shop' && page.path !== '/')

const BY_PATH = new Map(PAGES.map((page) => [page.path, page]))

/** Страница по пути на настоящем сайте; `/shop` и `/` показываются отдельными экранами. */
export function pageByPath(path: string): PageData | undefined {
  return BY_PATH.get(path.length > 1 ? path.replace(/\/+$/, '') : path)
}

/** Путь настоящего сайта по адресу демо-страницы `/site/askue/price`; `undefined` — это не страница контента. */
export function realPathOf(sitePath: string): string | undefined {
  if (!sitePath.startsWith('/site/')) return undefined
  return sitePath.slice('/site'.length).replace(/\/+$/, '')
}

export interface Resolved {
  href: string
  /** Ведёт на настоящий сайт или другой сайт: открывать в новой вкладке. */
  external: boolean
}

/** Внутренняя ссылка настоящего сайта → адрес демо; правовые и неизвестные страницы — на настоящий сайт. */
export function resolveHref(href: string): Resolved | undefined {
  const value = href.trim()
  if (!value || value.startsWith('#')) return undefined
  if (/^https?:\/\//i.test(value)) return { href: value, external: true }
  if (!value.startsWith('/')) return undefined
  if (value === '/') return { href: '/site', external: false }
  const clean = value.replace(/\/+$/, '').split(/[?#]/)[0]
  if (clean === '/shop') return { href: '/site/shop', external: false }
  if (BY_PATH.has(clean)) return { href: `/site${clean}`, external: false }
  return { href: `${REAL_SITE}${value}`, external: true }
}

/** Короткие названия разделов для хлебных крошек и ссылок на соседние страницы. */
export const SECTION_TITLE: Record<string, string> = {
  askue: 'Облачная платформа учёта',
  orem: 'Выход на ОРЭМ',
  'solar-panels': 'Солнечные панели',
  vodokanal: 'Цифровой водоканал',
  termokontur: 'Термоконтур',
  'metering-devices': 'Распознавание показаний',
  commercial_losses: 'Поиск коммерческих потерь',
  mining: 'Выявление майнинговых ферм',
  'condition-promotion': 'Условия акции',
}

/** Аббревиатуры, которые остаются заглавными, когда заголовок из заглавных букв приводится к обычному виду. */
const KEEP_UPPER = new Set([
  'АСКУЭ', 'ОРЭМ', 'МТС', 'ЖКХ', 'НДС', 'ИИ', 'АТС', 'СНТ', 'ПК', 'ПУ', 'УСПД', 'АИИС', 'КУЭ', 'СЭС', 'ИСУ', 'ТСЖ', 'УК',
  'ПО', 'ГП', 'РФ', 'ИТ', 'ПП', 'ФЗ', 'IOT', 'NB-IOT', 'GSM', 'GPRS', 'APN', 'SCADA', 'BIGDATA', 'ENERGYTOOL', 'SHOP',
  'ЦОД', 'ТТ', 'ТН', 'ГТП', 'СИ', 'ТУ', 'LTE', 'PLC', 'RS-485',
])

const IOT = /^NB-IOT$/i

/** «СТОИМОСТЬ\nВНЕДРЕНИЯ АСКУЭ» → «Стоимость внедрения АСКУЭ»; обычный текст не меняется, только переносы строк. */
export function headingText(text: string): string {
  const flat = text.replace(/\s*\n\s*/g, ' ').trim()
  const letters = flat.replace(/[^A-Za-zА-Яа-яЁё]/g, '')
  if (letters.length < 6 || flat !== flat.toUpperCase()) return flat
  let first = true
  return flat
    .split(' ')
    .map((word) => {
      const bare = word.replace(/[^A-Za-zА-Яа-яЁё-]/g, '')
      if (IOT.test(bare)) return word.replace(/NB-IOT/i, 'NB-IoT')
      if (KEEP_UPPER.has(bare) || (bare.length > 1 && /\d/.test(word))) {
        first = false
        return word
      }
      const lower = word.toLowerCase()
      if (first) {
        first = false
        return lower.charAt(0).toUpperCase() + lower.slice(1)
      }
      return lower
    })
    .join(' ')
}
