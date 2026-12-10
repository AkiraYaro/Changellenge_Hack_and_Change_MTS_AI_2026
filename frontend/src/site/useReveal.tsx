import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, ElementType, ReactNode } from 'react'

/**
 * Однократное появление блока при входе в экран.
 * Если IntersectionObserver недоступен, блок виден сразу: скрытым навсегда он остаться не может.
 */
export function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [shown, setShown] = useState(() => typeof IntersectionObserver === 'undefined')

  useEffect(() => {
    const node = ref.current
    if (shown || !node) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShown(true)
          observer.disconnect()
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.05 },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [shown])

  return [ref, shown] as const
}

interface RevealProps {
  as?: ElementType
  /** Порядок внутри группы: задержка растёт с шагом 70 мс, но не больше 280 мс. */
  index?: number
  className?: string
  children: ReactNode
  id?: string
}

export function Reveal({ as: Tag = 'div', index = 0, className = '', children, id }: RevealProps) {
  const [ref, shown] = useReveal<HTMLElement>()
  const style = { '--delay': `${Math.min(index, 4) * 70}ms` } as CSSProperties
  return (
    <Tag ref={ref} id={id} style={style} className={`rv ${shown ? 'rv--in' : ''} ${className}`.trim()}>
      {children}
    </Tag>
  )
}
