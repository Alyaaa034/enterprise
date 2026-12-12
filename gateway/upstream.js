const { UpstreamError } = require('./failures');
const { createBreaker, retry } = require('./resilience');

const RETRYABLE_STATUS = new Set([408, 429, 502, 503, 504]);

// Service bermasalah: tidak menjawab, atau menjawab 5xx. Jawaban 4xx berarti
// request-nya yang salah, bukan service-nya.
const isServiceFailure = (error) =>
    error instanceof UpstreamError && (error.status === 0 || error.status >= 500);

// Hanya kegagalan sementara yang layak diulang (status 500 dan 4xx non-408/429 tidak diulang).
const isRetryable = (error) =>
    error instanceof UpstreamError && (error.status === 0 || RETRYABLE_STATUS.has(error.status));

function parseRetryAfter(value) {
    if (!value) return undefined;
    const seconds = Number(value);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const date = Date.parse(value);
    return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

async function attempt(service, url, timeoutMs, headers, fetchImpl = fetch) {
    try {
        const response = await fetchImpl(url, {
            headers: { Accept: 'application/json', ...headers },
            signal: AbortSignal.timeout(timeoutMs),
        });

        if (!response.ok) {
            response.body?.cancel().catch(() => {});
            throw new UpstreamError(`${service} menjawab ${response.status}`, {
                service,
                status: response.status,
                code: 'HTTP',
                retryAfterMs: parseRetryAfter(response.headers.get('retry-after')),
            });
        }

        return await response.json();
    } catch (error) {
        if (error instanceof UpstreamError) throw error;
        const timeout = error.name === 'TimeoutError' || error.name === 'AbortError';
        throw new UpstreamError(
            `${service} ${timeout ? 'terlalu lama menjawab' : 'tidak dapat dihubungi'}`,
            {
                service,
                code: timeout ? 'TIMEOUT' : 'NETWORK',
            },
        );
    }
}

function createUpstream({ name, url, config, fetchImpl = fetch, now = Date.now }) {
    const breaker = createBreaker({
        name,
        failureThreshold: config.breakerThreshold,
        resetMs: config.breakerResetMs,
        isFailure: isServiceFailure,
        now,
    });

    // Hanya menyediakan method GET agar method non-idempoten (POST/PUT/PATCH/DELETE) tidak diulang.
    // Breaker membungkus retry agar satu request logis dihitung satu kali ke circuit breaker.
    function get(path, { headers, budgetMs = config.budgetMs } = {}) {
        return breaker.execute(() =>
            retry(
                ({ remainingMs }) => {
                    const timeoutMs = Math.max(1, Math.min(config.upstreamTimeoutMs, remainingMs));
                    return attempt(name, `${url}${path}`, timeoutMs, headers, fetchImpl);
                },
                {
                    retries: config.retries,
                    baseMs: config.retryBaseMs,
                    capMs: config.retryCapMs,
                    budgetMs,
                    shouldRetry: isRetryable,
                },
            ),
        );
    }

    return { name, url, get, breaker };
}

module.exports = { createUpstream, isRetryable, isServiceFailure, parseRetryAfter, RETRYABLE_STATUS };
