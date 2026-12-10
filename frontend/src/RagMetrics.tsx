import { useId, useState } from 'react'
import { formatMetric, GROUPS, KIND_LABEL, primaryOf } from './ragCatalog'
import type { MetricDef } from './ragCatalog'
import type { Feedback, MetricKey, MetricValue, SessionMetrics, TurnMetrics } from './types'

/* ---------- Метрики одного ответа ---------- */

function Meter({ value }: { value: number }) {
  const percent = Math.min(100, Math.max(0, value * 100))
  return (
    <span className="rag__bar" aria-hidden="true">
      <i style={{ width: `${percent}%` }} />
    </span>
  )
}

function MetricRow({ def, value }: { def: MetricDef; value: MetricValue }) {
  const hintId = useId()
  const { value: main, kind } = primaryOf(value)
  const second = kind === 'model' ? value.lexical : null
  return (
    <li className="rag__row">
      <button type="button" className="rag__name" aria-describedby={hintId}>
        {def.label}
      </button>
      <span className="rag__val">
        {def.unit !== 'ms' && main !== null && <Meter value={main} />}
        <strong className="num">{formatMetric(main, def)}</strong>
      </span>
      <span className="rag__kind">
        {kind && KIND_LABEL[kind]}
        {second !== null && (
          <>
            {' · '}
            {KIND_LABEL.lexical} <span className="num">{formatMetric(second, def)}</span>
          </>
        )}
      </span>
      <span id={hintId} role="tooltip" className="rag__hint">
        {def.hint}
      </span>
    </li>
  )
}

function Group({ title, defs, metrics }: { title: string; defs: MetricDef[]; metrics: TurnMetrics }) {
  const available: { def: MetricDef; value: MetricValue }[] = []
  const missing = new Map<string, string[]>()
  for (const def of defs) {
    const value = metrics[def.key]
    if (value && primaryOf(value).value !== null) {
      available.push({ def, value })
    } else {
      const reason = value?.reason || 'нет данных'
      missing.set(reason, [...(missing.get(reason) ?? []), def.label])
    }
  }
  return (
    <details className="rag__group" open={available.length > 0}>
      <summary>
        {title}
        <span className="rag__count">
          {available.length} из {defs.length}
        </span>
      </summary>
      {available.length > 0 && (
        <ul className="rag__rows">
          {available.map(({ def, value }) => (
            <MetricRow key={def.key} def={def} value={value} />
          ))}
        </ul>
      )}
      {[...missing].map(([reason, labels]) => (
        <p key={reason} className="rag__missing">
          <span>{labels.join(', ')}</span>: {reason}
        </p>
      ))}
    </details>
  )
}

const TURN_GROUPS = GROUPS.filter((group) => group.key !== 'robustness').map((group) => ({
  ...group,
  metrics: group.metrics.filter((def) => def.scope === undefined),
}))

export function RagMetricsBlock({ metrics, error }: { metrics?: TurnMetrics | null; error?: string | null }) {
  if (!metrics && !error) return null
  const hasModel = metrics ? Object.values(metrics).some((v) => v && v.model !== null && v.model !== undefined) : false
  return (
    <div className="debug__block rag">
      <h4>Метрики RAG</h4>
      {error && (
        <p className="rag__error" role="alert">
          {error}
        </p>
      )}
      {metrics && (
        <>
          {!hasModel && <p className="rag__note">Значения по модели появятся после оценки судьёй</p>}
          {TURN_GROUPS.map((group) => (
            <Group key={group.key} title={group.title} defs={group.metrics} metrics={metrics} />
          ))}
        </>
      )}
    </div>
  )
}

/* ---------- Итог по диалогу ---------- */

const SUMMARY_KEYS: MetricKey[] = [
  'faithfulness',
  'answer_relevance',
  'answer_correctness',
  'context_precision',
  'context_recall',
  'citation_precision',
  'f1',
  'judge_score',
]

const LABELS: Record<string, MetricDef> = Object.fromEntries(
  GROUPS.flatMap((group) => group.metrics).map((def) => [def.key, def]),
)

export function RagSessionSummary({
  metrics,
  defaultOpen = false,
}: {
  metrics: SessionMetrics | null | undefined
  defaultOpen?: boolean
}) {
  if (!metrics) {
    return (
      <section className="rag-sum rag-sum--empty" aria-label="Метрики диалога">
        <strong>Метрики диалога</strong> появятся после первой оценки ответа
      </section>
    )
  }
  const glance = (['faithfulness', 'answer_correctness'] as MetricKey[]).map((key) => ({
    def: LABELS[key],
    value: primaryOf(metrics.metrics[key]).value,
  }))
  const { feedback } = metrics
  return (
    <details className="rag-sum" open={defaultOpen} aria-label="Метрики диалога">
      <summary>
        <strong>Метрики диалога</strong>
        <span className="rag-sum__glance">
          {glance.map(({ def, value }) => (
            <span key={def.key}>
              {def.label} <b className="num">{formatMetric(value)}</b>
            </span>
          ))}
          <span>
            Latency <b className="num">{formatMetric(metrics.latency_ms.mean, { unit: 'ms' })}</b>
          </span>
        </span>
      </summary>
      <dl className="rag-sum__grid">
        {SUMMARY_KEYS.map((key) => (
          <div key={key}>
            <dt>{LABELS[key].label}</dt>
            <dd className="num">{formatMetric(primaryOf(metrics.metrics[key]).value)}</dd>
          </div>
        ))}
        {(
          [
            ['Latency', metrics.latency_ms],
            ['TTFT', metrics.ttft_ms],
          ] as const
        ).map(([label, stats]) => (
          <div key={label}>
            <dt>
              {label}, среднее
            </dt>
            <dd className="num">{formatMetric(stats.mean, { unit: 'ms' })}</dd>
            <dd className="rag-sum__sub num">p95 {formatMetric(stats.p95, { unit: 'ms' })}</dd>
          </div>
        ))}
        <div>
          <dt>Оценки пользователей</dt>
          <dd className="num">
            {feedback.likes} полезно · {feedback.dislikes} не полезно
          </dd>
          {feedback.rate !== null && <dd className="rag-sum__sub num">доля полезных {formatMetric(feedback.rate)}</dd>}
        </div>
        <div>
          <dt>Повторные вопросы</dt>
          <dd className="num">{formatMetric(metrics.reformulation_rate)}</dd>
        </div>
      </dl>
    </details>
  )
}

/* ---------- Оценка ответа ---------- */

const THUMB_UP = 'M7 10v12M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z'
const THUMB_DOWN = 'M17 14V2M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z'

function Thumb({ path, filled }: { path: string; filled: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="1.05rem"
      height="1.05rem"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={path} />
    </svg>
  )
}

/**
 * Кнопки «Полезно» / «Не полезно». Значение меняется сразу; если запрос не удался,
 * возвращается прежнее. onRate должен бросать ошибку при неудаче.
 */
export function FeedbackButtons({ value, onRate }: { value: Feedback; onRate: (value: Feedback) => Promise<void> }) {
  const [pending, setPending] = useState<{ value: Feedback } | null>(null)
  const [failed, setFailed] = useState(false)
  const shown = pending ? pending.value : value

  const click = async (kind: 'up' | 'down') => {
    if (pending) return
    const next: Feedback = shown === kind ? null : kind
    setFailed(false)
    setPending({ value: next })
    try {
      await onRate(next)
    } catch {
      setFailed(true)
    } finally {
      setPending(null)
    }
  }

  return (
    <div className="rate" role="group" aria-label="Оценка ответа">
      <button
        type="button"
        className="rate__btn"
        aria-label="Полезно"
        aria-pressed={shown === 'up'}
        onClick={() => void click('up')}
      >
        <Thumb path={THUMB_UP} filled={shown === 'up'} />
      </button>
      <button
        type="button"
        className="rate__btn"
        aria-label="Не полезно"
        aria-pressed={shown === 'down'}
        onClick={() => void click('down')}
      >
        <Thumb path={THUMB_DOWN} filled={shown === 'down'} />
      </button>
      {failed && (
        <span className="rate__error" role="alert">
          Оценка не сохранилась
        </span>
      )}
    </div>
  )
}
