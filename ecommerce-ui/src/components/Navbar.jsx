
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'

export default function Navbar() {
  const { user, logout } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const query = searchParams.get('q') || ''

  const isExploreActive =
    location.pathname === '/' || location.pathname.startsWith('/products/')
  const isCartActive = location.pathname.startsWith('/cart')
  const isOrdersActive =
    location.pathname.startsWith('/orders') ||
    location.pathname.startsWith('/checkout/')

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
          <Link
            to="/#produk"
            className={`nav-item${isExploreActive ? ' active' : ''}`}
            aria-current={isExploreActive ? 'page' : undefined}
          >
            Jelajahi
          </Link>

          <Link
            to="/cart"
            className={`nav-cart${isCartActive ? ' active' : ''}`}
            aria-current={isCartActive ? 'page' : undefined}
          >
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

          <Link
            to="/orders"
            className={`nav-orders${isOrdersActive ? ' active' : ''}`}
            aria-current={isOrdersActive ? 'page' : undefined}
          >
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

        <div className="user-selector nav-auth">
          {user ? (
            <>
              <span className="nav-user-pill" title={user.name}>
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
                  <circle cx="12" cy="8" r="4" />
                  <path d="M4 20a8 8 0 0 1 16 0" />
                </svg>
                <span className="nav-user-name">{user.name}</span>
                {user.role === 'admin' && (
                  <span className="nav-role-badge">Admin</span>
                )}
              </span>
              <button
                type="button"
                className="nav-logout-btn"
                onClick={logout}
              >
                Keluar
              </button>
            </>
          ) : (
            <Link to="/login" className="nav-login-btn">
              Masuk
            </Link>
          )}
        </div>
      </div>
    </header>
  )
}
