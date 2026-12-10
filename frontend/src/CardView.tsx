import type { CardView as Card } from './types'

const SOURCE_LABEL = { rules: 'правила', model: 'модель' } as const

/** Полоса полноты: «Квалификация: 2 из 4» и маркеры ключевых полей. */
export function CardProgress({ card, markers = true }: { card: Card; markers?: boolean }) {
  return (
    <div className="card-progress">
      <span className="card-progress__count">
        Квалификация: <strong className="num">{card.known} из {card.total}</strong>
      </span>
      {markers && card.key_fields.length > 0 && (
        <ul className="card-progress__marks" aria-label="Ключевые поля">
          {card.key_fields.map((field) => (
            <li key={field.key} className={field.known ? 'is-known' : undefined}>
              {field.label}
              <span className="visually-hidden">{field.known ? ': известно' : ': не известно'}</span>
            </li>
          ))}
        </ul>
      )}
      {card.private && <span className="card-flag">Частное лицо</span>}
    </div>
  )
}

interface Props {
  card: Card
  /** Короткий вид: без «Уточнить» и списка неизвестного, нужен в списках. */
  compact?: boolean
}

export function CardView({ card, compact = false }: Props) {
  return (
    <div className={`card-view${compact ? ' card-view--compact' : ''}`}>
      <CardProgress card={card} />
      {card.fields.length > 0 && (
        <dl className="card-view__fields">
          {card.fields.map((field) => (
            <div key={field.key}>
              <dt>{field.label}</dt>
              <dd>
                {field.value}
                <span className="card-view__source" title="Откуда взято значение">
                  {SOURCE_LABEL[field.source]}
                </span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {!compact && (
        <p className="card-view__note">
          <span>
            Уточнить: <strong>{card.ask ? card.ask.label : '—'}</strong>
          </span>
          {card.unknown.length > 0 && <span>не знает: {card.unknown.map((f) => f.label).join(', ')}</span>}
        </p>
      )}
    </div>
  )
}
