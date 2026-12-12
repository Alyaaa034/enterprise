class UpstreamError extends Error {
    constructor(message, { service, status = 0, code = 'NETWORK', retryAfterMs } = {}) {
        super(message);
        this.name = 'UpstreamError';
        this.service = service;
        this.status = status;
        this.code = code;
        this.retryAfterMs = retryAfterMs;
    }
}

class CircuitOpenError extends Error {
    constructor(service, retryAfterMs) {
        super(`Circuit breaker ${service} sedang terbuka`);
        this.name = 'CircuitOpenError';
        this.service = service;
        this.retryAfterMs = retryAfterMs;
    }
}

function describeFailure(error) {
    if (error instanceof CircuitOpenError) {
        return {
            status: 503,
            headers: { 'Retry-After': String(Math.max(1, Math.ceil(error.retryAfterMs / 1000))) },
            message: `${error.service} sedang tidak tersedia, coba lagi sebentar lagi`,
        };
    }

    if (error instanceof UpstreamError) {
        const timeout = error.code === 'TIMEOUT';
        return {
            status: timeout ? 504 : 502,
            headers: {},
            message: timeout ? `${error.service} terlalu lama menjawab` : `${error.service} sedang bermasalah`,
        };
    }

    return null;
}

function sendFailure(res, error) {
    const failure = describeFailure(error);
    if (!failure) return false;

    if (res.headersSent) {
        res.end();
        return true;
    }

    res.set(failure.headers).status(failure.status).json({ message: failure.message });
    return true;
}

module.exports = { UpstreamError, CircuitOpenError, describeFailure, sendFailure };
