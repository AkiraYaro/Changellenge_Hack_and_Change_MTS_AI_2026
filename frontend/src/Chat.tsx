import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ApiError, createSession, describeError, feedbackMessage, getHealth, judgeMessage, streamMessage } from './api'
import { AttachButton, AttachmentList, AttachmentTray, DropOverlay, pasteFiles, useAttachments, useFileDrop } from './attachments'
import { DebugPanel } from './DebugPanel'
import { useDebugSetting } from './debugSetting'
import { plural } from './format'
import { JudgeMetrics } from './JudgeMetrics'
import { LeadCard } from './LeadCard'
import { FeedbackButtons, RagSessionSummary } from './RagMetrics'
import { Link } from './router'
import type {
  Attachment,
  DebugInfo,
  Feedback,
  JudgeState,
  JudgeSummary,
  LeadOffer,
  LeadResult,
  SessionMetrics,
  StageName,
  StreamEvent,
} from './types'

const MAX_LENGTH = 2000
const COUNTER_FROM = 1500

const SUGGESTIONS = [
  'Выросли счета за электричество, что проверить?',
  'Подойдёт ли нам солнечная станция?',
  'Как найти потери в сети?',
  'Можно ли выйти на оптовый рынок?',
]

const STAGE_LABEL: Record<StageName, string> = {
  analysis: 'Разбираю вопрос',
  search: 'Ищу в базе знаний',
  generation: 'Формулирую ответ',
}

interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  status: 'streaming' | 'done' | 'error'
  stage?: StageName
  found?: number
  debug?: DebugInfo
  serverId?: number
  judge?: JudgeState
  feedback?: Feedback
  error?: string
  retryText?: string
  /** Вложения для повтора: только если запрос не дошёл до сервера. */
  retryAttachments?: Attachment[]
  attachments?: Attachment[]
  quickReplies?: string[]
}

const isUnsure = (option: string) => option.trim().toLowerCase().startsWith('не знаю')

let counter = 0
const nextId = () => `m${++counter}`

function fragmentsText(found: number): string {
  return `нашёл ${found} ${plural(found, ['фрагмент', 'фрагмента', 'фрагментов'])}`
}

async function describeSendError(error: unknown): Promise<string> {
  const base = describeError(error)
  if (error instanceof ApiError && error.status === 503) {
    try {
      const health = await getHealth()
      if ((health.status === 'no_knowledge_base' || health.status === 'error') && health.detail) {
        return `${base}. ${health.detail}`
      }
    } catch {
      // /health недоступен — достаточно базового текста
    }
  }
  return base
}

export function Chat() {
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [sessionError, setSessionError] = useState('')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [debugMode, toggleDebug] = useDebugSetting()

  const [judgeSummary, setJudgeSummary] = useState<JudgeSummary | null>(null)
  const [sessionMetrics, setSessionMetrics] = useState<SessionMetrics | null>(null)

  const [offer, setOffer] = useState<LeadOffer | null>(null)
  const [leadOpen, setLeadOpen] = useState(false)
  const [focusSignal, setFocusSignal] = useState(0)
  const [leadResult, setLeadResult] = useState<LeadResult | null>(null)
  // сообщение, после которого отправлена заявка: подтверждение остаётся на своём месте
  const [leadAnchor, setLeadAnchor] = useState<string | null>(null)

  const attachments = useAttachments(sessionId)
  const { dragging, dropProps } = useFileDrop((files) => {
    if (sessionId) attachments.add(files)
  })

  const epoch = useRef(0)
  const started = useRef(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLElement>(null)
  const stickRef = useRef(true)

  const startSession = useCallback(async () => {
    const mine = ++epoch.current
    setSessionId(null)
    setSessionError('')
    setMessages([])
    setDraft('')
    setBusy(false)
    setOffer(null)
    setLeadOpen(false)
    setLeadResult(null)
    setLeadAnchor(null)
    setJudgeSummary(null)
    setSessionMetrics(null)
    try {
      const session = await createSession()
      if (mine !== epoch.current) return
      setSessionId(session.id)
      setMessages([{ id: nextId(), role: 'assistant', text: session.greeting, status: 'done' }])
    } catch (error) {
      if (mine !== epoch.current) return
      setSessionError(await describeSendError(error))
    }
  }, [])

  useEffect(() => {
    if (started.current) return
    started.current = true
    void startSession()
  }, [startSession])

  // высота липкой панели ввода нужна, чтобы конец ленты останавливался над ней
  useEffect(() => {
    const footer = composerRef.current
    if (!footer) return
    const sync = () => document.documentElement.style.setProperty('--composer-h', `${footer.offsetHeight}px`)
    sync()
    const observer = new ResizeObserver(sync)
    observer.observe(footer)
    return () => observer.disconnect()
  }, [])

  // запоминаем, был ли читатель у конца ленты до прихода нового содержимого
  useEffect(() => {
    const update = () => {
      const doc = document.documentElement
      stickRef.current = doc.scrollHeight - window.scrollY - window.innerHeight < 160
    }
    update()
    window.addEventListener('scroll', update, { passive: true })
    return () => window.removeEventListener('scroll', update)
  }, [])

  const scrollToEnd = () => endRef.current?.scrollIntoView({ block: 'end' })

  // новые сообщения, этапы и отладочные данные: следим за хвостом, не вырывая читателя из середины
  useEffect(() => {
    const last = messages[messages.length - 1]
    if (stickRef.current || last?.role === 'user') scrollToEnd()
  }, [messages, debugMode, offer])

  // явные действия клиента с заявкой: форма открылась или стала подтверждением
  useEffect(() => {
    if (!leadOpen && !leadResult) return
    const frame = requestAnimationFrame(scrollToEnd)
    return () => cancelAnimationFrame(frame)
  }, [leadOpen, leadResult, focusSignal])

  const patch = useCallback((id: string, change: (message: ChatMessage) => ChatMessage) => {
    setMessages((list) => list.map((message) => (message.id === id ? change(message) : message)))
  }, [])

  const runJudge = useCallback(
    async (assistantId: string, serverId: number) => {
      if (!sessionId) return
      const mine = epoch.current
      patch(assistantId, (m) => ({ ...m, judge: { status: 'pending' } }))
      try {
        const response = await judgeMessage(sessionId, serverId)
        if (mine !== epoch.current) return
        patch(assistantId, (m) => ({
          ...m,
          judge: { status: 'done', result: response.judge },
          debug: m.debug
            ? {
                ...m.debug,
                metrics: response.metrics ?? m.debug.metrics,
                metrics_error: response.metrics_error ?? null,
              }
            : m.debug,
        }))
        setJudgeSummary(response.session)
        if (response.session_metrics) setSessionMetrics(response.session_metrics)
      } catch (error) {
        if (mine !== epoch.current) return
        patch(assistantId, (m) => ({ ...m, judge: { status: 'error', message: describeError(error) } }))
      }
    },
    [sessionId, patch],
  )

  const rate = useCallback(
    async (assistantId: string, serverId: number, value: Feedback) => {
      if (!sessionId) return
      const mine = epoch.current
      const response = await feedbackMessage(sessionId, serverId, value)
      if (mine !== epoch.current) return
      patch(assistantId, (m) => ({ ...m, feedback: response.feedback }))
      setSessionMetrics(response.session_metrics)
    },
    [sessionId, patch],
  )

  const deliver = useCallback(
    async (text: string, assistantId: string, files: Attachment[]) => {
      if (!sessionId) return
      const mine = epoch.current
      const alive = () => mine === epoch.current
      let finished = false

      const handle = (event: StreamEvent) => {
        if (!alive()) return
        switch (event.type) {
          case 'stage':
            patch(assistantId, (m) => ({ ...m, stage: event.name, found: event.found ?? m.found }))
            break
          case 'token':
            patch(assistantId, (m) => ({ ...m, text: m.text + event.text }))
            break
          case 'replace':
            patch(assistantId, (m) => ({ ...m, text: event.text }))
            break
          case 'ui_action':
            setOffer(event.offer)
            if (event.offer.open) setLeadOpen(true)
            break
          case 'quick_replies':
            patch(assistantId, (m) => ({ ...m, quickReplies: event.options }))
            break
          case 'debug':
            patch(assistantId, (m) => ({ ...m, debug: event.debug }))
            break
          case 'done':
            finished = true
            patch(assistantId, (m) => ({
              ...m,
              text: event.text,
              status: 'done',
              serverId: Number.isFinite(event.messageId) ? event.messageId : undefined,
            }))
            if (debugMode && Number.isFinite(event.messageId)) void runJudge(assistantId, event.messageId)
            break
          case 'error':
            finished = true
            patch(assistantId, (m) => ({
              ...m,
              status: 'error',
              error: event.message || 'Консультант не смог ответить',
              retryText: text,
              retryAttachments: [],
            }))
            break
        }
      }

      try {
        await streamMessage(sessionId, text, debugMode, handle, undefined, true, files.map((file) => file.id))
        if (!finished && alive()) {
          patch(assistantId, (m) => ({ ...m, status: 'error', error: 'Ответ оборвался', retryText: text, retryAttachments: [] }))
        }
      } catch (error) {
        const message = await describeSendError(error)
        // файлы остаются у сообщения, только если запрос не дошёл до сервера
        const unsent = error instanceof ApiError && (error.status === 0 || error.status >= 500)
        if (alive()) {
          patch(assistantId, (m) => ({ ...m, status: 'error', error: message, retryText: text, retryAttachments: unsent ? files : [] }))
        }
      } finally {
        if (alive()) {
          setBusy(false)
          inputRef.current?.focus({ preventScroll: true })
        }
      }
    },
    [sessionId, debugMode, patch, runJudge],
  )

  // withFiles: быстрые ответы и примеры вопросов уходят без черновых вложений
  const submit = (raw: string, withFiles = false) => {
    const text = raw.trim()
    const files = withFiles ? attachments.ready : []
    if ((!text && files.length === 0) || busy || !sessionId) return
    if (withFiles && attachments.uploading) return
    const assistantId = nextId()
    setMessages((list) => [
      ...list,
      { id: nextId(), role: 'user', text, status: 'done', attachments: files },
      { id: assistantId, role: 'assistant', text: '', status: 'streaming' },
    ])
    setDraft('')
    if (withFiles) attachments.clear()
    setBusy(true)
    void deliver(text, assistantId, files)
  }

  const retry = (failed: ChatMessage) => {
    if (busy || failed.retryText === undefined) return
    const assistantId = nextId()
    setMessages((list) => [
      ...list.filter((m) => m.id !== failed.id),
      { id: assistantId, role: 'assistant', text: '', status: 'streaming' },
    ])
    setBusy(true)
    void deliver(failed.retryText, assistantId, failed.retryAttachments ?? [])
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit(draft, true)
    }
  }

  const openLead = () => {
    if (!sessionId) return
    setLeadOpen(true)
    setFocusSignal((n) => n + 1)
  }

  const pendingJudges = messages.filter((m) => m.judge?.status === 'pending').length
  const lastId = messages[messages.length - 1]?.id
  const hasUserMessages = messages.some((m) => m.role === 'user')
  const showLead = Boolean(sessionId) && (offer !== null || leadOpen || leadResult !== null)

  const anchored = leadResult !== null && leadAnchor !== null && messages.some((m) => m.id === leadAnchor)
  const leadCard = sessionId ? (
    <LeadCard
      sessionId={sessionId}
      offer={offer}
      open={leadOpen}
      focusSignal={focusSignal}
      result={leadResult}
      debugMode={debugMode}
      onOpen={openLead}
      onClose={() => setLeadOpen(false)}
      onSuccess={(result) => {
        setLeadAnchor(messages[messages.length - 1]?.id ?? null)
        setLeadResult(result)
        setLeadOpen(false)
      }}
    />
  ) : null

  return (
    <div className="page chat" {...dropProps}>
      <DropOverlay show={dragging} page />
      <header className="topbar">
        <div className="topbar__row">
          <Link href="/" className="brand" aria-label="МТС Energytool, консультант">
            <span className="brand__mts">МТС</span>
            <span className="brand__name">Energytool</span>
          </Link>
          <Link href="/history" className="topbar__quiet">
            Кабинет<span className="hide-s"> менеджера</span>
          </Link>
        </div>
        <div className="toolbar">
          <label className="switch">
            <input
              type="checkbox"
              role="switch"
              checked={debugMode}
              onChange={(event) => toggleDebug(event.target.checked)}
            />
            <span className="switch__track" aria-hidden="true" />
            <span>Режим отладки</span>
          </label>
          <div className="toolbar__actions">
            <button type="button" className="btn" onClick={() => void startSession()}>
              Новый диалог
            </button>
            <button type="button" className="btn btn--primary" onClick={openLead} disabled={!sessionId} aria-label="Связаться с менеджером">
              Связаться<span className="hide-s"> с менеджером</span>
            </button>
          </div>
        </div>
      </header>

      <main className="chat__main">
        {debugMode && <JudgeMetrics summary={judgeSummary} pending={pendingJudges} sticky />}
        {debugMode && <RagSessionSummary metrics={sessionMetrics} />}
        {!hasUserMessages && (
          <div className="intro">
            <h1>Расскажите о задаче по электроэнергии</h1>
            <p>Подскажем, с чего начать: учёт, потери, солнечная станция, выход на оптовый рынок</p>
          </div>
        )}

        {sessionError && (
          <div className="notice notice--error" role="alert">
            <p>{sessionError}</p>
            <button type="button" className="btn" onClick={() => void startSession()}>
              Повторить
            </button>
          </div>
        )}
        {!sessionId && !sessionError && (
          <p className="status" role="status">
            Подключаю консультанта…
          </p>
        )}

        <div className="feed" aria-live="polite" aria-busy={busy} aria-label="Переписка">
          {messages.map((message) => (
            <Fragment key={message.id}>
            <article className={`msg msg--${message.role}`}>
              <h2 className="visually-hidden">{message.role === 'user' ? 'Вы' : 'Консультант'}</h2>
              {message.status === 'streaming' && (
                <p className="msg__status">
                  <span className="msg__pulse" aria-hidden="true" />
                  {message.stage ? STAGE_LABEL[message.stage] : 'Принял вопрос'}
                  {message.stage === 'generation' && message.found !== undefined && ` · ${fragmentsText(message.found)}`}
                </p>
              )}
              {sessionId && <AttachmentList sessionId={sessionId} attachments={message.attachments} />}
              {message.text && <p className="msg__text">{message.text}</p>}
              {message.status === 'error' && (
                <div className="notice notice--error" role="alert">
                  <p>{message.error}</p>
                  {message.retryText !== undefined && (
                    <button type="button" className="btn" onClick={() => retry(message)} disabled={busy}>
                      Повторить
                    </button>
                  )}
                </div>
              )}
              {message.role === 'assistant' && message.status === 'done' && message.serverId !== undefined && (
                <FeedbackButtons
                  value={message.feedback ?? null}
                  onRate={(value) => rate(message.id, message.serverId as number, value)}
                />
              )}
              {message.id === lastId && message.status === 'done' && message.quickReplies && (
                <div className="quick" role="group" aria-label="Варианты ответа">
                  {message.quickReplies.map((option) => (
                    <button
                      key={option}
                      type="button"
                      className={`quick__chip${isUnsure(option) ? ' quick__chip--quiet' : ''}`}
                      onClick={() => submit(option)}
                      disabled={busy}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              )}
              {debugMode && message.debug && <DebugPanel
                  debug={message.debug}
                  judge={message.judge}
                  onJudge={
                    message.serverId !== undefined && message.status === 'done'
                      ? () => void runJudge(message.id, message.serverId as number)
                      : undefined
                  }
                />}
            </article>
            {anchored && message.id === leadAnchor && leadCard}
            </Fragment>
          ))}

          {showLead && sessionId && !anchored && leadCard}
          <div ref={endRef} />
        </div>
      </main>

      <footer className="composer" ref={composerRef}>
        <div className="composer__inner">
          {!hasUserMessages && sessionId && attachments.items.length === 0 && (
            <ul className="suggestions" aria-label="Примеры вопросов">
              {SUGGESTIONS.map((question) => (
                <li key={question}>
                  <button type="button" className="suggestion" onClick={() => submit(question)} disabled={busy}>
                    {question}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <AttachmentTray attachments={attachments} />
          <form
            className="composer__form"
            onSubmit={(event) => {
              event.preventDefault()
              submit(draft, true)
            }}
          >
            <AttachButton onFiles={attachments.add} disabled={!sessionId || attachments.full} />
            <label htmlFor="message" className="visually-hidden">
              Ваш вопрос
            </label>
            <textarea
              id="message"
              ref={inputRef}
              rows={2}
              value={draft}
              maxLength={MAX_LENGTH}
              placeholder="Напишите вопрос своими словами"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onKeyDown}
              onPaste={(event) => pasteFiles(event, attachments.add)}
              disabled={!sessionId}
            />
            <button type="submit" className="btn btn--primary" disabled={busy || !sessionId || attachments.uploading || (!draft.trim() && attachments.ready.length === 0)}>
              Отправить
            </button>
          </form>
          <p className="composer__hint">
            <span>Enter — отправить, Shift+Enter — новая строка</span>
            {draft.length >= COUNTER_FROM && (
              <span className={`num${draft.length >= MAX_LENGTH ? ' is-limit' : ''}`}>
                {draft.length} / {MAX_LENGTH}
              </span>
            )}
          </p>
        </div>
      </footer>
    </div>
  )
}
