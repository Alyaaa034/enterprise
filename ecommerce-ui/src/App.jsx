
import { useState } from 'react'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import ProductListPage from './pages/ProductListPage'
import ProductDetailPage from './pages/ProductDetailPage'
import CartPage from './pages/CartPage'
import OrdersPage from './pages/OrdersPage'
import CheckoutPage from './pages/CheckoutPage'
import Footer from './components/Footer'

function App() {
  const [userId, setUserId] = useState(
    () => localStorage.getItem('userId') || '1',
  )

  const handleUserChange = (newUserId) => {
    localStorage.setItem('userId', newUserId)
    setUserId(newUserId)
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/"
          element={
            <ProductListPage
              userId={userId}
              onUserChange={handleUserChange}
            />
          }
        />

        <Route
          path="/products/:id"
          element={
            <ProductDetailPage
              userId={userId}
              onUserChange={handleUserChange}
            />
          }
        />

        <Route
          path="/cart"
          element={
            <CartPage
              userId={userId}
              onUserChange={handleUserChange}
            />
          }
        />

        <Route
          path="/orders"
          element={
            <OrdersPage
              userId={userId}
              onUserChange={handleUserChange}
            />
          }
        />

        <Route
          path="/checkout/:orderId"
          element={
            <CheckoutPage
              userId={userId}
              onUserChange={handleUserChange}
            />
          }
        />
      </Routes>

      <Footer />
    </BrowserRouter>
  )
}

export default App
