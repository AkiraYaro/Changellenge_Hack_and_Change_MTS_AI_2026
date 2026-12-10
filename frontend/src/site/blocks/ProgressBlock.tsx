import type { CSSProperties } from 'react'
import type { ContentBlock } from '../pageBlocks'
import { formatNumber } from './BlockFrame'

type Props = Extract<ContentBlock, { kind: 'progress' }>

/** «30 %» для процентов из ста, иначе «30 из 100 м». */
function describe(value: number, max: number, unit: string): string {
  if (unit === '%' && max === 100) return `${formatNumber(value)} %`
  return `${formatNumber(value)} из ${formatNumber(max)}${unit ? ` ${unit}` : ''}`
}

export function ProgressBlock({ items }: Props) {
  return (
    <ul className="pb-meters">
      {items.map((item) => {
        const text = describe(item.value, item.max, item.unit)
        const share = (item.value / item.max) * 100
        return (
          <li key={item.label} className="pb-meters__row">
            <span className="pb-meters__label">{item.label}</span>
            <span className="pb-meters__value">{text}</span>
            <span
              className="pb-meters__track"
              role="meter"
              aria-label={item.label}
              aria-valuemin={0}
              aria-valuemax={item.max}
              aria-valuenow={item.value}
              aria-valuetext={text}
            >
              <i style={{ '--w': `${share}%` } as CSSProperties} />
            </span>
          </li>
        )
      })}
    </ul>
  )
}
