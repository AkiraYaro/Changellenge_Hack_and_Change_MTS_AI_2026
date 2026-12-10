import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, describeError, submitLead } from './api'
import { SummaryView } from './SummaryView'
import type { LeadField, LeadInput, LeadOffer, LeadReason, LeadResult } from './types'

const OFFER_TEXT: Record<LeadReason, { title: string; text: string }> = {
  request: {
    title: 'Передадим вас менеджеру',
    text: 'Оставьте контакты, и менеджер свяжется с вами',
  },
  no_answer: {
    title: 'Этот вопрос лучше разберёт специалист',
    text: 'Оставьте контакты, и менеджер ответит подробнее',
  },
  pricing: {
    title: 'Посчитаем эффект для вашего объекта',
    text: 'Предварительная оценка бесплатная и ни к чему не обязывает. Оставьте контакты — специалист подготовит расчёт',
  },
  qualified: {
    title: 'Сведений достаточно для предварительной оценки',
    text: 'Менеджер увидит, что вы уже рассказали об объекте, и предложит следующий шаг',
  },
}

const FIELD_NAMES: LeadField[] = ['full_name', 'phone', 'company']

interface Props {
  sessionId: string
  offer: LeadOffer | null
  open: boolean
  focusSignal: number
  result: LeadResult | null
  debugMode: boolean
  onOpen: () => void
  onClose: () => void
  onSuccess: (result: LeadResult) => void
}

export function LeadCard({ sessionId, offer, open, focusSignal, result, debugMode, onOpen, onClose, onSuccess }: Props) {
  const [values, setValues] = useState<LeadInput>({ full_name: '', phone: '', company: '' })
  const [errors, setErrors] = useState<Partial<Record<LeadField, string>>>({})
  const [formError, setFormError] = useState('')
  const [sending, setSending] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const uid = useId()

  // подставляем телефон из предложения, не затирая то, что клиент уже ввёл
  useEffect(() => {
    const phone = offer?.phone
    if (phone) setValues((current) => (current.phone ? current : { ...current, phone }))
  }, [offer?.phone])

  useEffect(() => {
    if (focusSignal > 0) nameRef.current?.focus()
  }, [focusSignal])

  const set = (field: LeadField, value: string) => {
    setValues((current) => ({ ...current, [field]: value }))
    setErrors((current) => ({ ...current, [field]: undefined }))
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (sending) return
    setSending(true)
    setFormError('')
    try {
      const response = await submitLead(sessionId, {
        full_name: values.full_name.trim(),
        phone: values.phone.trim(),
        company: values.company.trim(),
      })
      onSuccess(response)
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) {
        const fieldErrors: Partial<Record<LeadField, string>> = {}
        for (const name of FIELD_NAMES) fieldErrors[name] = error.errors?.[name]
        setErrors(fieldErrors)
        if (!error.errors || Object.keys(error.errors).length === 0) setFormError(error.message)
        const first = FIELD_NAMES.find((name) => fieldErrors[name])
        if (first) document.getElementById(`${uid}-${first}`)?.focus()
      } else {
        setFormError(describeError(error))
      }
    } finally {
      setSending(false)
    }
  }

  if (result) {
    return (
      <section className="lead lead--done" aria-labelledby={`${uid}-title`}>
        <h3 id={`${uid}-title`}>Заявка передана менеджеру</h3>
        <p>
          Перезвоним на номер <strong className="num">{result.phone}</strong>
        </p>
        {debugMode && (
          <details className="lead__summary">
            <summary>Резюме для менеджера</summary>
            <SummaryView summary={result.summary} />
          </details>
        )}
      </section>
    )
  }

  const text = offer ? OFFER_TEXT[offer.reason] : null

  const field = (name: LeadField, label: string, props: Record<string, string>) => {
    const id = `${uid}-${name}`
    const error = errors[name]
    return (
      <div className="field">
        <label htmlFor={id}>{label}</label>
        <input
          id={id}
          ref={name === 'full_name' ? nameRef : undefined}
          value={values[name]}
          onChange={(event) => set(name, event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          required
          {...props}
        />
        {error && (
          <p className="field__error" id={`${id}-error`}>
            {error}
          </p>
        )}
      </div>
    )
  }

  return (
    <section className="lead" aria-labelledby={`${uid}-title`}>
      <h3 id={`${uid}-title`}>{text ? text.title : 'Связаться с менеджером'}</h3>
      {!open && text && (
        <>
          <p>{text.text}</p>
          <button type="button" className="btn btn--primary" onClick={onOpen}>
            Оставить заявку
          </button>
        </>
      )}
      {open && (
        <form onSubmit={submit} noValidate={false}>
          <p>Оставьте контакты, и менеджер свяжется с вами</p>
          {field('full_name', 'ФИО', { type: 'text', autoComplete: 'name', maxLength: '120' })}
          {field('phone', 'Телефон', {
            type: 'tel',
            inputMode: 'tel',
            autoComplete: 'tel',
            placeholder: '+7 900 000-00-00',
            maxLength: '32',
          })}
          {field('company', 'Компания', { type: 'text', autoComplete: 'organization', maxLength: '160' })}
          {formError && (
            <p className="field__error" role="alert">
              {formError}
            </p>
          )}
          <div className="lead__actions">
            <button type="submit" className="btn btn--primary" disabled={sending}>
              {sending ? 'Отправляем…' : 'Отправить заявку'}
            </button>
            <button type="button" className="btn" onClick={onClose} disabled={sending}>
              Закрыть
            </button>
          </div>
          <p className="lead__note">Прототип: используйте тестовые данные</p>
        </form>
      )}
    </section>
  )
}
