import type { CSSProperties } from 'react'
import type { ContentBlock } from '../pageBlocks'
import { withUnit } from './BlockFrame'

type Props = Extract<ContentBlock, { kind: 'bar_chart' }>

/**
 * Горизонтальные полосы: подписи длинные, поэтому подпись сверху, полоса и значение ниже.
 * Это список с текстом значений, полосы только дублируют его глазами.
 */
export function BarChartBlock({ items, unit, note }: Props) {
  const max = Math.max(...items.map((item) => item.value))
  return (
    <>
      <ol className="pb-bars">
        {items.map((item) => {
          const share = max > 0 ? (item.value / max) * 100 : 0
          const width = item.value > 0 ? Math.max(share, 1.5) : 0
          return (
            <li key={item.label} className="pb-bars__row">
              <span className="pb-bars__label">{item.label}</span>
              <span className="pb-bars__track" aria-hidden="true">
                <i style={{ '--w': `${width}%` } as CSSProperties} />
              </span>
              <span className="pb-bars__value">
                <span className="visually-hidden">: </span>
                {withUnit(item.value, unit)}
              </span>
            </li>
          )
        })}
      </ol>
      {note && <p className="pb__note">{note}</p>}
    </>
  )
}
