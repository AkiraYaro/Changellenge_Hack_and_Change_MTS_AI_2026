import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, getAuthMe, postLogin } from './api'
import './Login.css'

/** Адрес возврата: только путь этого же сайта, без `//`, обратных слэшей и самого /login. */
function safeNext(): string {
  const raw = new URLSearchParams(window.location.search).get('next') ?? ''
  if (!raw.startsWith('/') || raw.startsWith('//') || /[\\\u0000-\u001f]/.test(raw)) return '/chat'
  const path = raw.split(/[?#]/)[0]
  if (path === '/login' || path.startsWith('/login/')) return '/chat'
  return raw
}

function EyeIcon({ off }: { off: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
      {off && <path d="M4 4l16 16" />}
    </svg>
  )
}

export function Login() {
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const passwordRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    document.title = 'Вход — МТС Energytool'
    let alive = true
    getAuthMe()
      .then((me) => {
        if (alive && (!me.enabled || me.login)) window.location.assign(safeNext())
      })
      .catch(() => {
        // нет связи с сервером — форма остаётся доступной
      })
    return () => {
      alive = false
    }
  }, [])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await postLogin(login.trim(), password)
      window.location.assign(safeNext())
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        setPassword('')
        passwordRef.current?.focus()
      }
      setError(cause instanceof ApiError && cause.message ? cause.message : 'Не удалось войти, попробуйте ещё раз')
      setBusy(false)
    }
  }

  return (
    <div className="login">
      <aside className="login__brand">
        <svg className="login__art" viewBox="0 0 400 400" aria-hidden="true">
          <g fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="400" cy="400" r="120" />
            <circle cx="400" cy="400" r="200" />
            <circle cx="400" cy="400" r="280" />
            <circle cx="400" cy="400" r="360" />
          </g>
        </svg>
        <div className="login__wordmark" aria-hidden="true">
          <span className="login__mts">МТС</span> Energytool
        </div>
        <div className="login__pitch">
          <p className="login__lead">ИИ-консультант для бизнеса</p>
          <p className="login__topics">Учёт, потери, солнечная генерация, оптовый рынок</p>
        </div>
        <p className="login__note">Демо-стенд Hack&amp;Change 2026</p>
      </aside>

      <main className="login__main">
        <div className="login__card">
          <div className="login__wordmark login__wordmark--mobile" aria-hidden="true">
            <span className="login__mts">МТС</span> Energytool
          </div>
          <h1 className="login__title">Вход на стенд</h1>
          <p className="login__hint">Логин и пароль выдали вместе со ссылкой на демо</p>

          <form className="login__form" onSubmit={submit} noValidate>
            <div className="login__field">
              <label htmlFor="login-name">Логин</label>
              <input
                id="login-name"
                name="username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                required
                value={login}
                onChange={(e) => setLogin(e.target.value)}
              />
            </div>
            <div className="login__field">
              <label htmlFor="login-password">Пароль</label>
              <div className="login__password">
                <input
                  id="login-password"
                  ref={passwordRef}
                  name="password"
                  type={shown ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="login__eye"
                  aria-label={shown ? 'Скрыть пароль' : 'Показать пароль'}
                  aria-pressed={shown}
                  onClick={() => setShown((v) => !v)}
                >
                  <EyeIcon off={shown} />
                </button>
              </div>
            </div>

            <div className="login__error" role="alert">
              {error}
            </div>

            <button type="submit" className="login__submit" disabled={busy || !login.trim() || !password} aria-busy={busy}>
              {busy && <span className="login__spinner" aria-hidden="true" />}
              {busy ? 'Входим…' : 'Войти'}
            </button>
          </form>

          <a className="login__exit" href="https://energytool.mts.ru/" target="_blank" rel="noopener noreferrer">
            Сайт Energytool
          </a>
        </div>
      </main>
    </div>
  )
}
