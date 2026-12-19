const { propagationHeaders } = require('./context');
const { CircuitOpenError, UpstreamError } = require('./failures');
const { log: defaultLog } = require('./logger');
const { createBreaker, retry } = require('./resilience');

const RETRYABLE_STATUS = new Set([408, 429, 502, 503, 504]);
const BREAKER_STATE_VALUE = { closed: 0, 'half-open': 1, open: 2 };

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
            headers: {
                Accept: 'application/json',
                ...propagationHeaders(),
                ...headers,
            },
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

function classifyOutcome(error) {
    if (error instanceof CircuitOpenError) return 'circuit_open';
    if (error instanceof UpstreamError) {
        if (error.code === 'TIMEOUT') return 'timeout';
        if (error.code === 'NETWORK') return 'network';
        if (error.status >= 500) return 'http_5xx';
        if (error.status >= 400) return 'http_4xx';
    }
    return 'error';
}

function createUpstream({
    name,
    url,
    config,
    fetchImpl = fetch,
    now = Date.now,
    metrics,
    log = defaultLog,
}) {
    metrics?.breakerState.set({ service: name }, 0);

    const breaker = createBreaker({
        name,
        failureThreshold: config.breakerThreshold,
        resetMs: config.breakerResetMs,
        isFailure: isServiceFailure,
        onStateChange: ({ from, to, failures }) => {
            metrics?.breakerTransitions.inc({ service: name, to });
            metrics?.breakerState.set({ service: name }, BREAKER_STATE_VALUE[to] ?? 0);
            const level = to === 'open' ? 'error' : 'warn';
            log[level]('breaker berubah', { service: name, from, to, failures });
        },
        now,
    });

    // Hanya menyediakan method GET agar method non-idempoten (POST/PUT/PATCH/DELETE) tidak diulang.
    // Urutan sesuai PDF: Retry -> Circuit Breaker -> Timeout.
    function get(path, { headers, budgetMs = config.budgetMs } = {}) {
        return retry(
            async ({ remainingMs }) => {
                const timeoutMs = Math.max(1, Math.min(config.upstreamTimeoutMs, remainingMs));
                const start = process.hrtime.bigint();
                try {
                    const result = await breaker.execute(
                        () => attempt(name, `${url}${path}`, timeoutMs, headers, fetchImpl),
                    );
                    const durationSec = Number(process.hrtime.bigint() - start) / 1e9;
                    metrics?.upstreamRequests.inc({ service: name, outcome: 'ok' });
                    metrics?.upstreamDuration.observe({ service: name }, durationSec);
                    return result;
                } catch (error) {
                    const outcome = classifyOutcome(error);
                    metrics?.upstreamRequests.inc({ service: name, outcome });
                    if (!(error instanceof CircuitOpenError)) {
                        const durationSec = Number(process.hrtime.bigint() - start) / 1e9;
                        metrics?.upstreamDuration.observe({ service: name }, durationSec);
                    }
                    throw error;
                }
            },
            {
                retries: config.retries,
                baseMs: config.retryBaseMs,
                capMs: config.retryCapMs,
                budgetMs,
                shouldRetry: isRetryable,
                onRetry: ({ attempt: nextAttempt, delayMs, error }) => {
                    metrics?.upstreamRetries.inc({ service: name });
                    log.warn('retry upstream', {
                        service: name,
                        path,
                        attempt: nextAttempt,
                        delayMs,
                        reason: error.code,
                        status: error.status,
                    });
                },
            },
        );
    }

    return { name, url, get, breaker };
}

module.exports = { createUpstream, isRetryable, isServiceFailure, parseRetryAfter, RETRYABLE_STATUS };
