import { useId, useState } from 'react'
import { formatRatio, plural } from './format'
import type { JudgeSummary } from './types'

type Tone = 'up' | 'down' | 'even'

/** Оценка относительно baseline: выше 0,5 лучше, ниже хуже. Знак и слово дублируют цвет. */
export function toneOf(value: number): Tone {
  if (value > 0.505) return 'up'
  if (value < 0.495) return 'down'
  return 'even'
}

const TONE_TEXT: Record<Tone, string> = {
  up: 'лучше baseline',
  down: 'хуже baseline',
  even: 'на уровне baseline',
}

export function deltaText(value: number): string {
  const delta = value - 0.5
  const sign = delta > 0.005 ? '+' : delta < -0.005 ? '−' : '±'
  return `${sign}${formatRatio(Math.abs(delta))}`
}

/** Шкала 0..1 с отметкой 0,5 («на уровне baseline») и меткой значения. */
export function ScoreScale({ value, label }: { value: number; label: string }) {
  const percent = Math.min(100, Math.max(0, value * 100))
  return (
    <div className="scale" role="img" aria-label={label}>
      <span className="scale__fill" style={{ left: `${Math.min(percent, 50)}%`, width: `${Math.abs(percent - 50)}%` }} />
      <span className="scale__mid" />
      <span className="scale__dot" style={{ left: `${percent}%` }} />
    </div>
  )
}

const HELP: { term: string; text: string }[] = [
  { term: 'Score', text: '0,7 · Match Rate + 0,3 · Win Rate. Итоговая оценка, как на платформе' },
  { term: 'Match Rate', text: 'Средний балл хода: 1 — заметно лучше baseline, 0,5 — на уровне, 0 — заметно хуже' },
  { term: 'Win Rate', text: 'Доля побед среди побед и поражений, ничьи не считаются. Без побед и поражений — 0,5' },
]

interface Props {
  summary: JudgeSummary | null
  pending?: number
  sticky?: boolean
}

export function JudgeMetrics({ summary, pending = 0, sticky = false }: Props) {
  const [helpOpen, setHelpOpen] = useState(false)
  const helpId = useId()
  const evaluating = pending > 0
  const hasData = summary !== null && summary.judged > 0
  const tone = hasData ? toneOf(summary.score) : null

  return (
    <section className={`metrics${sticky ? ' metrics--sticky' : ''}`} aria-label="Метрики судьи">
      {hasData && summary ? (
        <div className="metrics__body">
          <div className={`metrics__hero metrics__hero--${tone}`}>
            <span className="metrics__label">Score</span>
            <span className="metrics__score num">{formatRatio(summary.score)}</span>
            <span className="metrics__verdict">
              <span aria-hidden="true">{deltaText(summary.score)} </span>
              {tone && TONE_TEXT[tone]}
            </span>
          </div>
          <ScoreScale value={summary.score} label={`Score ${formatRatio(summary.score)} из 1, ${tone ? TONE_TEXT[tone] : ''}`} />
          <dl className="metrics__stats">
            <div>
              <dt>Match Rate</dt>
              <dd className="num">{formatRatio(summary.match_rate)}</dd>
            </div>
            <div>
              <dt>Win Rate</dt>
              <dd className="num">{formatRatio(summary.win_rate)}</dd>
            </div>
            <div>
              <dt>Победы</dt>
              <dd className="num">{summary.wins}</dd>
            </div>
            <div>
              <dt>Ничьи</dt>
              <dd className="num">{summary.draws}</dd>
            </div>
            <div>
              <dt>Поражения</dt>
              <dd className="num">{summary.losses}</dd>
            </div>
          </dl>
        </div>
      ) : (
        <p className="metrics__empty">
          {evaluating ? 'Судья оценивает первый ответ…' : 'Метрики появятся после первого оценённого ответа'}
        </p>
      )}

      <div className="metrics__foot">
        {summary && (
          <span className="metrics__count">
            Оценено {summary.judged} {plural(summary.judged, ['ответ', 'ответа', 'ответов'])}
            {summary.failed > 0 && `, не удалось оценить: ${summary.failed}`}
          </span>
        )}
        {evaluating && (
          <span className="metrics__busy" role="status">
            <span className="msg__pulse" aria-hidden="true" />
            судья оценивает…
          </span>
        )}
        <span className="metrics__caveat metrics__caveat--foot">
          Приближение: наш baseline и наш судья; модель судьи платформы не раскрыта
        </span>
        <button
          type="button"
          className="metrics__help-btn"
          aria-expanded={helpOpen}
          aria-controls={helpId}
          onClick={() => setHelpOpen((v) => !v)}
        >
          Как считается
        </button>
      </div>

      {helpOpen && (
        <div id={helpId} className="metrics__help">
          <dl>
            {HELP.map((item) => (
              <div key={item.term}>
                <dt>{item.term}</dt>
                <dd>{item.text}</dd>
              </div>
            ))}
          </dl>
          <p>Шкала: отметка посередине — 0,5, «на уровне baseline». Правее лучше baseline, левее хуже</p>
          <p className="metrics__caveat">Приближение: наш baseline и наш судья; модель судьи платформы не раскрыта</p>
        </div>
      )}
    </section>
  )
}
