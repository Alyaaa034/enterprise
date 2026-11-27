const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { after, before, test } = require('node:test');
const { createApp } = require('../app');

let upstream;
let upstreamUrl;
let gateway;
let gatewayUrl;
let productStatus = 200;
const upstreamPaths = [];

before(async () => {
    upstream = http.createServer((request, response) => {
        upstreamPaths.push(request.url);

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
        response.end(JSON.stringify({ path: request.url }));
    });
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    upstreamUrl = `http://127.0.0.1:${upstream.address().port}`;

    gateway = createApp({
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

test('proxies products, carts, orders, and reviews without changing their paths', async () => {
    const preflightResponse = await fetch(`${gatewayUrl}/products`, {
        method: 'OPTIONS',
        headers: {
            Origin: 'http://localhost:5173',
            'Access-Control-Request-Method': 'GET',
        },
    });
    assert.equal(preflightResponse.status, 204);
    assert.equal(
        preflightResponse.headers.get('access-control-allow-origin'),
        'http://localhost:5173',
    );

    const productResponse = await fetch(`${gatewayUrl}/products?sort=name`);
    assert.equal(productResponse.status, 200);
    assert.equal(upstreamPaths.at(-1), '/products?sort=name');

    const cartResponse = await fetch(`${gatewayUrl}/carts/12`);
    assert.equal(cartResponse.status, 200);
    assert.deepEqual(await cartResponse.json(), { path: '/carts/12' });

    const orderResponse = await fetch(`${gatewayUrl}/orders/user/12?status=PAID`);
    assert.equal(orderResponse.status, 200);
    assert.deepEqual(await orderResponse.json(), {
        path: '/orders/user/12?status=PAID',
    });

    const reviewResponse = await fetch(`${gatewayUrl}/reviews/product/1`);
    assert.equal(reviewResponse.status, 200);
    assert.equal(upstreamPaths.at(-1), '/reviews/product/1');
});

test('returns catalog data and leaves a product available if its reviews fail', async () => {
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
