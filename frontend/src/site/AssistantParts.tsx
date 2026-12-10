/** Общие части виджета консультанта: сообщения, карточки действий, переключатель действий на странице, плашка возврата. */
import { useId, useSyncExternalStore } from 'react'
import { AttachmentList } from '../attachments'
import { DebugPanel } from '../DebugPanel'
import { FeedbackButtons } from '../RagMetrics'
import type { Feedback } from '../types'
import { subscribeToLocation } from '../router'
import { BlockList } from './blocks/BlockList'
import { ArrowIcon, BackIcon, CloseIcon, MarkerIcon } from './icons'
import { dismissBack, dismissSuggestion, goBack, goTo, hideSource, showSource, showSpotlight, usePageActions } from './pageActions'
import type { StageName } from '../types'
import { STAGE_LABEL } from './useConsultant'
import type { ConsultantMessage } from './useConsultant'

const STAGES: StageName[] = ['analysis', 'search', 'generation']

/** Ожидание ответа: настоящие этапы работы сервера, без выдуманных процентов. */
function Stages({ current }: { current?: StageName }) {
  const at = current ? STAGES.indexOf(current) : -1
  return (
    <div className="msg msg--bot msg--wait" role="status">
      <ol className="stages" aria-label="Что делает консультант">
        {STAGES.map((name, index) => (
          <li key={name} className={index < at ? 'stages__done' : index === at ? 'stages__now' : ''} aria-current={index === at ? 'step' : undefined}>
            <span className="stages__dot" aria-hidden="true" />
            {STAGE_LABEL[name]}
          </li>
        ))}
      </ol>
    </div>
  )
}

export function SpeakingBars() {
  return (
    <span className="bars" aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </span>
  )
}

export function Bubble({
  message,
  onRetry,
  debugMode,
  onRate,
  onAct,
  sessionId,
}: {
  message: ConsultantMessage
  onRetry: (message: ConsultantMessage) => void
  debugMode: boolean
  onRate: (message: ConsultantMessage, value: Feedback) => Promise<void>
  /** Клиент перешёл по ссылке из блока: на телефоне окно закрывается. */
  onAct?: () => void
  /** Нужна для адресов вложений. */
  sessionId?: string | null
}) {
  if (message.role === 'user') {
    return (
      <div className="msg msg--user" data-role="user">
        {sessionId && <AttachmentList sessionId={sessionId} attachments={message.attachments} />}
        {message.text && <p>{message.text}</p>}
      </div>
    )
  }
  if (message.status === 'error') {
    return (
      <div className="msg msg--error" role="alert">
        <p>{message.error ?? 'Консультант не смог ответить'}</p>
        <button type="button" className="asst__link" onClick={() => onRetry(message)}>
          Повторить
        </button>
      </div>
    )
  }
  if (message.status === 'streaming' && !message.text) {
    return <Stages current={message.stage} />
  }
  return (
    <>
      <div className="msg msg--bot" data-role="bot">
        {message.text && <p>{message.text}</p>}
        {message.status === 'done' && message.serverId !== undefined && (
          <FeedbackButtons value={message.feedback ?? null} onRate={(value) => onRate(message, value)} />
        )}
        {debugMode && message.debug && (
          <div className="asst__debug">
            <DebugPanel debug={message.debug} />
          </div>
        )}
      </div>
      {message.blocks && message.blocks.length > 0 && <BlockList blocks={message.blocks} onAct={onAct} />}
    </>
  )
}

const ACTIONS_ON_HINT = 'Консультант показывает подборки, подсвечивает и открывает нужные места страницы'
const ACTIONS_OFF_HINT = 'Только ответы в чате'

/** Переключатель «Действия на странице»: может ли консультант работать с содержимым страницы. */
export function PageActionsSwitch({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  const hintId = useId()
  const hint = checked ? ACTIONS_ON_HINT : ACTIONS_OFF_HINT
  return (
    <label className="switch pactions" title={hint}>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        aria-describedby={hintId}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="switch__track" aria-hidden="true" />
      <span>Действия на странице</span>
      <span id={hintId} className="visually-hidden">
        {hint}
      </span>
    </label>
  )
}

/**
 * Действия из ответа консультанта: перейти на предложенную страницу, показать источник, вернуться.
 * Решение всегда за клиентом: каждое действие — кнопка, у предложения есть «Не нужно».
 */
const trimPath = (path: string) => (path.length > 1 ? path.replace(/\/+$/, '') : path)
const readPath = () => trimPath(window.location.pathname)

export function ActionCards({ onAct }: { onAct?: () => void }) {
  const { suggestion, source, sourceShown, back, spotlight } = usePageActions()
  const path = useSyncExternalStore(subscribeToLocation, readPath, () => '')
  // подсветка на другой странице: отдельная карточка, если переход к ней не предложен
  const spotElsewhere = spotlight && trimPath(spotlight.path) !== path ? spotlight : null
  const spotWithSuggestion = spotElsewhere && suggestion && trimPath(suggestion.path) === trimPath(spotElsewhere.path)
  if (!suggestion && !source && !back && !spotElsewhere) return null

  const act = (run: () => void) => () => {
    run()
    onAct?.()
  }

  return (
    <div className="acts" role="group" aria-label="Действия на странице">
      {suggestion && (
        <div className="act">
          <span className="act__node" aria-hidden="true" />
          <div className="act__body">
            <p className="act__lead">Консультант предлагает перейти</p>
            <p className="act__title">{suggestion.title}</p>
            {spotWithSuggestion && <p className="act__hint">и покажет там: {spotElsewhere.title}</p>}
          </div>
          <div className="act__btns">
            <button type="button" className="btn-line btn-line--small act__go" onClick={act(() => goTo(suggestion))}>
              Открыть страницу
              <ArrowIcon />
              <span className="visually-hidden"> «{suggestion.title}»</span>
            </button>
            <button type="button" className="link-btn act__skip" onClick={dismissSuggestion}>
              Не нужно
            </button>
          </div>
        </div>
      )}
      {spotElsewhere && !spotWithSuggestion && (
        <div className="act">
          <span className="act__node" aria-hidden="true" />
          <div className="act__body">
            <p className="act__lead">Нужное место на другой странице</p>
            <p className="act__title">{spotElsewhere.title}</p>
          </div>
          <div className="act__btns">
            <button type="button" className="btn-line btn-line--small act__go" onClick={act(showSpotlight)}>
              <MarkerIcon />
              Показать на странице
            </button>
          </div>
        </div>
      )}
      {source && (
        <div className="act">
          <span className="act__node" aria-hidden="true" />
          {sourceShown ? (
            <>
              <div className="act__body">
                <p className="act__lead" role="status">
                  Выделено на странице
                </p>
                <p className="act__title">{source.title}</p>
              </div>
              <div className="act__btns">
                <button type="button" className="link-btn act__skip" onClick={hideSource}>
                  Убрать выделение
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="act__body">
                <p className="act__lead">Ответ основан на странице</p>
                <p className="act__title">{source.title}</p>
              </div>
              <div className="act__btns">
                <button type="button" className="btn-line btn-line--small act__go" onClick={act(showSource)}>
                  <MarkerIcon />
                  Показать на странице
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {back && (
        <div className="act act--back">
          <span className="act__node" aria-hidden="true" />
          <div className="act__body">
            <p className="act__lead">Вы ушли со страницы</p>
            <p className="act__title">{back.title}</p>
          </div>
          <div className="act__btns">
            <button type="button" className="btn-line btn-line--small act__go" onClick={act(goBack)}>
              <BackIcon />
              Вернуться
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/** Плавающая плашка у нижнего края: путь назад, пока консультант не вернул клиента сам. */
export function BackPill() {
  const { back } = usePageActions()
  if (!back) return null
  return (
    <div className="backpill" role="group" aria-label="Возврат на прежнюю страницу">
      <button type="button" className="backpill__go" onClick={goBack}>
        <BackIcon />
        <span>Вернуться на «{back.title}»</span>
      </button>
      <button type="button" className="icon-btn backpill__x" aria-label="Скрыть подсказку о возврате" onClick={dismissBack}>
        <CloseIcon />
      </button>
    </div>
  )
}
