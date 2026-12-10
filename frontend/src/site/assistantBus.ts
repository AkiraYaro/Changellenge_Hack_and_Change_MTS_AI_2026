/** Связь страницы с виджетом консультанта: любой блок может открыть его и сразу задать вопрос. */
import type { ContentBlock } from './pageBlocks'

const EVENT = 'site:ask-assistant'

export interface AskDetail {
  /** Вопрос, который нужно отправить сразу после открытия. Без него виджет просто открывается. */
  question?: string
  /** Сразу показать форму заявки менеджеру («Связаться со специалистом»). */
  lead?: boolean
  /** Вопрос задан в поле первого экрана: панель появляется из него (View Transitions), без второго диалога. */
  morph?: boolean
}

export function askAssistant(question?: string, options: Omit<AskDetail, 'question'> = {}) {
  window.dispatchEvent(new CustomEvent<AskDetail>(EVENT, { detail: { question, ...options } }))
}

export function subscribeToAsk(listener: (detail: AskDetail) => void) {
  const handle = (event: Event) => listener((event as CustomEvent<AskDetail>).detail ?? {})
  window.addEventListener(EVENT, handle)
  return () => window.removeEventListener(EVENT, handle)
}

const BLOCKS_EVENT = 'site:show-blocks'

/** Показать блоки в окне консультанта отдельным сообщением (режим разработки: блоки без модели). */
export function showBlocksInAssistant(blocks: ContentBlock[]) {
  window.dispatchEvent(new CustomEvent<ContentBlock[]>(BLOCKS_EVENT, { detail: blocks }))
}

export function subscribeToShowBlocks(listener: (blocks: ContentBlock[]) => void) {
  const handle = (event: Event) => listener((event as CustomEvent<ContentBlock[]>).detail ?? [])
  window.addEventListener(BLOCKS_EVENT, handle)
  return () => window.removeEventListener(BLOCKS_EVENT, handle)
}
