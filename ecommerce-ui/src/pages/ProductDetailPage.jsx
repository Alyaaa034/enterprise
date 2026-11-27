
import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAsync } from '../hooks/useAsync'
import { getProductDetail } from '../api/aggregate'
import { getProducts } from '../api/productApi'
import { addToCart } from '../api/cartApi'
import { getProductReviews, createReview } from '../api/reviewApi'
import { describeError, formatRupiah } from '../utils/format'
import Navbar from '../components/Navbar'
import AsyncView from '../components/AsyncView'
import StarRating from '../components/StarRating'
import ReviewForm from '../components/ReviewForm'
import ProductImage from '../components/ProductImage'
import ProductCard from '../components/ProductCard'

export default function ProductDetailPage({ userId, onUserChange }) {
  const { id } = useParams()

  const { loading, data, error, reload } = useAsync(
    () => getProductDetail(id),
    [id],
  )
  const {
    loading: recommendationsLoading,
    data: products,
    error: recommendationsError,
    reload: reloadRecommendations,
  } = useAsync(getProducts, [])

  const [quantity, setQuantity] = useState(1)
  const [cartLoading, setCartLoading] = useState(false)
  const [cartMessage, setCartMessage] = useState('')
  const [cartError, setCartError] = useState(false)

  const [reviews, setReviews] = useState(null)
  const [reviewsError, setReviewsError] = useState(null)
  const [reviewsLoading, setReviewsLoading] = useState(false)

  const [reviewMessage, setReviewMessage] = useState('')
  const [reviewError, setReviewError] = useState(false)

  const currentReviews = reviews !== null ? reviews : data?.reviews
  const currentReviewsError = reviewsError ?? data?.reviewsError
  const recommendations = useMemo(() => {
    if (!data?.product || !products) return []

    const currentProduct = data.product
    const currentPrice = Number(currentProduct.price) || 0

    return products
      .filter((product) => String(product.id) !== String(currentProduct.id))
      .sort((a, b) => {
        const sameCategoryA = currentProduct.category && a.category === currentProduct.category
        const sameCategoryB = currentProduct.category && b.category === currentProduct.category

        if (sameCategoryA !== sameCategoryB) return sameCategoryA ? -1 : 1

        const priceDistanceA = Math.abs(Number(a.price) - currentPrice)
        const priceDistanceB = Math.abs(Number(b.price) - currentPrice)
        if (priceDistanceA !== priceDistanceB) return priceDistanceA - priceDistanceB

        return Number(b.stock > 0) - Number(a.stock > 0)
      })
      .slice(0, 4)
  }, [data?.product, products])

  const reloadReviews = async () => {
    setReviewsLoading(true)
    setReviewsError(null)

    try {
      const result = await getProductReviews(id)
      setReviews(result)
      setReviewsError(false)
    } catch (err) {
      setReviews(null)
      setReviewsError(err)
    } finally {
      setReviewsLoading(false)
    }
  }

  const handleAddToCart = async () => {
    if (!data?.product) return

    setCartLoading(true)
    setCartMessage('')
    setCartError(false)

    try {
      await addToCart(userId, data.product.id, quantity)
      setCartMessage('Produk berhasil ditambahkan ke keranjang.')
    } catch (err) {
      setCartError(true)
      setCartMessage(err.message || 'Gagal menambahkan produk ke keranjang.')
    } finally {
      setCartLoading(false)
    }
  }

  const handleReviewSubmit = async (
    productId,
    currentUserId,
    rating,
    comment,
  ) => {
    setReviewMessage('')
    setReviewError(false)

    try {
      await createReview(productId, currentUserId, rating, comment)
      await reloadReviews()

      setReviewMessage('Ulasan berhasil dikirim.')
      return { success: true }
    } catch (err) {
      setReviewError(true)
      setReviewMessage(
        err.message || 'Gagal mengirim ulasan. Silakan coba lagi.',
      )
      return { success: false }
    }
  }

  return (
    <>
      <Navbar userId={userId} onUserChange={onUserChange} />

      <main className="container">
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <Link to="/">Jelajahi</Link>
          <span aria-hidden="true">/</span>
          <span>{data?.product?.name || 'Detail produk'}</span>
        </nav>
        <AsyncView loading={loading} error={error} onRetry={reload}>
          {data?.product && (
            <>
              <section className="product-detail">
                <div className="product-detail-media">
                  <div className="product-detail-image">
                    <span className="detail-image-label">Belanja Kita</span>
                    <ProductImage
                      image={data.product.image}
                      alt={data.product.name}
                    />
                  </div>
                  <p className="detail-image-caption">
                    Produk pilihan untuk menemani aktivitasmu.
                  </p>
                </div>

                <div className="product-detail-info">
                  <span className="detail-eyebrow">
                    {data.product.category || 'PILIHAN BELANJA.KITA'}
                  </span>
                  <h1>{data.product.name}</h1>
                  <div className="detail-rating">
                    <StarRating rating={currentReviews?.summary} />
                  </div>

                  <p className="price">
                    {formatRupiah(data.product.price)}
                  </p>

                  <p className="detail-description">{data.product.description}</p>

                  <div className="detail-stock-panel">
                    <span className={Number(data.product.stock) > 0 ? 'stock-dot' : 'stock-dot unavailable'} />
                    <span>
                      <strong>
                        {Number(data.product.stock) > 0 ? 'Stok tersedia' : 'Stok habis'}
                      </strong>
                      <small>
                        {Number(data.product.stock) > 0
                          ? `${data.product.stock} produk siap dipesan`
                          : 'Produk ini sedang tidak tersedia'}
                      </small>
                    </span>
                  </div>

                  <div className="detail-purchase">
                    <div className="cart-action">
                      <label htmlFor="product-quantity">Jumlah</label>
                      <input
                        id="product-quantity"
                        type="number"
                        min="1"
                        max={data.product.stock}
                        value={quantity}
                        onChange={(event) => {
                          const value = Number(event.target.value)

                          setQuantity(
                            Number.isInteger(value) && value > 0
                              ? Math.min(value, Number(data.product.stock))
                              : 1,
                          )
                        }}
                      />
                    </div>

                    <button
                      type="button"
                      className="detail-add-cart"
                      onClick={handleAddToCart}
                      disabled={cartLoading || Number(data.product.stock) < 1}
                    >
                      {cartLoading ? 'Menambahkan...' : 'Tambah ke Keranjang'}
                    </button>
                  </div>

                  {cartMessage && (
                    <p
                      role="status"
                      className={cartError ? 'error-message' : 'success-message'}
                    >
                      {cartMessage}
                    </p>
                  )}
                  <p className="detail-purchase-note">
                    Harga dan ketersediaan dapat berubah mengikuti stok produk.
                  </p>
                </div>
              </section>

              <section className="reviews-section">
                <div className="section-heading">
                  <div>
                    <span className="catalog-eyebrow">PENDAPAT PEMBELI</span>
                    <h2>Ulasan Produk</h2>
                  </div>
                </div>

                {currentReviewsError ? (
                  <div>
                    <p className="error-message">
                      Gagal memuat ulasan: {currentReviewsError.message}
                    </p>

                    <button
                      type="button"
                      onClick={reloadReviews}
                      disabled={reviewsLoading}
                    >
                      {reviewsLoading ? 'Memuat...' : 'Coba Lagi'}
                    </button>
                  </div>
                ) : (
                  <>
                    <StarRating rating={currentReviews?.summary} />

                    {currentReviews?.reviews?.length ? (
                      currentReviews.reviews.map((review) => (
                        <article className="review-card" key={review.id}>
                          <p>
                            <strong>Pengguna {review.user_id}</strong>
                          </p>
                          <p>Rating: {review.rating}/5</p>
                          <p>{review.comment}</p>
                        </article>
                      ))
                    ) : (
                      <p className="muted">Belum ada ulasan.</p>
                    )}
                  </>
                )}

                <ReviewForm
                  productId={data.product.id}
                  userId={userId}
                  onSubmit={handleReviewSubmit}
                />

                {reviewMessage && (
                  <p
                    role="alert"
                    className={reviewError ? 'error-message' : 'success-message'}
                  >
                    {reviewMessage}
                  </p>
                )}
              </section>

              <section className="recommendation-section" aria-labelledby="recommendations-title">
                <div className="section-heading">
                  <div>
                    <span className="catalog-eyebrow">PILIHAN LAIN</span>
                    <h2 id="recommendations-title">Kamu mungkin suka</h2>
                    <p className="muted">
                      Produk lain dengan kisaran harga yang berdekatan.
                    </p>
                  </div>
                  <Link to="/#produk">Lihat semua produk <span aria-hidden="true">↗</span></Link>
                </div>

                {recommendationsLoading ? (
                  <p className="status">Memuat rekomendasi produk...</p>
                ) : recommendationsError ? (
                  <div className="recommendation-error">
                    <p className="error">
                      Rekomendasi tidak dapat dimuat: {describeError(recommendationsError)}
                    </p>
                    <button
                      type="button"
                      onClick={reloadRecommendations}
                      disabled={recommendationsLoading}
                    >
                      Coba lagi
                    </button>
                  </div>
                ) : recommendations.length > 0 ? (
                  <div className="product-grid recommendation-grid">
                    {recommendations.map((product) => (
                      <ProductCard
                        key={product.id}
                        product={product}
                        userId={userId}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="muted">Belum ada produk lain untuk direkomendasikan.</p>
                )}
              </section>
            </>
          )}
        </AsyncView>
      </main>
    </>
  )
}
