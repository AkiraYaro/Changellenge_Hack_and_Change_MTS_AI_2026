import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link } from '../router'
import { askAssistant } from './assistantBus'
import { DocBody, EquipmentView } from './Doc'
import { parseDoc, parseEquipment } from './docModel.ts'
import { ArrowIcon, ChatIcon, ChevronIcon, ExternalIcon } from './icons'
import { PAGES, REAL_SITE, SECTION_TITLE, headingText, pageByPath } from './pages.ts'
import type { PageData } from './pages.ts'

/** Заголовок страницы для крошек и списков: первый заголовок документа или заголовок вкладки. */
function shortTitle(page: PageData): string {
  const h1 = page.blocks.find((block) => block.t === 'h1')?.text
  return h1 ? headingText(h1) : page.title
}

/** Название вкладки браузера на время просмотра страницы. */
export function useDocumentTitle(title: string) {
  useEffect(() => {
    const previous = document.title
    document.title = title
    return () => {
      document.title = previous
    }
  }, [title])
}

const hubPath = (page: PageData) => `/${page.section}`

function Crumbs({ page, title }: { page: PageData; title: string }) {
  const isHub = page.path === hubPath(page)
  const hub = isHub ? undefined : pageByPath(hubPath(page))
  return (
    <nav className="crumbs" data-tour="crumbs" aria-label="Где вы находитесь">
      <ol>
        <li>
          <Link href="/site">Главная</Link>
        </li>
        {hub && (
          <li>
            <Link href={`/site${hub.path}`}>{SECTION_TITLE[hub.section] ?? shortTitle(hub)}</Link>
          </li>
        )}
        <li aria-current="page">{isHub ? (SECTION_TITLE[page.section] ?? title) : title}</li>
      </ol>
    </nav>
  )
}

/** Остальные материалы раздела: у хаба — все его статьи, у статьи — соседние. С короткой выжимкой из описания страницы. */
function SectionLinks({ page }: { page: PageData }) {
  const isHub = page.path === hubPath(page)
  const others = PAGES.filter((item) => item.section === page.section && item.path !== page.path && item.path !== hubPath(page))
  const hub = isHub ? undefined : pageByPath(hubPath(page))
  if (others.length === 0 && !hub) return null
  const items = [...(hub ? [hub] : []), ...others]
  return (
    <section className="doc__more" data-tour="doc-more" aria-labelledby="more-in-section">
      <div className="wrap">
        <h2 id="more-in-section" className="doc__more-title">
          {isHub ? 'Материалы раздела' : 'Ещё в разделе'}
        </h2>
        <ul className="related">
          {items.map((item) => (
            <li key={item.path}>
              <Link href={`/site${item.path}`}>
                <span className="related__body">
                  <span className="related__title">{item === hub ? (SECTION_TITLE[item.section] ?? shortTitle(item)) : shortTitle(item)}</span>
                  {item.description && <span className="related__text">{item.description}</span>}
                </span>
                <ArrowIcon />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

/** Оглавление: на узкой странице сворачивается, на широкой стоит слева; текущий раздел отмечен. */
function Toc({ items, active }: { items: { text: string; id?: string }[]; active: string }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  return (
    <nav className="doc__toc" data-tour="toc" data-open={open || undefined} aria-label="Содержание страницы">
      <button type="button" className="doc__toc-toggle" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>
        Содержание
        <ChevronIcon />
      </button>
      <p className="doc__toc-title" aria-hidden="true">
        На этой странице
      </p>
      <ol id={listId}>
        {items.map((item) => (
          <li key={item.text}>
            {item.id ? (
              <a href={`#${item.id}`} aria-current={active === item.id ? 'location' : undefined} onClick={() => setOpen(false)}>
                {item.text}
              </a>
            ) : (
              <span>{item.text}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}

/** Какой раздел документа сейчас на экране: по нему подсвечивается оглавление и узел линии. */
function useActiveSection(ids: string[]): string {
  const [active, setActive] = useState(ids[0] ?? '')
  const key = ids.join('|')
  useEffect(() => {
    const nodes = ids.map((id) => document.getElementById(id)).filter((node): node is HTMLElement => Boolean(node))
    if (nodes.length === 0 || typeof IntersectionObserver === 'undefined') return
    const visible = new Set<string>()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target.id)
          else visible.delete(entry.target.id)
        }
        const first = ids.find((id) => visible.has(id))
        if (first) setActive(first)
      },
      { rootMargin: '-20% 0px -60% 0px' },
    )
    nodes.forEach((node) => observer.observe(node))
    return () => observer.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return active
}

/**
 * Линия вдоль документа прорисовывается вниз по мере прокрутки: --doc-p (0..1) задаёт длину красной части,
 * data-end отмечает конец линии, data-passed у раздела — узел, который линия уже прошла.
 * При prefers-reduced-motion линия показана целиком, без слежения за прокруткой.
 */
function useDocLine(path: string) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const sections = () => [...node.querySelectorAll<HTMLElement>('.doc__sec')]
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (reduced.matches) {
      node.style.setProperty('--doc-p', '1')
      node.dataset.end = ''
      sections().forEach((section) => (section.dataset.passed = ''))
      return () => {
        node.style.removeProperty('--doc-p')
        delete node.dataset.end
      }
    }
    let frame = 0
    const update = () => {
      frame = 0
      const rect = node.getBoundingClientRect()
      const anchor = window.innerHeight * 0.6
      const start = rect.top + 14
      const length = Math.max(1, rect.height - 29)
      const progress = Math.min(1, Math.max(0, (anchor - start) / length))
      node.style.setProperty('--doc-p', progress.toFixed(4))
      if (progress >= 1) node.dataset.end = ''
      else delete node.dataset.end
      for (const section of sections()) {
        const heading = section.querySelector<HTMLElement>('.doc__h2')
        if (!heading) continue
        // центр узла: top и height псевдоэлемента ::before заголовка; узел заливается, когда кончик линии (anchor) дошёл до центра
        const dot = window.getComputedStyle(heading, '::before')
        const center = (parseFloat(dot.top) || 0) + (parseFloat(dot.height) || 0) / 2
        if (anchor >= heading.getBoundingClientRect().top + center) section.dataset.passed = ''
        else delete section.dataset.passed
      }
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    observer?.observe(node)
    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      observer?.disconnect()
      if (frame) window.cancelAnimationFrame(frame)
      node.style.removeProperty('--doc-p')
      delete node.dataset.end
    }
  }, [path])
  return ref
}

export function ContentPage({ page }: { page: PageData }) {
  const isEquipment = page.path === '/askue/equipment'
  const doc = useMemo(() => parseDoc(page), [page])
  const equipment = useMemo(() => (isEquipment ? parseEquipment(page) : undefined), [isEquipment, page])
  const title = equipment?.title ?? doc.title
  const lead = equipment?.lead ?? doc.lead
  useDocumentTitle(`${title} — МТС Energytool`)

  const sectionName = SECTION_TITLE[page.section] ?? title
  const question = `Подойдёт ли нам «${title}»? Что нужно уточнить, чтобы понять?`
  const aboutSection = `Расскажите про страницу «${title}» (раздел «${sectionName}»): что в ней главное и что делать дальше?`
  const sectionIds = useMemo(() => doc.toc.map((item) => item.id).filter((id): id is string => Boolean(id)), [doc])
  const active = useActiveSection(equipment ? [] : sectionIds)
  const docMain = useDocLine(page.path)

  return (
    <>
      <article className="doc">
        <header className="dochead" data-tour="doc-head">
          <div className="wrap">
            <Crumbs page={page} title={title} />
            <h1 className="dochead__title">{title}</h1>
            {doc.meta.length > 0 && !equipment && <p className="dochead__meta">{doc.meta.join(' · ')}</p>}
            {lead && <p className="dochead__lead">{lead}</p>}
            <div className="dochead__actions">
              <button type="button" className="btn-solid" onClick={() => askAssistant(aboutSection)}>
                <ChatIcon />
                Спросить об этом разделе
              </button>
              <a className="link-ext" href={`${REAL_SITE}${page.path}`} target="_blank" rel="noreferrer">
                Эта страница на energytool.mts.ru
                <ExternalIcon />
                <span className="visually-hidden">(откроется в новой вкладке)</span>
              </a>
            </div>
          </div>
        </header>

        <div className="wrap doc__layout">
          {doc.toc.length > 0 && !equipment && <Toc items={doc.toc} active={active} />}
          <div className="doc__main" data-tour="doc-body" ref={docMain}>
            <span className="doc__head" aria-hidden="true" />
            {equipment ? <EquipmentView data={equipment} /> : <DocBody doc={doc} path={page.path} active={active} />}
          </div>
        </div>

        <SectionLinks page={page} />

        <section className="closing closing--doc" aria-labelledby="doc-closing">
          <div className="wrap">
            <div className="closing__panel">
              <h2 id="doc-closing" className="closing__title">
                Остались вопросы по теме?
              </h2>
              <p className="closing__lead">
                Консультант ответит по делу, а если понадобится специалист, передаст ему ваш разговор
              </p>
              <div className="closing__actions">
                <button type="button" className="btn-ask btn-ask--onDark" onClick={() => askAssistant(question)}>
                  <ChatIcon />
                  Подойдёт ли это мне?
                </button>
                <Link href="/site/shop" className="btn-line btn-line--onDark">
                  Перейти в магазин
                </Link>
              </div>
            </div>
          </div>
        </section>
      </article>
    </>
  )
}

export function NotFound() {
  useDocumentTitle('Страница не найдена — МТС Energytool')
  return (
    <>
      <section className="section">
        <div className="wrap">
          <div className="empty">
            <h1 className="empty__title">Такой страницы на сайте нет</h1>
            <p className="empty__text">Возможно, адрес изменился. Выберите раздел в меню или спросите консультанта</p>
            <div className="empty__actions">
              <Link href="/site" className="btn-line">
                На главную
              </Link>
              <button type="button" className="btn-solid" onClick={() => askAssistant()}>
                <ChatIcon />
                Спросить консультанта
              </button>
            </div>
          </div>
        </div>
      </section>
    </>
  )
}
