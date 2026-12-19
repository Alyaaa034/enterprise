const cors = require('cors');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { createProxyMiddleware, fixRequestBody } = require('http-proxy-middleware');
const { createAccessLog } = require('./accesslog');
const { createAuth } = require('./auth');
const { loadConfig, serviceUrl } = require('./config');
const { requestContext } = require('./context');
const { CircuitOpenError, UpstreamError, sendFailure } = require('./failures');
const { log: defaultLog } = require('./logger');
const { createRegistry } = require('./metrics');
const { createAuthorize } = require('./policy');
const { createUpstream } = require('./upstream');

function forwardIdentity(proxyReq, req) {
    proxyReq.removeHeader('authorization');
    proxyReq.removeHeader('x-user-id');
    proxyReq.removeHeader('x-user-role');

    if (req.id) {
        proxyReq.setHeader('X-Request-Id', req.id);
    }
    if (req.user) {
        proxyReq.setHeader('X-User-Id', String(req.user.id));
        proxyReq.setHeader('X-User-Role', req.user.role);
    }

    fixRequestBody(proxyReq, req);
}

function proxyTo(target, pathFilter, upstream, proxyTimeoutMs, { metrics, log = defaultLog } = {}) {
    const { name, breaker } = upstream;

    function settle(request, outcome) {
        if (request.circuitSettled) return;
        request.circuitSettled = true;
        if (outcome === 'success') breaker.recordSuccess();
        else if (outcome === 'failure') breaker.recordFailure();
        else breaker.release();
    }

    function recordProxyMetrics(request, outcome) {
        if (!metrics) return;
        const durationSec = request.startedHr
            ? Number(process.hrtime.bigint() - request.startedHr) / 1e9
            : 0;
        metrics.upstreamRequests.inc({ service: name, outcome });
        metrics.upstreamDuration.observe({ service: name }, durationSec);
    }

    const proxy = createProxyMiddleware({
        pathFilter,
        target,
        changeOrigin: true,
        proxyTimeout: proxyTimeoutMs,
        on: {
            proxyReq: forwardIdentity,
            proxyRes(proxyRes, request) {
                if (proxyRes.statusCode >= 500) {
                    recordProxyMetrics(request, 'http_5xx');
                    settle(request, 'failure');
                } else if (proxyRes.statusCode >= 400) {
                    recordProxyMetrics(request, 'http_4xx');
                    settle(request, 'neutral');
                } else {
                    recordProxyMetrics(request, 'ok');
                    settle(request, 'success');
                }
            },
            error(error, request, response) {
                const waited = Date.now() - (request.startedAt ?? Date.now());
                const timeout = error.code === 'ECONNRESET' && waited >= proxyTimeoutMs - 50;
                log.error('proxy upstream error', {
                    service: name,
                    path: request.originalUrl,
                    timeout,
                    error,
                });
                recordProxyMetrics(request, timeout ? 'timeout' : 'network');
                const failure = new UpstreamError(`${name} ${error.code ?? error.message}`, {
                    service: name,
                    code: timeout ? 'TIMEOUT' : 'NETWORK',
                });
                settle(request, 'failure');
                sendFailure(response, failure);
            },
        },
    });

    const router = express.Router();
    router.use((request, response, next) => {
        if (!pathFilter(request.path)) {
            return next();
        }
        request.startedAt = Date.now();
        request.startedHr = process.hrtime.bigint();
        if (!breaker.tryAcquire()) {
            metrics?.upstreamRequests.inc({ service: name, outcome: 'circuit_open' });
            log.warn('proxy ditolak breaker open', { service: name, path: request.originalUrl });
            return sendFailure(response, new CircuitOpenError(name, breaker.snapshot().retryAfterMs));
        }
        response.on('close', () => {
            if (!request.circuitSettled) {
                breaker.release();
            }
        });
        return next();
    });
    router.use(proxy);
    return router;
}

function createApp(options = {}) {
    const app = express();
    const runtimeConfig = loadConfig();
    const productServiceUrl = serviceUrl(
        options.productServiceUrl || runtimeConfig.services.product.url,
        'http://product-service:3000',
    );
    const cartServiceUrl = serviceUrl(
        options.cartServiceUrl || runtimeConfig.services.cart.url,
        'http://cart-service:3001',
    );
    const reviewServiceUrl = serviceUrl(
        options.reviewServiceUrl || runtimeConfig.services.review.url,
        'http://review-service:3002',
    );
    const orderServiceUrl = serviceUrl(
        options.orderServiceUrl || runtimeConfig.services.order.url,
        'http://order-service:3003',
    );
    const fetchImpl = options.fetch || fetch;
    const now = options.now || Date.now;
    const appLog = options.log || defaultLog;
    const metrics = options.metrics || createRegistry({ now });
    app.locals.metrics = metrics;
    const proxyTimeoutMs = options.proxyTimeoutMs ?? runtimeConfig.proxyTimeoutMs;
    const upstreamTimeoutMs = options.upstreamTimeoutMs ?? options.timeoutMs ?? runtimeConfig.upstreamTimeoutMs;
    const staleMaxMs = options.staleMaxMs ?? runtimeConfig.staleMaxMs;
    const lastGood = { products: null, savedAt: 0 };
    const upstreamConfig = {
        upstreamTimeoutMs,
        retries: options.retries ?? runtimeConfig.retries,
        retryBaseMs: options.retryBaseMs ?? runtimeConfig.retryBaseMs,
        retryCapMs: options.retryCapMs ?? runtimeConfig.retryCapMs,
        budgetMs: options.budgetMs ?? runtimeConfig.budgetMs,
        breakerThreshold: options.breakerThreshold ?? runtimeConfig.breakerThreshold,
        breakerResetMs: options.breakerResetMs ?? runtimeConfig.breakerResetMs,
    };
    const upstreams = {
        product: createUpstream({
            name: runtimeConfig.services.product.name,
            url: productServiceUrl,
            config: upstreamConfig,
            fetchImpl,
            now,
            metrics,
            log: appLog,
        }),
        cart: createUpstream({
            name: runtimeConfig.services.cart.name,
            url: cartServiceUrl,
            config: upstreamConfig,
            fetchImpl,
            now,
            metrics,
            log: appLog,
        }),
        review: createUpstream({
            name: runtimeConfig.services.review.name,
            url: reviewServiceUrl,
            config: upstreamConfig,
            fetchImpl,
            now,
            metrics,
            log: appLog,
        }),
        order: createUpstream({
            name: runtimeConfig.services.order.name,
            url: orderServiceUrl,
            config: upstreamConfig,
            fetchImpl,
            now,
            metrics,
            log: appLog,
        }),
    };
    const allowedOrigins = (options.corsOrigins || process.env.CORS_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173')
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);

    const auth = createAuth({
        jwtSecret: options.jwtSecret ?? process.env.JWT_SECRET,
        expiresIn: options.jwtExpiresIn ?? process.env.JWT_EXPIRES_IN ?? '15m',
        issuer: options.jwtIssuer,
        log: appLog,
    });
    const authorize = createAuthorize(auth.rejectUnauthenticated);

    app.use(requestContext);
    app.use(cors({
        origin: allowedOrigins,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'Accept'],
        exposedHeaders: ['X-Request-Id'],
    }));
    app.use(createAccessLog({ log: appLog, metrics }));

    app.get('/health', (request, response) => {
        response.json({ status: 'ok', service: 'api-gateway' });
    });

    // Endpoint agregasi publik: katalog produk + ringkasan ulasan.
    app.get('/catalog', async (request, response) => {
        let products;
        let stale = false;
        try {
            const productPayload = await upstreams.product.get('/products');
            if (!Array.isArray(productPayload?.data)) {
                return response.status(502).json({
                    message: 'Format respons Product Service tidak valid',
                });
            }
            products = productPayload.data;
            lastGood.products = structuredClone(products);
            lastGood.savedAt = now();
        } catch (error) {
            const fresh = lastGood.products !== null && (now() - lastGood.savedAt) <= staleMaxMs;
            if (fresh) {
                appLog.warn('catalog pakai cache stale', { service: 'product-service', error });
                products = structuredClone(lastGood.products);
                stale = true;
            } else {
                appLog.error('catalog product gagal tanpa cache', { service: 'product-service', error });
                if (error instanceof CircuitOpenError) {
                    return sendFailure(response, error);
                }
                if (error instanceof UpstreamError) {
                    if (error.code === 'HTTP') {
                        return response.status(502).json({
                            message: 'Product Service gagal mengambil data produk',
                        });
                    }
                    return sendFailure(response, error);
                }
                return response.status(502).json({
                    message: 'Respons Product Service tidak valid',
                });
            }
        }

        const catalog = await Promise.all(products.map(async (product) => {
            try {
                const reviewPayload = await upstreams.review.get(`/reviews/product/${encodeURIComponent(product.id)}`);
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
                appLog.warn('catalog review tidak tersedia', {
                    service: 'review-service',
                    productId: product.id,
                    error,
                });
                return { ...product, rating: null, reviewCount: null };
            }
        }));

        const degraded = [];
        if (stale) {
            degraded.push(runtimeConfig.services.product.name);
        }
        if (catalog.some((product) => product.reviewCount === null)) {
            degraded.push(runtimeConfig.services.review.name);
        }
        if (degraded.length > 0) {
            appLog.warn('catalog terdegradasi', { stale, degraded });
        }
        if (stale) {
            response.set('X-Cache', 'stale');
        }

        return response.json({
            message: 'Berhasil mengambil katalog produk',
            data: catalog,
            meta: { stale, degraded },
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

    app.get('/health/circuits', (request, response) => {
        response.json({
            message: 'Berhasil',
            data: Object.values(upstreams).map((upstream) => upstream.breaker.snapshot()),
        });
    });

    app.get('/health/stats', (request, response) => {
        response.json({
            message: 'Berhasil',
            data: metrics.stats(),
        });
    });

    app.get('/metrics', (request, response) => {
        response.type('text/plain; version=0.0.4; charset=utf-8').send(metrics.render());
    });

    const matchesPrefix = (prefix) => (pathname) =>
        pathname === prefix || pathname.startsWith(`${prefix}/`);

    app.use(proxyTo(productServiceUrl, matchesPrefix('/products'), upstreams.product, proxyTimeoutMs, { metrics, log: appLog }));
    app.use(proxyTo(cartServiceUrl, matchesPrefix('/carts'), upstreams.cart, proxyTimeoutMs, { metrics, log: appLog }));
    app.use(proxyTo(orderServiceUrl, matchesPrefix('/orders'), upstreams.order, proxyTimeoutMs, { metrics, log: appLog }));
    app.use(proxyTo(reviewServiceUrl, matchesPrefix('/reviews'), upstreams.review, proxyTimeoutMs, { metrics, log: appLog }));

    app.use((error, request, response, next) => {
        if (response.headersSent) {
            return;
        }
        if (error.type === 'entity.parse.failed') {
            return response.status(400).json({ message: 'Body request harus berupa JSON yang valid' });
        }
        if (sendFailure(response, error)) {
            return;
        }
        appLog.error('gateway unhandled error', { error });
        return response.status(500).json({ message: 'Terjadi kesalahan di gateway' });
    });

    return app;
}

module.exports = { createApp };
