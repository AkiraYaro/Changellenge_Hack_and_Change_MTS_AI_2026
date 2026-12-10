import type { CSSProperties } from 'react'
import { Link } from './router'
import './Launcher.css'

/** Стартовый экран: два входа — витрина с виджетом консультанта и чат с отладкой. */

const bar = (width: string) => ({ '--w': width }) as CSSProperties

function SitePreview() {
  return (
    <div className="lnch__shot lnch__shot--site" aria-hidden="true">
      <div className="lnch__bar">
        <i />
        <i />
        <i />
        <span>energytool.mts.ru</span>
      </div>
      <div className="lnch__page">
        <b className="lnch__ph lnch__ph--title" />
        <b className="lnch__ph lnch__ph--title lnch__ph--short" />
        <b className="lnch__ph lnch__ph--line" />
        <div className="lnch__tiles">
          <b />
          <b />
          <b />
        </div>
      </div>
      <div className="lnch__widget">
        <p className="lnch__bubble lnch__bubble--user lnch__step lnch__step--1">Как снизить потери в сети?</p>
        <p className="lnch__bubble lnch__bubble--bot lnch__step lnch__step--2">
          <span className="lnch__dots">
            <i />
            <i />
            <i />
          </span>
        </p>
        <p className="lnch__bubble lnch__bubble--bot lnch__bubble--answer lnch__step lnch__step--3">
          <b className="lnch__ph lnch__ph--line" />
          <b className="lnch__ph lnch__ph--line lnch__ph--short" />
        </p>
      </div>
    </div>
  )
}

function ChatPreview() {
  return (
    <div className="lnch__shot lnch__shot--chat" aria-hidden="true">
      <p className="lnch__bubble lnch__bubble--user lnch__step lnch__step--1">Нужен учёт для завода</p>
      <p className="lnch__bubble lnch__bubble--bot lnch__bubble--answer lnch__step lnch__step--2">
        <b className="lnch__ph lnch__ph--line" />
        <b className="lnch__ph lnch__ph--line lnch__ph--short" />
      </p>
      <div className="lnch__debug lnch__step lnch__step--3">
        <span>Поиск</span>
        <i style={bar('38%')} />
        <span>Генерация</span>
        <i style={bar('82%')} />
        <span>Судья</span>
        <i style={bar('64%')} />
      </div>
    </div>
  )
}

export function Launcher() {
  return (
    <div className="lnch">
      <div className="lnch__glow" aria-hidden="true" />
      <header className="lnch__head">
        <p className="lnch__mark">
          <span className="lnch__mts">МТС</span> Energytool
        </p>
        <p className="lnch__note">Демо-стенд Hack&amp;Change 2026</p>
      </header>

      <main className="lnch__main">
        <h1 className="lnch__title">ИИ-консультант для бизнеса</h1>
        <p className="lnch__lead">Выберите, как с ним познакомиться: на сайте или в чате с отладкой</p>

        <div className="lnch__doors">
          <Link href="/site" className="lnch__door lnch__door--site">
            <SitePreview />
            <span className="lnch__text">
              <span className="lnch__name">Витрина</span>
              <span className="lnch__desc">Сайт Energytool с консультантом в углу экрана. Так его увидит клиент</span>
            </span>
            <span className="lnch__go">Открыть витрину</span>
          </Link>

          <Link href="/chat" className="lnch__door lnch__door--chat">
            <ChatPreview />
            <span className="lnch__text">
              <span className="lnch__name">Чат с отладкой</span>
              <span className="lnch__desc">
                Чистый диалог. Время этапов, найденные документы и оценка судьи под каждым ответом
              </span>
            </span>
            <span className="lnch__go">Открыть чат</span>
          </Link>
        </div>
      </main>
    </div>
  )
}
