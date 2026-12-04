
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { useAsync } from '../hooks/useAsync'
import { getProductDetail } from '../api/aggregate'
import { deleteProduct, getProducts } from '../api/productApi'
import { addToCart } from '../api/cartApi'
import { getProductReviews, createReview } from '../api/reviewApi'
import { describeError, formatRupiah } from '../utils/format'
import Navbar from '../components/Navbar'
import AsyncView from '../components/AsyncView'
import StarRating from '../components/StarRating'
import ReviewForm from '../components/ReviewForm'
import ProductImage from '../components/ProductImage'
import ProductCard from '../components/ProductCard'

export default function ProductDetailPage() {
  const { id } = useParams()
  const { user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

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
  const [adminMenuOpen, setAdminMenuOpen] = useState(false)
  const [deleteStep, setDeleteStep] = useState(0)
  const [deleting, setDeleting] = useState(false)
  const adminMenuRef = useRef(null)

  useEffect(() => {
    if (!adminMenuOpen) return undefined

    const handleClickOutside = (event) => {
      if (adminMenuRef.current && !adminMenuRef.current.contains(event.target)) {
        setAdminMenuOpen(false)
      }
    }

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setAdminMenuOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [adminMenuOpen])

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

    if (!user) {
      navigate('/login', { state: { from: location.pathname } })
      return
    }

    setCartLoading(true)
    setCartMessage('')
    setCartError(false)

    try {
      await addToCart(user.id, data.product.id, quantity)
      setCartMessage('Produk berhasil ditambahkan ke keranjang.')
    } catch (err) {
      setCartError(true)
      setCartMessage(describeError(err) || 'Gagal menambahkan produk ke keranjang.')
    } finally {
      setCartLoading(false)
    }
  }

  const handleDeleteProduct = async () => {
    if (!data?.product || deleting) return

    setDeleting(true)
    try {
      await deleteProduct(data.product.id)
      navigate('/')
    } catch (err) {
      setDeleteStep(0)
      setCartError(true)
      setCartMessage(describeError(err))
    } finally {
      setDeleting(false)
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
      <Navbar />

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
                  <div className="detail-info-top">
                    <span className="detail-eyebrow">
                      {data.product.category || 'PILIHAN BELANJA.KITA'}
                    </span>

                    {user?.role === 'admin' && (
                      <div className="admin-menu" ref={adminMenuRef}>
                        <button
                          type="button"
                          className="admin-menu-trigger"
                          aria-haspopup="menu"
                          aria-expanded={adminMenuOpen}
                          aria-label="Menu aksi admin"
                          title="Opsi produk"
                          onClick={() => setAdminMenuOpen((prev) => !prev)}
                        >
                          <svg
                            viewBox="0 0 24 24"
                            width="18"
                            height="18"
                            fill="currentColor"
                            aria-hidden="true"
                          >
                            <circle cx="12" cy="5" r="1.8" />
                            <circle cx="12" cy="12" r="1.8" />
                            <circle cx="12" cy="19" r="1.8" />
                          </svg>
                        </button>

                        {adminMenuOpen && (
                          <div className="admin-menu-dropdown" role="menu">
                            <button
                              type="button"
                              role="menuitem"
                              className="admin-menu-item"
                              onClick={() => {
                                setAdminMenuOpen(false)
                                setCartError(false)
                                setCartMessage('Fitur edit produk belum tersedia.')
                              }}
                            >
                              <svg
                                viewBox="0 0 24 24"
                                width="15"
                                height="15"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.8"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <path d="M12 20h9" />
                                <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                              </svg>
                              <span>Edit Produk</span>
                            </button>

                            <button
                              type="button"
                              role="menuitem"
                              className="admin-menu-item is-danger"
                              onClick={() => {
                                setAdminMenuOpen(false)
                                setDeleteStep(1)
                              }}
                            >
                              <svg
                                viewBox="0 0 24 24"
                                width="15"
                                height="15"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.8"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <path d="M3 6h18" />
                                <path d="M8 6V4h8v2" />
                                <path d="M19 6l-1 14H6L5 6" />
                              </svg>
                              <span>Hapus Produk</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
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

      {deleteStep > 0 && data?.product && (
        <div
          className="confirm-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
        >
          <div className="confirm-modal">
            <span className="catalog-eyebrow">
              KONFIRMASI {deleteStep}/2
            </span>
            <h3 id="delete-modal-title">
              {deleteStep === 1
                ? 'Hapus produk ini?'
                : 'Konfirmasi terakhir penghapusan'}
            </h3>
            <p className="muted">
              {deleteStep === 1
                ? `Apakah Anda yakin ingin menghapus "${data.product.name}"?`
                : `Data "${data.product.name}" akan dihapus permanen dan tidak bisa dikembalikan. Lanjutkan?`}
            </p>
            <div className="confirm-modal-actions">
              <button
                type="button"
                className="confirm-cancel-btn"
                onClick={() => setDeleteStep(0)}
                disabled={deleting}
              >
                Batal
              </button>
              {deleteStep === 1 ? (
                <button
                  type="button"
                  className="confirm-next-btn"
                  onClick={() => setDeleteStep(2)}
                >
                  Lanjutkan
                </button>
              ) : (
                <button
                  type="button"
                  className="danger"
                  onClick={handleDeleteProduct}
                  disabled={deleting}
                >
                  {deleting ? 'Menghapus...' : 'Ya, Hapus Permanen'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
