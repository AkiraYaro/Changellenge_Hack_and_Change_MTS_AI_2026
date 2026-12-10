import { useId } from 'react'
import type { CSSProperties, ReactNode } from 'react'

const numberFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })

/** Число по-русски: «7 628», «0,5». */
export const formatNumber = (value: number) => numberFormat.format(value)

/** Число с единицей через неразрывный пробел. */
export const withUnit = (value: number, unit: string) =>
  unit ? `${formatNumber(value)} ${unit}` : formatNumber(value)

interface Props {
  kind: string
  /** Название блока для экранного диктора. */
  label: string
  /** Видимый заголовок; у блока без заголовка его нет. */
  title?: string
  children: ReactNode
  /** Порядок блока в ответе: от него зависит задержка появления. */
  index?: number
}

/** Общая рамка блока консультанта: заголовок и содержимое. Блок живёт в истории диалога и не закрывается. */
export function BlockFrame({ kind, label, title, children, index = 0 }: Props) {
  const titleId = useId()
  return (
    <article className={`pb pb--${kind}`} aria-label={label} aria-labelledby={title ? titleId : undefined}
      style={{ '--i': Math.min(index, 3) } as CSSProperties}
    >
      {title && (
        <h3 className="pb__title" id={titleId}>
          {title}
        </h3>
      )}
      {children}
    </article>
  )
}
