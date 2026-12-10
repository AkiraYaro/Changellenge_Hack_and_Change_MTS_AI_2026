import type {
  AdminSession,
  Attachment,
  AdminSessionItem,
  DebugInfo,
  EvalReport,
  EvalReportItem,
  Feedback,
  Gap,
  LeadReason,
  Health,
  JudgeResponse,
  Lead,
  LeadInput,
  LeadResult,
  SessionInfo,
  SessionMetrics,
  StageName,
  StreamEvent,
} from './types'

export class ApiError extends Error {
  status: number
  errors?: Record<string, string>

  constructor(status: number, message: string, errors?: Record<string, string>) {
    super(message)
    this.status = status
    this.errors = errors
  }
}

async function failure(response: Response): Promise<ApiError> {
  let detail = ''
  let errors: Record<string, string> | undefined
  try {
    const body = (await response.json()) as { detail?: unknown; errors?: Record<string, string> }
    if (typeof body.detail === 'string') detail = body.detail
    errors = body.errors
  } catch {
    // тело не JSON — остаёмся с пустым detail
  }
  return new ApiError(response.status, detail, errors)
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  let response: Response
  try {
    response = await fetch(path, init)
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') throw cause
    throw new ApiError(0, 'Нет связи с сервером')
  }
  if (!response.ok) {
    const error = await failure(response)
    // сессия стенда закончилась — на страницу входа (токен менеджера даёт другой detail)
    if (error.status === 401 && error.message === 'Нужен вход на стенд' && window.location.pathname !== '/login') {
      const next = encodeURIComponent(window.location.pathname + window.location.search)
      window.location.assign(`/login?next=${next}`)
    }
    throw error
  }
  return response
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await send(path, init)
  return (await response.json()) as T
}

const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const getHealth = () => json<Health>('/health')

export const getAuthMe = () => json<{ enabled: boolean; login: string | null }>('/api/auth/me')

export const postLogin = (login: string, password: string) =>
  json<{ login: string }>('/api/auth/login', postJson({ login, password }))

export const createSession = () => json<SessionInfo>('/api/sessions', postJson({}))

export const submitLead = (sessionId: string, input: LeadInput) =>
  json<LeadResult>(`/api/sessions/${encodeURIComponent(sessionId)}/lead`, postJson(input))

export const judgeMessage = (sessionId: string, messageId: number) =>
  json<JudgeResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/messages/${messageId}/judge`, {
    method: 'POST',
  })

export const feedbackMessage = (sessionId: string, messageId: number, value: Feedback) =>
  json<{ message_id: number; feedback: Feedback; session_metrics: SessionMetrics }>(
    `/api/sessions/${encodeURIComponent(sessionId)}/messages/${messageId}/feedback`,
    postJson({ value }),
  )

/** Загружает файл к диалогу; Content-Type с границей multipart браузер ставит сам. */
export function uploadAttachment(sessionId: string, file: File): Promise<Attachment> {
  const form = new FormData()
  form.append('file', file)
  return json<Attachment>(`/api/sessions/${encodeURIComponent(sessionId)}/attachments`, { method: 'POST', body: form })
}

export const attachmentUrl = (sessionId: string, id: string) =>
  `/api/sessions/${encodeURIComponent(sessionId)}/attachments/${encodeURIComponent(id)}`

/** Причина отказа при загрузке: текст сервера, а при его отсутствии понятная замена по коду. */
export function describeUploadError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.message) return error.message
    if (error.status === 413) return 'Файл больше 5 МБ'
    if (error.status === 415) return 'Такой тип файла не поддерживается'
    if (error.status === 429) return 'Слишком много файлов, попробуйте позже'
    if (error.status === 404) return 'Диалог не найден, начните новый'
    if (error.status === 0) return 'Нет связи с сервером'
  }
  return 'Не удалось загрузить файл'
}

function parseEvent(name: string, raw: string): StreamEvent | null {
  let data: Record<string, unknown>
  try {
    data = JSON.parse(raw) as Record<string, unknown>
  } catch {
    return null
  }
  switch (name) {
    case 'stage':
      return { type: 'stage', name: data.name as StageName, found: data.found as number | undefined }
    case 'token':
      return { type: 'token', text: String(data.text ?? '') }
    case 'replace':
      return { type: 'replace', text: String(data.text ?? '') }
    case 'ui_action': {
      if (data.type === 'quick_replies') {
        const options = Array.isArray(data.options) ? data.options.map(String).filter(Boolean) : []
        if (options.length === 0) return null
        return { type: 'quick_replies', field: String(data.field ?? ''), options }
      }
      if (data.type === 'voice') return typeof data.on === 'boolean' ? { type: 'voice', on: data.on } : null
      // Блоки проверяет витрина (site/pageBlocks.ts): каталог для проверки не нужен чату.
      if (data.type === 'page_blocks') {
        return Array.isArray(data.blocks) ? { type: 'page_blocks', blocks: data.blocks as unknown[] } : null
      }
      if (data.type !== 'lead_offer') return null
      const prefill = (data.prefill ?? {}) as { phone?: string }
      return {
        type: 'ui_action',
        offer: {
          reason: data.reason as LeadReason,
          open: data.open === true,
          phone: prefill.phone,
        },
      }
    }
    case 'debug':
      return { type: 'debug', debug: data as unknown as DebugInfo }
    case 'done':
      return { type: 'done', messageId: Number(data.message_id), text: String(data.text ?? '') }
    case 'error':
      return { type: 'error', message: String(data.message ?? '') }
    default:
      return null
  }
}

/** Читает SSE через fetch: блоки `event: имя\ndata: json\n\n`. */
export async function streamMessage(
  sessionId: string,
  text: string,
  debug: boolean,
  onEvent: (event: StreamEvent) => void,
  /** Путь страницы витрины: по нему сервис описывает страницу консультанту и выбирает блоки. Чат его не передаёт. */
  pagePath?: string,
  /** «Действия на странице» витрины: false — описание страницы есть, блоков и действий нет. */
  pageActions = true,
  /** Готовые вложения сообщения (до 3); текст при них может быть пустым. */
  attachmentIds: string[] = [],
): Promise<void> {
  const base = pagePath ? { text, debug, page: { path: pagePath, actions: pageActions } } : { text, debug }
  const body = attachmentIds.length > 0 ? { ...base, attachment_ids: attachmentIds } : base
  const response = await send(`/api/sessions/${encodeURIComponent(sessionId)}/messages`, postJson(body))
  if (!response.body) throw new ApiError(0, 'Сервер не вернул поток ответа')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  const flush = (block: string) => {
    let name = 'message'
    const dataLines: string[] = []
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) name = line.slice(6).trim()
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''))
    }
    if (dataLines.length === 0) return
    const event = parseEvent(name, dataLines.join('\n'))
    if (event) onEvent(event)
  }

  try {
    for (;;) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done }).replace(/\r\n?/g, '\n')
      let boundary = buffer.indexOf('\n\n')
      while (boundary !== -1) {
        flush(buffer.slice(0, boundary))
        buffer = buffer.slice(boundary + 2)
        boundary = buffer.indexOf('\n\n')
      }
      if (done) break
    }
    if (buffer.trim()) flush(buffer)
  } catch {
    throw new ApiError(0, 'Соединение прервалось')
  }
}

export const getAdminSessions = (limit: number, offset: number) =>
  json<{ items: AdminSessionItem[]; total: number }>(`/api/admin/sessions?limit=${limit}&offset=${offset}`)

export const getAdminSession = (id: string) => json<AdminSession>(`/api/admin/sessions/${encodeURIComponent(id)}`)

export const getAdminLeads = () => json<{ items: Lead[] }>('/api/admin/leads')

export const evalReports = () => json<{ items: EvalReportItem[] }>('/api/admin/eval-reports')

export const evalReport = (file: string) => json<EvalReport>(`/api/admin/eval-reports/${encodeURIComponent(file)}`)

export const getAdminGaps = (limit = 200) => json<{ items: Gap[] }>(`/api/admin/gaps?limit=${limit}`)

/** Скачивает CSV файлом: ответ приходит с вложением, ссылка на него не открывается в новой вкладке. */
async function saveFile(path: string, filename: string): Promise<void> {
  const response = await send(path)
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

export const downloadCsv = (kind: 'leads' | 'gaps') =>
  saveFile(`/api/admin/${kind}.csv`, kind === 'leads' ? 'leads.csv' : 'knowledge-gaps.csv')

/** Скачивает JSON одной сессии (передан номер) или всех сессий (номер не передан). */
export const downloadSessionsJson = (sessionId?: string) =>
  sessionId
    ? saveFile(`/api/admin/sessions/${encodeURIComponent(sessionId)}/export`, `session-${sessionId.slice(0, 8)}.json`)
    : saveFile('/api/admin/sessions.json', 'sessions.json')

/** Человекочитаемый текст ошибки; для 503 сначала подставляется detail сервера. */
export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 409 && error.message) return error.message
    if (error.status === 429) return 'Слишком много сообщений, подождите минуту'
    if (error.status === 503) return 'Консультант запускается, попробуйте через несколько секунд'
    if (error.status === 0) return error.message
    return error.message || 'Не удалось выполнить запрос'
  }
  return 'Не удалось выполнить запрос'
}
