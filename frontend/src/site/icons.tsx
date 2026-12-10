import type { ReactNode, SVGProps } from 'react'

/** Небольшой набор значков: единая линия 1.8, без внешних файлов. */
function Icon({ children, ...rest }: SVGProps<SVGSVGElement> & { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="1.25em"
      height="1.25em"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  )
}

export const BoltIcon = () => (
  <Icon fill="currentColor" stroke="none">
    <path d="M13.5 2 5 13.5h6L10 22l9-12h-6z" />
  </Icon>
)
export const ArrowIcon = () => (
  <Icon className="arrow">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </Icon>
)
export const ExternalIcon = () => (
  <Icon className="arrow">
    <path d="M8 16 17 7M9 7h8v8" />
  </Icon>
)
export const ChatIcon = () => (
  <Icon>
    <path d="M4 5.5h16v10H12l-5 4v-4H4z" />
  </Icon>
)
export const CloseIcon = () => (
  <Icon>
    <path d="M6 6l12 12M18 6 6 18" />
  </Icon>
)
export const MenuIcon = () => (
  <Icon>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </Icon>
)
export const SunIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />
  </Icon>
)
export const MoonIcon = () => (
  <Icon>
    <path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" />
  </Icon>
)
export const SearchIcon = () => (
  <Icon>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4.5 4.5" />
  </Icon>
)
export const FilterIcon = () => (
  <Icon>
    <path d="M4 6h16M7 12h10M10 18h4" />
  </Icon>
)
export const ChevronIcon = () => (
  <Icon className="chevron">
    <path d="m6 9 6 6 6-6" />
  </Icon>
)
export const CheckIcon = () => (
  <Icon strokeWidth="2.4">
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Icon>
)
export const MicIcon = () => (
  <Icon>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
  </Icon>
)
export const SendIcon = () => (
  <Icon>
    <path d="M4 12 20 4l-5 16-3.5-6.5z" />
  </Icon>
)
export const SpeakerIcon = ({ muted }: { muted?: boolean }) => (
  <Icon>
    <path d="M4 10v4h3.5L12 18V6L7.5 10z" />
    {muted ? <path d="m16 9.5 4 5M20 9.5l-4 5" /> : <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />}
  </Icon>
)
export const RestartIcon = () => (
  <Icon>
    <path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5M4.5 4.5v4h4" />
  </Icon>
)
export const StopIcon = () => (
  <Icon fill="currentColor" stroke="none">
    <rect x="6" y="6" width="12" height="12" rx="2" />
  </Icon>
)
export const RouteIcon = () => (
  <Icon>
    <circle cx="6" cy="18" r="2.2" />
    <circle cx="18" cy="6" r="2.2" />
    <path d="M8.2 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.8" />
  </Icon>
)
export const BackIcon = () => (
  <Icon>
    <path d="M9 7 4 12l5 5M4 12h10a6 6 0 0 1 6 6v1" />
  </Icon>
)
export const MarkerIcon = () => (
  <Icon>
    <path d="m14.5 5.5 4 4L10 18H6v-4zM4 21h16" />
  </Icon>
)
export const ExpandIcon = () => (
  <Icon>
    <path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" />
  </Icon>
)
export const CollapseIcon = () => (
  <Icon>
    <path d="M20 10h-6V4M4 14h6v6M14 10l7-7M3 21l7-7" />
  </Icon>
)
/** Место-элемент: прицел. */
export const ElementPlaceIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 3v4M12 17v4M3 12h4M17 12h4" />
  </Icon>
)
/** Место-фраза: кавычки. */
export const QuotePlaceIcon = () => (
  <Icon>
    <path d="M9.5 7C7 7.5 5.5 9.5 5.5 12v4.5h4.5V12H7.5c0-1.6.8-2.6 2-3zM18.5 7c-2.5.5-4 2.5-4 5v4.5H19V12h-2.5c0-1.6.8-2.6 2-3z" />
  </Icon>
)
/** Место-раздел: заголовок со строками текста. */
export const SectionPlaceIcon = () => (
  <Icon>
    <path d="M5 6h8M5 11h14M5 15h14M5 19h9" />
  </Icon>
)
/** Просто страница. */
export const PagePlaceIcon = () => (
  <Icon>
    <path d="M7 3.5h7l4 4V20.5H7z M14 3.5v4h4" />
  </Icon>
)
export const CompareIcon = () => (
  <Icon>
    <path d="M7 4v16M17 4v16M3.5 8H7M17 16h3.5M7 12h10" />
  </Icon>
)
export const PlusIcon = () => (
  <Icon strokeWidth="2.2">
    <path d="M12 5v14M5 12h14" />
  </Icon>
)

/** Значки карточек страниц: подбираются по теме карточки (см. topicIcon). */
export type TopicIconName =
  | 'meter' | 'camera' | 'bot' | 'money' | 'shield' | 'cloud' | 'database' | 'chart' | 'drop' | 'sun'
  | 'thermo' | 'pin' | 'clock' | 'doc' | 'signal' | 'bell' | 'award' | 'sliders' | 'bolt' | 'users'
  | 'chip' | 'monitor' | 'check'

const TOPIC_PATHS: Record<TopicIconName, ReactNode> = {
  meter: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="3" />
      <path d="M7.5 10h4M7.5 14h9" />
      <circle cx="16" cy="10" r="1.2" />
    </>
  ),
  camera: (
    <>
      <path d="M4 8.5h3L8.6 6h6.8L17 8.5h3V19H4z" />
      <circle cx="12" cy="13.5" r="3.3" />
    </>
  ),
  bot: (
    <>
      <rect x="5" y="8.5" width="14" height="10" rx="3" />
      <path d="M12 8.5V5.5M9.5 13.5h.01M14.5 13.5h.01M10 16.2h4" />
      <circle cx="12" cy="4.5" r="1" />
    </>
  ),
  money: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M14.6 9.4c-.6-.8-1.5-1.2-2.6-1.2-1.4 0-2.5.8-2.5 1.9 0 2.6 5.1 1.3 5.1 3.9 0 1.1-1.1 1.9-2.6 1.9-1.1 0-2-.4-2.6-1.2M12 6.4v1.8M12 15.8v1.8" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3 5 6v5.2c0 4.4 3 7.9 7 9.8 4-1.9 7-5.4 7-9.8V6z" />
      <path d="m9 12 2.2 2.2L15.2 10" />
    </>
  ),
  cloud: <path d="M7.5 18.5a4 4 0 0 1-.6-7.95A5.6 5.6 0 0 1 17.7 9.6a4.45 4.45 0 0 1-.2 8.9z" />,
  database: (
    <>
      <ellipse cx="12" cy="6" rx="7" ry="3" />
      <path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" />
    </>
  ),
  chart: <path d="M4 4.5V20h16M8 16v-4M12 16V8M16 16v-6" />,
  drop: <path d="M12 3.5s6 6.2 6 10.4a6 6 0 0 1-12 0C6 9.7 12 3.5 12 3.5z" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />
    </>
  ),
  thermo: <path d="M10 14.4V5.5a2 2 0 0 1 4 0v8.9a4 4 0 1 1-4 0zM12 9v6" />,
  pin: (
    <>
      <path d="M12 21s6-5.6 6-10a6 6 0 0 0-12 0c0 4.4 6 10 6 10z" />
      <circle cx="12" cy="11" r="2.2" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  doc: <path d="M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5" />,
  signal: (
    <>
      <path d="M4.5 9.5a10 10 0 0 1 15 0M7.5 12.8a5.8 5.8 0 0 1 9 0" />
      <circle cx="12" cy="16.5" r="1.2" />
      <path d="M12 18v3" />
    </>
  ),
  bell: <path d="M6 17v-6a6 6 0 0 1 12 0v6l1.5 2h-15zM10 21.5h4" />,
  award: <path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" />,
  sliders: (
    <>
      <path d="M4 7h9M19 7h1M4 17h1M11 17h9" />
      <circle cx="16" cy="7" r="2.2" />
      <circle cx="8" cy="17" r="2.2" />
    </>
  ),
  bolt: <path d="M13.5 2.5 5.5 13.5h6l-1 8 8-11h-6z" />,
  users: (
    <>
      <circle cx="9" cy="8.5" r="3" />
      <path d="M3.5 19a5.5 5.5 0 0 1 11 0M15.5 6a3 3 0 0 1 0 5.5M18 14.5a5.5 5.5 0 0 1 2.5 4.5" />
    </>
  ),
  chip: (
    <>
      <rect x="7" y="7" width="10" height="10" rx="2" />
      <path d="M10 3.5v3.5M14 3.5v3.5M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5" />
    </>
  ),
  monitor: (
    <>
      <rect x="3" y="4.5" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16.5V20M7 12l3-3 2.5 2 3.5-4" />
    </>
  ),
  check: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m8.5 12.2 2.5 2.5 4.5-5" />
    </>
  ),
}

export const TopicIcon = ({ name }: { name: TopicIconName }) => <Icon>{TOPIC_PATHS[name]}</Icon>

const TOPIC_RULES: [RegExp, TopicIconName][] = [
  [/iso|опыт|оценк|награ|уникальн|стандарт/, 'award'],
  [/бот|чат|консульт/, 'bot'],
  [/оповещ|уведомл/, 'bell'],
  [/фото|камер|распозн|изображ|ввод/, 'camera'],
  [/любом месте|геопозиц/, 'pin'],
  [/аналит|график|отчет|анализ/, 'chart'],
  [/топкон|topcon|солнеч|панел/, 'sun'],
  [/нормативн|договор|документ/, 'doc'],
  [/безопас|защит|аварий|надежн|гаранти/, 'shield'],
  [/счетчик|учет|показан/, 'meter'],
  [/экономи|расход|тариф|выгод|стоим|цен|затрат/, 'money'],
  [/хранен|центр обработки|сбор данных/, 'database'],
  [/облак|сервер/, 'cloud'],
  [/вод|давлен|утечк/, 'drop'],
  [/температур|тепл/, 'thermo'],
  [/скорост|время|быстр|срок/, 'clock'],
  [/связ|gsm|nb-iot|apn|трафик|подключен|устройств|внешн/, 'signal'],
  [/нагрузк|управля|энерг/, 'bolt'],
  [/индивидуал|абонент|личн|клиент|идентиф/, 'users'],
  [/мониторинг|контрол|онлайн/, 'monitor'],
  [/технолог|обработк|интеллект|современн/, 'chip'],
  [/гибк|готов|ключ|настро|установк/, 'sliders'],
]

/** Значок по теме карточки: первое совпавшее ключевое слово заголовка, иначе галочка. */
export function topicIcon(title: string): TopicIconName {
  const text = title.toLowerCase().replace(/ё/g, 'е')
  return TOPIC_RULES.find(([rule]) => rule.test(text))?.[1] ?? 'check'
}
