import { CardView } from './CardView'
import { formatMs, formatRatio, formatScore } from './format'
import { deltaText, ScoreScale, toneOf } from './JudgeMetrics'
import { RagMetricsBlock } from './RagMetrics'
import type { DebugInfo, JudgeResult, JudgeState } from './types'

const STAGES: { key: keyof DebugInfo['timings']; label: string }[] = [
  { key: 'analysis', label: 'Анализ вопроса' },
  { key: 'search', label: 'Поиск' },
  { key: 'rerank', label: 'Реранжирование' },
  { key: 'generation', label: 'Генерация' },
]

function roundText(value: number | null): string {
  return value === null ? 'не оценён' : formatRatio(value)
}

function JudgeBlock({ state, onRetry }: { state: JudgeState | undefined; onRetry?: () => void }) {
  const retry = onRetry && (
    <button type="button" className="btn btn--small" onClick={onRetry}>
      Оценить
    </button>
  )
  if (!state) {
    return retry ? (
      <div className="debug__block judge">
        <h4>Оценка судьи</h4>
        <p>Ответ ещё не оценён</p>
        {retry}
      </div>
    ) : null
  }
  if (state.status === 'pending') {
    return (
      <div className="debug__block judge" role="status">
        <h4>Оценка судьи</h4>
        <p className="judge__pending">
          <span className="msg__pulse" aria-hidden="true" />
          Судья оценивает ответ…
        </p>
        <div className="judge__skeleton" aria-hidden="true" />
      </div>
    )
  }
  if (state.status === 'error') {
    return (
      <div className="debug__block judge">
        <h4>Оценка судьи</h4>
        <p className="judge__error" role="alert">
          {state.message || 'Не удалось получить оценку'}
        </p>
        {retry}
      </div>
    )
  }
  return <JudgeResultView result={state.result} onRetry={retry ? onRetry : undefined} />
}

function Collapsible({ title, text }: { title: string; text: string }) {
  return (
    <details className="judge__more">
      <summary>{title}</summary>
      <p className="judge__text">{text}</p>
    </details>
  )
}

function JudgeResultView({ result, onRetry }: { result: JudgeResult; onRetry?: () => void }) {
  const { score } = result
  const tone = score === null ? null : toneOf(score)
  return (
    <div className="debug__block judge">
      <h4>Оценка судьи</h4>
      {score === null ? (
        <p className="judge__error">
          <strong>{result.label || 'Не оценено'}</strong>: судье не удалось вынести оценку.
        </p>
      ) : (
        <div className={`judge__head judge__head--${tone}`}>
          <span className="judge__score num">{formatRatio(score)}</span>
          <span className="judge__label">
            <span aria-hidden="true">{deltaText(score)} </span>
            {result.label}
          </span>
        </div>
      )}
      {score !== null && <ScoreScale value={score} label={`Оценка хода ${formatRatio(score)} из 1`} />}
      <dl className="judge__rounds">
        {result.rounds.map((round, index) => (
          <div key={index}>
            <dt>Раунд {index + 1}</dt>
            <dd className="num">{roundText(round)}</dd>
          </div>
        ))}
        <div>
          <dt>Эталон</dt>
          <dd>{result.reference_label}</dd>
        </div>
      </dl>
      <ul className="judge__reasons">
        {result.reasons.map((reason, index) => (
          <li key={index}>
            <span className="judge__reason-no">Раунд {index + 1}.</span> {reason || 'Без пояснения'}
          </li>
        ))}
      </ul>
      <Collapsible title="Ответ baseline" text={result.baseline || '—'} />
      {result.reference === 'golden' && result.golden && <Collapsible title="Эталонный ответ" text={result.golden} />}
      <p className="judge__meta">
        Модель судьи: {result.judge_model || '—'} · {formatMs(result.duration_ms)}
        {onRetry && (
          <>
            {' '}
            <button type="button" className="judge__again" onClick={onRetry}>
              Оценить заново
            </button>
          </>
        )}
      </p>
    </div>
  )
}

interface Props {
  debug: DebugInfo
  judge?: JudgeState
  onJudge?: () => void
}

export function DebugPanel({ debug, judge, onJudge }: Props) {
  const state: JudgeState | undefined = judge ?? (debug.judge ? { status: 'done', result: debug.judge } : undefined)
  const flags: { label: string; on: boolean }[] = [
    { label: 'Плотный поиск', on: debug.used_dense },
    { label: 'Реранжирование', on: debug.used_rerank },
    { label: 'Повторная генерация', on: debug.retried },
    { label: 'Ответ-заглушка', on: debug.fallback },
  ]
  const stages = STAGES.filter((stage) => debug.timings[stage.key] !== undefined)

  return (
    <div className="debug" role="group" aria-label="Данные отладки">
      <JudgeBlock state={state} onRetry={state?.status === 'pending' || state?.status === 'done' ? undefined : onJudge} />

      <RagMetricsBlock metrics={debug.metrics} error={debug.metrics_error} />

      <dl className="debug__totals">
        <div>
          <dt>Всего</dt>
          <dd>{formatMs(debug.total_ms)}</dd>
        </div>
        <div>
          <dt>До первого слова</dt>
          <dd>{formatMs(debug.first_token_ms)}</dd>
        </div>
      </dl>

      {stages.length > 0 && (
        <table className="debug__table">
          <caption>Время по этапам</caption>
          <tbody>
            {stages.map((stage) => (
              <tr key={stage.key}>
                <th scope="row">{stage.label}</th>
                <td className="num">{formatMs(debug.timings[stage.key])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {debug.card && (
        <div className="debug__block">
          <h4>Карточка клиента</h4>
          <CardView card={debug.card} />
        </div>
      )}

      <div className="debug__block">
        <h4>Переформулированный запрос</h4>
        <p>{debug.standalone || '—'}</p>
        {debug.queries.length > 0 && (
          <ul className="debug__queries">
            {debug.queries.map((query, index) => (
              <li key={index}>{query}</li>
            ))}
          </ul>
        )}
      </div>

      <div className="debug__block">
        <h4>Использованные документы</h4>
        {debug.sources.length === 0 ? (
          <p>Документы не использовались</p>
        ) : (
          <div className="scroll-x">
            <table className="debug__table debug__sources">
              <thead>
                <tr>
                  <th scope="col">Файл</th>
                  <th scope="col">Раздел</th>
                  <th scope="col" className="num">
                    Оценка
                  </th>
                </tr>
              </thead>
              <tbody>
                {debug.sources.map((source, index) => (
                  <tr key={index}>
                    <td className="mono-wrap">{source.doc}</td>
                    <td>{source.section}</td>
                    <td className="num">{formatScore(source.score)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ul className="debug__flags">
        {flags.map((flag) => (
          <li key={flag.label} className={flag.on ? 'is-on' : undefined}>
            {flag.label}: {flag.on ? 'да' : 'нет'}
          </li>
        ))}
      </ul>
    </div>
  )
}
