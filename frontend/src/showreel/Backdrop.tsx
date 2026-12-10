import { BoltIcon, SendIcon } from '../site/icons'
import { TASKS } from '../site/content'
import { CATALOG, formatPrice } from '../site/catalog'
import { easeInOut, seg } from './anim'

/**
  Витрина Energytool как фон: главная (шапка, заголовок, поле вопроса, готовые запросы), ниже раздел магазина.
  Те же токены и классы, что у настоящей главной; в кадре её размывает глубина резкости, поэтому здесь важны
  цвет, ритм и крупные формы. Время нужно только для медленной прокрутки: кадр — функция времени.
*/

/** Начало и конец медленной прокрутки фона, мс сцены. */
const SCROLL = [6400, 34500]
/** Насколько фон прокручивается, px. */
const TRAVEL = 1080

const SHOP = CATALOG.filter((item) => item.price !== undefined && item.image).slice(0, 8)

/** Смещение витрины вверх в момент t, px. */
export const backdropScroll = (t: number) => -TRAVEL * easeInOut(seg(t, SCROLL[0], SCROLL[1]))

export function Backdrop({ t, dark = false, wide = false }: { t: number; dark?: boolean; wide?: boolean }) {
  return (
    <div className={`reel-bg ${dark ? 'tone-dark' : ''} ${wide ? 'reel-bg--wide' : ''}`}>
      <div className="reel-bg__page" style={{ transform: `translateY(${backdropScroll(t).toFixed(1)}px)` }}>
        <div className="reel-home__bar">
          <span className="brand">
            <span className="brand__mark">
              <BoltIcon />
            </span>
            <span className="brand__name">Energytool</span>
            <span className="brand__owner">МТС</span>
          </span>
          <span className="reel-home__nav">
            <span>Решения</span>
            <span>Магазин</span>
            <span>Тарифы</span>
            <span>О сервисе</span>
          </span>
        </div>
        <h1 className="hero__title reel-home__title">
          <span className="reel-home__mask">Разберёмся с энергией</span>
          <span className="reel-home__mask">вашего бизнеса</span>
        </h1>
        <p className="hero__lead reel-home__lead">Опишите задачу своими словами: консультант подскажет решение и подберёт оборудование.</p>
        <div className="hero__ask reel-ask reel-bg__ask">
          <div className="ask">
            <div className="ask__form">
              <p className="ask__label">Опишите вашу задачу</p>
              <p className="reel-bg__field">Например: счета за электричество выросли, а причину мы не знаем</p>
              <div className="ask__row">
                <p className="ask__hint">Ответит консультант Energytool. Разговор можно продолжить на любой странице.</p>
                <span className="btn-ask ask__send">
                  Спросить
                  <SendIcon />
                </span>
              </div>
            </div>
          </div>
        </div>
        <div className="starters reel-home__starters">
          <p className="starters__label">Или начните с готового запроса</p>
          <ul className="starters__list">
            {TASKS.slice(0, 4).map((task) => (
              <li key={task.id}>
                <span className="starter">{task.label}</span>
              </li>
            ))}
          </ul>
        </div>

        <section className="reel-bg__shop">
          <h2>Магазин оборудования</h2>
          <ul className="reel-bg__grid">
            {SHOP.map((item) => (
              <li key={item.id} className="reel-bg__card">
                <span className="reel-bg__photo">{item.kind}</span>
                <b>{item.name}</b>
                <span>{formatPrice(item)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  )
}
