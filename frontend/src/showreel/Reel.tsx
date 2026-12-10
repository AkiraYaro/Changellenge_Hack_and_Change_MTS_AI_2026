import { easeInOut, seg } from './anim'
import { Devices, DEV } from './Devices'
import { Finale } from './Finale'
import { OPEN_EXTRA, SHIFT } from './data'
import { Open } from './Open'
import { Stage } from './Stage'

/** Финал считает своё время по прежней раскладке: ft = st - FINALE_SHIFT (st — время сцены). */
/** Сцена «Работает везде» удлинилась на 3230 мс (подписи устройств), финал идёт за её концом DEV.end с прежним отступом. */
export const FINALE_SHIFT = 5050 + 3230

/** Весь ролик: слои сцен, переходы между ними — функции времени (мс). Сцены после заставки идут по st = t + SHIFT. */
export function Reel({ t }: { t: number }) {
  const st = t + SHIFT
  const red = easeInOut(seg(st, DEV.end, DEV.end + 500))
  const finale = easeInOut(seg(st, DEV.end + 250, DEV.end + 750))
  const ft = st - FINALE_SHIFT

  return (
    <div className="reel site">
      {st >= 3500 && st < DEV.from && (
        <div className="reel-layer">
          <Stage t={st} />
        </div>
      )}
      {st >= DEV.from && st < DEV.end + 900 && (
        <div className="reel-layer">
          <Devices t={st} />
        </div>
      )}
      {st >= DEV.end && st < DEV.end + 900 && (
        <div className="reel-layer reel-red" style={{ clipPath: `inset(${(1 - red) * 100}% 0 0 0)` }} />
      )}
      {st >= DEV.end + 250 && (
        <div className="reel-layer" style={{ clipPath: finale < 1 ? `inset(${(1 - finale) * 100}% 0 0 0)` : undefined }}>
          <Finale t={ft} />
        </div>
      )}
      {t < 3000 + OPEN_EXTRA && <Open t={t} />}
    </div>
  )
}
