import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ChevronIcon, CheckIcon } from './icons'
import { SORT_LABEL } from './search.ts'
import type { SortId } from './search.ts'

interface Props {
  value: SortId
  options: SortId[]
  onChange: (value: SortId) => void
}

/** Выпадающий список сортировки: кнопка и меню-listbox с клавиатурным управлением. */
export function SortMenu({ value, options, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const uid = useId()

  const openMenu = () => {
    setActive(Math.max(0, options.indexOf(value)))
    setOpen(true)
  }

  // фокус на список при открытии, чтобы работали стрелки
  useEffect(() => {
    if (open) list.current?.focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [open])

  const choose = (index: number) => {
    onChange(options[index])
    setOpen(false)
    button.current?.focus()
  }

  const onListKey = (event: KeyboardEvent) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        setActive((index) => Math.min(options.length - 1, index + 1))
        break
      case 'ArrowUp':
        event.preventDefault()
        setActive((index) => Math.max(0, index - 1))
        break
      case 'Home':
        event.preventDefault()
        setActive(0)
        break
      case 'End':
        event.preventDefault()
        setActive(options.length - 1)
        break
      case 'Enter':
      case ' ':
        event.preventDefault()
        choose(active)
        break
      case 'Escape':
        event.preventDefault()
        event.stopPropagation()
        setOpen(false)
        button.current?.focus()
        break
      case 'Tab':
        setOpen(false)
        break
    }
  }

  return (
    <div className="sort" ref={root}>
      <span className="sort__caption" id={`${uid}-caption`}>
        Сортировка
      </span>
      <button
        ref={button}
        type="button"
        className="sort__button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${uid}-caption ${uid}-value`}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={(event) => {
          if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault()
            openMenu()
          }
        }}
      >
        <span id={`${uid}-value`}>{SORT_LABEL[value]}</span>
        <ChevronIcon />
      </button>
      {open && (
        <ul
          ref={list}
          className="sort__menu"
          role="listbox"
          tabIndex={-1}
          aria-labelledby={`${uid}-caption`}
          aria-activedescendant={`${uid}-o${active}`}
          onKeyDown={onListKey}
        >
          {options.map((option, index) => (
            <li
              key={option}
              id={`${uid}-o${index}`}
              role="option"
              aria-selected={option === value}
              className={`sort__option ${index === active ? 'is-active' : ''}`}
              onPointerMove={() => setActive(index)}
              onClick={() => choose(index)}
            >
              <span>{SORT_LABEL[option]}</span>
              {option === value && <CheckIcon />}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
