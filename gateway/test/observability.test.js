const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { createApp } = require('../app');
const { VALID_ID, getContext, propagationHeaders, requestContext } = require('../context');
const { createLogger, plain } = require('../logger');
const { createRegistry, mergeBuckets, quantile, routeLabel } = require('../metrics');
const { createBreaker, retry } = require('../resilience');
const { createUpstream } = require('../upstream');
const { collect, evaluate, format, parseArgs, windowOf } = require('../tools/monitor');
const { startStubs } = require('../tools/stubs');

const JWT_SECRET = 'test-observability-secret';

async function startGateway(options = {}) {
    const app = createApp({ jwtSecret: JWT_SECRET, ...options });
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    return {
        app,
        baseUrl: `http://127.0.0.1:${port}`,
        stop: () => new Promise((resolve) => {
            server.closeAllConnections();
            server.close(resolve);
        }),
    };
}

async function loginAs(baseUrl, username, password) {
    const res = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
    });
    const body = await res.json();
    return body.data.token;
}

// 1. Logger tests
test('logger emits single-line JSON with standard fields', () => {
    const lines = [];
    const logger = createLogger({ service: 'test-svc', level: 'info', sink: (l) => lines.push(l) });
    logger.info('hello world', { count: 3 });
    assert.equal(lines.length, 1);
    assert.equal(lines[0].includes('\n'), false);
    const parsed = JSON.parse(lines[0]);
    assert.ok(Date.parse(parsed.time) > 0);
    assert.equal(parsed.level, 'info');
    assert.equal(parsed.msg, 'hello world');
    assert.equal(parsed.service, 'test-svc');
    assert.equal(parsed.count, 3);
});

test('logger filters messages below configured level', () => {
    const lines = [];
    const infoLog = createLogger({ level: 'info', sink: (l) => lines.push(l) });
    infoLog.debug('hidden');
    infoLog.info('shown');
    assert.equal(lines.length, 1);
    assert.equal(JSON.parse(lines[0]).msg, 'shown');

    const debugLines = [];
    const debugLog = createLogger({ level: 'debug', sink: (l) => debugLines.push(l) });
    debugLog.debug('visible');
    assert.equal(debugLines.length, 1);
});

test('logger redacts sensitive fields recursively', () => {
    const lines = [];
    const logger = createLogger({ sink: (l) => lines.push(l) });
    logger.info('auth check', {
        password: '123',
        authorization: 'Bearer abc',
        nested: { apiKey: 'xyz', token: 'tok', safe: 'ok' },
    });
    const parsed = JSON.parse(lines[0]);
    assert.equal(parsed.password, '[disembunyikan]');
    assert.equal(parsed.authorization, '[disembunyikan]');
    assert.equal(parsed.nested.apiKey, '[disembunyikan]');
    assert.equal(parsed.nested.token, '[disembunyikan]');
    assert.equal(parsed.nested.safe, 'ok');
});

test('logger serializes Error instances cleanly', () => {
    const err = Object.assign(new Error('boom'), { code: 'ECONNREFUSED', status: 502 });
    const serialized = plain({ error: err });
    assert.deepEqual(serialized.error, {
        name: 'Error',
        message: 'boom',
        code: 'ECONNREFUSED',
        status: 502,
    });
});

test('logger child inherits and extends context without mutating parent', () => {
    const lines = [];
    const parent = createLogger({ sink: (l) => lines.push(l), context: { component: 'gw' } });
    const child = parent.child({ upstream: 'product' });
    parent.info('p');
    child.info('c');
    assert.equal(JSON.parse(lines[0]).upstream, undefined);
    assert.equal(JSON.parse(lines[1]).component, 'gw');
    assert.equal(JSON.parse(lines[1]).upstream, 'product');
});

// 2. Context / X-Request-Id tests
test('requestContext preserves valid X-Request-Id and rejects invalid ones', () => {
    assert.equal(VALID_ID.test('req-12345678'), true);
    assert.equal(VALID_ID.test('bad id!'), false);
    assert.equal(VALID_ID.test('short'), false);

    const headers = {};
    const req1 = { get: () => 'custom-req-id-01' };
    const res1 = { set: (k, v) => { headers[k] = v; } };
    requestContext(req1, res1, () => {
        assert.equal(req1.id, 'custom-req-id-01');
        assert.equal(getContext().requestId, 'custom-req-id-01');
        assert.deepEqual(propagationHeaders(), { 'X-Request-Id': 'custom-req-id-01' });
    });
    assert.equal(headers['X-Request-Id'], 'custom-req-id-01');

    const headers2 = {};
    const req2 = { get: () => 'bad/id' };
    const res2 = { set: (k, v) => { headers2[k] = v; } };
    requestContext(req2, res2, () => {
        assert.match(req2.id, /^[0-9a-f-]{36}$/);
        assert.equal(headers2['X-Request-Id'], req2.id);
    });
    assert.deepEqual(propagationHeaders(), {});
});

test('requestContext isolates concurrent async requests', async () => {
    const runOne = (id) => new Promise((resolve) => {
        const req = { get: () => id };
        const res = { set: () => {} };
        requestContext(req, res, async () => {
            await new Promise((r) => setTimeout(r, Math.random() * 15));
            resolve(getContext().requestId);
        });
    });

    const results = await Promise.all([
        runOne('concurrent-id-0001'),
        runOne('concurrent-id-0002'),
        runOne('concurrent-id-0003'),
    ]);
    assert.deepEqual(results, [
        'concurrent-id-0001',
        'concurrent-id-0002',
        'concurrent-id-0003',
    ]);
});

// 3. Metrics & quantile tests
test('routeLabel normalizes known routes and collapses unknown to other', () => {
    assert.equal(routeLabel('/catalog?q=kopi'), '/catalog');
    assert.equal(routeLabel('/products/42'), '/products');
    assert.equal(routeLabel('/health/circuits'), '/health/circuits');
    assert.equal(routeLabel('/health/stats'), '/health/stats');
    assert.equal(routeLabel('/metrics'), '/metrics');
    assert.equal(routeLabel('/unknown/path/123'), 'other');
});

test('quantile and mergeBuckets compute interpolated percentiles accurately', () => {
    assert.equal(quantile(0.95, []), null);
    assert.equal(quantile(0.95, [[0.1, 0], [Infinity, 0]]), null);

    const buckets = [
        [0.05, 5],
        [0.1, 10],
        [0.5, 10],
        [Infinity, 10],
    ];
    assert.ok(Math.abs(quantile(0.5, buckets) - 0.05) < 1e-9);
    assert.ok(Math.abs(quantile(0.95, buckets) - 0.095) < 1e-9);

    const merged = mergeBuckets([
        { buckets: [[0.1, 2], [Infinity, 2]] },
        { buckets: [[0.1, 3], [Infinity, 4]] },
    ]);
    assert.deepEqual(merged, [[0.1, 5], [Infinity, 6]]);
});

test('metrics registry renders Prometheus exposition text and computes stats', () => {
    let fakeNow = 1000;
    const reg = createRegistry({ startedAt: 0, now: () => fakeNow });
    reg.httpRequests.inc({ method: 'GET', route: '/catalog', status: '200' }, 4);
    reg.httpRequests.inc({ method: 'GET', route: '/catalog', status: '502' }, 1);
    reg.httpDuration.observe({ method: 'GET', route: '/catalog' }, 0.02);
    reg.httpDuration.observe({ method: 'GET', route: '/catalog' }, 0.08);
    reg.upstreamRequests.inc({ service: 'product-service', outcome: 'ok' }, 3);
    reg.upstreamRequests.inc({ service: 'product-service', outcome: 'timeout' }, 1);
    reg.upstreamDuration.observe({ service: 'product-service' }, 0.04);
    reg.upstreamRetries.inc({ service: 'product-service' }, 2);
    reg.breakerState.set({ service: 'product-service' }, 0);

    fakeNow = 5000;
    const text = reg.render();
    assert.match(text, /# TYPE gateway_http_requests_total counter/);
    assert.match(text, /gateway_http_requests_total\{method="GET",route="\/catalog",status="200"\} 4/);
    assert.match(text, /gateway_http_request_duration_seconds_bucket\{method="GET",route="\/catalog",le="0\.05"\} 1/);
    assert.match(text, /gateway_uptime_seconds 5/);

    const st = reg.stats();
    assert.equal(st.uptimeSeconds, 5);
    assert.equal(st.http.total, 5);
    assert.equal(st.http.errors, 1);
    assert.ok(Math.abs(st.http.errorRate - 0.2) < 1e-9);
    assert.equal(st.upstreams['product-service'].retries, 2);
    assert.equal(st.upstreams['product-service'].errors, 1);
});

// 4. Resilience hooks tests
test('retry invokes onRetry hook and breaker invokes onStateChange on transitions', async () => {
    const retries = [];
    let count = 0;
    const result = await retry(
        async () => {
            count += 1;
            if (count < 3) throw Object.assign(new Error('temp'), { retryable: true });
            return 'ok';
        },
        {
            retries: 2,
            baseMs: 1,
            capMs: 5,
            wait: async () => {},
            onRetry: (info) => retries.push(info.attempt),
        },
    );
    assert.equal(result, 'ok');
    assert.deepEqual(retries, [1, 2]);

    let nowMs = 0;
    const transitions = [];
    const breaker = createBreaker({
        name: 'svc',
        failureThreshold: 2,
        resetMs: 1000,
        now: () => nowMs,
        onStateChange: (ev) => transitions.push(`${ev.from}->${ev.to}`),
    });
    breaker.recordFailure();
    breaker.recordFailure();
    nowMs = 1000;
    assert.equal(breaker.tryAcquire(), true);
    breaker.recordFailure(); // half-open -> open
    nowMs = 2000;
    assert.equal(breaker.tryAcquire(), true);
    breaker.recordSuccess(); // half-open -> closed
    assert.deepEqual(transitions, [
        'closed->open',
        'open->half-open',
        'half-open->open',
        'open->half-open',
        'half-open->closed',
    ]);
});

test('createUpstream propagates X-Request-Id and updates metrics + logs', async () => {
    const lines = [];
    const logger = createLogger({ level: 'info', sink: (l) => lines.push(JSON.parse(l)) });
    const metrics = createRegistry();
    let seenHeader = null;
    let calls = 0;

    const upstream = createUpstream({
        name: 'product-service',
        url: 'http://stub',
        config: {
            upstreamTimeoutMs: 500,
            retries: 1,
            retryBaseMs: 1,
            retryCapMs: 5,
            budgetMs: 2000,
            breakerThreshold: 5,
            breakerResetMs: 10000,
        },
        metrics,
        log: logger,
        fetchImpl: async (_url, init) => {
            calls += 1;
            seenHeader = init.headers['X-Request-Id'];
            if (calls === 1) {
                return new Response('{}', { status: 503 });
            }
            return new Response(JSON.stringify({ ok: true }), { status: 200 });
        },
    });

    await new Promise((resolve, reject) => {
        requestContext(
            { get: () => 'trace-upstream-001' },
            { set: () => {} },
            () => upstream.get('/products').then(resolve, reject),
        );
    });

    assert.equal(seenHeader, 'trace-upstream-001');
    assert.equal(metrics.stats().upstreams['product-service'].retries, 1);
    assert.equal(metrics.stats().upstreams['product-service'].total, 2);
    assert.ok(lines.some((entry) => entry.msg === 'retry upstream' && entry.requestId === 'trace-upstream-001'));
});

// 5. Monitor tests
test('monitor windowOf, evaluate, format, and parseArgs work as expected', () => {
    const prev = { http: { total: 10, errors: 1 } };
    const curr = { http: { total: 30, errors: 3, p95Ms: 120 }, upstreams: {} };
    const delta = windowOf(prev, curr);
    assert.equal(delta.total, 20);
    assert.equal(delta.errors, 2);
    assert.ok(Math.abs(delta.errorRate - 0.1) < 1e-9);

    // Reset handling
    const resetDelta = windowOf({ http: { total: 50, errors: 5 } }, { http: { total: 5, errors: 0 } });
    assert.equal(resetDelta.total, 5);

    const okEval = evaluate(
        { http: { p95Ms: 50 }, upstreams: { 'product-service': { breakerState: 0, total: 5, errorRate: 0, p95Ms: 20 } } },
        { total: 5, errors: 0, errorRate: 0 },
    );
    assert.equal(okEval.ok, true);

    const badEval = evaluate(
        { http: { p95Ms: 1500 }, upstreams: { 'product-service': { breakerState: 2, total: 20, errorRate: 0.2, p95Ms: 1200 } } },
        delta,
    );
    assert.equal(badEval.ok, false);
    assert.ok(badEval.alerts.length >= 3);

    const text = format({ uptimeSeconds: 12, http: { total: 30, p50Ms: 10, p95Ms: 1500, p99Ms: 1800, inFlight: 1 }, upstreams: {} }, delta, badEval);
    assert.match(text, /PERINGATAN/);
    assert.match(text, /ALERT/);

    const parsed = parseArgs(['--once', '--interval', '1500', '--p95', '800']);
    assert.equal(parsed.once, true);
    assert.equal(parsed.intervalMs, 1500);
    assert.equal(parsed.limits.p95Ms, 800);
});

// 6. Real Gateway integration observability tests
test('real gateway emits JSON logs, propagates X-Request-Id, and serves /metrics + /health/stats to admin only', async (t) => {
    const stubs = await startStubs();
    t.after(() => stubs.stop());

    const logs = [];
    const logger = createLogger({
        level: 'debug',
        sink: (line) => logs.push(JSON.parse(line)),
    });

    const gw = await startGateway({
        productServiceUrl: `http://127.0.0.1:${stubs.ports.product}`,
        reviewServiceUrl: `http://127.0.0.1:${stubs.ports.review}`,
        cartServiceUrl: `http://127.0.0.1:${stubs.ports.cart}`,
        orderServiceUrl: `http://127.0.0.1:${stubs.ports.order}`,
        log: logger,
    });
    t.after(() => gw.stop());

    // Catalog request with custom X-Request-Id & CORS check
    const catRes = await fetch(`${gw.baseUrl}/catalog`, {
        headers: {
            Origin: 'http://localhost:5173',
            'X-Request-Id': 'e2e-trace-0001',
        },
    });
    assert.equal(catRes.status, 200);
    assert.equal(catRes.headers.get('x-request-id'), 'e2e-trace-0001');
    assert.match(catRes.headers.get('access-control-expose-headers') || '', /X-Request-Id/i);

    // Login failure and success logs
    const failLogin = await fetch(`${gw.baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'e2e-login-fail1' },
        body: JSON.stringify({ username: 'secret-user', password: 'wrong' }),
    });
    assert.equal(failLogin.status, 401);
    const failLog = logs.find((l) => l.msg === 'login gagal' && l.requestId === 'e2e-login-fail1');
    assert.ok(failLog);
    assert.equal(failLog.username, undefined);
    assert.equal(failLog.password, undefined);

    const adminToken = await loginAs(gw.baseUrl, 'admin', 'rahasia123');
    const buyerToken = await loginAs(gw.baseUrl, 'budi', 'rahasia123');
    assert.ok(logs.some((l) => l.msg === 'login berhasil' && l.userId === 3));

    // RBAC on /metrics and /health/stats
    assert.equal((await fetch(`${gw.baseUrl}/metrics`)).status, 401);
    assert.equal((await fetch(`${gw.baseUrl}/metrics`, { headers: { Authorization: `Bearer ${buyerToken}` } })).status, 403);
    assert.equal((await fetch(`${gw.baseUrl}/health/stats`, { headers: { Authorization: `Bearer ${buyerToken}` } })).status, 403);

    const metricsRes = await fetch(`${gw.baseUrl}/metrics`, {
        headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(metricsRes.status, 200);
    assert.match(metricsRes.headers.get('content-type') || '', /text\/plain/);
    const metricsText = await metricsRes.text();
    for (const metricName of [
        'gateway_http_requests_total',
        'gateway_http_request_duration_seconds',
        'gateway_http_requests_in_flight',
        'gateway_upstream_requests_total',
        'gateway_upstream_request_duration_seconds',
        'gateway_upstream_retries_total',
        'gateway_breaker_transitions_total',
        'gateway_breaker_state',
        'gateway_uptime_seconds',
    ]) {
        assert.ok(metricsText.includes(metricName), `Missing metric ${metricName}`);
    }

    const statsRes = await fetch(`${gw.baseUrl}/health/stats`, {
        headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(statsRes.status, 200);
    const statsBody = await statsRes.json();
    assert.ok(statsBody.data.http.total >= 3);
    assert.ok(statsBody.data.upstreams['product-service']);
    assert.ok(statsBody.data.upstreams['review-service']);

    // Internal endpoints should be logged at debug level
    assert.ok(logs.some((l) => l.path === '/metrics' && l.level === 'debug'));
    assert.ok(logs.some((l) => l.path === '/health/stats' && l.level === 'debug'));
});

// 7. Tambahan cakupan PDF Bab 3–7
test('records HTTP 499 when client aborts connection before response finishes', async (t) => {
    let onHit;
    const hitPromise = new Promise((resolve) => { onHit = resolve; });
    const slowUpstream = http.createServer((_req, res) => {
        onHit();
        setTimeout(() => {
            if (!res.writableEnded) {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ message: 'ok', data: [] }));
            }
        }, 400);
    });
    await new Promise((resolve) => slowUpstream.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => {
        slowUpstream.closeAllConnections();
        slowUpstream.close(resolve);
    }));

    const logs = [];
    let onLog;
    const logPromise = new Promise((resolve) => { onLog = resolve; });
    const logger = createLogger({
        level: 'info',
        sink: (l) => {
            const parsed = JSON.parse(l);
            logs.push(parsed);
            if (parsed.msg === 'http request' && parsed.requestId === 'client-abort-499') {
                onLog(parsed);
            }
        },
    });
    const gw = await startGateway({
        productServiceUrl: `http://127.0.0.1:${slowUpstream.address().port}`,
        reviewServiceUrl: `http://127.0.0.1:${slowUpstream.address().port}`,
        log: logger,
    });
    t.after(() => gw.stop());

    const gwPort = Number(new URL(gw.baseUrl).port);
    const socket = net.createConnection({ host: '127.0.0.1', port: gwPort }, () => {
        socket.write('GET /catalog HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Request-Id: client-abort-499\r\nConnection: close\r\n\r\n');
    });

    await hitPromise;
    socket.destroy();

    const entry = await Promise.race([
        logPromise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out waiting for 499 log')), 1500)),
    ]);
    assert.equal(entry.status, 499);
});

test('gateway_http_requests_in_flight rises during active request and returns to 0 after', async (t) => {
    let releaseUpstream;
    const blockingUpstream = http.createServer((_req, res) => {
        releaseUpstream = () => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ message: 'ok', data: [] }));
        };
    });
    await new Promise((resolve) => blockingUpstream.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => {
        blockingUpstream.closeAllConnections();
        blockingUpstream.close(resolve);
    }));

    const gw = await startGateway({
        productServiceUrl: `http://127.0.0.1:${blockingUpstream.address().port}`,
        reviewServiceUrl: `http://127.0.0.1:${blockingUpstream.address().port}`,
        log: createLogger({ level: 'error', sink: () => {} }),
    });
    t.after(() => gw.stop());

    const inflightPromise = fetch(`${gw.baseUrl}/catalog`);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(gw.app.locals.metrics.stats().inflight, 1);

    releaseUpstream();
    const res = await inflightPromise;
    assert.equal(res.status, 200);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(gw.app.locals.metrics.stats().inflight, 0);
});

test('proxy route /products/1 propagates X-Request-Id, groups 25 random paths into other, and never leaks secrets', async (t) => {
    const seen = [];
    const productServer = http.createServer((req, res) => {
        seen.push({ url: req.url, requestId: req.headers['x-request-id'] });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Berhasil', data: { id: 1, name: 'Kopi' } }));
    });
    await new Promise((resolve) => productServer.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => {
        productServer.closeAllConnections();
        productServer.close(resolve);
    }));

    const rawLines = [];
    const logger = createLogger({ level: 'debug', sink: (line) => rawLines.push(line) });
    const gw = await startGateway({
        productServiceUrl: `http://127.0.0.1:${productServer.address().port}`,
        log: logger,
    });
    t.after(() => gw.stop());

    const proxyRes = await fetch(`${gw.baseUrl}/products/1`, {
        headers: { 'X-Request-Id': 'uji-proxy-0001' },
    });
    assert.equal(proxyRes.status, 200);
    assert.equal(proxyRes.headers.get('x-request-id'), 'uji-proxy-0001');
    assert.deepEqual(seen, [{ url: '/products/1', requestId: 'uji-proxy-0001' }]);

    for (let i = 0; i < 25; i += 1) {
        const r = await fetch(`${gw.baseUrl}/acak-${i}-${Math.random()}`);
        assert.equal(r.status, 404);
    }

    await fetch(`${gw.baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'budi', password: 'password-salah-xyz' }),
    });
    const token = await loginAs(gw.baseUrl, 'admin', 'rahasia123');
    await fetch(`${gw.baseUrl}/auth/me`, {
        headers: { Authorization: `Bearer ${token}`, Cookie: 'sid=rahasia-cookie' },
    });

    const rawOutput = rawLines.join('\n');
    assert.equal(rawOutput.includes('password-salah-xyz'), false);
    assert.equal(rawOutput.includes('rahasia123'), false);
    assert.equal(rawOutput.includes(token), false);
    assert.equal(rawOutput.includes('rahasia-cookie'), false);

    const metricsRes = await fetch(`${gw.baseUrl}/metrics`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    const metricsText = await metricsRes.text();
    assert.match(metricsText, /gateway_http_requests_total\{method="GET",route="other",status="404"\} 25/);
    assert.equal(metricsText.includes('acak-'), false);

    const statsRes = await fetch(`${gw.baseUrl}/health/stats`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    const statsJson = await statsRes.json();
    assert.ok(Array.isArray(statsJson.data.routes));
    assert.ok(Array.isArray(statsJson.data.latency.buckets));
    assert.equal(statsJson.data.latency.buckets.at(-1).le, '+Inf');
});

test('windowOf computes delta p95 from histogram buckets and detects counter reset', () => {
    const makeStats = (durationsSec, serverErrors) => {
        const reg = createRegistry();
        for (const d of durationsSec) {
            reg.httpRequests.inc({ method: 'GET', route: '/catalog', status: '200' });
            reg.httpDuration.observe({ method: 'GET', route: '/catalog' }, d);
        }
        if (serverErrors > 0) {
            reg.httpRequests.inc({ method: 'GET', route: '/catalog', status: '503' }, serverErrors);
        }
        return reg.stats();
    };

    const fast100 = new Array(100).fill(0.03);
    const slow10 = new Array(10).fill(0.8);
    const before = makeStats(fast100, 0);
    const after = makeStats([...fast100, ...slow10], 4);

    const win = windowOf(before, after, 5);
    assert.equal(win.requests, 14);
    assert.equal(win.serverErrors, 4);
    assert.ok(Math.abs(win.perSecond - 2.8) < 1e-9);
    assert.ok(win.p95Ms > 500, `Expected delta p95 > 500ms, got ${win.p95Ms}`);

    // Restart: current total < previous total
    const afterRestart = makeStats([0.02, 0.03], 0);
    const restartWin = windowOf(after, afterRestart, 3);
    assert.equal(restartWin.requests, 2);
    assert.equal(restartWin.serverErrors, 0);
    assert.equal(restartWin.perSecond, null);
});

test('monitor.collect fetches stats, circuits, and service /health even when one source fails', async (t) => {
    const stubs = await startStubs();
    t.after(() => stubs.stop());

    const gw = await startGateway({
        productServiceUrl: `http://127.0.0.1:${stubs.ports.product}`,
        reviewServiceUrl: `http://127.0.0.1:${stubs.ports.review}`,
        cartServiceUrl: `http://127.0.0.1:${stubs.ports.cart}`,
        orderServiceUrl: `http://127.0.0.1:${stubs.ports.order}`,
        log: createLogger({ level: 'error', sink: () => {} }),
    });
    t.after(() => gw.stop());

    const services = [
        { name: 'product-service', url: `http://127.0.0.1:${stubs.ports.product}` },
        { name: 'review-service', url: `http://127.0.0.1:${stubs.ports.review}` },
        { name: 'cart-service', url: `http://127.0.0.1:${stubs.ports.cart}` },
        { name: 'order-service', url: 'http://127.0.0.1:1' }, // down
    ];

    const reading = await collect({ gatewayUrl: gw.baseUrl, services });
    assert.equal(reading.gateway.up, true);
    assert.ok(Array.isArray(reading.gateway.circuits));
    assert.equal(reading.services.find((s) => s.name === 'product-service').up, true);
    assert.equal(reading.services.find((s) => s.name === 'order-service').up, false);

    const evaluated = evaluate(reading);
    assert.equal(evaluated.ok, false);
    assert.ok(evaluated.alerts.some((a) => a.includes('order-service tidak menjawab /health')));

    const text = format(reading, evaluated);
    assert.match(text, /order-service\s+down/);
});

test('monitor --once performs two readings and exits 0 when healthy', async (t) => {
    const stubs = await startStubs();
    t.after(() => stubs.stop());

    const gw = await startGateway({
        productServiceUrl: `http://127.0.0.1:${stubs.ports.product}`,
        reviewServiceUrl: `http://127.0.0.1:${stubs.ports.review}`,
        cartServiceUrl: `http://127.0.0.1:${stubs.ports.cart}`,
        orderServiceUrl: `http://127.0.0.1:${stubs.ports.order}`,
        log: createLogger({ level: 'error', sink: () => {} }),
    });
    t.after(() => gw.stop());

    const monitorPath = path.resolve(__dirname, '../tools/monitor.js');
    const result = await new Promise((resolve) => {
        let stdout = '';
        let stderr = '';
        const child = spawn(
            process.execPath,
            [monitorPath, '--once', '--interval', '80', '--url', gw.baseUrl],
            {
                env: {
                    ...process.env,
                    PRODUCT_SERVICE_URL: `http://127.0.0.1:${stubs.ports.product}`,
                    REVIEW_SERVICE_URL: `http://127.0.0.1:${stubs.ports.review}`,
                    CART_SERVICE_URL: `http://127.0.0.1:${stubs.ports.cart}`,
                    ORDER_SERVICE_URL: `http://127.0.0.1:${stubs.ports.order}`,
                },
            },
        );
        child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
        child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
        child.on('close', (code) => resolve({ code, stdout, stderr }));
    });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Gateway SEHAT/);
    assert.match(result.stdout, /\/detik/);
});
