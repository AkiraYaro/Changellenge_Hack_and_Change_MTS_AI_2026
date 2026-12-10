// Диаграмма слайда 13: оценки платформы по отправкам (вставляется в HTML при сборке).
// Данные: openspec/reference/experiments.md, таблица отправок (11-15 ноября 2026).
export const SCORES = [
  ['11.11', [0.527, 0.553, 0.446, 0.584, 0.518]],
  ['12.11', [0.486, 0.42, 0.493, 0.482, 0.457]],
  ['13.11', [0.597, 0.521, 0.561, 0.598, 0.58]],
  ['14.11', [0.589, 0.578, 0.5, 0.595, 0.635]],
  ['15.11', [0.477, 0.566, 0.601, 0.573, 0.559]],
  ['16.11', [0.550, 0.626, 0.614, 0.543, 0.602]],
];
const BEST = 0.635;
const FIRST = 0.527;
const fmt = (v, dec = 3) => v.toFixed(dec).replace('.', ',');

export function chart13() {
  const W = 1020, H = 470, GRIDW = 850;
  const X0 = 58, PITCH = 25, BAR = 20, GAP = 18;
  const TOP = 34, BASE = 376, LO = 0.4, HI = 0.65;
  const yv = (v) => BASE - ((v - LO) / (HI - LO)) * (BASE - TOP);
  let s = `<svg class="p" style="--x:40;--y:112;--w:${W};--h:${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Оценки платформы по отправкам, шкала от 0,40">`;
  // сетка и подписи оси
  for (const v of [0.4, 0.45, 0.5, 0.55, 0.6, 0.65]) {
    s += `<line x1="${X0 - 14}" x2="${X0 + GRIDW}" y1="${yv(v)}" y2="${yv(v)}" stroke="${v === 0.4 ? '#BBC1C7' : '#E2E5EB'}" stroke-width="${v === 0.4 ? 2 : 1.5}"/>`;
    s += `<text x="${X0 - 24}" y="${yv(v) + 5}" text-anchor="end" font-size="15" fill="#626C77">${fmt(v, 2)}</text>`;
  }
  // знак разрыва шкалы у нуля оси
  s += `<path d="M${X0 - 44} ${BASE + 14} l10 -8 l8 10 l10 -8" fill="none" stroke="#969FA8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" transform="translate(-4 4)"/>`;
  // пунктир первой отправки
  s += `<line x1="${X0 - 14}" x2="${X0 + GRIDW}" y1="${yv(FIRST)}" y2="${yv(FIRST)}" stroke="#FF0032" stroke-width="2.5" stroke-dasharray="9 7" opacity=".75"/>`;
  s += `<text x="${X0 + GRIDW + 12}" y="${yv(FIRST) - 4}" font-size="15" font-weight="600" fill="#FF0032">первая</text><text x="${X0 + GRIDW + 12}" y="${yv(FIRST) + 15}" font-size="15" font-weight="600" fill="#FF0032">отправка</text><text x="${X0 + GRIDW + 12}" y="${yv(FIRST) + 34}" font-size="15" font-weight="600" fill="#FF0032">0,527</text>`;
  // столбики
  let x = X0;
  for (const [date, vals] of SCORES) {
    const gx = x;
    for (const v of vals) {
      const best = v === BEST;
      const fill = best ? '#FF0032' : v >= 0.59 ? '#1D2023' : '#BBC1C7';
      const y = yv(v);
      s += `<path d="M${x} ${BASE} V${y + 4} a4 4 0 0 1 4 -4 h${BAR - 8} a4 4 0 0 1 4 4 V${BASE} Z" fill="${fill}"/>`;
      s += `<text x="${x + BAR / 2}" y="${y - 9}" text-anchor="middle" font-size="${best ? 16 : 11}" font-weight="${best ? 700 : 500}" fill="${best ? '#FF0032' : '#626C77'}">${fmt(v).replace(/^0/, '')}</text>`;
      x += PITCH;
    }
    const cx = (gx + x - (PITCH - BAR)) / 2;
    s += `<text x="${cx}" y="${BASE + 32}" text-anchor="middle" font-size="18" font-weight="600" fill="#1D2023">${date}</text>`;
    x += GAP;
  }
  s += '</svg>';
  return s;
}
