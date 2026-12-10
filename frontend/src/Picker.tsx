import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'

export interface PickerOption {
  value: string
  label: string
  hint?: string
}

interface Props {
  label: string
  value: string
  options: PickerOption[]
  onChange: (value: string) => void
}

/** Выпадающий список: кнопка и меню-листбокс вместо системного выбора. */
export function Picker({ label, value, options, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const id = useId()
  const current = options.find((option) => option.value === value)

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])

  const show = () => {
    setActive(Math.max(0, options.findIndex((option) => option.value === value)))
    setOpen(true)
  }

  const choose = (index: number) => {
    onChange(options[index].value)
    setOpen(false)
    button.current?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      setOpen(false)
      button.current?.focus()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) return show()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((index) => (index + step + options.length) % options.length)
    } else if ((event.key === 'Enter' || event.key === ' ') && open) {
      event.preventDefault()
      choose(active)
    } else if (event.key === 'Tab') {
      setOpen(false)
    }
  }

  return (
    <div className="picker" ref={root} onKeyDown={onKeyDown}>
      <span className="picker__label" id={`${id}-label`}>
        {label}
      </span>
      <button
        type="button"
        ref={button}
        className="picker__button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-labelledby={`${id}-label ${id}-value`}
        onClick={() => (open ? setOpen(false) : show())}
      >
        <span id={`${id}-value`} className="picker__value">
          {current?.label ?? '—'}
        </span>
        <svg viewBox="0 0 12 12" width="0.75rem" height="0.75rem" aria-hidden="true" focusable="false">
          <path d="m2 4 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <ul
          className="picker__menu"
          role="listbox"
          id={`${id}-list`}
          aria-labelledby={`${id}-label`}
          aria-activedescendant={`${id}-o${active}`}
          tabIndex={-1}
          ref={(node) => node?.focus({ preventScroll: true })}
        >
          {options.map((option, index) => (
            <li
              key={option.value}
              id={`${id}-o${index}`}
              role="option"
              aria-selected={option.value === value}
              className={`picker__option${index === active ? ' is-active' : ''}`}
              onPointerEnter={() => setActive(index)}
              onClick={() => choose(index)}
            >
              <span>{option.label}</span>
              {option.hint && <span className="picker__hint">{option.hint}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
