import { useId, useState } from 'react'

export interface FaqItem {
  question: string
  answer: string
}

/** Раскрывающиеся вопросы с заготовленными ответами: одинаковы на главной и в разделах. */
export function Faq({ items, className = 'faq__list' }: { items: FaqItem[]; className?: string }) {
  const [open, setOpen] = useState<number | null>(0)
  const base = useId()
  return (
    <ul className={className}>
      {items.map((item, index) => {
        const isOpen = open === index
        return (
          <li key={item.question} className={`qa ${isOpen ? 'qa--open' : ''}`}>
            <h3 className="qa__q">
              <button
                type="button"
                id={`${base}-q${index}`}
                aria-expanded={isOpen}
                aria-controls={`${base}-a${index}`}
                onClick={() => setOpen(isOpen ? null : index)}
              >
                <span>{item.question}</span>
                <span className="qa__icon" aria-hidden="true" />
              </button>
            </h3>
            <div id={`${base}-a${index}`} role="region" aria-labelledby={`${base}-q${index}`} className="qa__a">
              <div className="qa__a-inner">
                <p>{item.answer}</p>
              </div>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
