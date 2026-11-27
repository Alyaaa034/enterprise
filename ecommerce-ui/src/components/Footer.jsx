
import { Link } from 'react-router-dom'

export default function Footer() {
  return (
    <footer className="site-footer">
      <div className="container footer-main">

        <div className="footer-brand">
          <img
            src="/logo-belanja-kita.png"
            alt="belanja.kita"
            className="footer-logo"
          />

          <p>
            Belanja kebutuhan kerja dan aktivitas harian dari pilihan yang
            tertata jelas, dengan informasi harga dan stok yang mudah dibaca.
          </p>
        </div>

        <div className="footer-column">
          <h3>Jelajahi</h3>
          <Link to="/">Semua Produk</Link>
          <Link to="/cart">Keranjang Belanja</Link>
        </div>

        <div className="footer-column">
          <h3>Layanan</h3>
          <span>Informasi Produk</span>
          <span>Ulasan Pelanggan</span>
          <span>Bantuan Belanja</span>
        </div>

        <div className="footer-column">
          <h3>Informasi</h3>
          <span>Tentang belanja.kita</span>
          <span>Privasi</span>
          <span>Syarat dan Ketentuan</span>
        </div>

      </div>

      <div className="container footer-bottom">
        <p>© {new Date().getFullYear()} belanja.kita. All rights reserved.</p>
        <span>Belanja dengan nyaman, setiap hari.</span>
      </div>
    </footer>
  )
}
