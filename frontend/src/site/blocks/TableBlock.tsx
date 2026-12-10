import type { ContentBlock } from '../pageBlocks'

type Props = Extract<ContentBlock, { kind: 'table' }>

/** Сравнение: на узком экране таблица прокручивается внутри блока, первый столбец остаётся на месте. */
export function TableBlock({ title, columns, rows }: Props) {
  return (
    <div className="pb-scroll" role="region" aria-label={`Таблица: ${title}`} tabIndex={0}>
      <table className="pb-table">
        <thead>
          <tr>
            <td>
              <span className="visually-hidden">Параметр</span>
            </td>
            {columns.map((column, index) => (
              <th key={index} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              <th scope="row">{row.label}</th>
              {row.values.map((value, cell) => (
                <td key={cell}>{value}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
