
import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { addToCart } from '../api/cartApi'
import { formatRupiah } from '../utils/format'
import StarRating from './StarRating'
import ProductImage from './ProductImage'

export default function ProductCard({ product }) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [isError, setIsError] = useState(false)
  const inStock = Number(product.stock) > 0

  const handleAddToCart = async () => {
    if (loading || !inStock) return

    if (!user) {
      navigate('/login', { state: { from: location.pathname } })
      return
    }

    setLoading(true)
    setMessage('')
    setIsError(false)

    try {
      await addToCart(user.id, product.id, 1)
      setMessage('Berhasil ditambahkan ke keranjang.')
    } catch (error) {
      setIsError(true)
      setMessage(error.message || 'Gagal menambahkan produk.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <article className="product-card">
      <div className="product-image">
        <ProductImage image={product.image} alt={product.name} />
        <span className={`stock-badge${inStock ? '' : ' out-of-stock'}`}>
          {inStock ? `Stok ${product.stock}` : 'Stok habis'}
        </span>
        {product.category && (
          <span className="product-category">{product.category}</span>
        )}
      </div>

      <div className="product-info">
        <h3>{product.name}</h3>

        <StarRating rating={product.rating} />
        {product.description && (
          <p className="product-description">{product.description}</p>
        )}

        <p className="price">{formatRupiah(product.price)}</p>

        <div className="product-card-actions">
          <Link to={`/products/${product.id}`} className="button">
            Lihat Detail <span aria-hidden="true">↗</span>
          </Link>
          <button
            type="button"
            className="add-cart-button"
            onClick={handleAddToCart}
            disabled={loading || !inStock}
          >
            {loading ? 'Menambahkan...' : '+ Keranjang'}
          </button>
        </div>

        {message && (
          <p
            className={isError ? 'error-message' : 'success-message'}
            role="status"
          >
            {message}
          </p>
        )}
      </div>
    </article>
  )
}
