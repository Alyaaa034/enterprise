function readNumber(name, fallback) {
    const raw = process.env[name];
    if (raw === undefined || raw === '') return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? value : fallback;
}

function serviceUrl(value, fallback) {
    return (value || fallback).replace(/\/+$/, '');
}

function loadConfig() {
    return {
        port: readNumber('PORT', 8080),
        services: {
            product: {
                name: 'product-service',
                url: serviceUrl(process.env.PRODUCT_SERVICE_URL || process.env.PRODUCT_URL, 'http://product-service:3000'),
            },
            cart: {
                name: 'cart-service',
                url: serviceUrl(process.env.CART_SERVICE_URL || process.env.CART_URL, 'http://cart-service:3001'),
            },
            review: {
                name: 'review-service',
                url: serviceUrl(process.env.REVIEW_SERVICE_URL || process.env.REVIEW_URL, 'http://review-service:3002'),
            },
            order: {
                name: 'order-service',
                url: serviceUrl(process.env.ORDER_SERVICE_URL || process.env.ORDER_URL, 'http://order-service:3003'),
            },
        },
        proxyTimeoutMs: readNumber('PROXY_TIMEOUT_MS', 3000),
        upstreamTimeoutMs: readNumber('UPSTREAM_TIMEOUT_MS', 800),
        retries: readNumber('UPSTREAM_RETRIES', 2),
        retryBaseMs: readNumber('RETRY_BASE_MS', 100),
        retryCapMs: readNumber('RETRY_CAP_MS', 1000),
        budgetMs: readNumber('REQUEST_BUDGET_MS', 2500),
        breakerThreshold: readNumber('BREAKER_THRESHOLD', 5),
        breakerResetMs: readNumber('BREAKER_RESET_MS', 10000),
        staleMaxMs: readNumber('STALE_MAX_MS', 10 * 60 * 1000),
        logLevel: process.env.LOG_LEVEL || 'info',
    };
}

const config = loadConfig();

module.exports = { config, loadConfig, readNumber, serviceUrl };
