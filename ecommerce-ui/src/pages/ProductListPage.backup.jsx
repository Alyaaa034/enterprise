
import { useMemo, useState } from 'react'
import { useAsync } from '../hooks/useAsync'
import { getProductsWithRating } from '../api/aggregate'
import Navbar from '../components/Navbar'
import AsyncView from '../components/AsyncView'
import ProductCard from '../components/ProductCard'

export default function ProductListPage({ userId, onUserChange }) {
  const { loading, data, error, reload } = useAsync(
    getProductsWithRating,
    [],
  )

  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('all')
  const [minPrice, setMinPrice] = useState('')
  const [maxPrice, setMaxPrice] = useState('')
  const [sort, setSort] = useState('default')

  const categories = useMemo(() => {
    return [
      ...new Set(
        (data || [])
          .map((product) => product.category)
          .filter(Boolean),
      ),
    ].sort()
  }, [data])

  const filteredProducts = useMemo(() => {
    let result = [...(data || [])]

    if (search.trim()) {
      result = result.filter((product) =>
        String(product.name || '')
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
      )
    }

    if (category !== 'all') {
      result = result.filter(
        (product) => product.category === category,
      )
    }

    if (minPrice !== '') {
      result = result.filter(
        (product) => Number(product.price) >= Number(minPrice),
      )
    }

    if (maxPrice !== '') {
      result = result.filter(
        (product) => Number(product.price) <= Number(maxPrice),
      )
    }

    switch (sort) {
      case 'price-low':
        result.sort((a, b) => Number(a.price) - Number(b.price))
        break

      case 'price-high':
        result.sort((a, b) => Number(b.price) - Number(a.price))
        break

      case 'rating':
        result.sort(
          (a, b) =>
            Number(b.rating?.average_rating || 0) -
            Number(a.rating?.average_rating || 0),
        )
        break

      case 'name':
        result.sort((a, b) =>
          String(a.name || '').localeCompare(String(b.name || '')),
        )
        break

      default:
        break
    }

    return result
  }, [data, search, category, minPrice, maxPrice, sort])

  function resetFilters() {
    setSearch('')
    setCategory('all')
    setMinPrice('')
    setMaxPrice('')
    setSort('default')
  }

  return (
    <>
      <Navbar userId={userId} onUserChange={onUserChange} />

      {/* HERO BANNER */}
      <section className="hero-banner">
        <div className="container hero-content">
          <div className="hero-text">
            <span className="hero-label">
              SELAMAT DATANG DI BELANJA.KITA
            </span>

            <h1>
              Belanja Lebih Mudah,
              <span> Pilihan Lebih Beragam.</span>
            </h1>

            <p>
              Temukan produk pilihan untuk kebutuhan sehari-hari.
              Nikmati pengalaman belanja yang nyaman dan praktis
              bersama belanja.kita.
            </p>

            <a href="#produk" className="hero-button">
              Jelajahi Produk
              <span>→</span>
            </a>
          </div>

          <div className="hero-visual">
            <div className="hero-circle">
              <span>belanja.</span>
              <strong>kita</strong>
              <small>YOUR EVERYDAY MARKETPLACE</small>
            </div>

            <div className="hero-decoration">✦</div>
            <div className="hero-decoration hero-decoration-second">✧</div>
          </div>
        </div>
      </section>

      <main className="container">
        {/* JUDUL KATALOG */}
        <div className="page-header">
          <div>
            <span className="catalog-eyebrow">
              CURATED COLLECTION
            </span>

            <h1>Temukan Produk Pilihan</h1>

            <p className="muted">
              Jelajahi koleksi produk dan temukan yang sesuai
              dengan kebutuhan Anda.
            </p>
          </div>

          <button onClick={reload} disabled={loading}>
            {loading ? 'Memuat...' : 'Muat Ulang'}
          </button>
        </div>

        <AsyncView loading={loading} error={error} onRetry={reload}>
          {/* PENCARIAN DAN PENGURUTAN */}
          <section className="catalog-toolbar">
            <div className="catalog-search">
              <span className="search-icon" aria-hidden="true">
                ⌕
              </span>

              <input
                type="search"
                placeholder="Cari nama produk..."
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label="Cari produk"
              />
            </div>

            <div className="catalog-sort">
              <label htmlFor="sort-products">
                Urutkan:
              </label>

              <select
                id="sort-products"
                value={sort}
                onChange={(event) => setSort(event.target.value)}
              >
                <option value="default">Default</option>
                <option value="price-low">Harga terendah</option>
                <option value="price-high">Harga tertinggi</option>
                <option value="rating">Rating tertinggi</option>
                <option value="name">Nama produk</option>
              </select>
            </div>
          </section>

          {/* FILTER PRODUK */}
          <section className="catalog-filters">
            <div className="filter-heading">
              <div>
                <h3>Filter Produk</h3>
                <p className="muted">
                  Sesuaikan pencarian Anda.
                </p>
              </div>

              <button
                type="button"
                className="reset-filter"
                onClick={resetFilters}
              >
                Reset Filter
              </button>
            </div>

            <div className="filter-controls">
              <label>
                Kategori

                <select
                  value={category}
                  onChange={(event) => setCategory(event.target.value)}
                >
                  <option value="all">Semua kategori</option>

                  {categories.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Harga minimum

                <input
                  type="number"
                  min="0"
                  placeholder="Rp minimum"
                  value={minPrice}
                  onChange={(event) => setMinPrice(event.target.value)}
                />
              </label>

              <label>
                Harga maksimum

                <input
                  type="number"
                  min="0"
                  placeholder="Rp maksimum"
                  value={maxPrice}
                  onChange={(event) => setMaxPrice(event.target.value)}
                />
              </label>
            </div>
          </section>

          {/* HASIL PRODUK */}
          <div className="catalog-result" id="produk">
            <div>
              <span className="catalog-eyebrow">
                OUR COLLECTION
              </span>

              <h2>Jelajahi Produk</h2>
            </div>

            <p>
              Menampilkan <strong>{filteredProducts.length}</strong>{' '}
              dari <strong>{data?.length || 0}</strong> produk
            </p>
          </div>

          <div className="product-grid">
            {filteredProducts.length > 0 ? (
              filteredProducts.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                />
              ))
            ) : (
              <div className="empty-products">
                <h3>Produk tidak ditemukan</h3>

                <p className="muted">
                  Coba ubah kata kunci atau filter pencarian Anda.
                </p>

                <button onClick={resetFilters}>
                  Tampilkan Semua Produk
                </button>
              </div>
            )}
          </div>
        </AsyncView>
      </main>
    </>
  )
}
