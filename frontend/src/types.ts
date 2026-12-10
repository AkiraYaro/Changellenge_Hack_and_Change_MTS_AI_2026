export interface Health {
  status: 'ready' | 'warming' | 'no_knowledge_base' | 'error'
  chunks: number
  dense: boolean
  model_configured: boolean
  detail: string
}

export interface SessionInfo {
  id: string
  created_at: string
  greeting: string
}

/** Вложение диалога: файл, загруженный клиентом к сообщению. */
export interface Attachment {
  id: string
  name: string
  mime: string
  size: number
  kind: 'image' | 'document'
}

export type StageName = 'analysis' | 'search' | 'generation'
export type LeadReason = 'request' | 'no_answer' | 'pricing' | 'qualified'

export interface CardField {
  key: string
  label: string
  value: string
  source: 'rules' | 'model'
}

export interface CardView {
  fields: CardField[]
  known: number
  total: number
  key_fields: { key: string; label: string; known: boolean }[]
  ask: { key: string; label: string } | null
  unknown: { key: string; label: string }[]
  private: boolean
  qualified: boolean
}

export interface JudgeResult {
  score: number | null
  rounds: [number | null, number | null]
  reasons: [string, string]
  label: string
  baseline: string
  reference: 'golden' | 'knowledge'
  reference_label: string
  golden: string | null
  judge_model: string
  duration_ms: number
}

export interface JudgeSummary {
  match_rate: number
  win_rate: number
  score: number
  wins: number
  losses: number
  draws: number
  judged: number
  failed: number
}

export type JudgeState =
  | { status: 'pending' }
  | { status: 'done'; result: JudgeResult }
  | { status: 'error'; message: string }

export type MetricKey =
  | 'hit_rate'
  | 'mrr'
  | 'ndcg'
  | 'context_precision'
  | 'context_recall'
  | 'context_relevance'
  | 'entity_recall'
  | 'chunk_utilization'
  | 'faithfulness'
  | 'answer_relevance'
  | 'answer_correctness'
  | 'noise_robustness'
  | 'negative_rejection'
  | 'counterfactual_robustness'
  | 'citation_recall'
  | 'citation_precision'
  | 'exact_match'
  | 'accuracy'
  | 'precision'
  | 'recall'
  | 'f1'
  | 'bleu'
  | 'rouge_l'
  | 'judge_score'
  | 'latency_ms'
  | 'ttft_ms'
  | 'feedback'
  | 'reformulation_rate'

/** reason — почему метрика недоступна (текст сервера). */
export interface MetricValue {
  lexical: number | null
  model: number | null
  reason?: string
}

export type TurnMetrics = Partial<Record<MetricKey, MetricValue>>

export type Feedback = 'up' | 'down' | null

export interface Stats {
  mean: number | null
  p50: number | null
  p95: number | null
  count: number
}

export interface SessionMetrics {
  turns: number
  metrics: Partial<Record<MetricKey, { lexical: number | null; model: number | null; count: number }>>
  latency_ms: Stats
  ttft_ms: Stats
  feedback: { likes: number; dislikes: number; rate: number | null }
  reformulation_rate: number | null
}

export interface DebugInfo {
  total_ms: number
  first_token_ms: number | null
  timings: { analysis?: number; search?: number; rerank?: number; generation?: number }
  standalone: string
  queries: string[]
  sources: { doc: string; section: string; score: number }[]
  used_dense: boolean
  used_rerank: boolean
  retried: boolean
  fallback: boolean
  card?: CardView
  judge?: JudgeResult
  hit_ids?: number[]
  context_ids?: number[]
  metrics?: TurnMetrics | null
  metrics_error?: string | null
  feedback?: Feedback
}

export interface JudgeResponse {
  message_id: number
  judge: JudgeResult
  session: JudgeSummary
  metrics?: TurnMetrics
  metrics_error?: string | null
  session_metrics?: SessionMetrics
}

export interface EvalReportItem {
  file: string
  name: string
  mode: 'retrieval' | 'answers' | 'full' | 'dialogues'
  created: string
  questions: number
  settings: Record<string, unknown>
}

export interface EvalReportSummaryValue {
  lexical: number | null
  model: number | null
  count: number
  p50?: number | null
  p95?: number | null
}

export interface EvalReportRow {
  id: string | number
  hit_ids?: number[]
  context_ids?: number[]
  metrics?: TurnMetrics
  answer?: string
  errors?: unknown
  /** Только у отчёта по диалогам: вопрос клиента (скрытый от персональных данных) и откуда он. */
  question?: string
  session_id?: string
  message_id?: number
  created_at?: string
}

export interface EvalReport {
  name: string
  mode: 'retrieval' | 'answers' | 'full' | 'dialogues'
  created: string
  questions: number
  settings: Record<string, unknown>
  seconds: number
  summary: Partial<Record<MetricKey, EvalReportSummaryValue>>
  rows: EvalReportRow[]
  robustness_rows?: EvalReportRow[]
}

export interface Summary {
  client: string
  task: string
  parameters: string[]
  products: { name: string; reason: string }[]
  explained: string[]
  open_questions: string[]
  next_step: string
  source: 'model' | 'rules'
}

export interface LeadInput {
  full_name: string
  phone: string
  company: string
}

export type LeadField = keyof LeadInput

export interface LeadResult {
  id: number
  phone: string
  summary: Summary
}

export interface Lead {
  id: number
  session_id: string
  created_at: string
  full_name: string
  phone: string
  company: string
  summary: Summary
  card: CardView
  attachments?: Attachment[]
}

export interface LeadOffer {
  reason: LeadReason
  open: boolean
  phone?: string
}

export interface AdminSessionItem {
  id: string
  created_at: string
  updated_at: string
  message_count: number
  has_lead: boolean
  first_message: string
  card: CardView
}

export interface AdminMessage {
  id: number
  role: 'user' | 'assistant'
  text: string
  created_at: string
  trace: DebugInfo | null
  attachments?: Attachment[]
}

export interface AdminSession {
  id: string
  created_at: string
  messages: AdminMessage[]
  lead: Lead | null
  card: CardView
  judge_summary: JudgeSummary
  metrics_summary?: SessionMetrics
  attachments?: Attachment[]
}

export interface Gap {
  id: number
  session_id: string
  message_id: number
  created_at: string
  question: string
  standalone: string
  found: number
  reason: 'model_unavailable' | 'not_in_kb'
  reason_label: string
}

/** Ссылка блока `links`: страница и, по желанию, одно место на ней (элемент, фраза или заголовок раздела). */
export interface PlaceLinkItem {
  path: string
  title: string
  target?: string
  quote?: string
  section?: string
}

/** Блоки консультанта витрины (в окне консультанта под ответом); набор закрыт, схема — `backend/page_blocks.py`. */
export type PageBlock =
  | { kind: 'products'; title: string; keys: string[]; filter: boolean }
  | { kind: 'hide_products'; keys: string[] }
  | { kind: 'bar_chart'; title: string; unit: string; items: { label: string; value: number }[]; note: string | null }
  | { kind: 'progress'; title: string; items: { label: string; value: number; max: number; unit: string }[] }
  | { kind: 'table'; title: string; columns: string[]; rows: { label: string; values: string[] }[] }
  | { kind: 'checklist'; title: string; items: string[] }
  | { kind: 'term'; term: string; text: string }
  | { kind: 'links'; title: string; items: PlaceLinkItem[] }
  | { kind: 'reset' }
  // действия на странице: не более одного каждого вида в ответе
  | { kind: 'navigate'; path: string; title: string; auto: boolean }
  | { kind: 'highlight'; path: string; title: string; quote: string }
  | { kind: 'tour' }
  /** Подсветка элемента страницы: метка `data-tour` или `product:<ключ>` — карточка товара в магазине. */
  | { kind: 'spotlight'; path: string; target: string; title: string; text: string }

export type PageAction = Extract<
  PageBlock,
  { kind: 'navigate' } | { kind: 'highlight' } | { kind: 'tour' } | { kind: 'spotlight' }
>

export type StreamEvent =
  /** Сырые блоки от сервиса: проверяет и показывает витрина. */
  | { type: 'page_blocks'; blocks: unknown[] }
  | { type: 'stage'; name: StageName; found?: number }
  | { type: 'token'; text: string }
  | { type: 'replace'; text: string }
  | { type: 'ui_action'; offer: LeadOffer }
  /** Озвучка по просьбе клиента: включить или выключить. */
  | { type: 'voice'; on: boolean }
  | { type: 'quick_replies'; field: string; options: string[] }
  | { type: 'debug'; debug: DebugInfo }
  | { type: 'done'; messageId: number; text: string }
  | { type: 'error'; message: string }
