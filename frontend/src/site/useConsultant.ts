import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, createSession, describeError, feedbackMessage, streamMessage } from '../api'
import type { Attachment, DebugInfo, Feedback, LeadOffer, StageName, StreamEvent } from '../types'
import { clearAnswerActions, applyPageActions, resetPageActions } from './pageActions'
import { arePageActionsOn } from './pageActionsSetting'
import { applyShopFilter, clearShopFilter, parseBlocks, splitBlocks } from './pageBlocks'
import type { ContentBlock } from './pageBlocks'
import { stopTour } from './tour'

/** Диалог с консультантом для виджета на сайте: сессия, потоковый ответ, быстрые ответы, предложение заявки. */

export interface ConsultantMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  status: 'streaming' | 'done' | 'error'
  stage?: StageName
  error?: string
  retryText?: string
  /** Файлы для повтора: только если запрос не дошёл до сервера. */
  retryAttachments?: Attachment[]
  /** Вложения реплики клиента. */
  attachments?: Attachment[]
  quickReplies?: string[]
  feedback?: Feedback
  /** Вопрос был задан голосом: ответ на него озвучивается. */
  spoken?: boolean
  /** Номер сообщения на сервере: нужен для оценки ответа. */
  serverId?: number
  debug?: DebugInfo
  /** Блоки, подобранные к ответу: показываются под текстом и остаются в истории до «Нового диалога». */
  blocks?: ContentBlock[]
}

export const STAGE_LABEL: Record<StageName, string> = {
  analysis: 'Разбираю вопрос',
  search: 'Ищу в базе знаний',
  generation: 'Формулирую ответ',
}

export interface Consultant {
  sessionId: string | null
  /** Сессия ещё не создана и ошибки нет. */
  connecting: boolean
  sessionError: string
  messages: ConsultantMessage[]
  busy: boolean
  offer: LeadOffer | null
  /** Создаёт сессию при первом обращении; повторные вызовы ничего не делают. */
  ensureSession: () => void
  restart: () => void
  send: (text: string, options?: { spoken?: boolean; attachments?: Attachment[] }) => void
  retry: (message: ConsultantMessage) => void
  /** Оценка ответа; бросает ошибку, если сервис её не принял. */
  rate: (message: ConsultantMessage, value: Feedback) => Promise<void>
  /** Добавляет отдельное сообщение только с блоками (режим разработки). */
  pushBlocks: (blocks: ContentBlock[]) => void
}

let counter = 0
const nextId = () => `s${++counter}`

/**
 * onAnswer вызывается, когда ответ получен целиком: текст и признак «вопрос задан голосом».
 */
export function useConsultant(
  onAnswer?: (text: string, spoken: boolean) => void,
  debugMode = false,
  onVoice?: (on: boolean) => void,
): Consultant {
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [sessionError, setSessionError] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [messages, setMessages] = useState<ConsultantMessage[]>([])
  const [busy, setBusy] = useState(false)
  const [offer, setOffer] = useState<LeadOffer | null>(null)

  const epoch = useRef(0)
  const latest = useRef('')
  const session = useRef<string | null>(null)
  const opening = useRef<Promise<string | null> | null>(null)
  const answered = useRef(onAnswer)
  answered.current = onAnswer
  const voiceRef = useRef(onVoice)
  voiceRef.current = onVoice
  const debugRef = useRef(debugMode)
  debugRef.current = debugMode

  const open = useCallback((): Promise<string | null> => {
    if (session.current) return Promise.resolve(session.current)
    if (opening.current) return opening.current
    const mine = epoch.current
    setConnecting(true)
    setSessionError('')
    const attempt = createSession()
      .then((info) => {
        if (mine !== epoch.current) return null
        session.current = info.id
        setSessionId(info.id)
        setMessages((list) => [{ id: nextId(), role: 'assistant', text: info.greeting, status: 'done' }, ...list])
        return info.id
      })
      .catch((error: unknown) => {
        if (mine === epoch.current) setSessionError(describeError(error))
        return null
      })
      .finally(() => {
        if (mine === epoch.current) {
          opening.current = null
          setConnecting(false)
        }
      })
    opening.current = attempt
    return attempt
  }, [])

  const ensureSession = useCallback(() => {
    void open()
  }, [open])

  const restart = useCallback(() => {
    epoch.current++
    session.current = null
    opening.current = null
    setSessionId(null)
    setSessionError('')
    setConnecting(false)
    setMessages([])
    setBusy(false)
    setOffer(null)
    clearShopFilter()
    resetPageActions()
    stopTour()
    void open()
  }, [open])

  const patch = useCallback((id: string, change: (message: ConsultantMessage) => ConsultantMessage) => {
    setMessages((list) => list.map((message) => (message.id === id ? change(message) : message)))
  }, [])

  const deliver = useCallback(
    async (text: string, assistantId: string, spoken: boolean, files: Attachment[]) => {
      const mine = epoch.current
      latest.current = assistantId
      const alive = () => mine === epoch.current
      // После done поток ещё открыт ради блоков страницы; если клиент уже задал следующий вопрос,
      // старый поток не снимает «отвечает» и не меняет страницу.
      const current = () => alive() && latest.current === assistantId
      const fail = (message: string, unsent = false) =>
        patch(assistantId, (m) => ({
          ...m,
          status: 'error',
          error: message,
          retryText: text,
          retryAttachments: unsent ? files : [],
        }))

      clearAnswerActions()
      const id = await open()
      if (!alive()) return
      if (!id) {
        fail('Консультант недоступен')
        setBusy(false)
        return
      }

      let finished = false
      const handle = (event: StreamEvent) => {
        if (!alive()) return
        switch (event.type) {
          case 'stage':
            patch(assistantId, (m) => ({ ...m, stage: event.name }))
            break
          case 'token':
            patch(assistantId, (m) => ({ ...m, text: m.text + event.text }))
            break
          case 'replace':
            patch(assistantId, (m) => ({ ...m, text: event.text }))
            break
          case 'ui_action':
            setOffer(event.offer)
            break
          case 'voice':
            if (current()) voiceRef.current?.(event.on)
            break
          case 'quick_replies':
            patch(assistantId, (m) => ({ ...m, quickReplies: event.options }))
            break
          case 'done':
            finished = true
            {
              const serverId = Number.isFinite(event.messageId) ? event.messageId : undefined
              patch(assistantId, (m) => ({ ...m, text: event.text, status: 'done', serverId }))
            }
            // Поток ещё открыт ради блоков страницы, но клиент может писать дальше.
            if (current()) setBusy(false)
            answered.current?.(event.text, spoken)
            break
          case 'page_blocks':
            // с выключенными действиями на странице блоки не применяются, даже если пришли
            if (current() && arePageActionsOn()) {
              const blocks = parseBlocks(event.blocks)
              const { content, actions } = splitBlocks(blocks)
              applyShopFilter(blocks)
              if (content.length > 0) patch(assistantId, (m) => ({ ...m, blocks: content }))
              applyPageActions(actions)
            }
            break
          case 'error':
            finished = true
            fail(event.message || 'Консультант не смог ответить')
            break
          case 'debug':
            patch(assistantId, (m) => ({ ...m, debug: event.debug }))
            break
        }
      }

      try {
        // с выключенными действиями сервис по-прежнему описывает страницу консультанту, но блоков не подбирает
        await streamMessage(id, text, debugRef.current, handle, window.location.pathname, arePageActionsOn(), files.map((file) => file.id))
        if (!finished && alive()) fail('Ответ оборвался')
      } catch (error) {
        // файлы остаются у сообщения, только если запрос не дошёл до сервера
        if (alive()) fail(describeError(error), error instanceof ApiError && (error.status === 0 || error.status >= 500))
      } finally {
        if (current()) setBusy(false)
      }
    },
    [open, patch],
  )

  const busyRef = useRef(false)
  busyRef.current = busy

  const send = useCallback(
    (raw: string, options?: { spoken?: boolean; attachments?: Attachment[] }) => {
      const text = raw.trim()
      const files = options?.attachments ?? []
      if ((!text && files.length === 0) || busyRef.current) return
      busyRef.current = true
      const spoken = options?.spoken === true
      const assistantId = nextId()
      setMessages((list) => [
        ...list,
        { id: nextId(), role: 'user', text, status: 'done', spoken, attachments: files },
        { id: assistantId, role: 'assistant', text: '', status: 'streaming' },
      ])
      setBusy(true)
      void deliver(text, assistantId, spoken, files)
    },
    [deliver],
  )

  const retry = useCallback(
    (failed: ConsultantMessage) => {
      if (busyRef.current || failed.retryText === undefined) return
      busyRef.current = true
      const assistantId = nextId()
      setMessages((list) => [
        ...list.filter((m) => m.id !== failed.id),
        { id: assistantId, role: 'assistant', text: '', status: 'streaming' },
      ])
      setBusy(true)
      void deliver(failed.retryText, assistantId, false, failed.retryAttachments ?? [])
    },
    [deliver],
  )

  const pushBlocks = useCallback((blocks: ContentBlock[]) => {
    setMessages((list) => [
      ...list,
      { id: nextId(), role: 'assistant', text: 'Блоки из консоли разработчика', status: 'done', blocks },
    ])
  }, [])

  useEffect(
    () => () => {
      epoch.current++
    },
    [],
  )

  const rate = useCallback(
    async (message: ConsultantMessage, value: Feedback) => {
      const id = session.current
      if (!id || message.serverId === undefined) throw new Error('Сессия недоступна')
      const mine = epoch.current
      const response = await feedbackMessage(id, message.serverId, value)
      if (mine === epoch.current) patch(message.id, (m) => ({ ...m, feedback: response.feedback }))
    },
    [patch],
  )

  return { sessionId, connecting, sessionError, messages, busy, offer, ensureSession, restart, send, retry, rate, pushBlocks }
}
