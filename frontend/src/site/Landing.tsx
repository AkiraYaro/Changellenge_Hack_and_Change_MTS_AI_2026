import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { Link } from '../router'
import { askAssistant } from './assistantBus'
import { Faq } from './Faq'
import { FAQ, FIGURES, STEPS, TASKS } from './content'
import type { Task } from './content'
import { ArrowIcon, ChatIcon, CheckIcon, SendIcon } from './icons'
import { SERVICE_BY_ID, SERVICE_GROUPS } from './nav'
import type { ServiceGroup } from './nav'
import { Reveal } from './useReveal'

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

interface ViewTransitionDocument {
  startViewTransition?: (update: () => void) => unknown
}

/**
 * Вопрос из поля первого экрана уходит в тот же диалог, что и кнопка консультанта.
 * Где есть View Transitions, поле плавно становится панелью; иначе панель просто открывается.
 */
function startConversation(question: string, field: HTMLElement | null) {
  const doc = document as unknown as ViewTransitionDocument
  const panelOpen = Boolean(document.querySelector('.asst__panel'))
  if (!doc.startViewTransition || reducedMotion() || !field || panelOpen) {
    askAssistant(question)
    return
  }
  field.style.viewTransitionName = 'ask-field'
  doc.startViewTransition(() => {
    flushSync(() => askAssistant(question, { morph: true }))
    field.style.viewTransitionName = ''
  })
}

/* ---------- Первый экран ---------- */

function HeroField({ onPreview }: { onPreview: (task: Task) => void }) {
  const [draft, setDraft] = useState('')
  const field = useRef<HTMLDivElement>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const id = useId()

  useEffect(() => {
    const node = textarea.current
    if (!node) return
    node.style.height = 'auto'
    node.style.height = `${Math.min(node.scrollHeight, 200)}px`
  }, [draft])

  const send = (text: string) => {
    const question = text.trim()
    if (!question) return
    startConversation(question, field.current)
    setDraft('')
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    send(draft)
  }
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      send(draft)
    }
  }

  return (
    <div className="hero__ask" data-tour="picker">
      <div className="ask" ref={field}>
        <form className="ask__form" onSubmit={onSubmit}>
          <label className="ask__label" htmlFor={`${id}-q`}>
            Опишите вашу задачу
          </label>
          <textarea
            id={`${id}-q`}
            ref={textarea}
            className="ask__input"
            rows={2}
            maxLength={2000}
            value={draft}
            placeholder="Например: счета за электричество выросли, а причину мы не знаем"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKey}
          />
          <div className="ask__row">
            <p className="ask__hint">Ответит консультант Energytool. Разговор можно продолжить на любой странице</p>
            <button type="submit" className="btn-ask ask__send" disabled={!draft.trim()}>
              Спросить
              <SendIcon />
            </button>
          </div>
        </form>
      </div>

      <div className="starters">
        <p className="starters__label" id={`${id}-starters`}>
          Или начните с готового запроса
        </p>
        <ul className="starters__list" aria-labelledby={`${id}-starters`}>
          {TASKS.map((task) => (
            <li key={task.id}>
              <button
                type="button"
                className="starter"
                onClick={() => startConversation(task.question, field.current)}
                onPointerEnter={(event) => event.pointerType === 'mouse' && onPreview(task)}
                onFocus={() => onPreview(task)}
              >
                {task.label}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/** Сцена «вопрос -> ответ -> результат» на материале выбранной задачи; подписана как пример. */
function ExampleScene({ task }: { task: Task }) {
  const scene = useRef<HTMLElement>(null)

  /* Только с мышью: красная заливка линии идёт за курсором, пройденные точки и плашки подсвечиваются.
     Всё пишется прямо в DOM через rAF, React при движении не перерисовывается.
     Без курсора и при уменьшенной анимации режим не включается: линия залита целиком (см. CSS). */
  useEffect(() => {
    const root = scene.current
    const flow = root?.querySelector<HTMLElement>('.scene__flow')
    const rail = flow?.querySelector<HTMLElement>('.scene__rail')
    if (!root || !flow || !rail) return
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches || reducedMotion()) return

    root.classList.add('scene--follow')
    const nodes = Array.from(flow.querySelectorAll<HTMLElement>('.scene__node'))
    const marks = Array.from(
      flow.querySelectorAll<HTMLElement>('.scene__node, .scene__user, .result, .scene__end'),
    )
    let pointerY: number | null = null
    let frame = 0

    /* Центр элемента в координатах линии (от её верха); не зависит от transform анимации линии. */
    const center = (el: HTMLElement) => {
      const f = flow.getBoundingClientRect().top
      const r = el.getBoundingClientRect()
      return r.top + r.height / 2 - f - rail.offsetTop
    }

    const apply = () => {
      frame = 0
      const full = rail.offsetHeight
      const rest = nodes.length ? center(nodes[0]) : 0
      const raw = pointerY === null ? rest : pointerY - flow.getBoundingClientRect().top - rail.offsetTop
      /* у самого низа заливка добегает до точки: курсор не обязан попасть в последние пиксели */
      const fill = raw >= full - 16 ? full : Math.max(0, raw)
      flow.style.setProperty('--fill', `${fill}px`)
      for (const el of marks) {
        const reach = el.classList.contains('scene__end') ? full - 1 : center(el)
        el.classList.toggle('is-lit', fill >= reach - 1)
      }
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(apply)
    }
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return
      pointerY = event.clientY
      flow.style.setProperty('--fill-t', '90ms')
      schedule()
    }
    const onLeave = () => {
      pointerY = null
      flow.style.setProperty('--fill-t', '420ms')
      schedule()
    }

    root.addEventListener('pointermove', onMove)
    root.addEventListener('pointerleave', onLeave)
    flow.addEventListener('animationend', schedule)
    window.addEventListener('resize', schedule)
    flow.style.setProperty('--fill-t', '420ms')
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      root.classList.remove('scene--follow')
      root.removeEventListener('pointermove', onMove)
      root.removeEventListener('pointerleave', onLeave)
      flow.removeEventListener('animationend', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [task.id])

  return (
    <aside ref={scene} className="scene" data-tour="example" aria-label="Пример ответа консультанта">
      <div className="scene__bar">
        <span className="scene__tag">Пример</span>
        <span className="scene__note">Так выглядит ответ. Настоящий будет на ваш вопрос</span>
      </div>
      <div key={task.id} className="scene__flow">
        <span className="scene__rail" aria-hidden="true" />
        <span className="scene__end" aria-hidden="true" />

        <section className="scene__step scene__step--q">
          <span className="scene__node" aria-hidden="true" />
          <h2 className="scene__h">Вопрос</h2>
          <p className="scene__user">{task.question}</p>
        </section>

        <section className="scene__step scene__step--a">
          <span className="scene__node" aria-hidden="true" />
          <h2 className="scene__h">Ответ консультанта</h2>
          <p className="scene__text">{task.advice}</p>
          <ul className="scene__checks" aria-label="Что консультант уточнит">
            {['объект', 'мощность', 'регион'].map((item) => (
              <li key={item}>
                <CheckIcon />
                {item}
              </li>
            ))}
          </ul>
        </section>

        <section className="scene__step scene__step--r">
          <span className="scene__node scene__node--end" aria-hidden="true" />
          <h2 className="scene__h">Что подойдёт</h2>
          <ul className="scene__results">
            {task.services.map((id) => {
              const service = SERVICE_BY_ID[id]
              return (
                <li key={id}>
                  <Link href={service.href} className="result">
                    <span className="result__name">{service.title}</span>
                    <ArrowIcon />
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
      </div>
    </aside>
  )
}

function Hero() {
  const [task, setTask] = useState<Task>(TASKS[0])
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="wrap hero__grid">
        <div className="hero__main">
          <div className="hero__copy" data-tour="hero">
            <h1 id="hero-title" className="hero__title">
              Разберёмся с энергией вашего бизнеса
            </h1>
            <p className="hero__lead">
              Учёт, потери, свои станции и оптовый рынок. Опишите задачу своими словами: консультант подскажет решение,
              подберёт оборудование и передаст специалисту краткое резюме
            </p>
          </div>
          <HeroField onPreview={setTask} />
          <p className="hero__browse">
            <span className="hero__browse-label">Хотите посмотреть сами?</span>
            <a
              href="#services"
              className="link-btn"
              onClick={(event) => {
                event.preventDefault()
                document.getElementById('services')?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth' })
              }}
            >
              Все решения
            </a>
            <Link href="/site/shop" className="link-btn">
              Каталог оборудования
            </Link>
          </p>
        </div>
        <ExampleScene task={task} />
      </div>
    </section>
  )
}

/* ---------- Две дороги ---------- */

function ProblemRoad() {
  const [openId, setOpenId] = useState<string>(TASKS[0].id)
  const base = useId()
  return (
    <div className="road road--problem">
      <h3 className="road__title">Я знаю свою проблему</h3>
      <p className="road__lead">Выберите, что происходит у вас. Покажем, что может помочь, и спросим консультанта о деталях</p>
      <ul className="problems">
        {TASKS.map((task) => {
          const open = openId === task.id
          return (
            <li key={task.id} className={`problem ${open ? 'problem--open' : ''}`}>
              <h4 className="problem__q">
                <button
                  type="button"
                  id={`${base}-${task.id}-b`}
                  aria-expanded={open}
                  aria-controls={`${base}-${task.id}-p`}
                  onClick={() => setOpenId(open ? '' : task.id)}
                >
                  <span>{task.label}</span>
                  <span className="problem__icon" aria-hidden="true" />
                </button>
              </h4>
              <div id={`${base}-${task.id}-p`} role="region" aria-labelledby={`${base}-${task.id}-b`} className="problem__a">
                <div className="problem__a-inner">
                  <p>{task.advice}</p>
                  <ul className="problem__links">
                    {task.services.map((id) => (
                      <li key={id}>
                        <Link href={SERVICE_BY_ID[id].href} className="tag">
                          {SERVICE_BY_ID[id].short}
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <button type="button" className="btn-line btn-line--small" onClick={() => askAssistant(task.question)}>
                    <ChatIcon />
                    Обсудить с консультантом
                  </button>
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function ProductRoad() {
  return (
    <div className="road road--product">
      <h3 className="road__title">Я знаю, что ищу</h3>
      <p className="road__lead">Откройте нужное направление, каталог или материалы без разговоров</p>
      <div className="finds">
        <section className="find find--dirs" aria-labelledby="find-directions">
          <h4 id="find-directions" className="find__h">
            Направления
          </h4>
          <ul className="find__tags">
            {SERVICE_GROUPS.flatMap((group) => group.services).map((id) => (
              <li key={id}>
                <Link href={SERVICE_BY_ID[id].href} className="tag">
                  {SERVICE_BY_ID[id].short}
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <section className="find" aria-labelledby="find-equipment">
          <h4 id="find-equipment" className="find__h">
            Оборудование
          </h4>
          <p className="find__text">{SERVICE_BY_ID.shop.text}</p>
          <Link href="/site/shop" className="link-btn">
            Открыть каталог
            <ArrowIcon />
          </Link>
        </section>
        <section className="find" aria-labelledby="find-docs">
          <h4 id="find-docs" className="find__h">
            Материалы
          </h4>
          <p className="find__text">Статьи и условия лежат внутри направлений. Документация к оборудованию есть в карточках товаров</p>
          <Link href="/site/condition-promotion" className="link-btn">
            Условия акции
            <ArrowIcon />
          </Link>
        </section>
      </div>
    </div>
  )
}

function Roads() {
  return (
    <section className="section roads" data-tour="roads" aria-labelledby="roads-title">
      <div className="wrap">
        <Reveal className="head">
          <h2 id="roads-title" className="head__title">
            С чего удобнее начать
          </h2>
        </Reveal>
        <Reveal className="roads__grid">
          <ProblemRoad />
          <ProductRoad />
        </Reveal>
      </div>
    </section>
  )
}

/* ---------- Направления ---------- */

function ServiceRow({ id }: { id: keyof typeof SERVICE_BY_ID }) {
  const service = SERVICE_BY_ID[id]
  return (
    <li className="srow">
      <div className="srow__body">
        <h4 className="srow__title">
          <Link href={service.href}>{service.title}</Link>
        </h4>
        <p className="srow__text">{service.text}</p>
      </div>
      <div className="srow__actions">
        <Link href={service.href} className="link-btn srow__more" aria-label={`${id === 'shop' ? 'Открыть магазин' : 'Подробнее'}: ${service.title}`}>
          {id === 'shop' ? 'Открыть магазин' : 'Подробнее'}
          <ArrowIcon />
        </Link>
        <button type="button" className="btn-line btn-line--small srow__ask" onClick={() => askAssistant(service.question)}>
          <ChatIcon />
          <span className="srow__ask-label">Спросить</span>
          <span className="visually-hidden"> консультанта: {service.title}</span>
        </button>
      </div>
    </li>
  )
}

const SHOP_GROUP: ServiceGroup = { id: 'equipment', title: 'Оборудование', hint: 'Счётчики, модемы, датчики и лицензии', services: ['shop'] }

function Services() {
  return (
    <section className="section services" id="services" data-tour="services" aria-labelledby="services-title">
      <div className="wrap">
        <Reveal className="head">
          <h2 id="services-title" className="head__title">
            Направления
          </h2>
          <p className="head__lead">Любое можно открыть целиком или обсудить с консультантом: он уточнит объект и предложит решение</p>
        </Reveal>
        <div className="sgroups">
          {[...SERVICE_GROUPS, SHOP_GROUP].map((group) => (
            <Reveal key={group.id} as="section" className="sgroup">
              <div className="sgroup__head">
                <h3 className="sgroup__title">{group.title}</h3>
                <p className="sgroup__hint">{group.hint}</p>
              </div>
              <ul className="sgroup__list">
                {group.services.map((id) => (
                  <ServiceRow key={id} id={id} />
                ))}
              </ul>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

/* ---------- Цифры, шаги, вопросы ---------- */

function Figures() {
  return (
    <section className="figures" data-tour="figures" aria-label="Платформа в цифрах">
      <div className="wrap">
        <dl className="figures__list">
          {FIGURES.map((figure) => (
            <Reveal key={figure.value} className="figures__item">
              <dt>{figure.value}</dt>
              <dd>{figure.label}</dd>
            </Reveal>
          ))}
        </dl>
      </div>
    </section>
  )
}

/**
 * Ход раздела «Как помогает консультант» по прокрутке.
 * Пишет в section: --how-p (0…1, длина линии от кружка 1 до кружка 4) и data-reached на каждом шаге.
 * Широкий экран: раздел закреплён (sticky), p идёт по пути прокрутки внутри дорожки.
 * Узкий экран: столбик, кончик линии — на уровне 60% высоты окна, как у линии страниц содержимого.
 */
function useHowScroll() {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const section = ref.current
    if (!section) return
    const track = section.querySelector<HTMLElement>('.how__track')
    const stage = section.querySelector<HTMLElement>('.how__stage')
    const list = section.querySelector<HTMLElement>('.how__steps')
    if (!track || !stage || !list) return
    const steps = [...list.querySelectorAll<HTMLElement>('.hstep')]
    const nodes = steps.map((step) => step.querySelector<HTMLElement>('.hstep__node'))
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    // Уменьшение движения: без data-live раздел показан полностью, закрепления нет
    if (reduced.matches) return
    section.dataset.live = ''

    const apply = (progress: number) => {
      section.style.setProperty('--how-p', progress.toFixed(4))
      steps.forEach((step, index) => {
        // шаг 1 загорается, как только линия тронулась; остальные — когда кончик дошёл до центра кружка
        const reached = index === 0 ? progress > 0.005 : progress >= index / (steps.length - 1) - 0.002
        if (reached) step.dataset.reached = ''
        else delete step.dataset.reached
      })
    }

    const cleanup = () => {
      delete section.dataset.live
      section.style.removeProperty('--how-p')
      section.style.removeProperty('--how-len')
      steps.forEach((step) => delete step.dataset.reached)
    }

    let frame = 0
    const update = () => {
      frame = 0
      let progress = 0
      if (window.getComputedStyle(stage).position === 'sticky') {
        // закреплённый раздел: путь прокрутки = высота дорожки минус высота сцены
        const stick = parseFloat(window.getComputedStyle(stage).top) || 0
        const range = Math.max(1, track.offsetHeight - stage.offsetHeight)
        const t = (stick - track.getBoundingClientRect().top) / range
        // небольшие паузы в начале и в конце пути
        progress = Math.min(1, Math.max(0, (t - 0.06) / 0.86))
      } else {
        const first = nodes[0]
        const last = nodes[nodes.length - 1]
        if (!first || !last) return
        const top = first.getBoundingClientRect().top + first.offsetHeight / 2
        const length = Math.max(1, last.getBoundingClientRect().top + last.offsetHeight / 2 - top)
        section.style.setProperty('--how-len', `${length.toFixed(1)}px`)
        progress = Math.min(1, Math.max(0, (window.innerHeight * 0.6 - top) / length))
      }
      apply(progress)
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    observer?.observe(list)
    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      observer?.disconnect()
      if (frame) window.cancelAnimationFrame(frame)
      cleanup()
    }
  }, [])
  return ref
}

function How() {
  const ref = useHowScroll()
  return (
    <section className="how on-slab" id="how" data-tour="steps" aria-labelledby="how-title" ref={ref}>
      <div className="how__track">
        <div className="how__stage">
          <div className="wrap">
            <Reveal className="how__head">
              <h2 id="how-title" className="how__title">
                Как помогает консультант
              </h2>
              <p className="how__lead">Вы рассказываете о задаче один раз. Дальше разговор ведёт к решению, а специалист получает его уже собранным</p>
            </Reveal>
            <ol className="how__steps">
              <span className="how__rail" aria-hidden="true" />
              <span className="how__line" aria-hidden="true" />
              {STEPS.map((step, index) => (
                <li key={step.title} className="hstep">
                  <span className="hstep__node">{index + 1}</span>
                  <h3 className="hstep__title">{step.title}</h3>
                  <p className="hstep__text">{step.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
      <div className="wrap">
        <Reveal className="how__cta">
          <button type="button" className="btn-ask btn-ask--onDark" onClick={() => askAssistant()}>
            <ChatIcon />
            Рассказать о задаче
          </button>
        </Reveal>
      </div>
    </section>
  )
}

export function Landing() {
  return (
    <>
      <Hero />
      <Roads />
      <Services />
      <Figures />
      <How />

      <section className="section faq" data-tour="faq" aria-labelledby="faq-title">
        <div className="wrap faq__grid">
          <Reveal className="faq__head">
            <h2 id="faq-title" className="head__title">
              Частые вопросы
            </h2>
          </Reveal>
          <Reveal>
            <Faq items={FAQ} />
          </Reveal>
        </div>
      </section>

      <section className="closing" aria-labelledby="closing-title">
        <div className="wrap">
          <Reveal className="closing__panel">
            <h2 id="closing-title" className="closing__title">
              Не нашли свою задачу? Расскажите консультанту
            </h2>
            <p className="closing__lead">Он ответит по делу, а если понадобится специалист, передаст ему ваш разговор</p>
            <div className="closing__actions">
              <button type="button" className="btn-ask btn-ask--onDark" onClick={() => askAssistant()}>
                <ChatIcon />
                Спросить консультанта
              </button>
              <Link href="/site/shop" className="btn-line btn-line--onDark">
                Перейти в каталог
              </Link>
            </div>
          </Reveal>
        </div>
      </section>
    </>
  )
}
