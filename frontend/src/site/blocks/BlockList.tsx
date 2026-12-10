import type { ReactNode } from 'react'
import { announcePlaceShown } from '../pageActions'
import type { ContentBlock } from '../pageBlocks'
import { BarChartBlock } from './BarChartBlock'
import { BlockFrame } from './BlockFrame'
import { ChecklistBlock } from './ChecklistBlock'
import { LinksBlock } from './LinksBlock'
import { ProductsBlock } from './ProductsBlock'
import { ProgressBlock } from './ProgressBlock'
import { TableBlock } from './TableBlock'
import { TermBlock } from './TermBlock'
import './blocks.css'

function labelOf(block: ContentBlock): string {
  return block.kind === 'term' ? block.term : block.title
}

function renderBody(block: ContentBlock): ReactNode {
  switch (block.kind) {
    case 'bar_chart':
      return <BarChartBlock {...block} />
    case 'progress':
      return <ProgressBlock {...block} />
    case 'table':
      return <TableBlock {...block} />
    case 'checklist':
      return <ChecklistBlock {...block} />
    case 'term':
      return <TermBlock {...block} />
    case 'products':
      return <ProductsBlock {...block} />
    case 'links':
      return <LinksBlock {...block} />
  }
}

/**
 * Блоки ответа под текстом сообщения в окне консультанта.
 * Любая ссылка внутри (карточка товара, переход к месту) уводит клиента со страницы диалога:
 * окно сворачивается из полного экрана, а на телефоне закрывается (`onAct`).
 */
export function BlockList({ blocks, onAct }: { blocks: ContentBlock[]; onAct?: () => void }) {
  return (
    <div
      className="pbs"
      onClick={(event) => {
        if (!(event.target as HTMLElement).closest('a[href]')) return
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        announcePlaceShown()
        onAct?.()
      }}
    >
      {blocks.map((block, index) => (
        <BlockFrame
          key={index}
          kind={block.kind}
          label={labelOf(block)}
          title={block.kind === 'term' ? undefined : block.title}
          index={index}
        >
          {renderBody(block)}
        </BlockFrame>
      ))}
    </div>
  )
}
