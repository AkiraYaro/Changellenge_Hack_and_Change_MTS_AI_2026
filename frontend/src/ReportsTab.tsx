import { useCallback, useEffect, useMemo, useState } from 'react'
import { evalReport, evalReports } from './api'
import { formatDate, plural } from './format'
import { Picker } from './Picker'
import { compare, formatDelta, formatMetric, GROUPS, KIND_LABEL, primaryOf, VERDICT_TEXT } from './ragCatalog'
import type { MetricDef } from './ragCatalog'
import type { EvalReport, EvalReportItem, EvalReportSummaryValue, MetricKey } from './types'

interface Props {
  onFail: (error: unknown) => string
}

const MODE_LABEL: Record<EvalReportItem['mode'], string> = {
  retrieval: 'Поиск',
  answers: 'Ответы',
  full: 'Полный прогон',
  dialogues: 'Диалоги с клиентами',
}

const ROW_KEYS: MetricKey[] = ['hit_rate', 'context_precision', 'faithfulness', 'answer_correctness', 'f1']

type Summary = EvalReport['summary']

function presentGroups(...summaries: Summary[]) {
  return GROUPS.map((group) => ({
    ...group,
    metrics: group.metrics.filter((def) => def.scope !== 'session' && summaries.some((s) => s[def.key])),
  })).filter((group) => group.metrics.length > 0)
}

function MetricName({ def }: { def: MetricDef }) {
  return (
    <th scope="row">
      {def.label}
      <span className="rtable__hint">{def.hint}</span>
    </th>
  )
}

function SingleTable({ report }: { report: EvalReport }) {
  const groups = presentGroups(report.summary)
  if (groups.length === 0) return <p className="empty">В отчёте нет значений метрик</p>
  return (
    <>
      {groups.map((group) => {
        const hasP95 = group.metrics.some((def) => report.summary[def.key]?.p95 !== undefined)
        return (
          <section key={group.key} className="rgroup" aria-label={group.title}>
            <h3>{group.title}</h3>
            <div className="scroll-x">
              <table className="rtable">
                <thead>
                  <tr>
                    <th scope="col">Метрика</th>
                    <th scope="col" className="num">
                      {KIND_LABEL.model}
                    </th>
                    <th scope="col" className="num">
                      {KIND_LABEL.lexical}
                    </th>
                    {hasP95 && (
                      <th scope="col" className="num">
                        p95
                      </th>
                    )}
                    <th scope="col" className="num">
                      Замеров
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {group.metrics.map((def) => {
                    const value = report.summary[def.key]
                    return (
                      <tr key={def.key} className={value ? undefined : 'is-muted'}>
                        <MetricName def={def} />
                        <td className="num">{value ? formatMetric(value.model, def) : '—'}</td>
                        <td className="num">{value ? formatMetric(value.lexical, def) : '—'}</td>
                        {hasP95 && <td className="num">{value ? formatMetric(value.p95 ?? null, def) : '—'}</td>}
                        <td className="num">{value?.count ?? '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )
      })}
    </>
  )
}

/** Для сравнения берём один и тот же вид расчёта: по модели, если он есть у обоих отчётов, иначе лексический. */
function comparable(a?: EvalReportSummaryValue, b?: EvalReportSummaryValue) {
  if (!a || !b) return null
  if (a.model !== null && b.model !== null) return { kind: 'model' as const, a: a.model, b: b.model }
  if (a.lexical !== null && b.lexical !== null) return { kind: 'lexical' as const, a: a.lexical, b: b.lexical }
  return null
}

function CompareTable({ a, b }: { a: EvalReport; b: EvalReport }) {
  const groups = presentGroups(a.summary, b.summary)
  if (groups.length === 0) return <p className="empty">В отчётах нет значений метрик</p>
  return (
    <>
      <p className="rnote">
        Разница считается как B − A. Вердикт учитывает направление метрики: для времени лучше меньше, для остальных
        метрик — больше
      </p>
      {groups.map((group) => (
        <section key={group.key} className="rgroup" aria-label={group.title}>
          <h3>{group.title}</h3>
          <div className="scroll-x">
            <table className="rtable">
              <thead>
                <tr>
                  <th scope="col">Метрика</th>
                  <th scope="col" className="num">
                    A
                  </th>
                  <th scope="col" className="num">
                    B
                  </th>
                  <th scope="col" className="num">
                    Разница
                  </th>
                  <th scope="col">Вывод</th>
                </tr>
              </thead>
              <tbody>
                {group.metrics.map((def) => {
                  const pair = comparable(a.summary[def.key], b.summary[def.key])
                  const result = pair ? compare(pair.a, pair.b, def) : null
                  return (
                    <tr key={def.key} className={pair ? undefined : 'is-muted'}>
                      <MetricName def={def} />
                      <td className="num">{pair ? formatMetric(pair.a, def) : '—'}</td>
                      <td className="num">{pair ? formatMetric(pair.b, def) : '—'}</td>
                      <td className={`num${result ? ` verdict verdict--${result.verdict}` : ''}`}>
                        {result ? formatDelta(result.delta, def) : '—'}
                      </td>
                      <td>
                        {result && pair ? (
                          <span className={`verdict verdict--${result.verdict}`}>
                            {VERDICT_TEXT[result.verdict]}
                            <span className="verdict__kind"> · {KIND_LABEL[pair.kind]}</span>
                          </span>
                        ) : (
                          <span className="verdict__kind">нет данных в обоих отчётах</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </>
  )
}

const ROW_LABELS = Object.fromEntries(GROUPS.flatMap((g) => g.metrics).map((d) => [d.key, d.label]))

function RowsTable({ report }: { report: EvalReport }) {
  if (!report.rows || report.rows.length === 0) return null
  const live = report.mode === 'dialogues'
  return (
    <details className="rtable-more">
      <summary>
        По вопросам: {report.rows.length} {plural(report.rows.length, ['строка', 'строки', 'строк'])}
      </summary>
      <div className="scroll-x rtable-rows">
        <table className="rtable">
          <thead>
            <tr>
              <th scope="col">{live ? 'Сообщение' : 'Вопрос'}</th>
              {live && <th scope="col">Вопрос клиента</th>}
              {ROW_KEYS.map((key) => (
                <th key={key} scope="col" className="num">
                  {ROW_LABELS[key]}
                </th>
              ))}
              <th scope="col" className="num">
                Ошибки
              </th>
            </tr>
          </thead>
          <tbody>
            {report.rows.map((row) => (
              <tr key={String(row.id)}>
                <th scope="row" className="num">
                  {row.id}
                </th>
                {live && (
                  <td className="rtable__question" title={row.question}>
                    {row.question}
                  </td>
                )}
                {ROW_KEYS.map((key) => (
                  <td key={key} className="num">
                    {formatMetric(primaryOf(row.metrics?.[key]).value)}
                  </td>
                ))}
                <td className="num">{Array.isArray(row.errors) ? row.errors.length : row.errors ? 1 : 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

function ReportHead({ report, label }: { report: EvalReport; label?: string }) {
  const settings = Object.entries(report.settings ?? {})
  return (
    <header className="rhead">
      <h2>
        {label && <span className="rhead__tag">{label}</span>}
        {report.name}
      </h2>
      <p className="rhead__meta">
        {MODE_LABEL[report.mode] ?? report.mode} · {formatDate(report.created)} · {report.questions}{' '}
        {plural(report.questions, ['вопрос', 'вопроса', 'вопросов'])}
        {report.mode === 'dialogues' ? ' · обновляется при открытии' : ` · ${Math.round(report.seconds)} с`}
      </p>
      {settings.length > 0 && (
        <details className="rhead__settings">
          <summary>Настройки прогона</summary>
          <dl>
            {settings.map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd className="mono-wrap">{typeof value === 'string' ? value : JSON.stringify(value)}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </header>
  )
}

export function ReportsTab({ onFail }: Props) {
  const [items, setItems] = useState<EvalReportItem[] | null>(null)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [other, setOther] = useState('')
  const [loaded, setLoaded] = useState<Record<string, EvalReport>>({})
  const [detailError, setDetailError] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const response = await evalReports()
      setItems(response.items)
      setSelected((current) => current ?? response.items[0]?.file ?? null)
    } catch (cause) {
      setError(onFail(cause))
    }
  }, [onFail])

  useEffect(() => {
    void load()
  }, [load])

  const filesKey = [selected, other].filter(Boolean).join('|')
  useEffect(() => {
    let cancelled = false
    setDetailError('')
    for (const file of filesKey.split('|').filter(Boolean)) {
      evalReport(file)
        .then((report) => {
          if (!cancelled) setLoaded((current) => ({ ...current, [file]: report }))
        })
        .catch((cause) => {
          if (!cancelled) setDetailError(onFail(cause))
        })
    }
    return () => {
      cancelled = true
    }
  }, [filesKey, onFail])

  const options = useMemo(
    () => [
      { value: '', label: 'Без сравнения' },
      ...(items ?? [])
        .filter((item) => item.file !== selected)
        .map((item) => ({ value: item.file, label: item.name, hint: formatDate(item.created) })),
    ],
    [items, selected],
  )

  const report = selected ? loaded[selected] : undefined
  const second = other ? loaded[other] : undefined

  const select = (file: string) => {
    setSelected(file)
    if (other === file) setOther('')
  }

  return (
    <div className="reports">
      {error && (
        <div className="notice notice--error" role="alert">
          <p>{error}</p>
          <button type="button" className="btn" onClick={() => void load()}>
            Повторить
          </button>
        </div>
      )}
      {!items && !error && <p className="status">Загружаю…</p>}
      {items && items.length === 0 && (
        <div className="empty reports__empty">
          <p>Отчётов пока нет</p>
          <p>
            Их создаёт пакетная оценка: запустите <code>python evaluation/rag_eval.py</code>, отчёт появится в папке{' '}
            <code>runs/</code>, а здесь — после обновления страницы.
          </p>
        </div>
      )}
      {items && items.length > 0 && (
        <div className="split">
          <section className="split__list" aria-label="Список отчётов">
            <ul className="sessions">
              {items.map((item) => (
                <li key={item.file}>
                  <button
                    type="button"
                    className="session"
                    aria-current={item.file === selected ? 'true' : undefined}
                    onClick={() => select(item.file)}
                  >
                    <span className="session__first">{item.name}</span>
                    <span className="session__meta">
                      <span className="tag">{MODE_LABEL[item.mode] ?? item.mode}</span>
                      <time dateTime={item.created}>{formatDate(item.created)}</time>
                      <span className="num">
                        {item.questions} {plural(item.questions, ['вопрос', 'вопроса', 'вопросов'])}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section className="split__detail reports__detail" aria-label="Метрики отчёта">
            {detailError && (
              <div className="notice notice--error" role="alert">
                <p>{detailError}</p>
              </div>
            )}
            {!report && !detailError && <p className="status">Загружаю отчёт…</p>}
            {report && (
              <>
                <ReportHead report={report} label={second ? 'A' : undefined} />
                {items.length > 1 && <Picker label="Сравнить с" value={other} options={options} onChange={setOther} />}
                {second && <ReportHead report={second} label="B" />}
                {other && !second && !detailError && <p className="status">Загружаю отчёт для сравнения…</p>}
                {second ? <CompareTable a={report} b={second} /> : <SingleTable report={report} />}
                {!second && <RowsTable report={report} />}
              </>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
