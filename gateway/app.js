const cors = require('cors');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { createProxyMiddleware, fixRequestBody } = require('http-proxy-middleware');
const { createAuth } = require('./auth');
const { createAuthorize } = require('./policy');

const DEFAULT_TIMEOUT_MS = 5000;

function serviceUrl(value, fallback) {
    return (value || fallback).replace(/\/+$/, '');
}

function forwardIdentity(proxyReq, req) {
    proxyReq.removeHeader('authorization');
    proxyReq.removeHeader('x-user-id');
    proxyReq.removeHeader('x-user-role');

    if (req.user) {
        proxyReq.setHeader('X-User-Id', String(req.user.id));
        proxyReq.setHeader('X-User-Role', req.user.role);
    }

    fixRequestBody(proxyReq, req);
}

function proxyTo(target, pathFilter) {
    return createProxyMiddleware({
        pathFilter,
        target,
        changeOrigin: true,
        on: {
            proxyReq: forwardIdentity,
            error(error, request, response) {
                console.error(`Gateway upstream error for ${request.originalUrl}:`, error.message);

                if (!response.headersSent) {
                    response.writeHead(502, { 'Content-Type': 'application/json' });
                }

                response.end(JSON.stringify({
                    message: 'Service tujuan tidak dapat dihubungi',
                }));
            },
        },
    });
}

function createApp(options = {}) {
    const app = express();
    const productServiceUrl = serviceUrl(
        options.productServiceUrl || process.env.PRODUCT_SERVICE_URL || process.env.PRODUCT_URL,
        'http://product-service:3000',
    );
    const cartServiceUrl = serviceUrl(
        options.cartServiceUrl || process.env.CART_SERVICE_URL || process.env.CART_URL,
        'http://cart-service:3001',
    );
    const reviewServiceUrl = serviceUrl(
        options.reviewServiceUrl || process.env.REVIEW_SERVICE_URL || process.env.REVIEW_URL,
        'http://review-service:3002',
    );
    const orderServiceUrl = serviceUrl(
        options.orderServiceUrl || process.env.ORDER_SERVICE_URL || process.env.ORDER_URL,
        'http://order-service:3003',
    );
    const fetchImpl = options.fetch || fetch;
    const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
    const allowedOrigins = (options.corsOrigins || process.env.CORS_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173')
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);

    const auth = createAuth({
        jwtSecret: options.jwtSecret ?? process.env.JWT_SECRET,
        expiresIn: options.jwtExpiresIn ?? process.env.JWT_EXPIRES_IN ?? '15m',
        issuer: options.jwtIssuer,
    });
    const authorize = createAuthorize(auth.rejectUnauthenticated);

    app.use(cors({
        origin: allowedOrigins,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'Accept'],
    }));

    app.get('/health', (request, response) => {
        response.json({ status: 'ok', service: 'api-gateway' });
    });

    // Endpoint agregasi publik: katalog produk + ringkasan ulasan.
    app.get('/catalog', async (request, response) => {
        let productsResponse;
        try {
            productsResponse = await fetchImpl(`${productServiceUrl}/products`, {
                signal: AbortSignal.timeout(timeoutMs),
            });
        } catch (error) {
            console.error('Catalog product request failed:', error.message);
            return response.status(502).json({
                message: 'Product Service tidak dapat dihubungi',
            });
        }

        if (!productsResponse.ok) {
            console.error(`Catalog product request returned ${productsResponse.status}`);
            return response.status(502).json({
                message: 'Product Service gagal mengambil data produk',
            });
        }

        let productPayload;
        try {
            productPayload = await productsResponse.json();
        } catch (error) {
            console.error('Catalog product response was not valid JSON:', error.message);
            return response.status(502).json({
                message: 'Respons Product Service tidak valid',
            });
        }

        if (!Array.isArray(productPayload.data)) {
            return response.status(502).json({
                message: 'Format respons Product Service tidak valid',
            });
        }

        const catalog = await Promise.all(productPayload.data.map(async (product) => {
            try {
                const reviewsResponse = await fetchImpl(
                    `${reviewServiceUrl}/reviews/product/${encodeURIComponent(product.id)}`,
                    { signal: AbortSignal.timeout(timeoutMs) },
                );

                if (!reviewsResponse.ok) {
                    throw new Error(`Review Service returned ${reviewsResponse.status}`);
                }

                const reviewPayload = await reviewsResponse.json();
                const summary = reviewPayload.data && reviewPayload.data.summary;
                if (!summary || typeof summary.average_rating !== 'number'
                    || typeof summary.total_reviews !== 'number') {
                    throw new Error('Review Service returned an invalid summary');
                }

                return {
                    ...product,
                    rating: summary.total_reviews > 0 ? summary.average_rating : null,
                    reviewCount: summary.total_reviews,
                };
            } catch (error) {
                console.warn(`Catalog review unavailable for product ${product.id}:`, error.message);
                return { ...product, rating: null, reviewCount: null };
            }
        }));

        return response.json({
            message: 'Berhasil mengambil katalog produk',
            data: catalog,
        });
    });

    const loginLimiter = rateLimit({
        windowMs: options.loginWindowMs ?? 60 * 1000,
        limit: options.loginLimit ?? Number(process.env.LOGIN_LIMIT ?? 10),
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: { message: 'Terlalu banyak percobaan login, coba lagi sebentar lagi' },
    });

    app.post('/auth/login', loginLimiter, express.json(), auth.login);
    app.get('/auth/me', auth.authenticate, (request, response) => {
        if (!request.user) {
            return auth.rejectUnauthenticated(request, response);
        }
        return response.json({ message: 'Berhasil mengambil profil', data: request.user });
    });

    app.use(auth.authenticate);
    app.use(authorize);

    const matchesPrefix = (prefix) => (pathname) =>
        pathname === prefix || pathname.startsWith(`${prefix}/`);

    app.use(proxyTo(productServiceUrl, matchesPrefix('/products')));
    app.use(proxyTo(cartServiceUrl, matchesPrefix('/carts')));
    app.use(proxyTo(orderServiceUrl, matchesPrefix('/orders')));
    app.use(proxyTo(reviewServiceUrl, matchesPrefix('/reviews')));

    app.use((error, request, response, next) => {
        if (error.type === 'entity.parse.failed') {
            return response.status(400).json({ message: 'Body request harus berupa JSON yang valid' });
        }
        console.error(error);
        return response.status(500).json({ message: 'Terjadi kesalahan di gateway' });
    });

    return app;
}

module.exports = { createApp };
