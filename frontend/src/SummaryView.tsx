import type { Summary } from './types'

function List({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null
  return (
    <section>
      <h4>{title}</h4>
      <ul>
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    </section>
  )
}

export function SummaryView({ summary }: { summary: Summary }) {
  return (
    <div className="summary">
      {summary.client && (
        <section>
          <h4>Клиент и объект</h4>
          <p>{summary.client}</p>
        </section>
      )}
      {summary.task && (
        <section>
          <h4>Задача</h4>
          <p>{summary.task}</p>
        </section>
      )}
      <List title="Известные параметры" items={summary.parameters} />
      {summary.products.length > 0 && (
        <section>
          <h4>Подходящие продукты</h4>
          <ul>
            {summary.products.map((product, index) => (
              <li key={index}>
                <strong>{product.name}</strong>
                {product.reason && <span> — {product.reason}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <List title="Что уже объяснено" items={summary.explained} />
      <List title="Открытые вопросы" items={summary.open_questions} />
      {summary.next_step && (
        <section>
          <h4>Следующий шаг</h4>
          <p>{summary.next_step}</p>
        </section>
      )}
      <p className="summary__source">
        {summary.source === 'model' ? 'Резюме составила модель' : 'Резюме составлено по правилам'}
      </p>
    </div>
  )
}
