import { useId, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from '../router'
import { Faq } from './Faq'
import { askAssistant } from './assistantBus'
import { CATALOG, formatPrice } from './catalog.ts'
import type { Equipment, Card, Doc, DocNode } from './docModel.ts'
import { ChatIcon, ExternalIcon, SearchIcon, TopicIcon, topicIcon } from './icons'

/** Строки с переносами из исходного текста: каждая — свой абзац. */
function Lines({ text, className }: { text: string; className: string }) {
  const lines = text.split(/\n+/).map((line) => line.trim()).filter(Boolean)
  return (
    <>
      {lines.map((line, index) => (
        <p key={index} className={className}>
          {line}
        </p>
      ))}
    </>
  )
}

function Cell({ text }: { text: string }) {
  const lines = text.split(/\n+/)
  return (
    <>
      {lines.map((line, index) => (
        <span key={index} className={index > 0 ? 'doc__cell-note' : undefined}>
          {line}
        </span>
      ))}
    </>
  )
}

function DocTable({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <div className="doc__table" role="region" tabIndex={0} aria-label="Таблица, прокручивается по горизонтали">
      <table>
        <thead>
          <tr>
            {head.map((cell, index) => (
              <th key={index} scope="col">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, index) =>
                index === 0 ? (
                  <th key={index} scope="row">
                    <Cell text={cell} />
                  </th>
                ) : (
                  <td key={index} data-label={head[index] || undefined}>
                    <Cell text={cell} />
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ActionButton({ label, question, quiet }: { label: string; question: string; quiet?: boolean }) {
  return (
    <button
      type="button"
      className={`doc__action ${quiet ? 'btn-line btn-line--small' : 'btn-solid'}`}
      onClick={() => askAssistant(question)}
    >
      <ChatIcon />
      {label}
    </button>
  )
}

function InlineLink({ text, href, external }: { text: string; href: string; external: boolean }) {
  if (external) {
    return (
      <a className="link-ext doc__link" href={href} target="_blank" rel="noreferrer">
        {text}
        <ExternalIcon />
        <span className="visually-hidden">(откроется в новой вкладке)</span>
      </a>
    )
  }
  return (
    <Link className="link-ext doc__link" href={href}>
      {text}
    </Link>
  )
}

/** Тарифы на странице стоимости настоящего сайта показывают цену из каталога: берём её оттуда же. */
const TARIFF_PRODUCT: [RegExp, string][] = [
  [/абонентск/i, '12'],
  [/оператор/i, '11'],
  [/расходомер/i, '16'],
]

function tariffOf(title: string) {
  const id = TARIFF_PRODUCT.find(([pattern]) => pattern.test(title))?.[1]
  return id ? CATALOG.find((product) => product.id === id) : undefined
}

function Cards({ items, path }: { items: Card[]; path: string }) {
  // Остаток от деления на 2 и на 3 колонки: CSS растягивает последние карточки на всю строку
  return (
    <ul className="doc__cards" data-rem2={items.length % 2} data-rem3={items.length % 3}>
      {items.map((card, index) => {
        const tariff = path === '/askue/price' ? tariffOf(card.title) : undefined
        return (
          <li key={index} className="doc__card">
            {card.icon && (
              <span className="doc__card-icon">
                <TopicIcon name={topicIcon(card.title)} />
              </span>
            )}
            <h3 className="doc__card-title">{card.title}</h3>
            {tariff && (
              <p className="doc__card-price">
                {formatPrice(tariff)}
                <Link href={`/site/shop/${tariff.key}`} className="link-ext">
                  В магазине
                </Link>
              </p>
            )}
            <Nodes nodes={card.body} path={path} inCard />
          </li>
        )
      })}
    </ul>
  )
}

function Nodes({ nodes, path, inCard }: { nodes: DocNode[]; path: string; inCard?: boolean }) {
  return (
    <>
      {nodes.map((node, index): ReactNode => {
        switch (node.k) {
          case 'h3':
            return (
              <h3 key={index} className="doc__h3">
                {node.text}
              </h3>
            )
          case 'p':
            return <Lines key={index} text={node.text} className="doc__p" />
          case 'label':
            return (
              <p key={index} className="doc__label">
                {node.text}
              </p>
            )
          case 'tags':
            return (
              <ul key={index} className="doc__tags">
                {node.items.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            )
          case 'list': {
            const Tag = node.ordered ? 'ol' : 'ul'
            return (
              <Tag key={index} className={`doc__list ${node.ordered ? 'doc__list--ordered' : ''}`}>
                {node.items.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </Tag>
            )
          }
          case 'table':
            return <DocTable key={index} head={node.head} rows={node.rows} />
          case 'img':
            return (
              <figure key={index} className="doc__figure">
                <img src={node.src} alt={node.alt} loading="lazy" />
              </figure>
            )
          case 'action':
            return <ActionButton key={index} label={node.label} question={node.question} quiet={inCard} />
          case 'link':
            return <InlineLink key={index} text={node.text} href={node.href} external={node.external} />
          case 'stats':
            return (
              <dl key={index} className="doc__stats">
                {node.items.map((item, i) => (
                  <div key={i} className={item.was ? 'doc__stat--shift' : undefined}>
                    {item.was && (
                      <p className="doc__stat-was">
                        <b>
                          {item.was.value}
                          {item.was.unit && <span> {item.was.unit}</span>}
                        </b>
                        {item.was.label}
                      </p>
                    )}
                    <dt>
                      {item.value}
                      {item.unit && <span className="doc__unit"> {item.unit}</span>}
                    </dt>
                    <dd>{item.label}</dd>
                  </div>
                ))}
              </dl>
            )
          case 'numbered':
            return (
              <ul key={index} className="doc__numbered">
                {node.items.map((item, i) => (
                  <li key={i}>
                    <span className="doc__num" aria-hidden="true">
                      {item.n}
                    </span>
                    {item.title && <h3>{item.title}</h3>}
                    {item.text && <p>{item.text}</p>}
                  </li>
                ))}
              </ul>
            )
          case 'cards':
            return <Cards key={index} items={node.items} path={path} />
          case 'faq':
            return (
              <div key={index} className="doc__faq">
                {node.items.length > 0 && <Faq items={node.items} />}
                {node.docs.length > 0 && (
                  <ul className="doc__faq-docs" aria-label="Документы">
                    {node.docs.map((title) => (
                      <li key={title}>{title}</li>
                    ))}
                  </ul>
                )}
              </div>
            )
          default:
            return null
        }
      })}
    </>
  )
}

export function DocBody({ doc, path, active }: { doc: Doc; path: string; active?: string }) {
  return (
    <>
      {doc.sections.map((section) => (
        <section
          key={section.id}
          id={section.id}
          className={`doc__sec ${active === section.id ? 'doc__sec--active' : ''}`}
          aria-labelledby={section.title ? `${section.id}-title` : undefined}
        >
          {section.title && (
            <h2 id={`${section.id}-title`} className="doc__h2" data-step={section.step}>
              {section.step && <span className="visually-hidden">Шаг {section.step}. </span>}
              {section.title}
            </h2>
          )}
          <Nodes nodes={section.nodes} path={path} />
        </section>
      ))}
    </>
  )
}

/** Список поддерживаемого оборудования: поиск по производителю и модели вместо фильтров настоящего сайта. */
export function EquipmentView({ data }: { data: Equipment }) {
  const [text, setText] = useState('')
  const inputId = useId()
  const needle = text.trim().toLowerCase().replace(/ё/g, 'е')
  const groups = useMemo(
    () =>
      data.groups
        .map((group) => ({
          ...group,
          rows: needle
            ? group.rows.filter((row) => row.join(' ').toLowerCase().replace(/ё/g, 'е').includes(needle))
            : group.rows,
        }))
        .filter((group) => group.rows.length > 0),
    [data.groups, needle],
  )
  const found = groups.reduce((sum, group) => sum + group.rows.length, 0)

  return (
    <>
      <div className="equip__search">
        <label htmlFor={inputId} className="visually-hidden">
          Поиск по производителю или модели
        </label>
        <SearchIcon />
        <input
          id={inputId}
          type="search"
          autoComplete="off"
          spellCheck={false}
          placeholder="Производитель или модель: Меркурий, СПОДЭС…"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <p role="status" aria-live="polite">
          Найдено {found}
        </p>
      </div>
      {groups.length === 0 && (
        <div className="empty">
          <h2 className="empty__title">Такой модели в списке нет</h2>
          <p className="empty__text">Платформу можно дополнить: консультант подскажет, как проверить ваш прибор</p>
          <div className="empty__actions">
            <ActionButton
              label="Спросить консультанта"
              question={`Поддерживает ли платформа оборудование «${text.trim()}»?`}
            />
          </div>
        </div>
      )}
      {groups.map((group, index) => (
        <section key={group.title} className="doc__sec" aria-labelledby={`eq-${index}`}>
          <h2 id={`eq-${index}`} className="doc__h2">
            {group.title}
          </h2>
          <DocTable head={['Производитель', 'Оборудование']} rows={group.rows} />
        </section>
      ))}
    </>
  )
}
