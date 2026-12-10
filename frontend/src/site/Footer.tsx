import { Link } from '../router'
import { ExternalIcon } from './icons'
import { SERVICE_BY_ID, SERVICE_GROUPS } from './nav'
import { ThemeSwitch } from './ThemeSwitch'

export function Footer() {
  return (
    <footer className="footer">
      <div className="wrap footer__top">
        <div className="footer__about">
          <p className="footer__brand">МТС Energytool</p>
          <p className="footer__note">Демонстрационная копия открытого содержимого energytool.mts.ru для кейса Hack&amp;Change 2026</p>
          <ThemeSwitch />
        </div>
        <nav className="footer__cols" aria-label="Разделы в подвале">
          {SERVICE_GROUPS.map((group) => (
            <div key={group.id} className="footer__col">
              <p className="footer__h">{group.title}</p>
              <ul>
                {group.services.map((id) => (
                  <li key={id}>
                    <Link href={SERVICE_BY_ID[id].href}>{SERVICE_BY_ID[id].short}</Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="footer__col">
            <p className="footer__h">Оборудование</p>
            <ul>
              <li>
                <Link href="/site/shop">Каталог</Link>
              </li>
              <li>
                <Link href="/site/condition-promotion">Условия акции</Link>
              </li>
              <li>
                <a href="https://energytool.mts.ru" target="_blank" rel="noreferrer" className="footer__ext">
                  Оферты на energytool.mts.ru
                  <ExternalIcon />
                  <span className="visually-hidden"> (откроется в новой вкладке)</span>
                </a>
              </li>
            </ul>
          </div>
        </nav>
      </div>
      <div className="footer__tools">
        <div className="wrap footer__tools-row">
          <p className="footer__tools-label">Для жюри и менеджеров</p>
          <ul>
            <li>
              <Link href="/">Чат консультанта</Link>
            </li>
            <li>
              <Link href="/history">Кабинет менеджера</Link>
            </li>
          </ul>
        </div>
      </div>
    </footer>
  )
}
