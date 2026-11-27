
// src/api/reviewApi.js
// Client untuk review-service.

import { request } from './http'

const BASE_URL = import.meta.env.VITE_API_GATEWAY_URL || import.meta.env.VITE_REVIEW_URL

export const getProductReviews = (productId) =>
  request(BASE_URL, `/reviews/product/${productId}`).then((res) => res.data)

export const createReview = (productId, userId, rating, comment) =>
  request(BASE_URL, '/reviews', {
    method: 'POST',
    body: {
      product_id: Number(productId),
      user_id: Number(userId),
      rating: Number(rating),
      comment: String(comment ?? ''),
    },
  })
