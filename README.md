# Sistem E-Commerce Berbasis Microservices

## 1. Deskripsi Proyek

Sistem E-Commerce Berbasis Microservices merupakan aplikasi backend dan storefront yang membagi fungsi e-commerce ke dalam beberapa layanan terpisah. Setiap layanan memiliki tanggung jawab serta penyimpanan data masing-masing dan berkomunikasi melalui REST API.

Repository ini terdiri dari layanan-layanan berikut:

- **Product Service** (`:3000`) — mengelola katalog produk, harga, validasi gambar Base64 (PNG/JPEG/GIF), dan pengurangan stok atomik.
- **Cart Service** (`:3001`) — mengelola keranjang belanja pengguna.
- **Review Service** (`:3002`) — mengelola ulasan dan ringkasan rating produk.
- **Order Service** (`:3003`) — memproses checkout dari keranjang, menyimpan snapshot pesanan, menampilkan riwayat pesanan, dan memproses pembayaran beserta pengurangan stok.
- **API Gateway** (`:8080`) — pintu masuk terpusat untuk routing (`/products`, `/carts`, `/reviews`, `/orders`), CORS, health check, dan agregasi katalog (`GET /catalog`).
- **Ecommerce UI** (`:5173`) — antarmuka web berbasis React + Vite.

Pengembangan dan dokumentasi utama berfokus pada **Order Service** yang terintegrasi dengan **Cart Service** dan **Product Service**.

---

## 2. Arsitektur Sistem

### 2.1 Komponen Sistem

| Layanan | Tanggung Jawab | Teknologi & Penyimpanan | Port Host |
|---|---|---|---|
| **API Gateway** | Routing API, CORS, agregasi katalog + rating | Node.js 22, Express 5 | `8080` |
| **Product Service** | Data produk, harga, validasi gambar, stok atomik | Node.js 22, Express 5, MySQL 8.4 | `3000` |
| **Cart Service** | Data keranjang dan item keranjang | Laravel 13 (PHP 8.4), PostgreSQL 16 | `3001` |
| **Review Service** | Data ulasan & ringkasan rating produk | Python 3.12, Flask 3.1, MongoDB 7 | `3002` |
| **Order Service** | Checkout, snapshot pesanan, riwayat, pembayaran | Laravel 13 (PHP 8.4), MySQL 8.4 | `3003` |
| **Ecommerce UI** | Antarmuka toko online | React, Vite | `5173` (lokal) |

Setiap service mengelola databasenya sendiri. Order Service tidak membaca atau mengubah database milik Product Service maupun Cart Service secara langsung.

### 2.2 Diagram Komunikasi Checkout & Pembayaran

```text
Pengguna / API Gateway (:8080)
          |
          | POST /orders   atau   PATCH /orders/{id}/pay
          v
+--------------------+
|   Order Service    |
|  Laravel 13 :3003  |
+--------------------+
  |                |
  | GET /carts     | GET /products/{id}
  | DELETE /carts  | POST /products/stock/decrement (saat pay)
  v                v
+----------------+   +--------------------+
|  Cart Service  |   |  Product Service   |
| Laravel :3001  |   |   Node.js :3000    |
+----------------+   +--------------------+
  |                    |
  v                    v
PostgreSQL           MySQL (productdb)
(cartdb)

Order Service ---> MySQL (orderdb, host :3307)
Review Service (:3002) ---> MongoDB (reviewdb, host :27017)
```

### 2.3 Alur Komunikasi Checkout & Pembayaran

**Alur Checkout (`POST /orders`):**
1. Client mengirim `POST /orders` berisi `{"user_id": 1}`.
2. `CreateOrderRequest` memvalidasi `user_id` (`integer >= 1`).
3. Order Service meminta data keranjang pengguna dari Cart Service (`GET /carts/{userId}`).
4. Order Service memeriksa apakah keranjang memiliki item (`409 Conflict` jika kosong).
5. Untuk setiap item, Order Service mengambil data produk dari Product Service (`GET /products/{id}`) serta memeriksa keberadaan produk dan kecukupan stok.
6. Order Service menghitung `subtotal` dan `total_amount` berdasarkan harga produk dari Product Service.
7. Order Service menyimpan baris `orders` (`status = PENDING`) dan `order_items` (snapshot `product_name`, `unit_price`, `subtotal`) dalam satu `DB::transaction`.
8. Setelah transaksi commit, Order Service meminta Cart Service mengosongkan keranjang (`DELETE /carts/{userId}`). Jika pengosongan keranjang gagal, pesanan tetap dipertahankan dan kegagalan dicatat melalui `Log::warning`.
9. Order Service mengembalikan `201 Created`.

**Alur Pembayaran (`PATCH /orders/{id}/pay`):**
1. PaymentService mengunci baris pesanan dengan `lockForUpdate()` di dalam `DB::transaction`.
2. Jika status bukan `PENDING`, permintaan ditolak dengan `409 Conflict`.
3. Order Service memanggil `POST /products/stock/decrement` ke Product Service untuk mengurangi stok semua item secara atomik dalam satu transaksi MySQL (`UPDATE ... WHERE id = ? AND stock >= ?`).
4. Jika ada produk yang stoknya tidak lagi mencukupi, tidak ada stok yang dikurangi, Order Service mengembalikan `409 Conflict`, dan status pesanan tetap `PENDING`.
5. Jika pengurangan stok berhasil, status pesanan diubah menjadi `PAID` dan mengembalikan `200 OK`.

---

## 3. Teknologi yang Digunakan

- **PHP 8.4 & Laravel 13** untuk Order Service dan Cart Service.
- **Node.js 22 & Express 5** untuk Product Service dan API Gateway.
- **Python 3.12 & Flask 3.1** untuk Review Service.
- **React & Vite** untuk Ecommerce UI.
- **MySQL 8.4** untuk database Product Service dan Order Service.
- **PostgreSQL 16** untuk database Cart Service.
- **MongoDB 7** untuk database Review Service.
- **Docker & Docker Compose** untuk orkestrasi layanan dan database.

---

## 4. Struktur Repository

```text
enterprise/
├── gateway/                     # API Gateway (Node.js/Express, port 8080)
│   ├── test/gateway.test.js
│   ├── app.js
│   ├── server.js
│   └── Dockerfile
├── product-service/             # Product Service (Node.js/Express, port 3000)
│   ├── config/db.js
│   ├── controllers/
│   ├── database/init.sql
│   ├── models/productModel.js
│   ├── routes/productRoutes.js
│   ├── test/productController.test.js
│   └── Dockerfile
├── cart-service/                # Cart Service (Laravel + PostgreSQL, port 3001)
│   ├── app/
│   ├── database/migrations/
│   ├── routes/api.php
│   └── Dockerfile
├── review-service/              # Review Service (Flask + MongoDB, port 3002)
│   ├── app/
│   │   ├── clients/
│   │   ├── controllers/
│   │   ├── models/
│   │   ├── routes/
│   │   ├── schemas/
│   │   └── services/
│   ├── run.py
│   └── Dockerfile
├── order-service/               # Order Service (Laravel + MySQL, port 3003)
│   ├── app/
│   │   ├── Exceptions/
│   │   ├── Http/
│   │   │   ├── Controllers/
│   │   │   └── Requests/
│   │   ├── Models/
│   │   └── Services/
│   ├── bootstrap/
│   ├── config/
│   ├── database/migrations/
│   ├── routes/api.php
│   ├── tests/Feature/PayOrderTest.php
│   └── Dockerfile
├── ecommerce-ui/                # Frontend React + Vite
├── docker-compose.yml
├── .gitignore
└── README.md
```

### 4.1 Komponen Penting Order Service

- `routes/api.php` — mendefinisikan endpoint API tanpa prefix `/api`.
- `app/Http/Controllers/OrderController.php` — menerima request, memanggil service, memetakan exception ke status HTTP, dan menyeragamkan format error JSON.
- `app/Http/Requests/ApiFormRequest.php` — base FormRequest agar error validasi selalu dibalas JSON `422` (`{ message, errors }`).
- `app/Http/Requests/CreateOrderRequest.php` & `ListUserOrdersRequest.php` — aturan validasi payload checkout dan filter `?status=`.
- `app/Services/OrderService.php` — menjalankan proses checkout dan pembuatan snapshot.
- `app/Services/OrderQueryService.php` — mengambil detail dan daftar pesanan.
- `app/Services/PaymentService.php` — memproses pembayaran dan pengurangan stok atomik.
- `app/Services/CartServiceClient.php` — klien HTTP untuk berkomunikasi dengan Cart Service.
- `app/Services/ProductService.php` — klien HTTP untuk membaca produk dan mengurangi stok di Product Service.
- `app/Exceptions/` — exception bisnis dan infrastruktur (`CheckoutConflictException`, `PaymentConflictException`, `ProductNotFoundException`, `ServiceUnavailableException`).
- `app/Models/Order.php` & `OrderItem.php` — model Eloquent untuk tabel `orders` dan `order_items`.

---

## 5. Order Service

### 5.1 Fitur

- Membuat pesanan berdasarkan keranjang pengguna (`POST /orders`).
- Memeriksa keranjang kosong, validitas item, keberadaan produk, dan kecukupan stok.
- Menghitung subtotal dan total pesanan serta menyimpan snapshot `product_name` dan `unit_price`.
- Mengosongkan keranjang otomatis setelah pesanan berhasil disimpan.
- Menampilkan detail pesanan berdasarkan ID (`GET /orders/{id}`).
- Menampilkan daftar pesanan per pengguna dengan filter opsional `?status=PENDING|PAID` (`GET /orders/user/{userId}`).
- Mengubah status pesanan `PENDING` → `PAID` disertai pengurangan stok produk secara atomik (`PATCH /orders/{id}/pay`).

### 5.2 Struktur Database (`orderdb`)

**Tabel `orders`:**
- `id`: Identitas unik pesanan.
- `user_id`: Identitas pengguna (`string(100)`, terindeks).
- `total_amount`: Total nilai pesanan (`decimal(12, 2)`).
- `status`: Status pesanan (`PENDING` atau `PAID`).
- `created_at`, `updated_at`: Timestamp.

**Tabel `order_items`:**
- `id`: Identitas unik detail pesanan.
- `order_id`: Foreign key ke `orders.id` (`cascadeOnDelete`).
- `product_id`: ID produk dari Product Service.
- `product_name`: Snapshot nama produk saat checkout.
- `unit_price`: Snapshot harga satuan saat checkout (`decimal(12, 2)`).
- `quantity`: Jumlah produk yang dipesan.
- `subtotal`: Hasil perkalian harga satuan dan jumlah (`decimal(12, 2)`).
- `created_at`, `updated_at`: Timestamp.

---

## 6. Persyaratan Sistem & Daftar Port

Siapkan sebelum menjalankan proyek:
- **Git**
- **Docker Desktop** (atau Docker Engine + Docker Compose v2) yang sudah berjalan
- **Node.js 22+** (opsional, jika ingin menjalankan `ecommerce-ui` atau unit test Node secara lokal)
- **Insomnia / Postman / curl** untuk pengujian manual API

Port host yang digunakan konfigurasi Docker Compose:

| Komponen | Port Host | Port Container | Keterangan |
|---|---|---|---|
| API Gateway | `8080` | `8080` | Pintu masuk utama semua endpoint + `/catalog` |
| Product Service | `3000` | `3000` | Database MySQL `product-db` internal di `3306` |
| Cart Service | `3001` | `3001` | — |
| Review Service | `3002` | `3002` | — |
| Order Service | `3003` | `3003` | — |
| PostgreSQL (`postgres`) | `5432` | `5432` | Database `cartdb` |
| MongoDB (`review-db`) | `27017` | `27017` | Database `reviewdb` |
| MySQL Order (`order-db`) | `3307` | `3306` | Database `orderdb` |

---

## 7. Instalasi dan Menjalankan Proyek

### 7.1 Clone Repository

```powershell
git clone https://github.com/Alyaaa034/enterprise.git
cd enterprise
```

### 7.2 Menjalankan Seluruh Service dengan Docker Compose

Tidak perlu membuat file `.env` manual untuk backend maupun menjalankan `artisan migrate` secara terpisah. Seluruh volume database (`product-db-data`, `cart-postgres-data`, `review-db-data`, `order-db-data`) dibuat otomatis oleh Docker Compose, dan `cart-service` serta `order-service` otomatis menjalankan `php artisan migrate --force` saat container menyala.

```powershell
docker compose up --build -d
```

Periksa status seluruh container hingga semua database berstatus `healthy` dan semua service `Up`:

```powershell
docker compose ps
```

### 7.3 Memeriksa Health Tiap Service

```powershell
curl.exe -s http://localhost:8080/health
curl.exe -s http://localhost:3000/health
curl.exe -s -o NUL -w "%{http_code}\n" http://localhost:3001/up
curl.exe -s http://localhost:3002/health
curl.exe -s http://localhost:3003/health
```

Respons yang diharapkan:
- Gateway (`8080`): `{"status":"ok","service":"api-gateway"}`
- Product (`3000`): `{"status":"ok","service":"product-service"}`
- Cart (`3001`): HTTP status `200`
- Review (`3002`): `{"status":"healthy"}` *(memastikan koneksi `ping` MongoDB aktif)*
- Order (`3003`): `{"status":"ok","service":"order-service"}`

Cek juga agregasi katalog lewat Gateway:

```powershell
curl.exe -s http://localhost:8080/catalog
```

### 7.4 Menjalankan Frontend (`ecommerce-ui`) Secara Lokal

```powershell
cd ecommerce-ui
copy .env.example .env
npm install
npm run dev
```

Frontend akan berjalan di `http://localhost:5173` dan terhubung ke API Gateway (`http://localhost:8080`).

### 7.5 Melihat Log & Menghentikan Service

```powershell
# Melihat log seluruh service atau service tertentu
docker compose logs -f
docker compose logs -f order-service
docker compose logs -f cart-service

# Menghentikan container tanpa menghapus volume database
docker compose down
```

> [!WARNING]
> Hindari `docker compose down -v` jika tidak ingin menghapus data database pada volume Docker (`product-db-data`, `cart-postgres-data`, `review-db-data`, `order-db-data`).

---

## 8. Konfigurasi Environment

Konfigurasi container utama diatur langsung pada `docker-compose.yml`:

### Order Service
- `APP_ENV`: `local`
- `APP_DEBUG`: `true` *(detail teknis `error` dan `location` pada `500`/`503` hanya dikirim saat `APP_DEBUG=true`)*
- `APP_KEY`: Kunci aplikasi Laravel demo lokal
- `DB_CONNECTION` / `DB_HOST` / `DB_PORT` / `DB_DATABASE`: `mysql` / `order-db` / `3306` / `orderdb`
- `DB_USERNAME` / `DB_PASSWORD`: `appuser` / `password`
- `LOG_CHANNEL`: `stderr`
- `PRODUCT_SERVICE_URL`: `http://product-service:3000`
- `CART_SERVICE_URL`: `http://cart-service:3001`
- `ORDER_HTTP_TIMEOUT`: `5` *(batas timeout HTTP dalam detik ke Cart/Product Service)*

### Service Lainnya
- **Product Service**: `DB_HOST=product-db`, `DB_PORT=3306`, `DB_USER=appuser`, `DB_PASSWORD=password`, `DB_NAME=productdb`.
- **Cart Service**: `DB_CONNECTION=pgsql`, `DB_HOST=postgres`, `DB_PORT=5432`, `DB_DATABASE=cartdb`, `DB_USERNAME=appuser`, `DB_PASSWORD=apppassword`, `LOG_CHANNEL=stderr`, `PRODUCT_SERVICE_URL=http://product-service:3000`.
- **Review Service**: `HOST=0.0.0.0`, `PORT=3002`, `FLASK_DEBUG=1`, `MONGO_URI=mongodb://appuser:apppassword@review-db:27017/?authSource=admin`, `MONGO_DB_NAME=reviewdb`, `PRODUCT_SERVICE_URL=http://product-service:3000`.
- **API Gateway**: `PORT=8080`, `PRODUCT_SERVICE_URL`, `CART_SERVICE_URL`, `REVIEW_SERVICE_URL`, `ORDER_SERVICE_URL`, `CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173`.

---

## 9. Dokumentasi Endpoint API

Semua service dapat diakses langsung lewat port masing-masing atau melalui **API Gateway** (`http://localhost:8080`). Seluruh endpoint tidak memakai prefix `/api`.

### 9.1 Ringkasan Endpoint Semua Service

| Service | Method & Path | Keterangan |
|---|---|---|
| **Gateway** | `GET /health` | Status gateway |
| **Gateway** | `GET /catalog` | Agregasi produk + `rating` & `reviewCount` |
| **Product** | `GET /products`, `GET /products/{id}` | Daftar & detail produk (`400` jika ID tidak valid) |
| **Product** | `POST /products`, `PUT /products/{id}`, `DELETE /products/{id}` | CRUD produk (wajib `name`, `price`, `stock`, `image` PNG/JPEG/GIF Base64 maks 2 MB) |
| **Product** | `POST /products/stock/decrement` | Pengurangan stok atomik dalam transaksi MySQL |
| **Cart** | `GET /carts/{userId}` | Ambil keranjang (`{ message, data: { user_id, items, total_quantity } }`) |
| **Cart** | `POST /carts`, `PUT /carts/items/{id}`, `DELETE /carts/items/{id}` | Tambah, ubah jumlah, dan hapus item keranjang |
| **Cart** | `DELETE /carts/{userId}` | Kosongkan keranjang (`{ message, data: { deleted_items } }`) |
| **Review** | `GET /reviews/product/{productId}`, `GET /reviews/{id}` | Daftar ulasan + ringkasan rating & detail ulasan |
| **Review** | `POST /reviews`, `PUT /reviews/{id}`, `DELETE /reviews/{id}` | Buat (unik per `user_id` + `product_id`), ubah, dan hapus ulasan |
| **Order** | `GET /health` | Status Order Service |
| **Order** | `POST /orders` | Buat pesanan dari keranjang pengguna |
| **Order** | `GET /orders/{id}` | Detail pesanan beserta `items` |
| **Order** | `GET /orders/user/{userId}?status=PENDING\|PAID` | Daftar pesanan milik pengguna |
| **Order** | `PATCH /orders/{id}/pay` | Bayar pesanan dan kurangi stok produk secara atomik |

### 9.2 Detail Endpoint Order Service (`http://localhost:3003` atau `http://localhost:8080`)

#### `POST /orders` — Membuat Pesanan
Request body:
```json
{
  "user_id": 1
}
```

Respons `201 Created`:
```json
{
  "message": "Pesanan berhasil dibuat.",
  "data": {
    "id": 1,
    "user_id": "1",
    "total_amount": "4000000.00",
    "status": "PENDING",
    "items": [
      {
        "id": 1,
        "order_id": 1,
        "product_id": 3,
        "product_name": "Acer Aspire",
        "unit_price": "4000000.00",
        "quantity": 1,
        "subtotal": "4000000.00"
      }
    ]
  }
}
```

Status respons lain:
- `422 Unprocessable Content`: `{"message": "Data yang dikirim tidak valid", "errors": {"user_id": [...]}}`
- `409 Conflict`: keranjang kosong, item keranjang tidak valid, produk tidak ditemukan, atau stok tidak mencukupi.
- `503 Service Unavailable`: Cart Service atau Product Service tidak dapat dihubungi / bermasalah.
- `500 Internal Server Error`: kesalahan tak terduga.

#### `GET /orders/{id}` — Detail Pesanan
- `200 OK`: mengembalikan `{ "message": "Detail pesanan berhasil diambil.", "data": { ... } }`.
- `404 Not Found`: pesanan tidak ditemukan atau ID tidak valid.

#### `GET /orders/user/{userId}?status=` — Daftar Pesanan Pengguna
- `200 OK`: mengembalikan `{ "message": "Daftar pesanan berhasil diambil.", "data": [...] }`, diurutkan terbaru di atas.
- `422 Unprocessable Content`: `status` selain `PENDING` atau `PAID`.
- `404 Not Found`: `userId` bukan bilangan bulat positif.

#### `PATCH /orders/{id}/pay` — Membayar Pesanan
- `200 OK`: `{ "message": "Pembayaran pesanan berhasil.", "data": { ..., "status": "PAID" } }` (stok produk otomatis berkurang).
- `404 Not Found`: pesanan tidak ditemukan.
- `409 Conflict`: status pesanan bukan `PENDING` atau stok produk tidak mencukupi.
- `503 Service Unavailable`: Product Service tidak dapat dihubungi saat mengurangi stok.

---

## 10. Pengujian Otomatis & API

### 10.1 Pengujian Otomatis

```powershell
# API Gateway (3 test)
cd gateway
npm test

# Product Service (5 test)
cd ..\product-service
node --test

# Order Service PHPUnit (5 test, termasuk PayOrderTest.php via container)
docker run --rm sistementerprise-order-service sh -c "cp .env.example .env && composer install --no-interaction --prefer-dist --quiet && php artisan key:generate --quiet && php artisan test"
```

### 10.2 Skenario Pengujian API Order Service

| No | Skenario | Endpoint | Status yang Diharapkan |
|---|---|---|---|
| 1 | Memeriksa kondisi service | `GET /health` | `200 OK` |
| 2 | Membuat pesanan dengan data valid | `POST /orders` | `201 Created` |
| 3 | Membuat pesanan tanpa `user_id` | `POST /orders` | `422` |
| 4 | Checkout dengan keranjang kosong | `POST /orders` | `409 Conflict` |
| 5 | Checkout dengan stok tidak mencukupi | `POST /orders` | `409 Conflict` |
| 6 | Checkout dengan produk tidak ditemukan | `POST /orders` | `409 Conflict` |
| 7 | Product Service atau Cart Service mati | `POST /orders` | `503 Service Unavailable` |
| 8 | Mengambil detail pesanan | `GET /orders/{id}` | `200 OK` / `404 Not Found` |
| 9 | Mengambil daftar pesanan & filter `PENDING`/`PAID` | `GET /orders/user/{userId}?status=...` | `200 OK` |
| 10 | Mengirim filter status tidak valid | `GET /orders/user/{userId}?status=SHIPPED` | `422` |
| 11 | Membayar pesanan `PENDING` (stok cukup) | `PATCH /orders/{id}/pay` | `200 OK` (status `PAID`, stok berkurang) |
| 12 | Membayar pesanan saat stok kurang | `PATCH /orders/{id}/pay` | `409 Conflict` (status tetap `PENDING`) |
| 13 | Membayar ulang pesanan `PAID` | `PATCH /orders/{id}/pay` | `409 Conflict` |

---

## 11. Batasan Implementasi

- Belum menerapkan autentikasi/otorisasi pengguna pada service backend.
- Belum terintegrasi dengan payment gateway sungguhan (pembayaran disimulasikan melalui perubahan status `PENDING` → `PAID` dan pengurangan stok atomik).
- Belum mendukung pembatalan pesanan maupun message broker asinkron.
