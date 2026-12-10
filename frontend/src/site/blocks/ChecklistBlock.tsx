import type { ContentBlock } from '../pageBlocks'

type Props = Extract<ContentBlock, { kind: 'checklist' }>

/** Шаги по порядку: номер здесь настоящий, порядок действий важен. */
export function ChecklistBlock({ items }: Props) {
  return (
    <ol className="pb-steps">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ol>
  )
}
