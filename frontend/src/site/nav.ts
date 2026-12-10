import { SERVICES } from './content'
import type { Service, ServiceId } from './content'

export const SERVICE_BY_ID = Object.fromEntries(SERVICES.map((service) => [service.id, service])) as Record<ServiceId, Service>

export interface ServiceGroup {
  id: string
  title: string
  hint: string
  services: ServiceId[]
}

/** Восемь направлений, сгруппированные по тому, что нужно сделать. Магазин — отдельный пункт меню «Оборудование». */
export const SERVICE_GROUPS: ServiceGroup[] = [
  { id: 'metering', title: 'Учёт и мониторинг', hint: 'Данные приборов в одном месте', services: ['askue', 'meters', 'thermo', 'water'] },
  { id: 'control', title: 'Потери и контроль', hint: 'Где электроэнергия уходит мимо учёта', services: ['losses', 'mining'] },
  { id: 'energy', title: 'Энергия и рынок', hint: 'Своя генерация и закупка дешевле', services: ['solar', 'orem'] },
]

/** Адреса разделов направлений без магазина: у них один пункт меню «Решения». */
export const SOLUTION_HREFS = SERVICES.filter((service) => service.id !== 'shop').map((service) => service.href)
