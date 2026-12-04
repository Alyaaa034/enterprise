import { request } from './http'

const BASE_URL =
  import.meta.env.VITE_API_GATEWAY_URL ||
  import.meta.env.VITE_PRODUCT_URL ||
  'http://localhost:8080'

export const login = (username, password) =>
  request(BASE_URL, '/auth/login', {
    method: 'POST',
    body: { username, password },
    auth: false,
  })

export const getProfile = () => request(BASE_URL, '/auth/me')
