import { useEffect, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import Navbar from '../components/Navbar'
import { describeError } from '../utils/format'

export default function LoginPage() {
  const { user, notice, login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const from = location.state?.from ?? '/'

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [fieldErrors, setFieldErrors] = useState({})
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)
  const [loginSuccess, setLoginSuccess] = useState(false)

  useEffect(() => {
    if (!loginSuccess) return undefined

    const timer = setTimeout(() => {
      navigate(from, { replace: true })
    }, 1200)

    return () => clearTimeout(timer)
  }, [loginSuccess, navigate, from])

  if (user && !loginSuccess) {
    return <Navigate to={from} replace />
  }

  async function handleSubmit(event) {
    event.preventDefault()

    const errors = {}
    if (!username.trim()) {
      errors.username = 'Username wajib diisi.'
    }
    if (!password.trim()) {
      errors.password = 'Password wajib diisi.'
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors)
      setError(null)
      return
    }

    setFieldErrors({})
    setSubmitting(true)
    setError(null)

    try {
      await login(username.trim(), password)
      setLoginSuccess(true)
    } catch (err) {
      setError(err)
      setSubmitting(false)
    }
  }

  return (
    <>
      <Navbar />

      <main className="container login-page">
        <section className="login-card">
          <div className="login-card-header">
            <span className="catalog-eyebrow">AKUN BELANJA.KITA</span>
            <h1>Masuk</h1>
            <p className="muted">
              Masuk dengan username dan password akun Anda untuk melanjutkan.
            </p>
          </div>

          {notice && <p className="alert alert-info">{notice}</p>}

          <form className="form" onSubmit={handleSubmit} noValidate>
            <label>
              Username
              <input
                className={fieldErrors.username ? 'input-error' : undefined}
                value={username}
                autoComplete="username"
                placeholder="Masukkan username"
                onChange={(event) => {
                  setUsername(event.target.value)
                  if (fieldErrors.username) {
                    setFieldErrors((prev) => ({ ...prev, username: '' }))
                  }
                }}
              />
              {fieldErrors.username && (
                <span className="field-error" role="alert">
                  {fieldErrors.username}
                </span>
              )}
            </label>

            <label>
              Password
              <div className="password-field">
                <input
                  className={fieldErrors.password ? 'input-error' : undefined}
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  autoComplete="current-password"
                  placeholder="Masukkan password"
                  onChange={(event) => {
                    setPassword(event.target.value)
                    if (fieldErrors.password) {
                      setFieldErrors((prev) => ({ ...prev, password: '' }))
                    }
                  }}
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={
                    showPassword ? 'Sembunyikan password' : 'Lihat password'
                  }
                  title={
                    showPassword ? 'Sembunyikan password' : 'Lihat password'
                  }
                >
                  {showPassword ? (
                    <svg
                      viewBox="0 0 24 24"
                      width="18"
                      height="18"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20C7 20 2.73 16.89 1 12c.73-2.06 2-3.88 3.62-5.27" />
                      <path d="M9.9 4.24A10.94 10.94 0 0 1 12 4c5 0 9.27 3.11 11 8a11.05 11.05 0 0 1-2.16 3.39" />
                      <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
                      <line x1="1" y1="1" x2="23" y2="23" />
                    </svg>
                  ) : (
                    <svg
                      viewBox="0 0 24 24"
                      width="18"
                      height="18"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  )}
                </button>
              </div>
              {fieldErrors.password && (
                <span className="field-error" role="alert">
                  {fieldErrors.password}
                </span>
              )}
            </label>

            {error && (
              <p className="alert alert-error">{describeError(error)}</p>
            )}

            <button
              type="submit"
              className="login-submit"
              disabled={submitting}
            >
              {submitting ? 'Memeriksa...' : 'Masuk'}
            </button>
          </form>

          <p className="login-footer muted">
            Belum punya akun?{' '}
            <Link to="/" className="login-footer-link">
              Jelajahi katalog
            </Link>
          </p>
        </section>
      </main>

      {loginSuccess && (
        <div className="login-popup-card" role="status" aria-live="polite">
          <div className="login-popup-icon" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              width="20"
              height="20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M20 6 9 17l-5-5" />
            </svg>
          </div>
          <div className="login-popup-text">
            <strong>Login berhasil!</strong>
            <span>Selamat datang, {user?.name || username}.</span>
          </div>
        </div>
      )}
    </>
  )
}
