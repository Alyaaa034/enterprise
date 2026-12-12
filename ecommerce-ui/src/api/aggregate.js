
// src/api/aggregate.js
// Menggabungkan data dari beberapa service untuk kebutuhan UI.

import { getProduct } from './productApi'
import { getCart } from './cartApi'
import { getProductReviews } from './reviewApi'
import { request } from './http'

const GATEWAY_URL = import.meta.env.VITE_API_GATEWAY_URL || import.meta.env.VITE_PRODUCT_URL

export async function getProductsWithRating() {
  const { data, meta } = await request(GATEWAY_URL, '/catalog')
  const products = (data || []).map((product) => ({
    ...product,
    rating:
      product.reviewCount === null
        ? null
        : {
            average_rating: product.rating ?? 0,
            total_reviews: product.reviewCount ?? 0,
          },
  }))

  return {
    products,
    meta: meta ?? { stale: false, degraded: [] },
  }
}

export async function getProductDetail(id) {
  const [productResult, reviewResult] = await Promise.allSettled([
    getProduct(id),
    getProductReviews(id),
  ])

  if (productResult.status === 'rejected') {
    throw productResult.reason
  }

  return {
    product: productResult.value,
    reviews:
      reviewResult.status === 'fulfilled' ? reviewResult.value : null,
    reviewsError:
      reviewResult.status === 'rejected' ? reviewResult.reason : null,
  }
}

export async function getCartDetail(userId) {
  const cart = await getCart(userId)

  const items = await Promise.all(
    cart.items.map(async (item) => {
      try {
        const product = await getProduct(item.product_id)
        const subtotal = Number(product.price) * Number(item.quantity)

        return { ...item, product, subtotal }
      } catch {
        return { ...item, product: null, subtotal: 0 }
      }
    }),
  )

  const totalPrice = items.reduce(
    (total, item) => total + item.subtotal,
    0,
  )

  return { ...cart, items, totalPrice }
}
