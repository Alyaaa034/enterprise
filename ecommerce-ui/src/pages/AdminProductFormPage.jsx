import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { createProduct, getProduct, updateProduct } from '../api/productApi'
import Navbar from '../components/Navbar'
import ProductImage from '../components/ProductImage'
import { describeError } from '../utils/format'

const EMPTY_PRODUCT = {
  name: '',
  description: '',
  price: '',
  stock: '',
  image: '',
}

const MAX_IMAGE_SIZE = 2 * 1024 * 1024
const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif']

export default function AdminProductFormPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const isEditing = Boolean(id)
  const [product, setProduct] = useState(EMPTY_PRODUCT)
  const [loading, setLoading] = useState(isEditing)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [imageError, setImageError] = useState('')

  useEffect(() => {
    if (!isEditing) return undefined

    let active = true

    getProduct(id)
      .then((result) => {
        if (active) {
          setProduct({
            name: result.name || '',
            description: result.description || '',
            price: result.price ?? '',
            stock: result.stock ?? '',
            image: (result.image || '').replace(
              /^data:image\/[^;]+;base64,/,
              '',
            ),
          })
        }
      })
      .catch((err) => {
        if (active) setLoadError(describeError(err))
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [id, isEditing])

  function updateField(event) {
    const { name, value } = event.target
    setProduct((current) => ({ ...current, [name]: value }))
  }

  function handleImageChange(event) {
    const file = event.target.files?.[0]
    setImageError('')

    if (!file) return

    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      setImageError('Pilih gambar PNG, JPG, atau GIF.')
      event.target.value = ''
      return
    }

    if (file.size > MAX_IMAGE_SIZE) {
      setImageError('Ukuran gambar maksimal 2 MB.')
      event.target.value = ''
      return
    }

    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        setImageError('Gambar tidak dapat dibaca. Silakan pilih ulang.')
        return
      }

      setProduct((current) => ({
        ...current,
        image: reader.result.split(',')[1] || '',
      }))
    }
    reader.onerror = () => {
      setImageError('Gambar tidak dapat dibaca. Silakan pilih ulang.')
    }
    reader.readAsDataURL(file)
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setSaving(true)

    const payload = {
      ...product,
      name: product.name.trim(),
      description: product.description.trim(),
      price: Number(product.price),
      stock: Number(product.stock),
    }

    try {
      if (isEditing) {
        await updateProduct(id, payload)
      } else {
        await createProduct(payload)
      }
      navigate('/', { replace: true })
    } catch (err) {
      setError(describeError(err))
      setSaving(false)
    }
  }

  return (
    <>
      <Navbar />

      <main className="container admin-product-page">
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <Link to="/">Jelajahi</Link>
          <span aria-hidden="true">/</span>
          <span>{isEditing ? 'Edit barang' : 'Tambah barang'}</span>
        </nav>

        <section className="admin-product-card">
          <header className="admin-product-header">
            <span className="catalog-eyebrow">KELOLA KATALOG</span>
            <h1>{isEditing ? 'Edit barang' : 'Tambah barang'}</h1>
            <p className="muted">
              Lengkapi informasi produk di bawah ini.
            </p>
          </header>

          {loading ? (
            <p className="muted" role="status">Memuat data barang...</p>
          ) : loadError ? (
            <div>
              <div className="alert alert-error" role="alert">{loadError}</div>
              <Link to="/" className="admin-product-cancel">Kembali ke katalog</Link>
            </div>
          ) : (
            <form className="admin-product-form" onSubmit={handleSubmit}>
              <label>
                Nama barang
                <input
                  name="name"
                  value={product.name}
                  onChange={updateField}
                  maxLength="255"
                  required
                />
              </label>

              <label>
                Deskripsi
                <textarea
                  name="description"
                  value={product.description}
                  onChange={updateField}
                  rows="4"
                />
              </label>

              <div className="admin-product-number-fields">
                <label>
                  Harga (Rp)
                  <input
                    name="price"
                    type="number"
                    min="0"
                    step="any"
                    value={product.price}
                    onChange={updateField}
                    required
                  />
                </label>
                <label>
                  Stok
                  <input
                    name="stock"
                    type="number"
                    min="0"
                    step="1"
                    value={product.stock}
                    onChange={updateField}
                    required
                  />
                </label>
              </div>

              <label>
                Gambar barang
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/gif"
                  onChange={handleImageChange}
                  required={!product.image}
                />
                <small className="muted">PNG, JPG, atau GIF, maksimal 2 MB.</small>
                {imageError && (
                  <span className="field-error" role="alert">{imageError}</span>
                )}
              </label>

              {product.image && (
                <div className="admin-product-preview">
                  <ProductImage image={product.image} alt="Pratinjau barang" />
                </div>
              )}

              {error && <div className="alert alert-error" role="alert">{error}</div>}

              <div className="admin-product-actions">
                <Link to="/" className="admin-product-cancel">Batal</Link>
                <button type="submit" disabled={saving || Boolean(imageError)}>
                  {saving
                    ? 'Menyimpan...'
                    : isEditing
                      ? 'Simpan perubahan'
                      : 'Tambah barang'}
                </button>
              </div>
            </form>
          )}
        </section>
      </main>
    </>
  )
}
