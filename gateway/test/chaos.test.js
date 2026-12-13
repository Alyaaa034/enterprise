const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { createApp } = require('../app');
const { createChaos } = require('../tools/chaos');
const { startStubs, defaultProducts } = require('../tools/stubs');

const TEST_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

async function setupChaosEnv(overrides = {}) {
    const stubs = await startStubs();
    const productChaos = createChaos({ target: `http://127.0.0.1:${stubs.ports.product}` });
    const reviewChaos = createChaos({ target: `http://127.0.0.1:${stubs.ports.review}` });
    const cartChaos = createChaos({ target: `http://127.0.0.1:${stubs.ports.cart}` });
    const orderChaos = createChaos({ target: `http://127.0.0.1:${stubs.ports.order}` });

    const [pInfo, rInfo, cInfo, oInfo] = await Promise.all([
        productChaos.start(),
        reviewChaos.start(),
        cartChaos.start(),
        orderChaos.start(),
    ]);

    const gateway = createApp({
        jwtSecret: TEST_SECRET,
        proxyTimeoutMs: 450,
        upstreamTimeoutMs: 120,
        retries: 2,
        retryBaseMs: 5,
        retryCapMs: 10,
        budgetMs: 400,
        breakerThreshold: 5,
        breakerResetMs: 250,
        staleMaxMs: 600000,
        ...overrides,
        productServiceUrl: `http://127.0.0.1:${pInfo.port}`,
        reviewServiceUrl: `http://127.0.0.1:${rInfo.port}`,
        cartServiceUrl: `http://127.0.0.1:${cInfo.port}`,
        orderServiceUrl: `http://127.0.0.1:${oInfo.port}`,
    }).listen(0, '127.0.0.1');
    await once(gateway, 'listening');
    const gwUrl = `http://127.0.0.1:${gateway.address().port}`;

    async function login(username) {
        const res = await fetch(`${gwUrl}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password: 'rahasia123' }),
        });
        return (await res.json()).data.token;
    }

    async function teardown() {
        gateway.close();
        await Promise.all([
            once(gateway, 'close'),
            productChaos.stop(),
            reviewChaos.stop(),
            cartChaos.stop(),
            orderChaos.stop(),
            stubs.stop(),
        ]);
    }

    return {
        gwUrl,
        stubs,
        productChaos,
        reviewChaos,
        cartChaos,
        orderChaos,
        login,
        teardown,
    };
}

test('Chaos Scenario 1 & 3: Product Service down (drop) and slow response with timeout, retry, and stale fallback', async () => {
    const env = await setupChaosEnv();
    try {
        // 3a. Empty cache + slow (>120ms) -> 504 timeout within budgetMs (400ms), 3 retry attempts
        env.productChaos.set({ mode: 'slow', delayMs: 300 });
        const tSlow = Date.now();
        const emptySlow = await fetch(`${env.gwUrl}/catalog`);
        const dSlow = Date.now() - tSlow;
        assert.equal(emptySlow.status, 504);
        assert.ok(dSlow >= 110 && dSlow < 600, `Expected bounded timeout/budget, got ${dSlow}ms`);
        assert.equal(env.productChaos.hits(), 3);

        // Reset breaker failure counter via /products/1 without populating /catalog cache
        env.productChaos.set({ mode: 'ok' });
        assert.equal((await fetch(`${env.gwUrl}/products/1`)).status, 200);

        // 1a. Empty cache + drop -> 502 with retry (3 hits), gateway stays alive
        env.productChaos.set({ mode: 'drop' });
        const emptyDrop = await fetch(`${env.gwUrl}/catalog`);
        assert.equal(emptyDrop.status, 502);
        assert.equal(env.productChaos.hits(), 3);

        // Populate cache via normal request (also resets failure counter)
        env.productChaos.set({ mode: 'ok' });
        const okRes = await fetch(`${env.gwUrl}/catalog`);
        assert.equal(okRes.status, 200);
        assert.equal(okRes.headers.get('x-cache'), null);

        // 1b. Valid cache + drop -> 200 stale cache + X-Cache: stale + degraded: ['product-service']
        env.productChaos.set({ mode: 'drop' });
        const staleDrop = await fetch(`${env.gwUrl}/catalog`);
        assert.equal(staleDrop.status, 200);
        assert.equal(staleDrop.headers.get('x-cache'), 'stale');
        const dropBody = await staleDrop.json();
        assert.deepEqual(dropBody.meta, { stale: true, degraded: ['product-service'] });
        assert.equal(dropBody.data.length, 3);
        assert.equal(env.productChaos.hits(), 3);

        // 3b. Valid cache + slow -> 200 stale cache within budget
        env.productChaos.set({ mode: 'slow', delayMs: 300 });
        const staleSlow = await fetch(`${env.gwUrl}/catalog`);
        assert.equal(staleSlow.status, 200);
        assert.equal(staleSlow.headers.get('x-cache'), 'stale');
        assert.deepEqual((await staleSlow.json()).meta, { stale: true, degraded: ['product-service'] });
    } finally {
        await env.teardown();
    }
});

test('Chaos Scenario 2 & 4: Review Service down (drop) and slow response degrade gracefully without breaking catalog', async () => {
    const env = await setupChaosEnv();
    try {
        // 2. Review Service drop -> catalog still 200, rating: null, reviewCount: null, degraded: ['review-service']
        env.reviewChaos.set({ mode: 'drop' });
        const revDrop = await fetch(`${env.gwUrl}/catalog`);
        assert.equal(revDrop.status, 200);
        const dropBody = await revDrop.json();
        assert.deepEqual(dropBody.meta, { stale: false, degraded: ['review-service'] });
        for (const item of dropBody.data) {
            assert.equal(item.rating, null);
            assert.equal(item.reviewCount, null);
        }

        // Product Service stays unaffected
        assert.equal((await fetch(`${env.gwUrl}/products/1`)).status, 200);

        // 4. Review Service slow -> catalog still 200 within budgetMs
        env.reviewChaos.set({ mode: 'slow', delayMs: 300 });
        const tStart = Date.now();
        const revSlow = await fetch(`${env.gwUrl}/catalog`);
        const elapsed = Date.now() - tStart;
        assert.equal(revSlow.status, 200);
        assert.deepEqual((await revSlow.json()).meta, { stale: false, degraded: ['review-service'] });
        assert.ok(elapsed < 1000, `Catalog hung too long on slow review: ${elapsed}ms`);
    } finally {
        await env.teardown();
    }
});

test('Chaos Scenario 5, 6, & 7: Circuit breaker OPEN/HALF-OPEN single probe, recovery, cache refresh, and isolation', async () => {
    let clock = 10_000;
    const env = await setupChaosEnv({
        now: () => clock,
        breakerThreshold: 5,
        breakerResetMs: 5000,
    });

    try {
        const adminToken = await env.login('admin');
        const budiToken = await env.login('budi');

        // Seed initial cache
        assert.equal((await fetch(`${env.gwUrl}/catalog`)).status, 200);

        // 5a. 5 consecutive failures open product-service breaker
        env.productChaos.set({ mode: 'drop' });
        for (let i = 0; i < 5; i += 1) {
            assert.equal((await fetch(`${env.gwUrl}/products/1`)).status, 502);
        }
        const hitsAtOpen = env.productChaos.hits();
        assert.equal(hitsAtOpen, 5);

        // 5b. While OPEN, proxy returns 503 + Retry-After WITHOUT hitting upstream
        const openRes = await fetch(`${env.gwUrl}/products/1`);
        assert.equal(openRes.status, 503);
        assert.ok(Number(openRes.headers.get('retry-after')) >= 1);
        assert.equal(env.productChaos.hits(), hitsAtOpen);

        // 7. Isolation: review, cart, and order routes keep working while product-service is OPEN
        assert.equal((await fetch(`${env.gwUrl}/reviews/product/1`)).status, 200);
        assert.equal(
            (await fetch(`${env.gwUrl}/carts/1`, { headers: { Authorization: `Bearer ${budiToken}` } })).status,
            200,
        );
        assert.equal(
            (await fetch(`${env.gwUrl}/orders/user/1`, { headers: { Authorization: `Bearer ${budiToken}` } })).status,
            200,
        );

        // 5c. Advance clock >= resetMs -> HALF-OPEN allows ONLY 1 concurrent probe; failed probe re-opens & resets timer
        clock += 5000;
        env.productChaos.set({ mode: 'slow', delayMs: 120 }); // slow enough to overlap concurrent request, < proxyTimeout 450ms
        // Wait: make sure productChaos drops after slow or fails 503 on probe
        env.productChaos.set({ mode: 'fail', status: 503 });
        // To test concurrency overlap, use slow 150ms + stub? Or test via slow=120ms then fail:
        // First test failed probe re-opens breaker and resets timer:
        assert.equal((await fetch(`${env.gwUrl}/products/1`)).status, 503);
        const circuitsAfterProbeFail = await (await fetch(`${env.gwUrl}/health/circuits`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        })).json();
        const prodState = circuitsAfterProbeFail.data.find((s) => s.name === 'product-service');
        assert.equal(prodState.state, 'open');
        assert.equal(prodState.retryAfterMs, 5000);

        // Before another 5000ms passes, still OPEN
        clock += 2000;
        assert.equal((await fetch(`${env.gwUrl}/products/1`)).status, 503);

        // 5d & 6. Recover service, advance remaining resetMs, verify HALF-OPEN concurrent guard + recovery + cache refresh
        clock += 3000;
        env.productChaos.set({ mode: 'slow', delayMs: 80 }); // succeeds after 80ms, allowing concurrent probe test
        env.stubs.setProducts([
            ...defaultProducts,
            { id: 4, name: 'Matcha Bubuk 100g', description: 'Matcha premium', price: '55000.00', stock: 10 },
        ]);

        const [probe1, probe2] = await Promise.all([
            fetch(`${env.gwUrl}/products/1`),
            fetch(`${env.gwUrl}/products/1`),
        ]);
        const statuses = [probe1.status, probe2.status].sort();
        assert.deepEqual(statuses, [200, 503]);

        // 6. After recovery, /catalog returns fresh data (4 products), no X-Cache: stale, degraded: []
        env.productChaos.set({ mode: 'ok' });
        const recoveredCatalog = await fetch(`${env.gwUrl}/catalog`);
        assert.equal(recoveredCatalog.status, 200);
        assert.equal(recoveredCatalog.headers.get('x-cache'), null);
        const recBody = await recoveredCatalog.json();
        assert.deepEqual(recBody.meta, { stale: false, degraded: [] });
        assert.equal(recBody.data.length, 4);
        assert.equal(recBody.data[0].rating, 4.5);
    } finally {
        await env.teardown();
    }
});

test('Chaos Scenario 8: Security (JWT/RBAC) and no fallback/retry on mutations, checkout, and payment', async () => {
    const env = await setupChaosEnv();
    try {
        const budiToken = await env.login('budi');

        // Security checks remain intact under chaos
        assert.equal((await fetch(`${env.gwUrl}/orders/1/pay`, { method: 'POST' })).status, 401);
        assert.equal(
            (await fetch(`${env.gwUrl}/health/circuits`, { headers: { Authorization: `Bearer ${budiToken}` } })).status,
            403,
        );
        assert.equal(
            (await fetch(`${env.gwUrl}/unknown-route`, { headers: { Authorization: `Bearer ${budiToken}` } })).status,
            404,
        );

        // Order/payment failure must NOT fall back and must NOT retry mutations
        env.orderChaos.set({ mode: 'fail', status: 503 });
        const createOrderRes = await fetch(`${env.gwUrl}/orders`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${budiToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ user_id: 1 }),
        });
        assert.equal(createOrderRes.status, 503);
        assert.equal(env.orderChaos.hits(), 1);

        env.orderChaos.set({ mode: 'drop' });
        const payRes = await fetch(`${env.gwUrl}/orders/1/pay`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${budiToken}` },
        });
        assert.equal(payRes.status, 502);
        assert.equal(env.orderChaos.hits(), 1);

        env.cartChaos.set({ mode: 'fail', status: 503 });
        const addCartRes = await fetch(`${env.gwUrl}/carts`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${budiToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ user_id: 1, product_id: 1, quantity: 1 }),
        });
        assert.equal(addCartRes.status, 503);
        assert.equal(env.cartChaos.hits(), 1);
    } finally {
        await env.teardown();
    }
});
