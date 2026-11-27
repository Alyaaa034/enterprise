const cors = require('cors');
const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');

const DEFAULT_TIMEOUT_MS = 5000;

function serviceUrl(value, fallback) {
    return (value || fallback).replace(/\/+$/, '');
}

function proxyTo(target, pathFilter, rewritePath = (path) => path) {
    return createProxyMiddleware({
        pathFilter,
        target,
        changeOrigin: true,
        pathRewrite: rewritePath,
        on: {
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
        options.productServiceUrl || process.env.PRODUCT_SERVICE_URL,
        'http://product-service:3000',
    );
    const cartServiceUrl = serviceUrl(
        options.cartServiceUrl || process.env.CART_SERVICE_URL,
        'http://cart-service:3001',
    );
    const reviewServiceUrl = serviceUrl(
        options.reviewServiceUrl || process.env.REVIEW_SERVICE_URL,
        'http://review-service:3002',
    );
    const orderServiceUrl = serviceUrl(
        options.orderServiceUrl || process.env.ORDER_SERVICE_URL,
        'http://order-service:3003',
    );
    const fetchImpl = options.fetch || fetch;
    const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
    const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173')
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);

    app.use(cors({
        origin: allowedOrigins,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'Accept'],
    }));

    app.get('/health', (request, response) => {
        response.json({ status: 'ok', service: 'api-gateway' });
    });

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

    const matchesPrefix = (prefix) => (pathname) =>
        pathname === prefix || pathname.startsWith(`${prefix}/`);

    app.use(proxyTo(productServiceUrl, matchesPrefix('/products')));
    app.use(proxyTo(cartServiceUrl, matchesPrefix('/carts')));
    app.use(proxyTo(orderServiceUrl, matchesPrefix('/orders')));
    app.use(proxyTo(reviewServiceUrl, matchesPrefix('/reviews')));

    app.use((request, response) => {
        response.status(404).json({ message: 'Endpoint tidak dikenal' });
    });

    return app;
}

module.exports = { createApp };
