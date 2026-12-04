const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { after, before, test } = require('node:test');
const jwt = require('jsonwebtoken');
const { createApp } = require('../app');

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
    });
});

test('returns an explicit gateway error when Product Service fails', async () => {
    productStatus = 503;
    const response = await fetch(`${gatewayUrl}/catalog`);
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), {
        message: 'Product Service gagal mengambil data produk',
    });
    productStatus = 200;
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
