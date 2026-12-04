import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'

export default function ReviewForm({ productId, onSubmit }) {
  const { user } = useAuth()
  const location = useLocation()
  const [rating, setRating] = useState(5)
  const [comment, setComment] = useState('')
  const [submitting, setSubmitting] = useState(false)

  if (!user) {
    return (
      <p className="muted">
        <Link to="/login" state={{ from: location.pathname }}>
          Masuk
        </Link>{' '}
        untuk menulis ulasan.
      </p>
    )
  }

  const handleSubmit = async (event) => {
    event.preventDefault()

    if (!comment.trim()) return

    setSubmitting(true)

    try {
      const result = await onSubmit(
        productId,
        user.id,
        rating,
        comment.trim(),
      )

      if (result?.success) {
        setComment('')
        setRating(5)
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="review-form">
      <h3>Tulis Ulasan sebagai {user.name}</h3>

      <label>
        Rating
        <select
          value={rating}
          onChange={(event) => setRating(Number(event.target.value))}
        >
          {[5, 4, 3, 2, 1].map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </label>

      <label>
        Komentar
        <textarea
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          placeholder="Bagaimana pendapat Anda tentang produk ini?"
          required
        />
      </label>

      <button type="submit" disabled={submitting}>
        {submitting ? 'Mengirim...' : 'Kirim Ulasan'}
      </button>
    </form>
  )
}
