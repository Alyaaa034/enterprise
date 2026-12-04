import { useCallback, useEffect, useMemo, useState } from 'react'
import { getProfile, login as loginRequest } from '../api/authApi'
import { setUnauthorizedHandler } from '../api/http'
import { AuthContext } from './AuthContext'
import { tokenStore } from './tokenStore'

export default function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [ready, setReady] = useState(() => !tokenStore.get())
  const [notice, setNotice] = useState(null)

  const logout = useCallback(() => {
    tokenStore.clear()
    setUser(null)
  }, [])

  useEffect(() => {
    if (!tokenStore.get()) return

    getProfile()
      .then((res) => setUser(res.data))
      .catch(() => {})
      .finally(() => setReady(true))
  }, [])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      logout()
      setNotice('Sesi kamu sudah berakhir. Silakan masuk lagi.')
    })

    return () => setUnauthorizedHandler(null)
  }, [logout])

  const login = useCallback(async (username, password) => {
    const res = await loginRequest(username, password)
    tokenStore.set(res.data.token)
    setNotice(null)
    setUser(res.data.user)
  }, [])

  const value = useMemo(
    () => ({ user, ready, notice, login, logout }),
    [user, ready, notice, login, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
