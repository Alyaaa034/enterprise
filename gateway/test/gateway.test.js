const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { after, before, test } = require('node:test');
const jwt = require('jsonwebtoken');
const { createApp } = require('../app');
const { loadConfig } = require('../config');
const { CircuitOpenError, sendFailure, UpstreamError } = require('../failures');
const { backoffDelay, createBreaker, retry } = require('../resilience');
const { isRetryable, isServiceFailure } = require('../upstream');

const TEST_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

let upstream;
let upstreamUrl;
let gateway;
let gatewayUrl;
let productStatus = 200;
const upstreamCalls = [];

async function loginAs(username, password = 'rahasia123') {
    const res = await fetch(`${gatewayUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
    });
    const body = await res.json();
    return { status: res.status, body, token: body?.data?.token };
}

before(async () => {
    upstream = http.createServer((request, response) => {
        let rawBody = '';
        request.on('data', (chunk) => {
            rawBody += chunk;
        });
        request.on('end', () => {
            upstreamCalls.push({
                method: request.method,
                url: request.url,
                headers: request.headers,
                body: rawBody,
            });

            if (request.url === '/products') {
                response.writeHead(productStatus, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({
                    data: [
                        { id: 1, name: 'Produk satu' },
                        { id: 2, name: 'Produk dua' },
                    ],
                }));
                return;
            }

            if (request.url === '/reviews/product/1') {
                response.writeHead(200, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({
                    data: { summary: { average_rating: 4.5, total_reviews: 2 } },
                }));
                return;
            }

            if (request.url === '/reviews/product/2') {
                response.writeHead(503, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({ message: 'sementara tidak tersedia' }));
                return;
            }

            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ path: request.url, body: rawBody ? JSON.parse(rawBody) : null }));
        });
    });
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    upstreamUrl = `http://127.0.0.1:${upstream.address().port}`;

    gateway = createApp({
        jwtSecret: TEST_SECRET,
        loginLimit: 5,
        productServiceUrl: upstreamUrl,
        cartServiceUrl: upstreamUrl,
        reviewServiceUrl: upstreamUrl,
        orderServiceUrl: upstreamUrl,
    }).listen(0, '127.0.0.1');
    await once(gateway, 'listening');
    gatewayUrl = `http://127.0.0.1:${gateway.address().port}`;
});

after(async () => {
    gateway.close();
    upstream.close();
    await Promise.all([once(gateway, 'close'), once(upstream, 'close')]);
});

test('proxies public and authenticated routes without changing paths', async () => {
    const preflightResponse = await fetch(`${gatewayUrl}/products`, {
        method: 'OPTIONS',
        headers: {
            Origin: 'http://localhost:5173',
            'Access-Control-Request-Method': 'GET',
            'Access-Control-Request-Headers': 'Authorization, Content-Type',
        },
    });
    assert.equal(preflightResponse.status, 204);
    assert.equal(
        preflightResponse.headers.get('access-control-allow-origin'),
        'http://localhost:5173',
    );

    const productResponse = await fetch(`${gatewayUrl}/products?sort=name`);
    assert.equal(productResponse.status, 200);
    assert.equal(upstreamCalls.at(-1).url, '/products?sort=name');

    const reviewResponse = await fetch(`${gatewayUrl}/reviews/product/1`);
    assert.equal(reviewResponse.status, 200);
    assert.equal(upstreamCalls.at(-1).url, '/reviews/product/1');

    const { token } = await loginAs('budi');

    const cartResponse = await fetch(`${gatewayUrl}/carts/1`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(cartResponse.status, 200);
    assert.equal((await cartResponse.json()).path, '/carts/1');

    const orderResponse = await fetch(`${gatewayUrl}/orders/user/1?status=PAID`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(orderResponse.status, 200);
    assert.equal((await orderResponse.json()).path, '/orders/user/1?status=PAID');
});

test('returns catalog data publicly and leaves a product available if its reviews fail', async () => {
    const response = await fetch(`${gatewayUrl}/catalog`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
        message: 'Berhasil mengambil katalog produk',
        data: [
            { id: 1, name: 'Produk satu', rating: 4.5, reviewCount: 2 },
            { id: 2, name: 'Produk dua', rating: null, reviewCount: null },
        ],
        meta: { stale: false, degraded: ['review-service'] },
    });
});

test('returns an explicit gateway error when Product Service fails and no cache exists', async () => {
    const errApp = createApp({
        jwtSecret: TEST_SECRET,
        productServiceUrl: upstreamUrl,
        cartServiceUrl: upstreamUrl,
        reviewServiceUrl: upstreamUrl,
        orderServiceUrl: upstreamUrl,
    }).listen(0, '127.0.0.1');
    await once(errApp, 'listening');
    const errUrl = `http://127.0.0.1:${errApp.address().port}`;

    productStatus = 503;
    try {
        const response = await fetch(`${errUrl}/catalog`);
        assert.equal(response.status, 502);
        assert.deepEqual(await response.json(), {
            message: 'Product Service gagal mengambil data produk',
        });
    } finally {
        productStatus = 200;
        errApp.close();
        await once(errApp, 'close');
    }
});

test('rejects unauthenticated, expired, tampered, wrong-secret, and HS512 tokens with 401', async () => {
    const noToken = await fetch(`${gatewayUrl}/carts/1`);
    assert.equal(noToken.status, 401);
    assert.equal(noToken.headers.get('www-authenticate'), 'Bearer');
    assert.equal((await noToken.json()).message, 'Silakan login terlebih dahulu');

    const badToken = await fetch(`${gatewayUrl}/auth/me`, {
        headers: { Authorization: 'Bearer sampah' },
    });
    assert.equal(badToken.status, 401);
    assert.equal((await badToken.json()).message, 'Token tidak valid');

    const expiredToken = jwt.sign(
        { role: 'customer', name: 'Budi' },
        TEST_SECRET,
        { algorithm: 'HS256', subject: '1', issuer: 'toko-gateway', expiresIn: -10 },
    );
    const expRes = await fetch(`${gatewayUrl}/auth/me`, {
        headers: { Authorization: `Bearer ${expiredToken}` },
    });
    assert.equal(expRes.status, 401);
    assert.equal((await expRes.json()).message, 'Sesi sudah berakhir, silakan login lagi');

    // Public route still works even with expired token
    const publicWithExpired = await fetch(`${gatewayUrl}/products`, {
        headers: { Authorization: `Bearer ${expiredToken}` },
    });
    assert.equal(publicWithExpired.status, 200);

    const { token } = await loginAs('budi');
    const [h, p, s] = token.split('.');
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString());
    payload.role = 'admin';
    const tampered = [h, Buffer.from(JSON.stringify(payload)).toString('base64url'), s].join('.');
    const tamperedRes = await fetch(`${gatewayUrl}/products/1`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tampered}` },
    });
    assert.equal(tamperedRes.status, 401);

    const wrongSecret = jwt.sign(
        { role: 'admin', name: 'Palsu' },
        'another-secret-that-is-definitely-wrong-123456',
        { algorithm: 'HS256', subject: '3', issuer: 'toko-gateway', expiresIn: '5m' },
    );
    const wrongRes = await fetch(`${gatewayUrl}/products/1`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${wrongSecret}` },
    });
    assert.equal(wrongRes.status, 401);

    const hs512Token = jwt.sign(
        { role: 'admin', name: 'Admin Palsu' },
        TEST_SECRET,
        { algorithm: 'HS512', subject: '3', issuer: 'toko-gateway', expiresIn: '5m' },
    );
    const hs512Res = await fetch(`${gatewayUrl}/products/1`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${hs512Token}` },
    });
    assert.equal(hs512Res.status, 401);
});

test('enforces role and ownership policies and forwards verified identity headers', async () => {
    const budi = await loginAs('budi');
    const admin = await loginAs('admin');

    // Customer cannot read/write another user's cart or orders
    const otherCart = await fetch(`${gatewayUrl}/carts/2`, {
        headers: { Authorization: `Bearer ${budi.token}` },
    });
    assert.equal(otherCart.status, 403);

    const otherCartPost = await fetch(`${gatewayUrl}/carts`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${budi.token}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ user_id: 2, product_id: 1, quantity: 1 }),
    });
    assert.equal(otherCartPost.status, 403);

    const otherOrderPost = await fetch(`${gatewayUrl}/orders`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${budi.token}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ user_id: 2 }),
    });
    assert.equal(otherOrderPost.status, 403);

    // Own POST /carts forwards body and verified X-User-Id / X-User-Role (and strips Authorization)
    const ownCartPost = await fetch(`${gatewayUrl}/carts`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${budi.token}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ user_id: 1, product_id: 1, quantity: 2 }),
    });
    assert.equal(ownCartPost.status, 201 - 1); // mock upstream returns 200
    const lastCall = upstreamCalls.at(-1);
    assert.equal(lastCall.headers['x-user-id'], '1');
    assert.equal(lastCall.headers['x-user-role'], 'customer');
    assert.equal(lastCall.headers.authorization, undefined);
    assert.deepEqual(JSON.parse(lastCall.body), { user_id: 1, product_id: 1, quantity: 2 });

    // Spoofed identity headers without token are stripped before reaching public upstream
    await fetch(`${gatewayUrl}/products`, {
        headers: { 'X-User-Id': '99', 'X-User-Role': 'admin' },
    });
    const spoofCall = upstreamCalls.at(-1);
    assert.equal(spoofCall.headers['x-user-id'], undefined);
    assert.equal(spoofCall.headers['x-user-role'], undefined);

    // Customer cannot delete product; admin can
    const customerDel = await fetch(`${gatewayUrl}/products/1`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${budi.token}` },
    });
    assert.equal(customerDel.status, 403);

    const adminDel = await fetch(`${gatewayUrl}/products/1`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${admin.token}` },
    });
    assert.equal(adminDel.status, 200);
});

test('enforces default deny (404) and rate limits repeated failed logins (429)', async () => {
    const { token } = await loginAs('budi');

    const unknownRoute = await fetch(`${gatewayUrl}/admin`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(unknownRoute.status, 404);

    // Internal stock decrement route must not be exposed through gateway
    const internalRoute = await fetch(`${gatewayUrl}/products/stock/decrement`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ items: [{ product_id: 1, quantity: 1 }] }),
    });
    assert.equal(internalRoute.status, 404);

    // Path traversal trick blocked by regex rule (send raw unnormalized path)
    const { port } = gateway.address();
    const traversal = await new Promise((resolve, reject) => {
        const req = http.request({
            host: '127.0.0.1',
            port,
            path: '/carts/1/../2',
            headers: { Authorization: `Bearer ${token}` },
        }, (res) => {
            res.resume();
            resolve(res.statusCode);
        });
        req.on('error', reject);
        req.end();
    });
    assert.equal(traversal, 404);

    // Rate limit test (loginLimit=5; 2 logins already used above? Use fresh app instance with limit=3)
    const rateApp = createApp({
        jwtSecret: TEST_SECRET,
        loginLimit: 3,
        productServiceUrl: upstreamUrl,
        cartServiceUrl: upstreamUrl,
        reviewServiceUrl: upstreamUrl,
        orderServiceUrl: upstreamUrl,
    }).listen(0, '127.0.0.1');
    await once(rateApp, 'listening');
    const rateUrl = `http://127.0.0.1:${rateApp.address().port}`;

    try {
        for (let i = 0; i < 3; i += 1) {
            const res = await fetch(`${rateUrl}/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username: 'budi', password: 'salah' }),
            });
            assert.equal(res.status, 401);
        }
        const blocked = await fetch(`${rateUrl}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'budi', password: 'salah' }),
        });
        assert.equal(blocked.status, 429);
    } finally {
        rateApp.close();
        await once(rateApp, 'close');
    }
});

test('loads timeout config defaults and ignores invalid env numbers', () => {
    const prevProxy = process.env.PROXY_TIMEOUT_MS;
    const prevUpstream = process.env.UPSTREAM_TIMEOUT_MS;
    const prevBudget = process.env.REQUEST_BUDGET_MS;

    try {
        delete process.env.PROXY_TIMEOUT_MS;
        delete process.env.UPSTREAM_TIMEOUT_MS;
        delete process.env.REQUEST_BUDGET_MS;
        const defaults = loadConfig();
        assert.equal(defaults.proxyTimeoutMs, 3000);
        assert.equal(defaults.upstreamTimeoutMs, 800);
        assert.equal(defaults.retries, 2);
        assert.equal(defaults.retryBaseMs, 100);
        assert.equal(defaults.retryCapMs, 1000);
        assert.equal(defaults.budgetMs, 2500);
        assert.equal(defaults.breakerThreshold, 5);
        assert.equal(defaults.breakerResetMs, 10000);
        assert.equal(defaults.staleMaxMs, 600000);

        process.env.PROXY_TIMEOUT_MS = 'abc';
        process.env.UPSTREAM_TIMEOUT_MS = '950';
        const custom = loadConfig();
        assert.equal(custom.proxyTimeoutMs, 3000);
        assert.equal(custom.upstreamTimeoutMs, 950);
    } finally {
        if (prevProxy === undefined) delete process.env.PROXY_TIMEOUT_MS;
        else process.env.PROXY_TIMEOUT_MS = prevProxy;
        if (prevUpstream === undefined) delete process.env.UPSTREAM_TIMEOUT_MS;
        else process.env.UPSTREAM_TIMEOUT_MS = prevUpstream;
        if (prevBudget === undefined) delete process.env.REQUEST_BUDGET_MS;
        else process.env.REQUEST_BUDGET_MS = prevBudget;
    }
});

test('enforces 800ms upstream timeout on /catalog and 3000ms proxy timeout, distinct from 502 network failure', async () => {
    let productDelayMs = 0;
    let reviewDelayMs = 0;
    let dropConnection = false;
    const activeTimers = new Set();

    const slowServer = http.createServer((request, response) => {
        if (dropConnection) {
            request.socket.destroy();
            return;
        }

        if (request.url === '/products' || request.url === '/products/1') {
            const timer = setTimeout(() => {
                activeTimers.delete(timer);
                if (!response.writableEnded) {
                    response.writeHead(200, { 'Content-Type': 'application/json' });
                    response.end(JSON.stringify({
                        data: request.url === '/products'
                            ? [{ id: 1, name: 'Produk Uji' }]
                            : { id: 1, name: 'Produk Uji' },
                    }));
                }
            }, productDelayMs);
            activeTimers.add(timer);
            response.on('close', () => {
                clearTimeout(timer);
                activeTimers.delete(timer);
            });
            return;
        }

        if (request.url.startsWith('/reviews/product/')) {
            const timer = setTimeout(() => {
                activeTimers.delete(timer);
                if (!response.writableEnded) {
                    response.writeHead(200, { 'Content-Type': 'application/json' });
                    response.end(JSON.stringify({
                        data: { summary: { average_rating: 4.8, total_reviews: 3 } },
                    }));
                }
            }, reviewDelayMs);
            activeTimers.add(timer);
            response.on('close', () => {
                clearTimeout(timer);
                activeTimers.delete(timer);
            });
            return;
        }

        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ ok: true }));
    });

    slowServer.listen(0, '127.0.0.1');
    await once(slowServer, 'listening');
    const slowUrl = `http://127.0.0.1:${slowServer.address().port}`;

    // Port without listener for immediate connection refused (502)
    const deadServer = http.createServer();
    deadServer.listen(0, '127.0.0.1');
    await once(deadServer, 'listening');
    const deadUrl = `http://127.0.0.1:${deadServer.address().port}`;
    deadServer.close();
    await once(deadServer, 'close');

    const timeoutGateway = createApp({
        jwtSecret: TEST_SECRET,
        retries: 0,
        productServiceUrl: slowUrl,
        reviewServiceUrl: slowUrl,
        cartServiceUrl: deadUrl,
        orderServiceUrl: slowUrl,
    }).listen(0, '127.0.0.1');
    await once(timeoutGateway, 'listening');
    const gwUrl = `http://127.0.0.1:${timeoutGateway.address().port}`;

    try {
        // 1. Product service slower than 800ms (with empty cache) -> /catalog returns 504
        reviewDelayMs = 0;
        productDelayMs = 1500;
        const t2 = Date.now();
        const catalogTimeout = await fetch(`${gwUrl}/catalog`);
        const d2 = Date.now() - t2;
        assert.equal(catalogTimeout.status, 504);
        assert.deepEqual(await catalogTimeout.json(), {
            message: 'product-service terlalu lama menjawab',
        });
        assert.ok(d2 >= 750 && d2 < 1400, `Expected ~800ms catalog product timeout, got ${d2}ms`);

        // 2. Review service slower than 800ms -> /catalog still returns 200 with null rating
        productDelayMs = 0;
        reviewDelayMs = 1200;
        const t1 = Date.now();
        const catalogSlowReview = await fetch(`${gwUrl}/catalog`);
        const d1 = Date.now() - t1;
        assert.equal(catalogSlowReview.status, 200);
        assert.deepEqual(await catalogSlowReview.json(), {
            message: 'Berhasil mengambil katalog produk',
            data: [{ id: 1, name: 'Produk Uji', rating: null, reviewCount: null }],
            meta: { stale: false, degraded: ['review-service'] },
        });
        assert.ok(d1 >= 750 && d1 < 1500, `Expected ~800ms catalog review timeout, got ${d1}ms`);

        // 3. Proxy route slower than 3000ms -> returns 504
        productDelayMs = 4500;
        const t3 = Date.now();
        const proxyTimeout = await fetch(`${gwUrl}/products/1`);
        const d3 = Date.now() - t3;
        assert.equal(proxyTimeout.status, 504);
        assert.deepEqual(await proxyTimeout.json(), {
            message: 'product-service terlalu lama menjawab',
        });
        assert.ok(d3 >= 2900 && d3 < 4000, `Expected ~3000ms proxy timeout, got ${d3}ms`);

        // 4. Connection dropped abruptly -> 502 (not 504)
        productDelayMs = 0;
        dropConnection = true;
        const t4 = Date.now();
        const droppedRes = await fetch(`${gwUrl}/products/1`);
        const d4 = Date.now() - t4;
        assert.equal(droppedRes.status, 502);
        assert.deepEqual(await droppedRes.json(), {
            message: 'product-service sedang bermasalah',
        });
        assert.ok(d4 < 500, `Expected fast 502 on dropped connection, got ${d4}ms`);

        // 5. Unreachable service (cart-service) with valid token -> 502
        dropConnection = false;
        const loginRes = await fetch(`${gwUrl}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'budi', password: 'rahasia123' }),
        });
        const { data: { token } } = await loginRes.json();
        const deadRes = await fetch(`${gwUrl}/carts/1`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        assert.equal(deadRes.status, 502);
        assert.deepEqual(await deadRes.json(), {
            message: 'cart-service sedang bermasalah',
        });

        // 6. sendFailure does not send double response when headers already sent
        let ended = false;
        let statusCalled = false;
        const handled = sendFailure(
            {
                headersSent: true,
                end() { ended = true; },
                set() { return this; },
                status() { statusCalled = true; return this; },
            },
            new UpstreamError('timeout', { service: 'product-service', code: 'TIMEOUT' }),
        );
        assert.equal(handled, true);
        assert.equal(ended, true);
        assert.equal(statusCalled, false);
    } finally {
        for (const timer of activeTimers) clearTimeout(timer);
        timeoutGateway.close();
        slowServer.close();
        await Promise.all([once(timeoutGateway, 'close'), once(slowServer, 'close')]);
    }
});

test('implements exponential backoff with full jitter, request budget, Retry-After, and safe retry rules', async () => {
    // 1. Full jitter bounds: min(1000, 100 * 2^attempt)
    assert.equal(backoffDelay(0, { baseMs: 100, capMs: 1000 }, () => 0.5), 50);
    assert.equal(backoffDelay(2, { baseMs: 100, capMs: 1000 }, () => 0.99), 396);
    assert.equal(backoffDelay(5, { baseMs: 100, capMs: 1000 }, () => 0.99), 990);

    // 2. Stops early when remaining budget cannot cover wait delay
    let clock = 0;
    const waits = [];
    let calls = 0;
    await assert.rejects(
        retry(
            async () => {
                calls += 1;
                throw new UpstreamError('gagal', { service: 'product-service', status: 503, code: 'HTTP' });
            },
            {
                retries: 2,
                baseMs: 100,
                capMs: 1000,
                budgetMs: 40,
                shouldRetry: isRetryable,
                random: () => 0.5, // delay = 50ms > 40ms budget
                now: () => clock,
                wait: async (ms) => {
                    waits.push(ms);
                    clock += ms;
                },
            },
        ),
    );
    assert.equal(calls, 1);
    assert.deepEqual(waits, []);

    // 3. isRetryable matrix: retries transient errors, never retries 4xx (except 408/429) or 500
    for (const status of [408, 429, 502, 503, 504]) {
        assert.equal(isRetryable(new UpstreamError('err', { service: 's', status, code: 'HTTP' })), true);
    }
    assert.equal(isRetryable(new UpstreamError('timeout', { service: 's', status: 0, code: 'TIMEOUT' })), true);
    for (const status of [400, 401, 403, 404, 422, 500]) {
        assert.equal(isRetryable(new UpstreamError('err', { service: 's', status, code: 'HTTP' })), false);
    }
});

test('retries transient GET failures on /catalog, respects Retry-After, and never retries 500/404 or POST', async () => {
    let productMode = 'ok';
    let productHits = 0;
    let reviewHits = 0;
    let postHits = 0;
    let reviewMode = 'ok';

    const chaosUpstream = http.createServer((request, response) => {
        if (request.method === 'POST' && request.url === '/carts') {
            postHits += 1;
            response.writeHead(503, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ message: 'cart error' }));
            return;
        }

        if (request.url === '/products') {
            productHits += 1;
            if (productMode === 'failFirst2' && productHits <= 2) {
                response.writeHead(503, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({ message: 'sibuk' }));
                return;
            }
            if (productMode === 'always503') {
                response.writeHead(503, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({ message: 'sibuk terus' }));
                return;
            }
            if (productMode === 'always500') {
                response.writeHead(500, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({ message: 'bug internal' }));
                return;
            }
            if (productMode === 'retryAfter1') {
                if (productHits === 1) {
                    response.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '1' });
                    response.end(JSON.stringify({ message: 'terlalu cepat' }));
                    return;
                }
            }
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ data: [{ id: 1, name: 'Produk Uji' }] }));
            return;
        }

        if (request.url === '/reviews/product/1') {
            reviewHits += 1;
            if (reviewMode === 'failFirst2' && reviewHits <= 2) {
                response.writeHead(503, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({ message: 'review sibuk' }));
                return;
            }
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ data: { summary: { average_rating: 4.5, total_reviews: 2 } } }));
            return;
        }

        response.writeHead(404, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ message: 'not found' }));
    });

    chaosUpstream.listen(0, '127.0.0.1');
    await once(chaosUpstream, 'listening');
    const chaosUrl = `http://127.0.0.1:${chaosUpstream.address().port}`;

    const retryGw = createApp({
        jwtSecret: TEST_SECRET,
        staleMaxMs: -1,
        productServiceUrl: chaosUrl,
        reviewServiceUrl: chaosUrl,
        cartServiceUrl: chaosUrl,
        orderServiceUrl: chaosUrl,
    }).listen(0, '127.0.0.1');
    await once(retryGw, 'listening');
    const gwUrl = `http://127.0.0.1:${retryGw.address().port}`;

    try {
        // 1. Transient 503 on first 2 attempts recovers on 3rd attempt (both product & review)
        productMode = 'failFirst2';
        reviewMode = 'failFirst2';
        productHits = 0;
        reviewHits = 0;
        const recovered = await fetch(`${gwUrl}/catalog`);
        assert.equal(recovered.status, 200);
        const recBody = await recovered.json();
        assert.equal(recBody.data[0].rating, 4.5);
        assert.equal(productHits, 3);
        assert.equal(reviewHits, 3);

        // 2. Persistent 503 stops after max 3 attempts (1 + 2 retries)
        productMode = 'always503';
        reviewMode = 'ok';
        productHits = 0;
        const failedAll = await fetch(`${gwUrl}/catalog`);
        assert.equal(failedAll.status, 502);
        assert.equal(productHits, 3);

        // 3. 500 Internal Server Error is NOT retried
        productMode = 'always500';
        productHits = 0;
        const noRetry500 = await fetch(`${gwUrl}/catalog`);
        assert.equal(noRetry500.status, 502);
        assert.equal(productHits, 1);

        // 4. 429 with Retry-After: 1 waits >= 1000ms and succeeds on retry
        productMode = 'retryAfter1';
        productHits = 0;
        const tStart = Date.now();
        const retryAfterRes = await fetch(`${gwUrl}/catalog`);
        const elapsed = Date.now() - tStart;
        assert.equal(retryAfterRes.status, 200);
        assert.equal(productHits, 2);
        assert.ok(elapsed >= 950, `Expected Retry-After wait >= 950ms, got ${elapsed}ms`);

        // 5. POST /carts through proxy is NEVER retried even on 503
        const loginRes = await fetch(`${gwUrl}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'budi', password: 'rahasia123' }),
        });
        const { data: { token } } = await loginRes.json();
        postHits = 0;
        const postRes = await fetch(`${gwUrl}/carts`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ user_id: 1, product_id: 1, quantity: 1 }),
        });
        assert.equal(postRes.status, 503);
        assert.equal(postHits, 1);
    } finally {
        retryGw.close();
        chaosUpstream.close();
        await Promise.all([once(retryGw, 'close'), once(chaosUpstream, 'close')]);
    }
});

test('createBreaker transitions closed -> open -> half-open -> closed with single probe concurrency guard', async () => {
    let clock = 1000;
    const breaker = createBreaker({
        name: 'product-service',
        failureThreshold: 5,
        resetMs: 10000,
        isFailure: isServiceFailure,
        now: () => clock,
    });

    // 4 failures then 1 success resets consecutive count
    for (let i = 0; i < 4; i += 1) {
        await assert.rejects(
            breaker.execute(async () => {
                throw new UpstreamError('down', { service: 'product-service', status: 503, code: 'HTTP' });
            }),
            UpstreamError,
        );
    }
    assert.equal(breaker.snapshot().state, 'closed');
    assert.equal(breaker.snapshot().failures, 4);

    await breaker.execute(async () => 'ok');
    assert.equal(breaker.snapshot().failures, 0);

    // 4xx (e.g. 404) is not a service failure AND must not reset consecutive failures
    for (let i = 0; i < 4; i += 1) {
        await assert.rejects(
            breaker.execute(async () => {
                throw new UpstreamError('down', { service: 'product-service', status: 503, code: 'HTTP' });
            }),
            UpstreamError,
        );
    }
    assert.equal(breaker.snapshot().failures, 4);
    await assert.rejects(
        breaker.execute(async () => {
            throw new UpstreamError('not found', { service: 'product-service', status: 404, code: 'HTTP' });
        }),
        UpstreamError,
    );
    assert.equal(breaker.snapshot().state, 'closed');
    assert.equal(breaker.snapshot().failures, 4);

    // 5th service failure opens breaker (proving 404 did not reset the count)
    await assert.rejects(
        breaker.execute(async () => {
            throw new UpstreamError('down', { service: 'product-service', status: 502, code: 'HTTP' });
        }),
        UpstreamError,
    );
    assert.equal(breaker.snapshot().state, 'open');

    // Reset breaker for remaining tests
    clock += 10000;
    await breaker.execute(async () => 'ok');
    assert.equal(breaker.snapshot().state, 'closed');
    assert.equal(breaker.snapshot().failures, 0);

    // 5 consecutive service failures -> open
    for (let i = 0; i < 5; i += 1) {
        await assert.rejects(
            breaker.execute(async () => {
                throw new UpstreamError('down', { service: 'product-service', status: 502, code: 'HTTP' });
            }),
            UpstreamError,
        );
    }
    assert.equal(breaker.snapshot().state, 'open');

    // Late recordSuccess while open must be ignored
    breaker.recordSuccess();
    assert.equal(breaker.snapshot().state, 'open');

    // Immediate call rejected with CircuitOpenError without running task
    let taskRan = false;
    await assert.rejects(
        breaker.execute(async () => {
            taskRan = true;
        }),
        CircuitOpenError,
    );
    assert.equal(taskRan, false);

    // Advance past resetMs -> half-open allows only 1 concurrent probe
    clock += 10000;
    let releaseProbe;
    const firstProbe = breaker.execute(
        () => new Promise((resolve) => {
            releaseProbe = () => resolve('recovered');
        }),
    );
    await assert.rejects(breaker.execute(async () => 'second'), CircuitOpenError);
    releaseProbe();
    assert.equal(await firstProbe, 'recovered');
    assert.equal(breaker.snapshot().state, 'closed');
    assert.equal(breaker.snapshot().failures, 0);

    // Failed half-open probe returns to open and resets timer
    for (let i = 0; i < 5; i += 1) breaker.recordFailure();
    assert.equal(breaker.snapshot().state, 'open');
    clock += 10000;
    await assert.rejects(
        breaker.execute(async () => {
            throw new UpstreamError('still down', { service: 'product-service', status: 503, code: 'HTTP' });
        }),
        UpstreamError,
    );
    assert.equal(breaker.snapshot().state, 'open');
    assert.equal(breaker.snapshot().retryAfterMs, 10000);
});

test('enforces per-service circuit breakers, per-attempt retry counting, 404 immunity, /health/circuits RBAC, and recovery', async () => {
    let productMode = 'ok';
    let productHits = 0;
    let cartHits = 0;

    const svcServer = http.createServer((request, response) => {
        if (request.url.startsWith('/products')) {
            productHits += 1;
            if (productMode === 'failOnceThenOk' && productHits === 1) {
                response.writeHead(503, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({ message: 'temporary fail' }));
                return;
            }
            if (productMode === 'fail503' || productMode === 'failOnceThenOk') {
                if (productMode === 'fail503') {
                    response.writeHead(503, { 'Content-Type': 'application/json' });
                    response.end(JSON.stringify({ message: 'product down' }));
                    return;
                }
            }
            if (productMode === 'notFound') {
                response.writeHead(404, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({ message: 'missing' }));
                return;
            }
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ data: [{ id: 1, name: 'Produk Uji' }] }));
            return;
        }

        if (request.url.startsWith('/reviews/product/')) {
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ data: { summary: { average_rating: 5, total_reviews: 1 } } }));
            return;
        }

        if (request.url.startsWith('/carts')) {
            cartHits += 1;
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ items: [] }));
            return;
        }

        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ ok: true }));
    });

    svcServer.listen(0, '127.0.0.1');
    await once(svcServer, 'listening');
    const svcUrl = `http://127.0.0.1:${svcServer.address().port}`;

    const cbGw = createApp({
        jwtSecret: TEST_SECRET,
        retryBaseMs: 5,
        retryCapMs: 10,
        breakerThreshold: 5,
        breakerResetMs: 250,
        productServiceUrl: svcUrl,
        reviewServiceUrl: svcUrl,
        cartServiceUrl: svcUrl,
        orderServiceUrl: svcUrl,
    }).listen(0, '127.0.0.1');
    await once(cbGw, 'listening');
    const gwUrl = `http://127.0.0.1:${cbGw.address().port}`;

    try {
        const budiRes = await fetch(`${gwUrl}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'budi', password: 'rahasia123' }),
        });
        const budiToken = (await budiRes.json()).data.token;

        const adminRes = await fetch(`${gwUrl}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'admin', password: 'rahasia123' }),
        });
        const adminToken = (await adminRes.json()).data.token;

        // 1. /health/circuits requires admin (401 unauthenticated, 403 customer)
        assert.equal((await fetch(`${gwUrl}/health/circuits`)).status, 401);
        assert.equal(
            (await fetch(`${gwUrl}/health/circuits`, { headers: { Authorization: `Bearer ${budiToken}` } })).status,
            403,
        );

        // 2. 8 consecutive 404 responses do NOT open product-service breaker
        productMode = 'notFound';
        for (let i = 0; i < 8; i += 1) {
            assert.equal((await fetch(`${gwUrl}/products/999`)).status, 404);
        }

        // 3. 1 GET /catalog with 3 failed retry attempts counts as 3 breaker failures (PDF order: Retry -> Breaker)
        productMode = 'fail503';
        productHits = 0;
        assert.equal((await fetch(`${gwUrl}/catalog`)).status, 502);
        assert.equal(productHits, 3);
        const afterOneCatalog = await (await fetch(`${gwUrl}/health/circuits`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        })).json();
        const prodAfter1 = afterOneCatalog.data.find((s) => s.name === 'product-service');
        assert.equal(prodAfter1.state, 'closed');
        assert.equal(prodAfter1.failures, 3);

        // 4. +1 proxy failure = 4 -> 404 must NOT reset count -> 5th failure during /catalog opens breaker and stops retry immediately
        assert.equal((await fetch(`${gwUrl}/products/1`)).status, 503); // 4th failure
        productMode = 'notFound';
        assert.equal((await fetch(`${gwUrl}/products/999`)).status, 404);
        const before5th = await (await fetch(`${gwUrl}/health/circuits`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        })).json();
        assert.equal(before5th.data.find((s) => s.name === 'product-service').failures, 4);

        productMode = 'fail503';
        productHits = 0;
        assert.equal((await fetch(`${gwUrl}/catalog`)).status, 503);
        assert.equal(productHits, 1); // 5th failure opens breaker; remaining 2 retries stop immediately via CircuitOpenError
        const hitsAtOpen = productHits;

        // 5. While OPEN, requests to /products/1 and /catalog fail fast (503 + Retry-After) without hitting upstream
        const openProxy = await fetch(`${gwUrl}/products/1`);
        assert.equal(openProxy.status, 503);
        assert.ok(Number(openProxy.headers.get('retry-after')) >= 1);
        const openCatalog = await fetch(`${gwUrl}/catalog`);
        assert.equal(openCatalog.status, 503);
        assert.equal(productHits, hitsAtOpen);

        // Cart service still works normally (isolated per service)
        const cartRes = await fetch(`${gwUrl}/carts/1`, {
            headers: { Authorization: `Bearer ${budiToken}` },
        });
        assert.equal(cartRes.status, 200);
        assert.equal(cartHits, 1);

        const circuits = await (await fetch(`${gwUrl}/health/circuits`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        })).json();
        assert.equal(circuits.data.find((s) => s.name === 'product-service').state, 'open');
        assert.equal(circuits.data.find((s) => s.name === 'cart-service').state, 'closed');

        // 6. Wait resetMs (250ms) -> failed half-open probe on /catalog sends ONLY 1 upstream call (no retry after re-open)
        await new Promise((resolve) => setTimeout(resolve, 280));
        productHits = 0;
        assert.equal((await fetch(`${gwUrl}/catalog`)).status, 503);
        assert.equal(productHits, 1);

        // 7. Wait resetMs (250ms) and recover service -> half-open probe succeeds and closes breaker
        productMode = 'ok';
        await new Promise((resolve) => setTimeout(resolve, 280));
        assert.equal((await fetch(`${gwUrl}/products/1`)).status, 200);
        const recoveredCircuits = await (await fetch(`${gwUrl}/health/circuits`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        })).json();
        const prodRecovered = recoveredCircuits.data.find((s) => s.name === 'product-service');
        assert.equal(prodRecovered.state, 'closed');
        assert.equal(prodRecovered.failures, 0);

        // 8. Recovery via retry on subsequent GET /catalog resets failure counter to 0
        productMode = 'fail503';
        assert.equal((await fetch(`${gwUrl}/products/1`)).status, 503);
        assert.equal((await fetch(`${gwUrl}/products/1`)).status, 503);
        productMode = 'failOnceThenOk';
        productHits = 0;
        assert.equal((await fetch(`${gwUrl}/catalog`)).status, 200);
        assert.equal(productHits, 2);
        const afterRetryRecovery = await (await fetch(`${gwUrl}/health/circuits`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        })).json();
        assert.equal(afterRetryRecovery.data.find((s) => s.name === 'product-service').failures, 0);
    } finally {
        cbGw.close();
        svcServer.close();
        await Promise.all([once(cbGw, 'close'), once(svcServer, 'close')]);
    }
});

test('implements Last Known Good Cache fallback for products, graceful degradation for reviews, and never falls back mutations', async () => {
    let clock = 1_000_000;
    let productMode = 'ok';
    let productVersion = 1;
    let productHits = 0;
    let reviewMode = 'ok';
    let reviewHits = 0;
    let orderDown = false;
    let cartDown = false;
    const activeTimers = new Set();

    const upstreamSvc = http.createServer((request, response) => {
        if (request.url === '/products') {
            productHits += 1;
            if (productMode === 'fail503') {
                response.writeHead(503, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({ message: 'product down' }));
                return;
            }
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({
                data: [{ id: 1, name: `Produk v${productVersion}`, price: 10000 * productVersion }],
            }));
            return;
        }

        if (request.url === '/products/1' && ['PATCH', 'DELETE'].includes(request.method)) {
            response.writeHead(503, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ message: 'product write error' }));
            return;
        }

        if (request.url.startsWith('/reviews/product/')) {
            reviewHits += 1;
            if (reviewMode === 'fail503') {
                response.writeHead(503, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({ message: 'review down' }));
                return;
            }
            if (reviewMode === 'slow') {
                const timer = setTimeout(() => {
                    activeTimers.delete(timer);
                    if (!response.writableEnded) {
                        response.writeHead(200, { 'Content-Type': 'application/json' });
                        response.end(JSON.stringify({ data: { summary: { average_rating: 4.5, total_reviews: 2 } } }));
                    }
                }, 400);
                activeTimers.add(timer);
                response.on('close', () => {
                    clearTimeout(timer);
                    activeTimers.delete(timer);
                });
                return;
            }
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ data: { summary: { average_rating: 4.5, total_reviews: 2 } } }));
            return;
        }

        if (request.url.startsWith('/carts')) {
            if (cartDown) {
                response.writeHead(503, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({ message: 'cart error' }));
                return;
            }
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ ok: true }));
            return;
        }

        if (request.url.startsWith('/orders')) {
            if (orderDown) {
                response.writeHead(503, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({ message: 'order error' }));
                return;
            }
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ ok: true }));
            return;
        }

        response.writeHead(404, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ message: 'not found' }));
    });

    upstreamSvc.listen(0, '127.0.0.1');
    await once(upstreamSvc, 'listening');
    const svcUrl = `http://127.0.0.1:${upstreamSvc.address().port}`;

    const fbGw = createApp({
        jwtSecret: TEST_SECRET,
        now: () => clock,
        upstreamTimeoutMs: 120,
        retries: 2,
        retryBaseMs: 5,
        retryCapMs: 10,
        budgetMs: 600,
        breakerThreshold: 3,
        breakerResetMs: 5000,
        staleMaxMs: 600000,
        productServiceUrl: svcUrl,
        reviewServiceUrl: svcUrl,
        cartServiceUrl: svcUrl,
        orderServiceUrl: svcUrl,
    }).listen(0, '127.0.0.1');
    await once(fbGw, 'listening');
    const gwUrl = `http://127.0.0.1:${fbGw.address().port}`;

    try {
        // A. Product fails BEFORE any cache exists -> 502 (no stale data), 3 retry attempts open breaker (threshold=3)
        productMode = 'fail503';
        assert.equal((await fetch(`${gwUrl}/catalog`)).status, 502);
        assert.equal(productHits, 3);

        // B. Wait resetMs (5000ms), then normal product & review -> 200, half-open probe closes breaker and populates cache
        clock += 5000;
        productMode = 'ok';
        productHits = 0;
        const normalRes = await fetch(`${gwUrl}/catalog`);
        assert.equal(normalRes.status, 200);
        assert.equal(normalRes.headers.get('x-cache'), null);
        assert.deepEqual(await normalRes.json(), {
            message: 'Berhasil mengambil katalog produk',
            data: [{ id: 1, name: 'Produk v1', price: 10000, rating: 4.5, reviewCount: 2 }],
            meta: { stale: false, degraded: [] },
        });

        // C. Product fails while cache < 10 min -> 200 with X-Cache: stale & meta.stale: true
        // Retry runs 3 attempts before falling back, opening breaker on 3rd attempt (breakerThreshold=3)
        productMode = 'fail503';
        clock += 5 * 60 * 1000; // 5 minutes later (< 600000ms)
        productHits = 0;
        const staleRes = await fetch(`${gwUrl}/catalog`);
        assert.equal(staleRes.status, 200);
        assert.equal(staleRes.headers.get('x-cache'), 'stale');
        assert.deepEqual(await staleRes.json(), {
            message: 'Berhasil mengambil katalog produk',
            data: [{ id: 1, name: 'Produk v1', price: 10000, rating: 4.5, reviewCount: 2 }],
            meta: { stale: true, degraded: ['product-service'] },
        });
        assert.equal(productHits, 3);

        // D. Product Circuit Breaker is now OPEN -> fallback still works WITHOUT calling upstream
        const hitsBeforeOpen = productHits;
        const openStaleRes = await fetch(`${gwUrl}/catalog`);
        assert.equal(openStaleRes.status, 200);
        assert.equal(openStaleRes.headers.get('x-cache'), 'stale');
        assert.equal(productHits, hitsBeforeOpen);

        // E. Cache expires (> 600000ms) -> cache NOT served, returns 503 (breaker open)
        clock += 6 * 60 * 1000; // total 11 minutes > 600000ms (and > 5000ms resetMs, so let's test expired while closed too)
        productMode = 'ok';
        productVersion = 2;
        // Half-open probe succeeds and updates cache to v2
        const recoveredProd = await fetch(`${gwUrl}/catalog`);
        assert.equal(recoveredProd.status, 200);
        assert.equal(recoveredProd.headers.get('x-cache'), null);
        assert.equal((await recoveredProd.json()).data[0].name, 'Produk v2');

        // Advance > 600000ms then fail product -> expired cache must NOT be served
        clock += 600001;
        productMode = 'fail503';
        const expiredRes = await fetch(`${gwUrl}/catalog`);
        assert.equal(expiredRes.status, 502);

        // F. Review Service fallback: fail 503, timeout, breaker OPEN, and recovery
        productMode = 'ok';
        clock += 6000; // past breakerResetMs so product breaker recovers
        assert.equal((await fetch(`${gwUrl}/catalog`)).status, 200);

        // Review timeout -> 3 retry attempts open review breaker (threshold=3), product still 200 with rating: null
        reviewMode = 'slow';
        const revTimeoutRes = await fetch(`${gwUrl}/catalog`);
        assert.equal(revTimeoutRes.status, 200);
        assert.deepEqual(await revTimeoutRes.json(), {
            message: 'Berhasil mengambil katalog produk',
            data: [{ id: 1, name: 'Produk v2', price: 20000, rating: null, reviewCount: null }],
            meta: { stale: false, degraded: ['review-service'] },
        });
        const revHitsAtOpen = reviewHits;

        // Review breaker OPEN -> /catalog still 200 without calling review-service
        const revOpenRes = await fetch(`${gwUrl}/catalog`);
        assert.equal(revOpenRes.status, 200);
        assert.equal(reviewHits, revHitsAtOpen);
        assert.deepEqual((await revOpenRes.json()).meta, { stale: false, degraded: ['review-service'] });

        // Review recovers after resetMs -> ratings return
        reviewMode = 'ok';
        clock += 5000;
        const revRecoveredRes = await fetch(`${gwUrl}/catalog`);
        assert.equal(revRecoveredRes.status, 200);
        assert.deepEqual(await revRecoveredRes.json(), {
            message: 'Berhasil mengambil katalog produk',
            data: [{ id: 1, name: 'Produk v2', price: 20000, rating: 4.5, reviewCount: 2 }],
            meta: { stale: false, degraded: [] },
        });

        // G. Mutations, checkout, and payment NEVER use fallback cache
        const budiToken = (await (await fetch(`${gwUrl}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'budi', password: 'rahasia123' }),
        })).json()).data.token;
        const adminToken = (await (await fetch(`${gwUrl}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'admin', password: 'rahasia123' }),
        })).json()).data.token;

        cartDown = true;
        orderDown = true;
        assert.equal((await fetch(`${gwUrl}/carts`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${budiToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ user_id: 1, product_id: 1, quantity: 1 }),
        })).status, 503);
        assert.equal((await fetch(`${gwUrl}/carts/items/1`, {
            method: 'PUT',
            headers: { Authorization: `Bearer ${budiToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ quantity: 2 }),
        })).status, 503);
        assert.equal((await fetch(`${gwUrl}/products/1`, {
            method: 'PATCH',
            headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ price: 5000 }),
        })).status, 503);
        assert.equal((await fetch(`${gwUrl}/products/1`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${adminToken}` },
        })).status, 503);
        assert.equal((await fetch(`${gwUrl}/orders`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${budiToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ user_id: 1 }),
        })).status, 503);
        assert.equal((await fetch(`${gwUrl}/orders/1/pay`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${budiToken}` },
        })).status, 503);
    } finally {
        for (const timer of activeTimers) clearTimeout(timer);
        fbGw.close();
        upstreamSvc.close();
        await Promise.all([once(fbGw, 'close'), once(upstreamSvc, 'close')]);
    }
});

test('covers fallback edge cases: exact 600000ms boundary, dual failure, zero reviews, and isolated createApp caches', async () => {
    let clock = 5_000_000;
    let productDown = false;
    let reviewMode = 'normal'; // 'normal' | 'zero' | 'down'
    let productHits = 0;

    const edgeSvc = http.createServer((request, response) => {
        if (request.url === '/products') {
            productHits += 1;
            if (productDown) {
                response.writeHead(503, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({ message: 'product down' }));
                return;
            }
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({
                data: [{ id: 1, name: 'Produk Nested', tags: ['elektronik'], detail: { brand: 'XYZ' } }],
            }));
            return;
        }

        if (request.url.startsWith('/reviews/product/')) {
            if (reviewMode === 'down') {
                response.writeHead(503, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({ message: 'review down' }));
                return;
            }
            const summary = reviewMode === 'zero'
                ? { average_rating: 0, total_reviews: 0 }
                : { average_rating: 4.5, total_reviews: 2 };
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ data: { summary } }));
            return;
        }

        response.writeHead(404, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ message: 'not found' }));
    });

    edgeSvc.listen(0, '127.0.0.1');
    await once(edgeSvc, 'listening');
    const svcUrl = `http://127.0.0.1:${edgeSvc.address().port}`;

    const gw1 = createApp({
        jwtSecret: TEST_SECRET,
        now: () => clock,
        retries: 0,
        breakerThreshold: 5,
        staleMaxMs: 600000,
        productServiceUrl: svcUrl,
        reviewServiceUrl: svcUrl,
        cartServiceUrl: svcUrl,
        orderServiceUrl: svcUrl,
    }).listen(0, '127.0.0.1');
    const gw2 = createApp({
        jwtSecret: TEST_SECRET,
        now: () => clock,
        retries: 0,
        breakerThreshold: 5,
        staleMaxMs: 600000,
        productServiceUrl: svcUrl,
        reviewServiceUrl: svcUrl,
        cartServiceUrl: svcUrl,
        orderServiceUrl: svcUrl,
    }).listen(0, '127.0.0.1');
    await Promise.all([once(gw1, 'listening'), once(gw2, 'listening')]);
    const gw1Url = `http://127.0.0.1:${gw1.address().port}`;
    const gw2Url = `http://127.0.0.1:${gw2.address().port}`;

    try {
        // 1. Product with 0 reviews (reviewMode='zero') must NOT mark review-service as degraded
        reviewMode = 'zero';
        const zeroRes = await fetch(`${gw1Url}/catalog`);
        assert.equal(zeroRes.status, 200);
        assert.equal(zeroRes.headers.get('x-cache'), null);
        assert.deepEqual(await zeroRes.json(), {
            message: 'Berhasil mengambil katalog produk',
            data: [{
                id: 1,
                name: 'Produk Nested',
                tags: ['elektronik'],
                detail: { brand: 'XYZ' },
                rating: null,
                reviewCount: 0,
            }],
            meta: { stale: false, degraded: [] },
        });

        // 2. Exact 600000ms boundary: cache is still valid (inclusive <= 600000ms)
        clock += 600000;
        productDown = true;
        reviewMode = 'normal';
        const exactBoundaryRes = await fetch(`${gw1Url}/catalog`);
        assert.equal(exactBoundaryRes.status, 200);
        assert.equal(exactBoundaryRes.headers.get('x-cache'), 'stale');
        const exactBody = await exactBoundaryRes.json();
        assert.deepEqual(exactBody.meta, { stale: true, degraded: ['product-service'] });
        assert.equal(exactBody.data[0].rating, 4.5);

        // 3. Dual failure (product & review both down while cache <= 600000ms)
        reviewMode = 'down';
        const dualFailRes = await fetch(`${gw1Url}/catalog`);
        assert.equal(dualFailRes.status, 200);
        assert.equal(dualFailRes.headers.get('x-cache'), 'stale');
        const dualBody = await dualFailRes.json();
        assert.deepEqual(dualBody.meta, { stale: true, degraded: ['product-service', 'review-service'] });
        assert.equal(dualBody.data[0].rating, null);
        assert.equal(dualBody.data[0].reviewCount, null);

        // 4. Cache isolation across createApp() instances: gw2 has NO cache, so it must fail with 502
        const gw2Res = await fetch(`${gw2Url}/catalog`);
        assert.equal(gw2Res.status, 502);
        assert.equal(gw2Res.headers.get('x-cache'), null);
        assert.ok(productHits >= 3);
    } finally {
        gw1.close();
        gw2.close();
        edgeSvc.close();
        await Promise.all([once(gw1, 'close'), once(gw2, 'close'), once(edgeSvc, 'close')]);
    }
});
