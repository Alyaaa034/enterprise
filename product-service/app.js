const { randomUUID } = require('crypto');
const express = require('express');
const cors = require('cors');
const productRoutes = require('./routes/productRoutes');

const VALID_ID = /^[A-Za-z0-9._-]{8,64}$/;
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

function emitLog(level, msg, extra = {}) {
    const minLevel = LEVELS[String(process.env.LOG_LEVEL || 'info').toLowerCase()] ?? LEVELS.info;
    if ((LEVELS[level] ?? LEVELS.info) < minLevel) return;
    process.stdout.write(`${JSON.stringify({
        time: new Date().toISOString(),
        level,
        msg,
        service: 'product-service',
        ...extra,
    })}\n`);
}

const app = express();

app.use((req, res, next) => {
    const incoming = req.get('x-request-id');
    const requestId = incoming && VALID_ID.test(incoming) ? incoming : randomUUID();
    req.id = requestId;
    res.set('X-Request-Id', requestId);

    const start = process.hrtime.bigint();
    let logged = false;
    res.on('close', () => {
        if (logged) return;
        logged = true;
        const durationMs = Math.round((Number(process.hrtime.bigint() - start) / 1e6) * 100) / 100;
        const status = res.writableFinished ? res.statusCode : 499;
        const level = req.path === '/health' ? 'debug' : status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
        emitLog(level, 'http request', {
            requestId,
            method: req.method,
            path: req.path,
            status,
            durationMs,
        });
    });

    next();
});

app.use(cors({ exposedHeaders: ['X-Request-Id'] }));
app.use(express.json({ limit: '3mb' }));

// Endpoint untuk health check
app.get('/health', (req, res) => {
    res.json({
        status: "ok",
        service: "product-service"
    });
});

// Endpoint product
app.use('/products', productRoutes);

app.use((error, req, res, next) => {
    if (error.type === 'entity.too.large') {
        return res.status(400).json({
            message: "Request body terlalu besar"
        });
    }

    if (error.type === 'entity.parse.failed') {
        return res.status(400).json({
            message: "Body request harus berupa JSON yang valid"
        });
    }

    next(error);
});

// Unknown path
app.use((req, res) => {
    res.status(404).json({
        message: "Endpoint tidak dikenal"
    });
});

module.exports = app;