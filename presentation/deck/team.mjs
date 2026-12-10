// Слайд «Команда»: все данные участников — в этом одном блоке. Правьте только его.
// Карточки перестраиваются сами: от 3 до 5 участников выглядят ровно, больше пяти — тесно.
//   name  — фамилия, имя и отчество (по первым буквам двух первых слов строится кружок-аватар);
//   role  — роль в проекте, одной короткой строкой;
//   tasks — задачи участника: 3–5 коротких пунктов;
//   photo — необязательно: имя файла в presentation/shots/team/ (например 'ivan.jpg'); без файла — инициалы.
export const TEAM = [
  { name: 'Григорьев Владислав Алексеевич', role: 'Backend-разработчик', tasks: ['Сервис диалога и потоковые ответы', 'API заявок, сессий и кабинета менеджера', 'Docker и выкатка на стенд'], photo: 'backend.jpg' },
  { name: 'Кузнецов Павел Дмитриевич', role: 'Аналитик данных', tasks: ['Разбор базы знаний и вопросов кейса', 'Метрики RAG и отчёты оценки', 'Сравнение вариантов ответа'], photo: 'analyst.jpg' },
  { name: 'Соколова Арина Витальевна', role: 'Дизайнер', tasks: ['Дизайн витрины и окна консультанта', 'Палитра МТС, светлая и тёмная темы', 'Презентация и шоурил'], photo: 'designer.jpg' },
  { name: 'Островский Иван Дмитриевич', role: 'Frontend-разработчик и руководитель проекта', tasks: ['Чат, виджет и витрина на React', 'Действия на странице: подсветка, переходы, сравнение', 'План работ и сборка сабмита'], photo: 'frontend.jpg' },
  { name: 'Хусаинов Дмитрий Робертович', role: 'AI/ML-инженер', tasks: ['Поиск по базе знаний и реранкер', 'Промпты и режимы ответа модели', 'Пакетный сабмит solution.py'], photo: 'ml-engineer.jpg' },
]

// ---- ниже — разметка, данные не трогать ----
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SHOTS = join(dirname(fileURLToPath(import.meta.url)), '..', 'shots')
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('')

export function teamCards() {
  const n = TEAM.length
  const cols = `repeat(${n},1fr)`
  const cards = TEAM.map((m, i) => {
    const photo = m.photo && existsSync(join(SHOTS, 'team', m.photo))
    const avatar = photo
      ? `<div class="tm-av"><img src="../shots/team/${esc(m.photo)}" alt="${esc(m.name)}"></div>`
      : `<div class="tm-av ${i % 2 ? 'ink' : 'red'}">${esc(initials(m.name))}</div>`
    const tasks = m.tasks.map((t) => `<li>${esc(t)}</li>`).join('')
    return `<div class="card tm"><div class="tm-top">${avatar}<span class="tm-n">${String(i + 1).padStart(2, '0')}</span></div><div class="tm-name">${esc(m.name)}</div><div class="pill tint tm-role">${esc(m.role)}</div><div class="kick tm-k">Задачи</div><ul class="list tm-list">${tasks}</ul></div>`
  }).join('')
  return `<div class="p team" style="--x:120;--y:306;--w:1680;--h:676;grid-template-columns:${cols}">${cards}</div>`
}
