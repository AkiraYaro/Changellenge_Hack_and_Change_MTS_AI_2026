import type { ContentBlock } from '../pageBlocks'

type Props = Extract<ContentBlock, { kind: 'term' }>

export function TermBlock({ term, text }: Props) {
  return (
    <>
      <p className="pb-term__name">
        <dfn>{term}</dfn>
      </p>
      <p className="pb-term__text">{text}</p>
    </>
  )
}
