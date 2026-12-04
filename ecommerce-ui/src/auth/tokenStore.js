// Menyimpan token JWT di localStorage agar sesi tetap bertahan saat reload.
const KEY = 'token'

export const tokenStore = {
  get: () => localStorage.getItem(KEY),
  set: (token) => localStorage.setItem(KEY, token),
  clear: () => localStorage.removeItem(KEY),
}
