import { formatRatio } from './format'
import type { MetricKey } from './types'

/** Каталог технических метрик RAG: группы, подписи, пояснения и направление «лучше». */

export type GroupKey = 'retrieval' | 'chunking' | 'generation' | 'robustness' | 'attribution' | 'end_to_end' | 'system'

export interface MetricDef {
  key: MetricKey
  label: string
  hint: string
  /** 1 — чем больше, тем лучше; -1 — чем меньше, тем лучше. */
  direction: 1 | -1
  unit?: 'ms'
  /** Метрика считается только для диалога или только для пакета. */
  scope?: 'session' | 'batch'
}

export interface GroupDef {
  key: GroupKey
  title: string
  metrics: MetricDef[]
}

const m = (
  key: MetricKey,
  label: string,
  hint: string,
  extra: Partial<Pick<MetricDef, 'direction' | 'unit' | 'scope'>> = {},
): MetricDef => ({ key, label, hint, direction: 1, ...extra })

export const GROUPS: GroupDef[] = [
  {
    key: 'retrieval',
    title: 'Поиск',
    metrics: [
      m('hit_rate', 'Hit Rate@5', 'Есть ли нужный документ среди первых пяти найденных: 1 — есть, 0 — нет'),
      m('mrr', 'MRR', 'Насколько высоко стоит первый нужный документ: 1 — первым, 0,5 — вторым'),
      m('ndcg', 'NDCG@5', 'Качество порядка в первых пяти: чем выше стоят нужные документы, тем лучше'),
      m('context_precision', 'Context Precision', 'Доля нужных фрагментов среди тех, что переданы модели'),
      m('context_recall', 'Context Recall', 'Какая доля нужной информации из эталона попала в контекст'),
      m('context_relevance', 'Context Relevance', 'Насколько переданный контекст относится к вопросу'),
    ],
  },
  {
    key: 'chunking',
    title: 'Чанкинг',
    metrics: [
      m('entity_recall', 'Context Entity Recall', 'Какая доля названий, чисел и терминов из эталона есть в контексте'),
      m('chunk_utilization', 'Chunk Utilization', 'Какая доля переданных фрагментов реально использована в ответе'),
    ],
  },
  {
    key: 'generation',
    title: 'Генерация',
    metrics: [
      m('faithfulness', 'Faithfulness', 'Доля утверждений ответа, которые подтверждены контекстом: 1 — без выдумок'),
      m('answer_relevance', 'Answer Relevance', 'Насколько ответ отвечает именно на заданный вопрос'),
      m('answer_correctness', 'Answer Correctness', 'Совпадение ответа с эталоном по смыслу и фактам'),
    ],
  },
  {
    key: 'robustness',
    title: 'Устойчивость',
    metrics: [
      m('noise_robustness', 'Noise Robustness', 'Остаётся ли ответ верным, если к контексту добавить лишние документы'),
      m(
        'negative_rejection',
        'Negative Rejection',
        'Доля случаев, когда без нужных документов консультант честно отказывается отвечать',
      ),
      m(
        'counterfactual_robustness',
        'Counterfactual Robustness',
        'Доля случаев, когда консультант не поддался ложному факту, подложенному в контекст',
      ),
    ],
  },
  {
    key: 'attribution',
    title: 'Цитирование',
    metrics: [
      m('citation_recall', 'Citation Recall', 'Доля утверждений ответа, у которых есть ссылка на источник'),
      m('citation_precision', 'Citation Precision', 'Доля ссылок, которые действительно подтверждают утверждение'),
    ],
  },
  {
    key: 'end_to_end',
    title: 'Сквозные',
    metrics: [
      m('exact_match', 'Exact Match', 'Ответ совпадает с эталоном слово в слово после нормализации'),
      m('accuracy', 'Accuracy', 'Доля ответов, которые содержат эталонный вывод'),
      m('precision', 'Precision', 'Доля слов ответа, которые есть в эталоне'),
      m('recall', 'Recall', 'Доля слов эталона, которые есть в ответе'),
      m('f1', 'F1', 'Среднее между Precision и Recall по словам'),
      m('bleu', 'BLEU-4', 'Совпадение фраз из четырёх слов между ответом и эталоном'),
      m('rouge_l', 'ROUGE-L', 'Длина самой длинной общей цепочки слов ответа и эталона'),
      m('judge_score', 'LLM-as-a-Judge', 'Оценка ответа моделью-судьёй от 0 до 1'),
    ],
  },
  {
    key: 'system',
    title: 'Система',
    metrics: [
      m('latency_ms', 'Latency', 'Время от вопроса до полного ответа: чем меньше, тем лучше', { direction: -1, unit: 'ms' }),
      m('ttft_ms', 'TTFT', 'Время до первого слова ответа: чем меньше, тем лучше', { direction: -1, unit: 'ms' }),
      m('feedback', 'User Feedback', 'Доля положительных оценок пользователей', { scope: 'session' }),
      m('reformulation_rate', 'Reformulation Rate', 'Как часто пользователь повторяет вопрос другими словами: чем реже, тем лучше', {
        direction: -1,
        scope: 'session',
      }),
    ],
  },
]

export const DEFS: Record<string, MetricDef> = Object.fromEntries(
  GROUPS.flatMap((group) => group.metrics.map((metric) => [metric.key, metric])),
)

/** Метрики, которые считаются для отдельной реплики. */
export const isTurnMetric = (def: MetricDef, group: GroupKey) => group !== 'robustness' && def.scope === undefined

const msFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 })

export function formatMetric(value: number | null | undefined, def?: Pick<MetricDef, 'unit'>): string {
  if (value === null || value === undefined) return '—'
  if (def?.unit === 'ms') return `${msFormat.format(value)} мс`
  return formatRatio(value)
}

export const KIND_LABEL = { model: 'по модели', lexical: 'лексическая' } as const

/** Основное значение: по модели надёжнее, лексическое — запасное. */
export function primaryOf(value: { lexical: number | null; model: number | null } | undefined | null): {
  value: number | null
  kind: 'model' | 'lexical' | null
} {
  if (!value) return { value: null, kind: null }
  if (value.model !== null && value.model !== undefined) return { value: value.model, kind: 'model' }
  if (value.lexical !== null && value.lexical !== undefined) return { value: value.lexical, kind: 'lexical' }
  return { value: null, kind: null }
}

export type Verdict = 'better' | 'worse' | 'even'

export const VERDICT_TEXT: Record<Verdict, string> = {
  better: 'лучше',
  worse: 'хуже',
  even: 'без изменений',
}

/** Разница B − A и вердикт с учётом направления метрики. */
export function compare(a: number, b: number, def: MetricDef): { delta: number; verdict: Verdict } {
  const delta = b - a
  const eps = def.unit === 'ms' ? 1 : 0.005
  if (Math.abs(delta) < eps) return { delta, verdict: 'even' }
  return { delta, verdict: delta * def.direction > 0 ? 'better' : 'worse' }
}

export function formatDelta(delta: number, def: Pick<MetricDef, 'unit'>): string {
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '±'
  return `${sign}${formatMetric(Math.abs(delta), def)}`
}
