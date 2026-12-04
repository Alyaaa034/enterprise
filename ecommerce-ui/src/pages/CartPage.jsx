
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { useAsync } from '../hooks/useAsync'
import { getCartDetail } from '../api/aggregate'
import { createOrder } from '../api/orderApi'
import {
  updateCartItem,
  removeCartItem,
  clearCart,
} from '../api/cartApi'
import { formatRupiah } from '../utils/format'
import Navbar from '../components/Navbar'
import AsyncView from '../components/AsyncView'
import ProductImage from '../components/ProductImage'

export default function CartPage() {
  const { user } = useAuth()
  const userId = user.id
  const navigate = useNavigate()
  const { loading, data, error, reload } = useAsync(
    () => getCartDetail(userId),
    [userId],
  )

  const [actionLoading, setActionLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [actionError, setActionError] = useState(false)
  const [checkoutLoading, setCheckoutLoading] = useState(false)
  const [checkoutError, setCheckoutError] = useState('')

  const runAction = async (action, successMessage) => {
    if (actionLoading) return

    setActionLoading(true)
    setMessage('')
    setActionError(false)

    try {
      await action()
      await reload()
      setMessage(successMessage)
    } catch (err) {
      setActionError(true)
      setMessage(err.message || 'Aksi keranjang gagal dilakukan.')
    } finally {
      setActionLoading(false)
    }
  }

  const handleUpdate = async (itemId, quantity) => {
    if (quantity < 1) return

    await runAction(
      () => updateCartItem(itemId, quantity),
      'Jumlah produk berhasil diperbarui.',
    )
  }

  const handleRemove = async (itemId) => {
    await runAction(
      () => removeCartItem(itemId),
      'Produk berhasil dihapus dari keranjang.',
    )
  }

  const handleClear = async () => {
    await runAction(
      () => clearCart(userId),
      'Keranjang berhasil dikosongkan.',
    )
  }

  const handleCheckout = async () => {
    if (checkoutLoading || actionLoading || !data?.items?.length) return

    setCheckoutLoading(true)
    setCheckoutError('')

    try {
      const order = await createOrder(userId)
      if (!order?.id) {
        throw new Error('Pesanan berhasil dibuat, tetapi nomor pesanan tidak diterima.')
      }

      navigate(`/checkout/${order.id}`)
    } catch (err) {
      setCheckoutError(err.message || 'Tidak dapat membuat pesanan.')
    } finally {
      setCheckoutLoading(false)
    }
  }

  return (
    <>
      <Navbar />

      <main className="container">
        <div className="page-header">
          <h1>Keranjang Belanja</h1>

          <button
            onClick={handleClear}
            disabled={loading || actionLoading || !data?.items?.length}
          >
            {actionLoading ? 'Memproses...' : 'Kosongkan Keranjang'}
          </button>
        </div>

        {message && (
          <p className={actionError ? 'error-message' : 'success-message'}>
            {message}
          </p>
        )}
        {checkoutError && (
          <p className="error-message" role="alert">
            {checkoutError}
          </p>
        )}

        <AsyncView loading={loading} error={error} onRetry={reload}>
          {data?.items?.length ? (
            <div className="cart-layout">
              <div className="cart-list">
                {data.items.map((item) => (
                  <article className="cart-item" key={item.id}>
                    <div className="cart-item-image">
                      <ProductImage
                        image={item.product?.image}
                        alt={item.product?.name || 'Produk dalam keranjang'}
                      />
                    </div>
                    <div className="cart-item-info">
                      <h3>
                        {item.product?.name || 'Produk tidak ditemukan'}
                      </h3>

                      <p>
                        {item.product
                          ? formatRupiah(item.product.price)
                          : 'Harga tidak tersedia'}
                      </p>

                      <p>
                        Subtotal: {formatRupiah(item.subtotal)}
                      </p>
                    </div>

                    <div className="cart-item-actions">
                      <button
                        onClick={() =>
                          handleUpdate(item.id, item.quantity - 1)
                        }
                        disabled={
                          loading || actionLoading || item.quantity <= 1
                        }
                      >
                        -
                      </button>

                      <span>{item.quantity}</span>

                      <button
                        onClick={() =>
                          handleUpdate(item.id, item.quantity + 1)
                        }
                        disabled={loading || actionLoading}
                      >
                        +
                      </button>

                      <button
                        onClick={() => handleRemove(item.id)}
                        disabled={loading || actionLoading}
                      >
                        Hapus
                      </button>
                    </div>
                  </article>
                ))}
              </div>

              <div className="cart-summary">
                <span>Ringkasan pesanan</span>
                <div><span>Subtotal</span><strong>{formatRupiah(data.totalPrice)}</strong></div>
                <p>Pesanan akan dibuat dengan harga dan stok terbaru. Pembayaran yang tersedia saat ini adalah simulasi.</p>
                <h2>Total sementara <strong>{formatRupiah(data.totalPrice)}</strong></h2>
                <button
                  type="button"
                  className="button cart-checkout"
                  onClick={handleCheckout}
                  disabled={loading || actionLoading || checkoutLoading}
                >
                  {checkoutLoading ? 'Menyiapkan pesanan...' : 'Lanjut ke Pembayaran'}
                </button>
              </div>
            </div>
          ) : (
            <section className="empty-cart">
              <span aria-hidden="true">
                <svg
                  viewBox="0 0 24 24"
                  width="25"
                  height="25"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M5 8h14l1 12H4L5 8Z" />
                  <path d="M9 9V6a3 3 0 0 1 6 0v3" />
                </svg>
              </span>
              <h2>Keranjang Anda masih kosong</h2>
              <p className="muted">Temukan produk yang Anda butuhkan dan simpan di sini.</p>
              <Link to="/" className="button">Jelajahi Produk</Link>
            </section>
          )}
        </AsyncView>
      </main>
    </>
  )
}
