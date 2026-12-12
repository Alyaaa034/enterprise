
import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { useAsync } from '../hooks/useAsync'
import { getProductsWithRating } from '../api/aggregate'
import Navbar from '../components/Navbar'
import AsyncView from '../components/AsyncView'
import ProductCard from '../components/ProductCard'
import ProductImage from '../components/ProductImage'
import { formatRupiah } from '../utils/format'

export default function ProductListPage() {
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const search = searchParams.get('q') || ''
  const { loading, data, error, reload } = useAsync(
    getProductsWithRating,
    [],
  )

  const [category, setCategory] = useState('all')
  const [minPrice, setMinPrice] = useState('')
  const [maxPrice, setMaxPrice] = useState('')
  const [sort, setSort] = useState('default')
  const [ratingFilter, setRatingFilter] = useState('all')
  const [filterOpen, setFilterOpen] = useState(false)

  const products = useMemo(() => data?.products || [], [data])
  const meta = data?.meta || { stale: false, degraded: [] }

  const featuredProduct = products.find((product) =>
    /laptop|asus|acer|notebook/i.test(product.name || ''),
  ) || products.find((product) =>
    /smartwatch|watch/i.test(product.name || ''),
  ) || products[0]

  const activeFilterCount =
    (category !== 'all' ? 1 : 0) +
    (ratingFilter !== 'all' ? 1 : 0) +
    (minPrice !== '' ? 1 : 0) +
    (maxPrice !== '' ? 1 : 0) +
    (search.trim() !== '' ? 1 : 0)

  const getProductCategory = (product) => {
    if (product.category) return product.category

    const name = String(product.name || '').toLowerCase()
    if (name.includes('laptop') || name.includes('asus') || name.includes('acer')) return 'Laptop'
    if (name.includes('mouse')) return 'Mouse'
    if (name.includes('headset')) return 'Headset'
    if (name.includes('keyboard') || name.includes('key')) return 'Keyboard'
    if (name.includes('watch')) return 'Wearable'
    return 'Aksesoris'
  }

  const categories = useMemo(() => {
    return [
      ...new Set(
        products
          .map((product) => getProductCategory(product))
          .filter(Boolean),
      ),
    ].sort()
  }, [products])

  const filteredProducts = useMemo(() => {
    let result = [...products]

    if (search.trim()) {
      const query = search.trim().toLowerCase()
      result = result.filter((product) =>
        `${product.name || ''} ${product.description || ''}`
          .toLowerCase()
          .includes(query),
      )
    }

    if (category !== 'all') {
      result = result.filter(
        (product) => getProductCategory(product) === category,
      )
    }

    if (ratingFilter !== 'all') {
      const minimumRating = Number(ratingFilter)
      result = result.filter(
        (product) =>
          Number(product.rating?.average_rating || 0) >= minimumRating,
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
  }, [products, search, category, ratingFilter, minPrice, maxPrice, sort])

  function resetFilters() {
    setSearchParams({}, { replace: true })
    setCategory('all')
    setRatingFilter('all')
    setMinPrice('')
    setMaxPrice('')
    setSort('default')
  }

  return (
    <>
      <Navbar />

      <section className="hero-banner">
        <div className="container hero-content">
          <div className="hero-text">
            <div className="hero-kicker">
              <span className="hero-kicker-primary">Promo ongkir tersedia*</span>
              <span>Koleksi pilihan belanja.kita</span>
            </div>

            <h1>
              Pilihan istimewa
              <span> untuk keseharianmu.</span>
            </h1>

            <p>
              Perangkat kerja dan kebutuhan harian, dipilih dengan cermat.
              Temukan yang sesuai, lalu nikmati belanja tanpa ribet.
            </p>

            <div className="hero-actions">
              <a href="#produk" className="hero-button">
                Jelajahi koleksi <span aria-hidden="true">↗</span>
              </a>
              <span className="hero-promo-note">*Cek syarat promo saat checkout</span>
            </div>

            <div className="hero-social-proof">
              <div className="hero-avatars" aria-hidden="true">
                <span>A</span>
                <span>S</span>
                <span>R</span>
              </div>
              <p>
                <strong>Dipercaya 2.000+ pelanggan</strong>
                <span>untuk kebutuhan kerja &amp; kuliah</span>
              </p>
            </div>
          </div>

          <div className="hero-visual" aria-label="Produk pilihan">
            <span className="hero-orbit hero-orbit-one" aria-hidden="true" />
            <span className="hero-orbit hero-orbit-two" aria-hidden="true" />
            {featuredProduct ? (
              <div className="hero-product">
                <ProductImage
                  image={featuredProduct.image}
                  alt={featuredProduct.name}
                />
                <div className="hero-product-caption">
                  <span>Kurasi minggu ini <i aria-hidden="true" /></span>
                  <strong>{featuredProduct.name}</strong>
                  <span>{formatRupiah(featuredProduct.price)}</span>
                </div>
                {Number(featuredProduct.rating?.total_reviews) > 0 && (
                  <span className="hero-product-rating">
                    {Number(featuredProduct.rating.average_rating).toFixed(1)}
                    <b aria-hidden="true">★</b>
                    <small>{featuredProduct.rating.total_reviews} ulasan</small>
                  </span>
                )}
                <span className="hero-shipping-note">
                  <span aria-hidden="true">↗</span>
                  Promo ongkir tersedia*
                </span>
              </div>
            ) : (
              <div className="hero-brand-art" aria-hidden="true">
                <span>belanja.</span>
                <strong>kita</strong>
              </div>
            )}
            <span className="hero-sparkle hero-sparkle-one" aria-hidden="true">✦</span>
            <span className="hero-sparkle hero-sparkle-two" aria-hidden="true">✧</span>
            <span className="hero-sparkle hero-sparkle-three" aria-hidden="true">✦</span>
            <span className="hero-sparkle hero-sparkle-four" aria-hidden="true">✧</span>
          </div>
        </div>
      </section>

      <section className="container benefits-strip" aria-label="Keunggulan toko">
        <article>
          <span className="benefit-icon" aria-hidden="true">↗</span>
          <div><strong>Promo ongkir</strong><span>Cek penawaran yang tersedia</span></div>
        </article>
        <article>
          <span className="benefit-icon" aria-hidden="true">⌖</span>
          <div><strong>Lacak pesanan</strong><span>Pantau status pengiriman</span></div>
        </article>
        <article>
          <span className="benefit-icon" aria-hidden="true">✓</span>
          <div><strong>Harga transparan</strong><span>Harga terlihat sejak awal</span></div>
        </article>
        <article>
          <span className="benefit-icon" aria-hidden="true">♡</span>
          <div><strong>Bisa dibandingkan</strong><span>Temukan produk paling pas</span></div>
        </article>
      </section>

      <main className="container">
        <div className="page-header">
          <div>
            <span className="catalog-eyebrow">JELAJAHI RAK BELANJA KITA</span>

            <h1>Temukan barang yang pas.</h1>

            <p className="muted">
              Gunakan filter untuk menyaring pilihan sesuai kebutuhan dan anggaran.
            </p>
          </div>

          <div className="page-header-actions">
            {user?.role === 'admin' && (
              <Link to="/admin/products/new" className="admin-product-action">
                Tambah Barang
              </Link>
            )}
            <button type="button" onClick={reload} disabled={loading}>
              {loading ? 'Memuat...' : 'Muat Ulang'}
            </button>
          </div>
        </div>

        <AsyncView loading={loading} error={error} onRetry={reload}>
          {meta.stale && (
            <p className="alert alert-info" role="status">
              Daftar produk ditampilkan dari data terakhir yang tersimpan. Stok dan harga mungkin belum yang terbaru.
            </p>
          )}
          <div className="catalog-layout" id="produk">
            <aside className={filterOpen ? 'catalog-sidebar open' : 'catalog-sidebar'}>
              <div className="filter-sidebar-heading">
                <h2>
                  Filter
                  {activeFilterCount > 0 && (
                    <span className="filter-count">{activeFilterCount}</span>
                  )}
                </h2>
                <button
                  type="button"
                  className="filter-close"
                  onClick={() => setFilterOpen(false)}
                  aria-label="Tutup filter"
                >
                  ×
                </button>
              </div>

              <fieldset className="filter-group">
                <legend>Kategori</legend>
                <label className="filter-radio">
                  <input
                    type="radio"
                    name="category"
                    checked={category === 'all'}
                    onChange={() => setCategory('all')}
                  />
                  <span>Semua kategori</span>
                  <small>{products.length}</small>
                </label>
                {categories.map((item) => {
                  const count = products.filter(
                    (product) => getProductCategory(product) === item,
                  ).length

                  return (
                    <label className="filter-radio" key={item}>
                      <input
                        type="radio"
                        name="category"
                        checked={category === item}
                        onChange={() => setCategory(item)}
                      />
                      <span>{item}</span>
                      <small>{count}</small>
                    </label>
                  )
                })}
              </fieldset>

              <fieldset className="filter-group">
                <legend>Rating</legend>
                <label className="filter-radio">
                  <input
                    type="radio"
                    name="rating"
                    checked={ratingFilter === 'all'}
                    onChange={() => setRatingFilter('all')}
                  />
                  <span className="rating-option-all">
                    <strong>Semua rating</strong>
                    <small>Pilihan awal</small>
                  </span>
                </label>
                {[5, 4, 3, 2, 1].map((value) => (
                  <label className="filter-radio rating-option" key={value}>
                    <input
                      type="radio"
                      name="rating"
                      checked={ratingFilter === String(value)}
                      onChange={() => setRatingFilter(String(value))}
                    />
                    <span
                      className="filter-stars"
                      aria-label={`${value} bintang ke atas`}
                    >
                      <span aria-hidden="true">
                        {'★'.repeat(value)}{'☆'.repeat(5 - value)}
                      </span>
                    </span>
                    <small className="rating-option-score">{value}.0+</small>
                  </label>
                ))}
              </fieldset>

              <fieldset className="filter-group">
                <legend>Rentang harga</legend>
                <div className="price-range">
                  <label>
                    <span>Minimum</span>
                    <input
                      type="number"
                      min="0"
                      placeholder="Rp 0"
                      value={minPrice}
                      onChange={(event) => setMinPrice(event.target.value)}
                    />
                  </label>
                  <label>
                    <span>Maksimum</span>
                    <input
                      type="number"
                      min="0"
                      placeholder="Rp 0"
                      value={maxPrice}
                      onChange={(event) => setMaxPrice(event.target.value)}
                    />
                  </label>
                </div>
              </fieldset>

              <button
                type="button"
                className="reset-filter"
                onClick={resetFilters}
                disabled={activeFilterCount === 0}
              >
                Hapus semua filter
              </button>

              <button
                type="button"
                className="mobile-filter-apply"
                onClick={() => setFilterOpen(false)}
              >
                Tampilkan {filteredProducts.length} produk
              </button>
            </aside>

            {filterOpen && (
              <button
                type="button"
                className="filter-backdrop"
                onClick={() => setFilterOpen(false)}
                aria-label="Tutup filter"
              />
            )}

            <section className="catalog-results">
              <div className="catalog-result">
                <div>
                  <span className="catalog-eyebrow">RAK PRODUK BELANJA KITA</span>
                  <h2>Katalog terbaru</h2>
                </div>

                <div className="catalog-result-tools">
                  <button
                    type="button"
                    className="mobile-filter-button"
                    onClick={() => setFilterOpen(true)}
                  >
                    Filter
                  </button>
                  <label className="catalog-sort">
                    <span>Urutkan</span>
                    <select
                      id="sort-products"
                      value={sort}
                      onChange={(event) => setSort(event.target.value)}
                    >
                      <option value="default">Paling relevan</option>
                      <option value="price-low">Harga terendah</option>
                      <option value="price-high">Harga tertinggi</option>
                      <option value="rating">Rating tertinggi</option>
                      <option value="name">Nama produk</option>
                    </select>
                  </label>
                </div>

                <p>
                  <strong>{filteredProducts.length}</strong> dari{' '}
                  <strong>{products.length}</strong> produk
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
                      Tampilkan semua produk
                    </button>
                  </div>
                )}
              </div>
            </section>
          </div>
        </AsyncView>
      </main>
    </>
  )
}
