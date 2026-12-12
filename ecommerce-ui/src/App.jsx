import { BrowserRouter, Route, Routes, useParams } from 'react-router-dom'
import AuthProvider from './auth/AuthProvider'
import Footer from './components/Footer'
import RequireAuth from './components/RequireAuth'
import CartPage from './pages/CartPage'
import CheckoutPage from './pages/CheckoutPage'
import AdminProductFormPage from './pages/AdminProductFormPage'
import LoginPage from './pages/LoginPage'
import OrdersPage from './pages/OrdersPage'
import ProductDetailPage from './pages/ProductDetailPage'
import ProductListPage from './pages/ProductListPage'
import RequireAdmin from './components/RequireAdmin'

function AdminProductEditRoute() {
  const { id } = useParams()
  return <AdminProductFormPage key={id} />
}

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<ProductListPage />} />
          <Route path="/products/:id" element={<ProductDetailPage />} />
          <Route
            path="/admin/products/new"
            element={
              <RequireAdmin>
                <AdminProductFormPage key="new" />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/products/:id/edit"
            element={
              <RequireAdmin>
                <AdminProductEditRoute />
              </RequireAdmin>
            }
          />
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/cart"
            element={
              <RequireAuth>
                <CartPage />
              </RequireAuth>
            }
          />
          <Route
            path="/orders"
            element={
              <RequireAuth>
                <OrdersPage />
              </RequireAuth>
            }
          />
          <Route
            path="/checkout/:orderId"
            element={
              <RequireAuth>
                <CheckoutPage />
              </RequireAuth>
            }
          />
        </Routes>

        <Footer />
      </BrowserRouter>
    </AuthProvider>
  )
}

export default App
