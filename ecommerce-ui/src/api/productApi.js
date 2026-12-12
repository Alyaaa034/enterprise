
// src/api/productApi.js
// Client untuk product-service. Alamat dibaca dari file .env.

import { request } from './http'

const BASE_URL = import.meta.env.VITE_API_GATEWAY_URL || import.meta.env.VITE_PRODUCT_URL

export const getProducts = () => request(BASE_URL, '/products').then((res) => res.data)

export const getProduct = (id) => request(BASE_URL, `/products/${id}`).then((res) => res.data)

export const createProduct = (product) =>
  request(BASE_URL, '/products', { method: 'POST', body: product })
    .then((res) => res.data)

export const updateProduct = (id, product) =>
  request(BASE_URL, `/products/${id}`, { method: 'PUT', body: product })
    .then((res) => res.data)

export const deleteProduct = (id) =>
  request(BASE_URL, `/products/${id}`, { method: 'DELETE' })
