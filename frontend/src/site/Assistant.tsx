import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { KeyboardEvent } from 'react'
import { AttachButton, AttachmentTray, DropOverlay, pasteFiles, useAttachments, useFileDrop } from '../attachments'
import { useDebugSetting } from '../debugSetting'
import { LeadCard } from '../LeadCard'
import type { LeadResult } from '../types'
import { ActionCards, BackPill, Bubble, PageActionsSwitch, SpeakingBars } from './AssistantParts'
import { subscribeToAsk, subscribeToShowBlocks } from './assistantBus'
import './devBlocks'
import { ASSISTANT_SUGGESTIONS } from './content'
import { setDock } from './dock'
import { BackIcon, ChatIcon, ChevronIcon, CloseIcon, CollapseIcon, ExpandIcon, MicIcon, RestartIcon, SendIcon, SpeakerIcon, StopIcon } from './icons'
import { onPlaceShown, usePageActions } from './pageActions'
import { setPageActionsOn, usePageActionsOn } from './pageActionsSetting'
import { useTour } from './tour'
import { useConsultant } from './useConsultant'
import { useSpeechInput, useSpeechOutput } from './voice'

const VOICE_KEY = 'energytool.site.voice'
const EXPANDED_KEY = 'energytool.site.assistant-expanded'
const MAX_LENGTH = 2000

const NARROW = '(max-width: 639.98px)'
const isNarrow = () => window.matchMedia(NARROW).matches
const WIDE = '(min-width: 1024px)'
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Ширина телефона: окно и так на весь экран, кнопки «Развернуть» нет. */
function useNarrow(): boolean {
  return useSyncExternalStore(
    (listener) => {
      const query = window.matchMedia(NARROW)
      query.addEventListener('change', listener)
      return () => query.removeEventListener('change', listener)
    },
    isNarrow,
    () => false,
  )
}

/** Достаточно места, чтобы панель стояла колонкой справа и сужала страницу. */
function useWide(): boolean {
  return useSyncExternalStore(
    (listener) => {
      const query = window.matchMedia(WIDE)
      query.addEventListener('change', listener)
      return () => query.removeEventListener('change', listener)
    },
    () => window.matchMedia(WIDE).matches,
    () => false,
  )
}

function useOnline(): boolean {
  return useSyncExternalStore(
    (listener) => {
      window.addEventListener('online', listener)
      window.addEventListener('offline', listener)
      return () => {
        window.removeEventListener('online', listener)
        window.removeEventListener('offline', listener)
      }
    },
    () => navigator.onLine,
    () => true,
  )
}

function readExpandedPreference(): boolean {
  try {
    return window.localStorage.getItem(EXPANDED_KEY) === '1'
  } catch {
    return false
  }
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function readVoicePreference(): boolean {
  try {
    return window.localStorage.getItem(VOICE_KEY) === '1'
  } catch {
    return false
  }
}

export function Assistant() {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [voiceOn, setVoiceOn] = useState(readVoicePreference)
  const [debugMode, setDebugMode] = useDebugSetting()
  const [note, setNote] = useState('')
  const [morph, setMorph] = useState(false)
  const [pinned, setPinned] = useState(true)
  const [leadShown, setLeadShown] = useState(false)
  const [leadOpen, setLeadOpen] = useState(false)
  const [focusSignal, setFocusSignal] = useState(0)
  const [leadResult, setLeadResult] = useState<LeadResult | null>(null)
  // предпочтение хранится; «ушёл к месту на странице» сворачивает окно только до закрытия или нового нажатия кнопки
  const [expandedPref, setExpandedPref] = useState(readExpandedPreference)
  const [movedAway, setMovedAway] = useState(false)
  const narrow = useNarrow()
  const wide = useWide()
  const online = useOnline()

  const pageActionsOn = usePageActionsOn()
  const tour = useTour()
  const { back } = usePageActions()

  const full = open && expandedPref && !movedAway && !narrow
  const docked = open && wide && !full

  const panel = useRef<HTMLElement>(null)
  const launcher = useRef<HTMLButtonElement>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const feed = useRef<HTMLDivElement>(null)
  const wasOpen = useRef(false)
  const pinnedRef = useRef(true)
  const titleId = useId()
  const panelId = useId()

  const output = useSpeechOutput()
  const voiceOnRef = useRef(voiceOn)
  voiceOnRef.current = voiceOn
  const outputRef = useRef(output)
  outputRef.current = output

  const applyVoiceRef = useRef<(on: boolean) => void>(() => {})
  const applyVoice = (on: boolean) => applyVoiceRef.current(on)
  const consultant = useConsultant((text, spoken) => {
    const speech = outputRef.current
    if (!speech.supported || speech.hasVoice === false) return
    if (spoken || voiceOnRef.current) speech.speak(text)
  }, debugMode, (on) => applyVoice(on))
  const consultantRef = useRef(consultant)
  consultantRef.current = consultant
  const attachments = useAttachments(consultant.sessionId)
  const { dragging, dropProps } = useFileDrop(attachments.add)

  const ask = (text: string, spoken = false) => {
    pinnedRef.current = true
    consultantRef.current.send(text, { spoken })
  }
  const openRef = useRef(open)
  openRef.current = open
  const askRef = useRef(ask)
  askRef.current = ask

  const input = useSpeechInput((text) => askRef.current(text, true))
  const inputRef = useRef(input)
  inputRef.current = input

  // страница просит открыть консультанта и, возможно, сразу задать вопрос
  useEffect(
    () =>
      subscribeToAsk((detail) => {
        setOpen(true)
        if (detail.morph) {
          setMorph(true)
          window.setTimeout(() => setMorph(false), 900)
        }
        if (detail.question) {
          pinnedRef.current = true
          consultantRef.current.send(detail.question)
        }
        if (detail.lead) {
          setLeadShown(true)
          setLeadOpen(true)
          setFocusSignal((value) => value + 1)
        }
      }),
    [],
  )

  // блоки без модели (режим разработки): отдельное сообщение в окне
  useEffect(
    () =>
      subscribeToShowBlocks((blocks) => {
        setOpen(true)
        consultantRef.current.pushBlocks(blocks)
      }),
    [],
  )

  // консультант привёл к месту на странице: полноэкранное окно сворачивается в мини-чат, чтобы место было видно
  useEffect(
    () =>
      onPlaceShown(() => {
        if (openRef.current) setMovedAway(true)
      }),
    [],
  )

  // сессия создаётся при первом открытии; фокус уходит в поле и возвращается на кнопку
  useEffect(() => {
    if (open) {
      wasOpen.current = true
      consultantRef.current.ensureSession()
      const frame = window.requestAnimationFrame(() => textarea.current?.focus())
      return () => window.cancelAnimationFrame(frame)
    }
    if (wasOpen.current) {
      wasOpen.current = false
      // плавающая кнопка видна только пока открыто плавающее окно; иначе фокус возвращается на «Спросить» в шапке
      const target = launcher.current && !launcher.current.hidden ? launcher.current : document.querySelector<HTMLElement>('[data-tour="ask"]')
      target?.focus()
    }
  }, [open])

  const close = useCallback(() => {
    outputRef.current.stop()
    inputRef.current.cancel()
    setOpen(false)
    setMovedAway(false)
  }, [])

  // колонка справа сужает страницу: оболочка узнаёт об этом через атрибут на html
  useEffect(() => {
    setDock(docked ? 'docked' : 'none')
    return () => setDock('none')
  }, [docked])

  // телефон: окно занимает видимую область, а не всю высоту; экранная клавиатура её сокращает
  useEffect(() => {
    if (!open || !narrow) return
    const viewport = window.visualViewport
    const node = panel.current
    if (!viewport || !node) return
    const sync = () => {
      node.style.setProperty('--vv-h', `${viewport.height}px`)
      node.style.setProperty('--vv-top', `${viewport.offsetTop}px`)
    }
    sync()
    viewport.addEventListener('resize', sync)
    viewport.addEventListener('scroll', sync)
    return () => {
      viewport.removeEventListener('resize', sync)
      viewport.removeEventListener('scroll', sync)
    }
  }, [open, narrow])

  // страница под полноэкранным окном не прокручивается
  useEffect(() => {
    if (!full && !(open && narrow)) return
    const root = document.documentElement
    const before = root.style.overflow
    root.style.overflow = 'hidden'
    return () => {
      root.style.overflow = before
    }
  }, [full, open, narrow])

  const expandFrom = useRef<DOMRect | null>(null)
  const wasFull = useRef(false)

  const setPreference = (value: boolean) => {
    setExpandedPref(value)
    try {
      window.localStorage.setItem(EXPANDED_KEY, value ? '1' : '0')
    } catch {
      // без localStorage выбор живёт до перезагрузки страницы
    }
  }

  const toggleExpanded = () => {
    if (full) {
      setPreference(false)
      return
    }
    expandFrom.current = panel.current?.getBoundingClientRect() ?? null
    setMovedAway(false)
    setPreference(true)
  }

  // раскрытие: окно вырастает из прежней рамки, сворачивание: мягкое появление мини-чата
  useLayoutEffect(() => {
    const was = wasFull.current
    wasFull.current = full
    const node = panel.current
    const from = expandFrom.current
    expandFrom.current = null
    if (!node || was === full || reducedMotion()) return
    if (full && from) {
      const inset = `inset(${from.top}px ${window.innerWidth - from.right}px ${window.innerHeight - from.bottom}px ${from.left}px round 18px)`
      node.animate([{ clipPath: inset }, { clipPath: 'inset(0px 0px 0px 0px round 0px)' }], {
        duration: 360,
        easing: 'cubic-bezier(0.22, 0.7, 0.2, 1)',
      })
    } else if (!full && was) {
      node.animate(
        [
          { opacity: 0.4, transform: 'scale(0.97)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 240, easing: 'cubic-bezier(0.22, 0.7, 0.2, 1)' },
      )
      textarea.current?.focus({ preventScroll: true })
    }
  }, [full])

  const onPanelKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      if (full) setPreference(false)
      else close()
      return
    }
    // полный экран модальный: Tab ходит по кругу внутри окна
    if (event.key !== 'Tab' || !full || !panel.current) return
    const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => item.offsetParent !== null)
    if (items.length === 0) return
    const first = items[0]
    const lastItem = items[items.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      lastItem.focus()
    } else if (!event.shiftKey && document.activeElement === lastItem) {
      event.preventDefault()
      first.focus()
    }
  }

  // плавающая панель закрыла бы подсвеченное место на любой ширине
  useEffect(() => {
    if (tour.active && open) close()
  }, [tour.active, open, close])

  // меняется только то, может ли консультант работать со страницей: панель и диалог остаются
  const changeActions = (next: boolean) => setPageActionsOn(next)

  // конец ленты виден при новых сообщениях, потоке ответа и появлении заявки
  const lastText = consultant.messages[consultant.messages.length - 1]?.text
  const lastBlocks = consultant.messages[consultant.messages.length - 1]?.blocks
  // лента идёт за потоком, только пока читатель внизу: иначе остаётся на месте, а кнопка «Вниз» возвращает к концу
  const onFeedScroll = () => {
    const node = feed.current
    if (!node) return
    const atEnd = node.scrollHeight - node.scrollTop - node.clientHeight < 56
    pinnedRef.current = atEnd
    setPinned(atEnd)
  }
  const toEnd = () => {
    const node = feed.current
    if (!node) return
    pinnedRef.current = true
    node.scrollTo({ top: node.scrollHeight, behavior: reducedMotion() ? 'auto' : 'smooth' })
  }
  useEffect(() => {
    if (open) pinnedRef.current = true
  }, [open])
  useEffect(() => {
    const node = feed.current
    if (!node) return
    if (pinnedRef.current) node.scrollTop = node.scrollHeight
    else setPinned(node.scrollHeight - node.scrollTop - node.clientHeight < 56)
  }, [open, full, consultant.messages.length, lastText, lastBlocks, consultant.connecting, consultant.offer, leadShown, input.interim])

  // поле растёт вместе с текстом, но не больше шести строк
  useEffect(() => {
    const node = textarea.current
    if (!node) return
    node.style.height = 'auto'
    node.style.height = `${Math.min(node.scrollHeight, 150)}px`
  }, [draft, open, input.listening])

  const setVoice = (next: boolean) => {
    voiceOnRef.current = next
    setVoiceOn(next)
    try {
      window.localStorage.setItem(VOICE_KEY, next ? '1' : '0')
    } catch {
      // без localStorage настройка живёт до перезагрузки страницы
    }
    if (!next) {
      output.stop()
      setNote('')
    } else if (output.hasVoice === false) {
      setNote('В системе нет русского голоса: ответы останутся текстом')
    }
  }
  const toggleVoice = () => setVoice(!voiceOn)
  applyVoiceRef.current = (on) => setVoice(on)

  useEffect(() => {
    if (!note) return
    const timer = window.setTimeout(() => setNote(''), 6000)
    return () => window.clearTimeout(timer)
  }, [note])

  const restart = () => {
    output.stop()
    input.cancel()
    setDraft('')
    attachments.clear()
    setLeadShown(false)
    setLeadOpen(false)
    setLeadResult(null)
    consultant.restart()
    textarea.current?.focus({ preventScroll: true })
  }

  const submit = () => {
    const text = draft.trim()
    const files = attachments.ready
    if ((!text && files.length === 0) || consultant.busy || attachments.uploading) return
    pinnedRef.current = true
    consultant.send(text, { attachments: files })
    setDraft('')
    attachments.clear()
  }

  const onComposerKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    }
  }

  const startDictation = () => {
    output.stop()
    input.start()
  }

  const { messages } = consultant
  const userIndexes = messages.flatMap((message, index) => (message.role === 'user' ? [index] : []))
  const hasUserMessage = userIndexes.length > 0
  const last = messages[messages.length - 1]
  const showQuick = last && last.role === 'assistant' && last.status === 'done' && !consultant.busy && last.quickReplies?.length
  const showLeadBar = Boolean(consultant.offer && consultant.sessionId && !leadShown && !leadResult)
  const showLead = Boolean(consultant.sessionId) && (leadShown || leadResult !== null)

  const visible = messages

  const afterAct = () => {
    if (isNarrow()) close()
  }

  const feedBody = (
    <>
      {consultant.connecting && messages.length === 0 && (
        <div className="msg msg--bot msg--wait">
          <span className="pulse" aria-hidden="true" />
          <p>Подключаюсь…</p>
        </div>
      )}
      {consultant.sessionError && (
        <div className="msg msg--error" role="alert">
          <p>{consultant.sessionError}</p>
          <button type="button" className="asst__link" onClick={consultant.restart}>
            Повторить
          </button>
        </div>
      )}
      {visible.map((message) => (
        <Bubble
          key={message.id}
          message={message}
          onRetry={consultant.retry}
          debugMode={debugMode}
          onRate={consultant.rate}
          onAct={afterAct}
          sessionId={consultant.sessionId}
        />
      ))}

      {showQuick && last.quickReplies && (
        <ul className="asst__chips" aria-label="Быстрые ответы">
          {last.quickReplies.map((option) => (
            <li key={option}>
              <button type="button" className="chip" onClick={() => ask(option)}>
                {option}
              </button>
            </li>
          ))}
        </ul>
      )}

      <ActionCards onAct={afterAct} />

      {!hasUserMessage && !consultant.busy && (
        <div className="asst__suggest">
          <p>Можно начать с вопроса</p>
          <ul className="asst__chips">
            {ASSISTANT_SUGGESTIONS.map((suggestion) => (
              <li key={suggestion}>
                <button type="button" className="chip" onClick={() => ask(suggestion)}>
                  {suggestion}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {showLead && consultant.sessionId && (
        <div className="asst__lead">
          <LeadCard
            sessionId={consultant.sessionId}
            offer={consultant.offer}
            open={leadOpen}
            focusSignal={focusSignal}
            result={leadResult}
            debugMode={false}
            onOpen={() => {
              setLeadOpen(true)
              setFocusSignal((value) => value + 1)
            }}
            onClose={() => {
              setLeadOpen(false)
              setLeadShown(false)
            }}
            onSuccess={(result) => {
              setLeadResult(result)
              setLeadOpen(false)
            }}
          />
        </div>
      )}
    </>
  )

  const speakingBar = output.speaking && (
    <div className="asst__speaking">
      <SpeakingBars />
      <span>Озвучиваю ответ</span>
      <button type="button" className="asst__link" onClick={output.stop}>
        Остановить
      </button>
    </div>
  )

  const offerBar = showLeadBar && (
    <div className="asst__offer">
      <span>Менеджер получит короткое резюме вашего разговора, пересказывать его не придётся</span>
      <button
        type="button"
        className="btn-solid btn-solid--small"
        onClick={() => {
          setLeadShown(true)
          setLeadOpen(true)
          setFocusSignal((value) => value + 1)
        }}
      >
        Связаться со мной
      </button>
    </div>
  )

  const composer = (
    <>
      <AttachmentTray attachments={attachments} />
      {input.listening ? (
        <div className="listen" role="group" aria-label="Голосовой ввод">
          <div className="listen__row">
            <span className="level" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
            <p className="listen__text" aria-live="polite">
              {input.interim || 'Слушаю, говорите…'}
            </p>
          </div>
          <div className="listen__actions">
            <button type="button" className="btn-solid btn-solid--small" onClick={input.stop}>
              <StopIcon />
              Отправить
            </button>
            <button type="button" className="btn-line btn-line--small" onClick={input.cancel}>
              Отмена
            </button>
          </div>
        </div>
      ) : (
        <form
          className="composer"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <label htmlFor={`${panelId}-input`} className="visually-hidden">
            Ваш вопрос консультанту
          </label>
          <AttachButton onFiles={attachments.add} disabled={!consultant.sessionId || attachments.full} className="composer__attach" />
          <textarea
            id={`${panelId}-input`}
            ref={textarea}
            rows={1}
            maxLength={MAX_LENGTH}
            value={draft}
            placeholder="Напишите вопрос"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onComposerKey}
            onPaste={(event) => pasteFiles(event, attachments.add)}
          />
          <button
            type="button"
            className="icon-btn composer__mic"
            aria-label="Продиктовать вопрос голосом"
            aria-disabled={!input.supported}
            title={input.supported ? 'Продиктовать голосом' : 'Голосовой ввод недоступен в этом браузере'}
            onClick={() =>
              input.supported
                ? startDictation()
                : setNote('Голосовой ввод недоступен в этом браузере. Откройте сайт в Chrome или Edge либо напишите вопрос текстом')
            }
          >
            <MicIcon />
          </button>
          <button
            type="submit"
            className="composer__send"
            aria-label="Отправить"
            disabled={(!draft.trim() && attachments.ready.length === 0) || consultant.busy || attachments.uploading}
          >
            <SendIcon />
          </button>
        </form>
      )}
      {input.error && (
        <p className="asst__error" role="alert">
          {input.error}
        </p>
      )}
    </>
  )

  const statusText = output.speaking ? (
    <>
      <SpeakingBars /> Озвучиваю ответ
    </>
  ) : consultant.busy ? (
    'Отвечает'
  ) : pageActionsOn ? (
    'Помогу выбрать решение'
  ) : (
    'Только чат'
  )

  const voiceButton = (
    <button
      type="button"
      className="icon-btn"
      aria-pressed={output.supported ? voiceOn : undefined}
      aria-disabled={!output.supported}
      aria-label="Озвучивать ответы"
      title={output.supported ? 'Озвучивать ответы' : 'Озвучивание недоступно в этом браузере'}
      onClick={() => (output.supported ? toggleVoice() : setNote('Озвучивание недоступно в этом браузере: ответы остаются текстом'))}
    >
      <SpeakerIcon muted={!voiceOn || !output.supported} />
    </button>
  )

  const debugSwitch = (
    <label className="switch">
      <input
        type="checkbox"
        role="switch"
        aria-label="Режим отладки"
        checked={debugMode}
        onChange={(event) => setDebugMode(event.target.checked)}
      />
      <span className="switch__track" aria-hidden="true" />
      <span title="Режим отладки" aria-hidden="true">
        <span className="switch__full">Режим отладки</span>
        <span className="switch__short">Отладка</span>
      </span>
    </label>
  )

  const noteNode = (
    <div className="asst__notes">
      {!online && (
        <p className="asst__note asst__note--warn" role="status">
          Нет соединения с сетью. Вопрос уйдёт, когда она вернётся
        </p>
      )}
      {note && (
        <p className="asst__note" role="status">
          {note}
        </p>
      )}
    </div>
  )

  return (
    <div className="asst" data-assistant>
      <>
          <button
            ref={launcher}
            type="button"
            hidden={!open || full || narrow || docked}
            className={`asst__launcher ${open ? 'asst__launcher--open' : ''}`}
            aria-expanded={open}
            aria-controls={panelId}
            aria-label={open ? 'Закрыть консультанта' : 'Открыть консультанта'}
            onClick={() => (open ? close() : setOpen(true))}
          >
            {open ? <CloseIcon /> : <ChatIcon />}
            <span className="asst__launcher-text">{open ? 'Закрыть' : 'Консультант'}</span>
            {output.speaking && <SpeakingBars />}
          </button>

          {open && (
            <section
              id={panelId}
              ref={panel}
              className={`asst__panel ${full ? 'asst__panel--full' : ''} ${docked ? 'asst__panel--docked' : ''}`}
              style={morph ? { viewTransitionName: 'ask-field' } : undefined}
              role="dialog"
              aria-modal={full}
              aria-labelledby={titleId}
              onKeyDown={onPanelKey}
              {...dropProps}
            >
              <DropOverlay show={dragging} />
              <header className="asst__head">
                {narrow && (
                  <button type="button" className="asst__back" onClick={close}>
                    <BackIcon />
                    На сайт
                  </button>
                )}
                <div className="asst__heading">
                  <h2 id={titleId} className="asst__title">
                    Консультант Energytool
                  </h2>
                  <p className="asst__status">{statusText}</p>
                </div>
                {voiceButton}
                <button type="button" className="icon-btn" aria-label="Новый диалог" title="Новый диалог" onClick={restart}>
                  <RestartIcon />
                </button>
                {!narrow && (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={full ? 'Свернуть' : 'Развернуть на весь экран'}
                    title={full ? 'Свернуть' : 'Развернуть на весь экран'}
                    onClick={toggleExpanded}
                  >
                    {full ? <CollapseIcon /> : <ExpandIcon />}
                  </button>
                )}
                {!narrow && (
                  <button type="button" className="icon-btn" aria-label="Закрыть консультанта" title="Закрыть" onClick={close}>
                    <CloseIcon />
                  </button>
                )}
              </header>

              <div className="asst__debugbar asst__modes">
                <PageActionsSwitch checked={pageActionsOn} onChange={changeActions} />
                {debugSwitch}
              </div>

              {noteNode}

              <div className="asst__body">
                <div ref={feed} className="asst__feed" aria-live="polite" aria-relevant="additions text" onScroll={onFeedScroll}>
                  {feedBody}
                </div>
                {!pinned && messages.length > 0 && (
                  <button type="button" className="asst__down" onClick={toEnd}>
                    <ChevronIcon />
                    Вниз
                  </button>
                )}
              </div>

              {speakingBar}
              {offerBar}
              {composer}
            </section>
          )}
      </>

      {back && !open && <BackPill />}
    </div>
  )
}
