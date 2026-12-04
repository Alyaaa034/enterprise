import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import AsyncView from '../components/AsyncView'
import Navbar from '../components/Navbar'
import ProductImage from '../components/ProductImage'
import { getUserOrders } from '../api/orderApi'
import { getProduct } from '../api/productApi'
import { useAsync } from '../hooks/useAsync'
import { formatRupiah } from '../utils/format'

function formatOrderDate(value) {
  if (!value) return ''

  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? ''
    : new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date)
}

function OrderItemPreview({ item }) {
  const { data: product } = useAsync(
    () => getProduct(item.product_id),
    [item.product_id],
  )

  return (
    <li className="order-preview-item">
      <div className="order-preview-image">
        <ProductImage
          image={product?.image}
          alt={item.product_name}
        />
      </div>
      <div className="order-preview-detail">
        <strong>{item.product_name}</strong>
        <span>{item.quantity} × {formatRupiah(item.unit_price)}</span>
      </div>
      <strong className="order-preview-subtotal">
        {formatRupiah(item.subtotal)}
      </strong>
    </li>
  )
}

export default function OrdersPage() {
  const { user } = useAuth()
  const userId = user.id
  const { loading, data: orders, error, reload } = useAsync(
    () => getUserOrders(userId),
    [userId],
  )
  const [expandedUserId, setExpandedUserId] = useState(null)
  const showAllOrders = expandedUserId === String(userId)

  return (
    <>
      <Navbar />

      <main className="container orders-page">
        <div className="page-header">
          <div>
            <span className="catalog-eyebrow">RIWAYAT BELANJA</span>
            <h1>Pesanan Saya</h1>
            <p className="muted">
              Lihat status dan riwayat transaksi belanja Anda.
            </p>
          </div>
        </div>

        <AsyncView loading={loading} error={error} onRetry={reload}>
          {orders?.length ? (
            <>
              <section className="orders-list" aria-label="Daftar pesanan">
                {(showAllOrders ? orders : orders.slice(0, 1)).map((order) => {
                  const isPaid = order.status === 'PAID'

                  return (
                    <article className="order-card" key={order.id}>
                      <div className="order-card-heading">
                        <div>
                          <span className="catalog-eyebrow">PESANAN #{order.id}</span>
                          <p>{formatOrderDate(order.created_at)}</p>
                        </div>
                        <span className={`order-status ${isPaid ? 'is-paid' : 'is-pending'}`}>
                          {isPaid ? 'Lunas' : 'Menunggu pembayaran'}
                        </span>
                      </div>

                      <ul className="order-item-list">
                        {order.items?.map((item) => (
                          <OrderItemPreview item={item} key={item.id} />
                        ))}
                      </ul>

                      <div className="order-card-footer">
                        <p>Total <strong>{formatRupiah(order.total_amount)}</strong></p>
                        <Link className="button" to={`/checkout/${order.id}`}>
                          {isPaid ? 'Lihat Pesanan' : 'Lanjutkan Pembayaran'}
                        </Link>
                      </div>
                    </article>
                  )
                })}
              </section>
              {orders.length > 1 && (
                <button
                  type="button"
                  className="orders-view-all"
                  onClick={() =>
                    setExpandedUserId(showAllOrders ? null : String(userId))
                  }
                >
                  {showAllOrders ? 'Tampilkan Pesanan Terbaru' : 'Lihat Semua Pesanan'}
                </button>
              )}
            </>
          ) : (
            <section className="orders-empty">
              <span className="orders-empty-icon" aria-hidden="true">
                <svg
                  viewBox="0 0 24 24"
                  width="30"
                  height="30"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M7 3h8l4 4v14H5V3h2Z" />
                  <path d="M14 3v5h5M8 13h8M8 17h5" />
                </svg>
              </span>
              <h2>Belum ada pesanan</h2>
              <p>Pesanan yang dibuat dari keranjang akan tampil di sini.</p>
              <Link to="/" className="button">Jelajahi Produk</Link>
            </section>
          )}
        </AsyncView>
      </main>
    </>
  )
}
