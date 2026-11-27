import { Link } from 'react-router-dom'
import Navbar from '../components/Navbar'

export default function OrdersPage({ userId, onUserChange }) {
  return (
    <>
      <Navbar userId={userId} onUserChange={onUserChange} />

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
          <p>
            Pesanan yang sudah dibayar akan tampil di sini setelah pembayaran
            terintegrasi.
          </p>
          <Link to="/" className="button">Jelajahi Produk</Link>
        </section>
      </main>
    </>
  )
}
