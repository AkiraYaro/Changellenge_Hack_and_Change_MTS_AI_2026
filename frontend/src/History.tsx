import { useCallback, useEffect, useState } from 'react'
import { AttachmentList } from './attachments'
import { ApiError, describeError, downloadCsv, downloadSessionsJson, getAdminGaps, getAdminLeads, getAdminSession, getAdminSessions } from './api'
import { CardProgress, CardView } from './CardView'
import { DebugPanel } from './DebugPanel'
import { JudgeMetrics } from './JudgeMetrics'
import { RagSessionSummary } from './RagMetrics'
import { ReportsTab } from './ReportsTab'
import { formatDate, plural } from './format'
import { Link } from './router'
import { SummaryView } from './SummaryView'
import type { AdminSession, AdminSessionItem, Gap, Lead } from './types'

const PAGE_SIZE = 50

function Topbar() {
  return (
    <header className="topbar">
      <div className="topbar__row">
        <Link href="/" className="brand" aria-label="МТС Energytool, на главную">
          <span className="brand__mts">МТС</span>
          <span className="brand__name">Energytool</span>
        </Link>
        <div className="topbar__links">
          <Link href="/chat" className="topbar__quiet">
            Назад в чат
          </Link>
        </div>
      </div>
    </header>
  )
}

function Transcript({ session }: { session: AdminSession }) {
  return (
    <div className="transcript">
      {session.judge_summary && session.judge_summary.judged + session.judge_summary.failed > 0 && (
        <JudgeMetrics summary={session.judge_summary} />
      )}
      {session.metrics_summary && session.metrics_summary.turns > 0 && (
        <RagSessionSummary metrics={session.metrics_summary} defaultOpen />
      )}
      {session.lead && (
        <section className="lead lead--done">
          <h3>Заявка</h3>
          <p>
            <strong>{session.lead.full_name}</strong>, {session.lead.company},{' '}
            <span className="num">{session.lead.phone}</span>
          </p>
          <details className="lead__summary" open>
            <summary>Резюме для менеджера</summary>
            <SummaryView summary={session.lead.summary} />
          </details>
        </section>
      )}
      {session.attachments && session.attachments.length > 0 && (
        <section className="transcript__card" aria-label="Файлы клиента">
          <h3>Файлы клиента</h3>
          <AttachmentList sessionId={session.id} attachments={session.attachments} />
        </section>
      )}
      <section className="transcript__card" aria-label="Карточка клиента">
        <h3>Карточка клиента</h3>
        <CardView card={session.card} />
      </section>
      <div className="feed">
        {session.messages.map((message) => (
          <article key={message.id} className={`msg msg--${message.role}`}>
            <h2 className="msg__meta">
              {message.role === 'user' ? 'Клиент' : 'Консультант'}
              <time dateTime={message.created_at}>{formatDate(message.created_at)}</time>
            </h2>
            <AttachmentList sessionId={session.id} attachments={message.attachments} />
            {message.text && <p className="msg__text">{message.text}</p>}
            {message.trace && (
              <details className="trace">
                <summary>Трасса ответа</summary>
                <DebugPanel debug={message.trace} />
              </details>
            )}
          </article>
        ))}
      </div>
    </div>
  )
}

interface TabProps {
  onFail: (error: unknown) => string
}

function SessionsTab({ onFail, selectedId, onSelect }: TabProps & { selectedId: string | null; onSelect: (id: string | null) => void }) {
  const [items, setItems] = useState<AdminSessionItem[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [session, setSession] = useState<AdminSession | null>(null)
  const [detailError, setDetailError] = useState('')

  const load = useCallback(
    async (offset: number) => {
      setLoading(true)
      setError('')
      try {
        const page = await getAdminSessions(PAGE_SIZE, offset)
        setItems((current) => (offset === 0 ? page.items : [...current, ...page.items]))
        setTotal(page.total)
      } catch (cause) {
        setError(onFail(cause))
      } finally {
        setLoading(false)
      }
    },
    [onFail],
  )

  useEffect(() => {
    void load(0)
  }, [load])

  useEffect(() => {
    setSession(null)
    setDetailError('')
    if (!selectedId) return
    let cancelled = false
    getAdminSession(selectedId)
      .then((data) => {
        if (!cancelled) setSession(data)
      })
      .catch((cause) => {
        if (!cancelled) setDetailError(onFail(cause))
      })
    return () => {
      cancelled = true
    }
  }, [selectedId, onFail])

  return (
    <div className={`split${selectedId ? ' has-selection' : ''}`}>
      <section className="split__list" aria-label="Список сессий">
        {error && (
          <div className="notice notice--error" role="alert">
            <p>{error}</p>
            <button type="button" className="btn" onClick={() => void load(0)}>
              Повторить
            </button>
          </div>
        )}
        {items.length > 0 && <JsonButton onFail={onFail} />}
        {!loading && !error && items.length === 0 && <p className="empty">Пока нет ни одной сессии</p>}
        <ul className="sessions">
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="session"
                aria-current={item.id === selectedId ? 'true' : undefined}
                onClick={() => onSelect(item.id)}
              >
                <span className="session__first">{item.first_message || 'Без вопросов'}</span>
                <span className="session__meta">
                  <time dateTime={item.created_at}>{formatDate(item.created_at)}</time>
                  <span className="num">
                    {item.message_count} {plural(item.message_count, ['реплика', 'реплики', 'реплик'])}
                  </span>
                  {item.has_lead && <span className="tag">Есть заявка</span>}
                </span>
                <CardProgress card={item.card} markers={false} />
              </button>
            </li>
          ))}
        </ul>
        {loading && <p className="status">Загружаю…</p>}
        {!loading && items.length < total && (
          <button type="button" className="btn" onClick={() => void load(items.length)}>
            Показать ещё
          </button>
        )}
      </section>

      <section className="split__detail" aria-label="Переписка сессии">
        {selectedId ? (
          <>
            <button type="button" className="btn btn--small split__back" onClick={() => onSelect(null)}>
              К списку
            </button>
            <JsonButton sessionId={selectedId} onFail={onFail} />
            {detailError && (
              <div className="notice notice--error" role="alert">
                <p>{detailError}</p>
              </div>
            )}
            {!session && !detailError && <p className="status">Загружаю переписку…</p>}
            {session && <Transcript session={session} />}
          </>
        ) : (
          <p className="empty">Выберите сессию слева, чтобы прочитать переписку</p>
        )}
      </section>
    </div>
  )
}

function CsvButton({ kind, onFail }: TabProps & { kind: 'leads' | 'gaps' }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const download = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await downloadCsv(kind)
    } catch (cause) {
      setError(onFail(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="tab-actions">
      <button type="button" className="btn btn--small" onClick={() => void download()} disabled={busy}>
        {busy ? 'Скачиваю…' : 'Скачать CSV'}
      </button>
      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

function JsonButton({ sessionId, onFail }: TabProps & { sessionId?: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const download = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await downloadSessionsJson(sessionId)
    } catch (cause) {
      setError(onFail(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="tab-actions">
      <button type="button" className="btn btn--small" onClick={() => void download()} disabled={busy}>
        {busy ? 'Скачиваю…' : 'Скачать JSON'}
      </button>
      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

function LeadsTab({ onFail, onOpenSession }: TabProps & { onOpenSession: (id: string) => void }) {
  const [leads, setLeads] = useState<Lead[] | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const response = await getAdminLeads()
      setLeads(response.items)
    } catch (cause) {
      setError(onFail(cause))
    }
  }, [onFail])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <>
      <CsvButton kind="leads" onFail={onFail} />
      <div className="leads">
        {error && (
          <div className="notice notice--error" role="alert">
            <p>{error}</p>
            <button type="button" className="btn" onClick={() => void load()}>
              Повторить
            </button>
          </div>
        )}
        {!leads && !error && <p className="status">Загружаю…</p>}
        {leads && leads.length === 0 && <p className="empty">Заявок пока нет</p>}
        {leads?.map((lead) => (
          <article key={lead.id} className="lead-card">
            <header>
              <h2>{lead.full_name}</h2>
              <time dateTime={lead.created_at}>{formatDate(lead.created_at)}</time>
            </header>
            <p className="lead-card__contacts">
              <span className="num">{lead.phone}</span>
              <span>{lead.company}</span>
            </p>
            <CardView card={lead.card} compact />
            <SummaryView summary={lead.summary} />
            {lead.attachments && lead.attachments.length > 0 && (
              <div className="lead-card__files">
                <h3>Файлы клиента</h3>
                <AttachmentList sessionId={lead.session_id} attachments={lead.attachments} />
              </div>
            )}
            <button type="button" className="btn btn--small" onClick={() => onOpenSession(lead.session_id)}>
              Открыть сессию
            </button>
          </article>
        ))}
      </div>
    </>
  )
}

function GapsTab({ onFail, onOpenSession }: TabProps & { onOpenSession: (id: string) => void }) {
  const [gaps, setGaps] = useState<Gap[] | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const response = await getAdminGaps()
      setGaps(response.items)
    } catch (cause) {
      setError(onFail(cause))
    }
  }, [onFail])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <>
      <CsvButton kind="gaps" onFail={onFail} />
      <div className="gaps">
        {error && (
          <div className="notice notice--error" role="alert">
            <p>{error}</p>
            <button type="button" className="btn" onClick={() => void load()}>
              Повторить
            </button>
          </div>
        )}
        {!gaps && !error && <p className="status">Загружаю…</p>}
        {gaps && gaps.length === 0 && (
          <p className="empty">Вопросов без ответа нет: консультант находил материалы на каждый запрос</p>
        )}
        {gaps?.map((gap) => {
          const reformulated = gap.standalone.trim() && gap.standalone.trim() !== gap.question.trim()
          return (
            <article key={gap.id} className="gap">
              <header>
                <time dateTime={gap.created_at}>{formatDate(gap.created_at)}</time>
                <span className={`gap__reason gap__reason--${gap.reason}`}>{gap.reason_label}</span>
              </header>
              <p className="gap__question">{gap.question}</p>
              {reformulated && (
                <p className="gap__standalone">
                  <span>Переформулировано:</span> {gap.standalone}
                </p>
              )}
              <footer>
                <span className="num">
                  Найдено {gap.found} {plural(gap.found, ['фрагмент', 'фрагмента', 'фрагментов'])}
                </span>
                <button type="button" className="btn btn--small" onClick={() => onOpenSession(gap.session_id)}>
                  Открыть сессию
                </button>
              </footer>
            </article>
          )
        })}
      </div>
    </>
  )
}

type TabName = 'leads' | 'sessions' | 'gaps' | 'reports'

const TABS: { name: TabName; label: string }[] = [
  { name: 'leads', label: 'Заявки' },
  { name: 'sessions', label: 'Сессии' },
  { name: 'gaps', label: 'Вопросы без ответа' },
  { name: 'reports', label: 'Отчёты метрик' },
]

function SignInNotice() {
  return (
    <div className="notice notice--error" role="alert">
      <p>Кабинет открыт только после входа на стенд</p>
      <a className="btn" href="/login?next=/history">
        Войти на стенд
      </a>
    </div>
  )
}

export function History() {
  const [tab, setTab] = useState<TabName>('leads')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [signedOut, setSignedOut] = useState(false)

  // 401: вход на стенд не выполнен
  const onFail = useCallback((error: unknown) => {
    if (error instanceof ApiError && error.status === 401) {
      setSignedOut(true)
      return 'Нужен вход на стенд'
    }
    return describeError(error)
  }, [])

  const openSession = (id: string) => {
    setSelectedId(id)
    setTab('sessions')
  }

  return (
    <div className="page">
      <Topbar />
      <main className="history">
        <h1>Кабинет менеджера</h1>
        {signedOut && <SignInNotice />}
        <div className="tabs" role="tablist" aria-label="Разделы кабинета">
          {TABS.map(({ name, label }) => (
            <button
              key={name}
              type="button"
              role="tab"
              id={`tab-${name}`}
              aria-selected={tab === name}
              aria-controls={`panel-${name}`}
              onClick={() => setTab(name)}
            >
              {label}
            </button>
          ))}
        </div>
        <div role="tabpanel" id="panel-leads" aria-labelledby="tab-leads" hidden={tab !== 'leads'}>
          <LeadsTab onFail={onFail} onOpenSession={openSession} />
        </div>
        <div role="tabpanel" id="panel-sessions" aria-labelledby="tab-sessions" hidden={tab !== 'sessions'}>
          <SessionsTab onFail={onFail} selectedId={selectedId} onSelect={setSelectedId} />
        </div>
        <div role="tabpanel" id="panel-gaps" aria-labelledby="tab-gaps" hidden={tab !== 'gaps'}>
          <GapsTab onFail={onFail} onOpenSession={openSession} />
        </div>
        <div role="tabpanel" id="panel-reports" aria-labelledby="tab-reports" hidden={tab !== 'reports'}>
          {tab === 'reports' && <ReportsTab onFail={onFail} />}
        </div>
      </main>
    </div>
  )
}
