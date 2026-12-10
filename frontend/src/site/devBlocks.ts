/**
 * Только в режиме разработки: `window.energytoolPageBlocks.apply([...])` показывает блоки без модели.
 * Содержательные блоки появляются в окне консультанта отдельным сообщением, фильтр и действия применяются.
 */
import { showBlocksInAssistant } from './assistantBus'
import { applyPageActions, resetPageActions } from './pageActions'
import { applyShopFilter, clearShopFilter, parseBlocks, splitBlocks } from './pageBlocks'

declare global {
  interface Window {
    energytoolPageBlocks?: { apply: (raw: unknown[]) => void; reset: () => void }
  }
}

if (import.meta.env.DEV) {
  window.energytoolPageBlocks = {
    apply: (raw) => {
      const parsed = parseBlocks(raw)
      const { content, actions } = splitBlocks(parsed)
      applyShopFilter(parsed)
      applyPageActions(actions)
      if (content.length > 0) showBlocksInAssistant(content)
    },
    reset: () => {
      clearShopFilter()
      resetPageActions()
    },
  }
}
