
export default function StarRating({ rating }) {
  if (rating === null) {
    return (
      <span className="rating rating-empty" aria-label="Rating tidak tersedia">
        <span className="rating-stars" aria-hidden="true">☆☆☆☆☆</span>
        <span>Rating tidak tersedia</span>
      </span>
    )
  }

  if (!rating || !rating.total_reviews) {
    return (
      <span className="rating rating-empty" aria-label="Belum ada ulasan">
        <span className="rating-stars" aria-hidden="true">☆☆☆☆☆</span>
        <span>Belum ada ulasan</span>
      </span>
    )
  }

  const average = Number(rating.average_rating).toFixed(1)
  const rounded = Math.round(Number(rating.average_rating))
  const stars = `${'★'.repeat(rounded)}${'☆'.repeat(5 - rounded)}`

  return (
    <span className="rating" aria-label={`${average} dari 5 bintang, ${rating.total_reviews} ulasan`}>
      <span className="rating-stars" aria-hidden="true">{stars}</span>
      <strong>{average}</strong>
      <span>({rating.total_reviews})</span>
    </span>
  )
}
