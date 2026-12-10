import { BoltIcon } from '../site/icons'
import { easeInOut, easeOut, easeOutExpo, seg } from './anim'
import { TEAM } from './data'

const SLOGAN = ['Консультант,', 'который знает', 'ответ.']

/**
  Финал: слоган крупно и подпись. Движение заканчивается к 34,6 с. Имена команды выходят раньше, чем прежде (с 31,5 с, последнее полностью видно
  к 32,9 с), чтобы весь столбик стоял не меньше 2,5 с до конца ролика; слоган и подпись видны не меньше 1,6 с.
*/
export function Finale({ t }: { t: number }) {
  const word = easeOutExpo(seg(t, 30900, 31600))
  const rule = easeInOut(seg(t, 31500, 32200))
  const line = easeInOut(seg(t, 34000, 34600))
  const foot = easeOut(seg(t, 32500, 33000))
  const drift = 1 - easeInOut(seg(t, 30500, 34600))
  return (
    <div className="reel-finale" style={{ perspective: 1500 }}>
      <div
        className="reel-plane"
        style={{ transform: `rotateY(${(-7 * drift).toFixed(3)}deg) rotateX(${(3 * drift).toFixed(3)}deg) scale(${(1 + 0.05 * drift).toFixed(4)})` }}
      >
      <div className="reel-finale__team">
        <span className="reel-finale__team-rule" style={{ transform: `scaleY(${rule})` }} />
        <ul className="reel-finale__team-list">
          {TEAM.map((name, index) => {
            const k = easeOut(seg(t, 31500 + index * 220, 31500 + index * 220 + 800))
            return (
              <li key={name} style={{ opacity: k, transform: `translateY(${((1 - k) * 28).toFixed(2)}px)` }}>
                {name}
              </li>
            )
          })}
        </ul>
      </div>
      <div className="reel-finale__brand" style={{ clipPath: `inset(-30% ${(1 - word) * 100}% -30% -10%)`, transform: `translateX(${(1 - word) * -50}px)` }}>
        <span className="reel-finale__mark">
          <BoltIcon />
        </span>
        <span className="reel-finale__word">Energytool</span>
      </div>
      <p className="reel-finale__slogan">
        {SLOGAN.map((line, index) => {
          const k = easeOutExpo(seg(t, 31400 + index * 220, 31400 + index * 220 + 700))
          return (
            <span key={line} className="reel-finale__line">
              <span style={{ transform: `translateY(${(1 - k) * 110}%)` }}>{line}</span>
            </span>
          )
        })}
      </p>
      <p className="reel-finale__foot" style={{ opacity: foot, transform: `translateY(${(1 - foot) * 20}px)` }}>
        Hack&amp;Change 2026 · кейс МТС
      </p>
      <span className="reel-finale__line-red" style={{ transform: `scaleX(${line})` }} />
      </div>
    </div>
  )
}
