import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import AsyncView from '../components/AsyncView'
import Navbar from '../components/Navbar'
import { getOrder, payOrder } from '../api/orderApi'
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

export default function CheckoutPage({ userId, onUserChange }) {
  const { orderId } = useParams()
  const { loading, data, error, reload } = useAsync(
    () => getOrder(orderId),
    [orderId],
  )
  const [updatedOrder, setUpdatedOrder] = useState(null)
  const [paying, setPaying] = useState(false)
  const [paymentError, setPaymentError] = useState('')

  const order = updatedOrder || data
  const isPaid = order?.status === 'PAID'

  const handlePay = async () => {
    if (!order?.id || paying || isPaid) return

    setPaying(true)
    setPaymentError('')

    try {
      setUpdatedOrder(await payOrder(order.id))
    } catch (err) {
      setPaymentError(err.message || 'Pembayaran simulasi gagal diproses.')
    } finally {
      setPaying(false)
    }
  }

  return (
    <>
      <Navbar userId={userId} onUserChange={onUserChange} />

      <main className="container checkout-page">
        <div className="page-header">
          <div>
            <span className="catalog-eyebrow">RINGKASAN TRANSAKSI</span>
            <h1>Pembayaran</h1>
            <p className="muted">Periksa pesanan sebelum menyelesaikan pembayaran.</p>
          </div>
        </div>

        {paymentError && (
          <p className="error-message" role="alert">
            {paymentError}
          </p>
        )}

        <AsyncView loading={loading} error={error} onRetry={reload}>
          {order && (
            <div className="checkout-layout">
              <section className="checkout-card">
                <div className="checkout-card-heading">
                  <div>
                    <span className="catalog-eyebrow">PESANAN #{order.id}</span>
                    <h2>Detail pesanan</h2>
                  </div>
                  <span className={`order-status ${isPaid ? 'is-paid' : 'is-pending'}`}>
                    {isPaid ? 'Lunas' : 'Menunggu pembayaran'}
                  </span>
                </div>

                {order.created_at && (
                  <p className="checkout-date">
                    Dibuat {formatOrderDate(order.created_at)}
                  </p>
                )}

                <div className="checkout-items">
                  {order.items?.map((item) => (
                    <article className="checkout-item" key={item.id}>
                      <div>
                        <h3>{item.product_name}</h3>
                        <p>{item.quantity} × {formatRupiah(item.unit_price)}</p>
                      </div>
                      <strong>{formatRupiah(item.subtotal)}</strong>
                    </article>
                  ))}
                </div>
              </section>

              <aside className="checkout-summary">
                <span>Ringkasan pembayaran</span>
                <div>
                  <span>Total pesanan</span>
                  <strong>{formatRupiah(order.total_amount)}</strong>
                </div>

                {isPaid ? (
                  <p className="payment-success" role="status">
                    Pembayaran simulasi berhasil. Status pesanan sudah PAID.
                  </p>
                ) : (
                  <>
                    <p className="payment-notice">
                      Ini hanya simulasi pembayaran untuk pengujian. Tidak ada
                      uang yang ditagihkan dan belum ada payment gateway sungguhan.
                    </p>
                    <button
                      type="button"
                      onClick={handlePay}
                      disabled={paying}
                    >
                      {paying ? 'Memproses pembayaran...' : 'Bayar Sekarang (Simulasi)'}
                    </button>
                  </>
                )}

                <Link to="/orders" className="checkout-orders-link">
                  Lihat Pesanan
                </Link>
              </aside>
            </div>
          )}
        </AsyncView>
      </main>
    </>
  )
}
