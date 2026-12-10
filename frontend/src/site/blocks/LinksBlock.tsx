import type { MouseEvent, ReactNode } from 'react'
import type { PlaceLinkItem } from '../../types'
import { productByKey } from '../catalog'
import { ArrowIcon, ElementPlaceIcon, PagePlaceIcon, QuotePlaceIcon, SectionPlaceIcon } from '../icons'
import type { ContentBlock } from '../pageBlocks'
import { openPlace } from '../pageActions'
import { pageByPath, realPathOf } from '../pages'
import { pageElements, pageKindOf } from '../tour'

type Props = Extract<ContentBlock, { kind: 'links' }>

interface Place {
  icon: ReactNode
  /** Что это за место: «Элемент», «Фраза», «Раздел». */
  kind: string
  name: string
}

function describePlace(item: PlaceLinkItem): Place | null {
  if (item.target) {
    const name = item.target.startsWith('product:')
      ? productByKey(item.target.slice('product:'.length))?.name
      : pageElements(pageKindOf(item.path)).find((element) => element.target === item.target)?.title
    return { icon: <ElementPlaceIcon />, kind: 'Элемент', name: name ?? item.title }
  }
  if (item.quote) return { icon: <QuotePlaceIcon />, kind: 'Фраза', name: `«${item.quote}»` }
  if (item.section) return { icon: <SectionPlaceIcon />, kind: 'Раздел', name: item.section }
  return null
}

/** Название страницы витрины по её пути; `null` — клиент его не знает. */
function pageTitleOf(path: string): string | null {
  const clean = path.split(/[?#]/)[0].replace(/\/+$/, '')
  if (clean === '' || clean === '/site') return 'Главная'
  if (clean === '/site/shop') return 'Магазин оборудования'
  const real = realPathOf(clean)
  return (real && pageByPath(real)?.title) || null
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Ссылки на страницы и места на них: обычная ссылка для новой вкладки и клавиатуры, при нажатии — переход к месту. */
export function LinksBlock({ items }: Props) {
  const follow = (event: MouseEvent<HTMLAnchorElement>, item: PlaceLinkItem) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    openPlace(item)
  }
  return (
    <ul className="pb-links">
      {items.map((item) => {
        const described = describePlace(item)
        // Подпись не должна повторять заголовок: тогда показываем название страницы или ничего.
        let place = described
        if (described && same(described.name, item.title)) {
          const page = pageTitleOf(item.path)
          place = page && !same(page, item.title) ? { ...described, kind: 'Страница', name: page } : null
        }
        return (
          <li key={`${item.path}|${item.target ?? item.quote ?? item.section ?? ''}`}>
            <a className="pb-link" href={item.path} onClick={(event) => follow(event, item)}>
              <span className="pb-link__icon" aria-hidden="true">
                {place ? place.icon : <PagePlaceIcon />}
              </span>
              <span className="pb-link__body">
                <span className="pb-link__title">{item.title}</span>
                {place && (
                  <span className="pb-link__place">
                    <span className="visually-hidden">{place.kind}: </span>
                    {place.name}
                  </span>
                )}
              </span>
              <span className="pb-link__go">
                <span className="pb-link__go-text">{place ? 'Показать' : 'Открыть'}</span>
                <ArrowIcon />
              </span>
            </a>
          </li>
        )
      })}
    </ul>
  )
}
