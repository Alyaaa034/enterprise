const http = require('node:http');
const { randomUUID } = require('node:crypto');

const VALID_ID = /^[A-Za-z0-9._-]{8,64}$/;

const defaultProducts = [
    { id: 1, name: 'Kopi Arabika 250g', description: 'Kopi sangrai medium', price: '45000.00', stock: 30 },
    { id: 2, name: 'Teh Hijau 100g', description: 'Daun teh pilihan', price: '25000.00', stock: 12 },
    { id: 3, name: 'Gula Aren 500g', description: 'Gula aren cetak', price: '18000.00', stock: 50 },
];

const defaultReviews = {
    1: [
        { id: 'r1', product_id: 1, user_id: 1, rating: 5, comment: 'Wangi dan segar', created_at: '2026-11-01T08:00:00Z' },
        { id: 'r2', product_id: 1, user_id: 2, rating: 4, comment: 'Enak', created_at: '2026-11-02T08:00:00Z' },
    ],
    2: [
        { id: 'r3', product_id: 2, user_id: 2, rating: 5, comment: '', created_at: '2026-11-03T08:00:00Z' },
    ],
    3: [],
};

const summarize = (list) => ({
    average_rating: list.length ? list.reduce((sum, item) => sum + item.rating, 0) / list.length : 0,
    total_reviews: list.length,
});

function json(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
}

function logged(service, handler) {
    return (req, res) => {
        const incoming = req.headers['x-request-id'];
        const requestId = typeof incoming === 'string' && VALID_ID.test(incoming) ? incoming : randomUUID();
        res.setHeader('X-Request-Id', requestId);
        const start = process.hrtime.bigint();
        res.on('finish', () => {
            const durationMs = Math.round((Number(process.hrtime.bigint() - start) / 1e6) * 100) / 100;
            process.stdout.write(`${JSON.stringify({
                time: new Date().toISOString(),
                level: 'info',
                msg: 'http request',
                service,
                requestId,
                method: req.method,
                path: (req.url || '/').split('?')[0],
                status: res.statusCode,
                durationMs,
            })}\n`);
        });

        const { pathname } = new URL(req.url, 'http://stub');
        if (req.method === 'GET' && pathname === '/health') {
            return json(res, 200, { status: 'ok', service });
        }
        return handler(req, res, pathname);
    };
}

function startStubs({
    productPort = 0,
    reviewPort = 0,
    cartPort = 0,
    orderPort = 0,
    host = process.env.STUB_HOST || '127.0.0.1',
} = {}) {
    let products = structuredClone(defaultProducts);

    const productServer = http.createServer(logged('product-service', (req, res, pathname) => {
        if (req.method !== 'GET') return json(res, 405, { message: 'Method tidak didukung stub' });
        if (pathname === '/products') return json(res, 200, { message: 'Berhasil', data: products });
        const found = /^\/products\/(\d+)$/.exec(pathname);
        if (!found) return json(res, 404, { message: 'Rute tidak ditemukan' });
        const product = products.find((item) => item.id === Number(found[1]));
        return product
            ? json(res, 200, { message: 'Berhasil', data: product })
            : json(res, 404, { message: 'Produk tidak ditemukan' });
    }));

    const reviewServer = http.createServer(logged('review-service', (req, res, pathname) => {
        const found = /^\/reviews\/product\/(\d+)$/.exec(pathname);
        if (req.method !== 'GET' || !found) return json(res, 404, { message: 'Rute tidak ditemukan' });
        const list = defaultReviews[found[1]] ?? [];
        return json(res, 200, { message: 'Berhasil', data: { summary: summarize(list), reviews: list } });
    }));

    const cartServer = http.createServer(logged('cart-service', (req, res) => {
        json(res, 200, { message: 'Berhasil', data: { user_id: 1, items: [] } });
    }));

    const orderServer = http.createServer(logged('order-service', (req, res) => {
        json(res, 200, { message: 'Berhasil', data: { id: 1, status: 'PAID' } });
    }));

    const listen = (server, port) =>
        new Promise((resolve) => server.listen(port, host, () => resolve(server.address().port)));

    return Promise.all([
        listen(productServer, productPort),
        listen(reviewServer, reviewPort),
        listen(cartServer, cartPort),
        listen(orderServer, orderPort),
    ]).then(([pPort, rPort, cPort, oPort]) => ({
        ports: { product: pPort, review: rPort, cart: cPort, order: oPort },
        setProducts: (nextProducts) => {
            products = structuredClone(nextProducts);
        },
        stop: () => Promise.all(
            [productServer, reviewServer, cartServer, orderServer].map(
                (server) => new Promise((resolve) => {
                    server.closeAllConnections();
                    server.close(resolve);
                }),
            ),
        ),
    }));
}

if (require.main === module) {
    const arg = (name, fallback) => {
        const index = process.argv.indexOf(`--${name}`);
        return index === -1 ? fallback : process.argv[index + 1];
    };
    const productPort = Number(process.env.PRODUCT_PORT ?? 3000);
    const reviewPort = Number(process.env.REVIEW_PORT ?? 3002);
    const cartPort = Number(process.env.CART_PORT ?? 3001);
    const orderPort = Number(process.env.ORDER_PORT ?? 3003);
    const host = arg('host', process.env.STUB_HOST || '127.0.0.1');
    startStubs({ productPort, reviewPort, cartPort, orderPort, host }).then(({ ports }) => {
        console.log(
            `Stubs aktif (${host}) -> product:${ports.product}, review:${ports.review}, cart:${ports.cart}, order:${ports.order}`,
        );
    });
}

module.exports = { startStubs, defaultProducts };
