
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

export default function Navbar({ userId, onUserChange }) {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const query = searchParams.get('q') || ''

  const handleSearch = (event) => {
    event.preventDefault()
    const value = query.trim()
    navigate(value ? `/?q=${encodeURIComponent(value)}#produk` : '/#produk')
  }

  return (
    <header className="navbar">
      <div className="container navbar-content">
        <Link to="/" className="brand">
          <img
            src="/logo-belanja-kita.png"
            alt="Belanja Kita"
            className="brand-logo"
          />
        </Link>

        <form className="navbar-search" onSubmit={handleSearch} role="search">
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <circle cx="10.8" cy="10.8" r="6.8" />
            <path d="m16 16 4 4" />
          </svg>
          <input
            type="search"
            value={query}
            onChange={(event) => {
              const value = event.target.value
              setSearchParams(value ? { q: value } : {}, { replace: true })
            }}
            placeholder="Cari produk..."
            aria-label="Cari produk"
          />
          <button type="submit">Cari</button>
        </form>

        <nav className="nav-links">
          <Link to="/#produk" className="nav-item">
            Jelajahi
          </Link>

          <Link to="/cart" className="nav-cart">
            <svg
              viewBox="0 0 24 24"
              width="19"
              height="19"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="9" cy="21" r="1" />
              <circle cx="20" cy="21" r="1" />
              <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
            </svg>
            <span>Keranjang</span>
          </Link>

          <Link to="/orders" className="nav-orders">
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M7 3h8l4 4v14H5V3h2Z" />
              <path d="M14 3v5h5M8 12h8M8 16h8" />
            </svg>
            <span>Pesanan</span>
          </Link>
        </nav>

        <div className="user-selector">
          <select
            id="user-id"
            value={userId}
            onChange={(event) => onUserChange(event.target.value)}
            aria-label="Pilih akun pengguna"
          >
            {[1, 2, 3, 4, 5].map((id) => (
              <option key={id} value={String(id)}>
                User {id}
              </option>
            ))}
          </select>
        </div>
      </div>
    </header>
  )
}
