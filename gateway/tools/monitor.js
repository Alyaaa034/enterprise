const { config } = require('../config');
const { quantile } = require('../metrics');

const limits = {
    errorRate: 0.05,
    p95Ms: 1000,
    minRequests: 10,
};
const DEFAULT_LIMITS = limits;

const EMPTY = {
    total: 0,
    requests: 0,
    errors: 0,
    serverErrors: 0,
    perSecond: null,
    errorRate: 0,
    p95Ms: null,
};

const STATE_NAME = { 0: 'closed', 1: 'half-open', 2: 'open' };
const toBuckets = (list = []) => list.map(({ le, count }) => ({ le: le === '+Inf' ? Infinity : le, count }));

function extractTotals(snapshot) {
    if (!snapshot) return null;
    if (snapshot.requests) {
        return {
            total: snapshot.requests.total ?? 0,
            errors: snapshot.requests.serverErrors ?? 0,
            buckets: snapshot.latency?.buckets ?? null,
        };
    }
    if (snapshot.http) {
        return {
            total: snapshot.http.total ?? 0,
            errors: snapshot.http.errors ?? 0,
            buckets: snapshot.latency?.buckets ?? null,
        };
    }
    return null;
}

function windowOf(prev, curr, seconds = 0) {
    const currTotals = extractTotals(curr) ?? { total: 0, errors: 0, buckets: null };
    const prevTotals = extractTotals(prev);
    const base = prevTotals && prevTotals.total <= currTotals.total ? prevTotals : null;

    const requests = currTotals.total - (base?.total ?? 0);
    const serverErrors = Math.max(0, currTotals.errors - (base?.errors ?? 0));
    const errorRate = requests > 0 ? serverErrors / requests : 0;

    let p95Ms = curr?.http?.p95Ms ?? curr?.latency?.p95Ms ?? null;
    if (Array.isArray(currTotals.buckets) && currTotals.buckets.length > 0) {
        const nowBuckets = toBuckets(currTotals.buckets);
        const beforeBuckets = base?.buckets ? toBuckets(base.buckets) : null;
        const diff = nowBuckets.map((bucket, i) => ({
            le: bucket.le,
            count: Math.max(0, bucket.count - (beforeBuckets?.[i]?.count ?? 0)),
        }));
        const p95 = quantile(0.95, diff);
        p95Ms = p95 === null ? null : Math.round(p95 * 1000 * 100) / 100;
    }

    return {
        total: requests,
        requests,
        errors: serverErrors,
        serverErrors,
        perSecond: base && seconds > 0 ? requests / seconds : null,
        errorRate,
        p95Ms,
    };
}

function evaluate(readingOrStats, deltaOrLimits = limits, maybeLimits = limits) {
    // Mendukung tanda tangan PDF: evaluate(reading, limits?)
    if (readingOrStats && readingOrStats.gateway && readingOrStats.window) {
        const reading = readingOrStats;
        const activeLimits = (deltaOrLimits && 'errorRate' in deltaOrLimits) ? deltaOrLimits : limits;
        const alerts = [];

        if (!reading.gateway.up) {
            alerts.push('gateway tidak bisa dihubungi atau menolak akun pemantau');
            return { ok: false, alerts };
        }

        for (const service of reading.services ?? []) {
            if (!service.up) {
                alerts.push(`${service.name} tidak menjawab /health`);
            }
        }

        for (const circuit of reading.gateway.circuits ?? []) {
            if (circuit.state !== 'closed') {
                alerts.push(`circuit breaker ${circuit.name} sedang ${circuit.state}`);
            }
        }

        const win = reading.window;
        const reqCount = win.requests ?? win.total ?? 0;
        if (reqCount >= activeLimits.minRequests && win.errorRate > activeLimits.errorRate) {
            alerts.push(
                `HTTP error rate ${(win.errorRate * 100).toFixed(1)}% melebihi batas ${(activeLimits.errorRate * 100).toFixed(1)}% (${win.serverErrors ?? win.errors}/${reqCount})`,
            );
        }

        if (win.p95Ms !== null && win.p95Ms !== undefined && win.p95Ms > activeLimits.p95Ms) {
            alerts.push(`HTTP p95 ${win.p95Ms} ms melebihi batas ${activeLimits.p95Ms} ms`);
        }

        return { ok: alerts.length === 0, alerts };
    }

    // Kompatibilitas tanda tangan (stats, delta, limits)
    const stats = readingOrStats;
    const delta = deltaOrLimits ?? EMPTY;
    const activeLimits = maybeLimits;
    const alerts = [];
    const http = stats?.http ?? {};
    const reqCount = delta.total ?? delta.requests ?? 0;
    const p95 = delta.p95Ms ?? http.p95Ms;

    if (reqCount >= activeLimits.minRequests && delta.errorRate > activeLimits.errorRate) {
        alerts.push(
            `HTTP error rate ${(delta.errorRate * 100).toFixed(1)}% melebihi batas ${(activeLimits.errorRate * 100).toFixed(1)}% (${delta.errors}/${reqCount})`,
        );
    }

    if (p95 !== null && p95 !== undefined && p95 > activeLimits.p95Ms) {
        alerts.push(`HTTP p95 ${p95} ms melebihi batas ${activeLimits.p95Ms} ms`);
    }

    for (const [service, up] of Object.entries(stats?.upstreams ?? {})) {
        if (up.breakerState === 2) {
            alerts.push(`Circuit breaker ${service} sedang OPEN`);
        }
        if (up.total >= activeLimits.minRequests && up.errorRate > activeLimits.errorRate) {
            alerts.push(`Upstream ${service} error rate ${(up.errorRate * 100).toFixed(1)}%`);
        }
        if (up.p95Ms !== null && up.p95Ms !== undefined && up.p95Ms > activeLimits.p95Ms) {
            alerts.push(`Upstream ${service} p95 ${up.p95Ms} ms melebihi batas ${activeLimits.p95Ms} ms`);
        }
    }

    return { ok: alerts.length === 0, alerts };
}

function format(readingOrStats, deltaArg, resultArg) {
    if (readingOrStats && readingOrStats.gateway && readingOrStats.window) {
        const reading = readingOrStats;
        const result = deltaArg ?? evaluate(reading);
        const { gateway, window: win } = reading;
        const lines = [];
        const ts = (reading.time instanceof Date ? reading.time : new Date()).toISOString();

        if (!gateway.up) {
            lines.push(`[${ts}] gateway: TIDAK BISA DIHUBUNGI`);
        } else {
            const st = gateway.stats ?? {};
            const rate = win.perSecond === null ? '' : ` (${win.perSecond.toFixed(1)}/detik)`;
            lines.push(
                `[${ts}] Gateway ${result.ok ? 'SEHAT' : 'PERINGATAN'} | uptime=${Math.round(st.uptimeSeconds ?? 0)}s | req=${win.requests}${rate} | 5xx=${(win.errorRate * 100).toFixed(1)}% | p95=${win.p95Ms ?? '-'}ms | inFlight=${st.inflight ?? st.http?.inFlight ?? 0}`,
            );
        }

        lines.push('  SERVICE             /HEALTH         BREAKER     GAGAL');
        for (const service of reading.services ?? []) {
            const circuit = gateway.circuits?.find((c) => c.name === service.name);
            const health = service.up ? `up (${service.ms}ms)` : 'down';
            const state = circuit?.state ?? '-';
            const failures = circuit ? String(circuit.failures) : '-';
            lines.push(`  ${service.name.padEnd(20)}${health.padEnd(16)}${state.padEnd(12)}${failures}`);
        }

        if (!result.ok) {
            for (const alert of result.alerts) {
                lines.push(`  ! ALERT: ${alert}`);
            }
        }
        return lines.join('\n');
    }

    const stats = readingOrStats;
    const delta = deltaArg ?? EMPTY;
    const result = resultArg ?? { ok: true, alerts: [] };
    const http = stats?.http ?? {};
    const status = result.ok ? 'SEHAT' : 'PERINGATAN';
    const lines = [
        `[${new Date().toISOString()}] Gateway ${status} | uptime=${Math.round(stats.uptimeSeconds ?? 0)}s | req=${http.total ?? 0} (+${delta.total ?? delta.requests ?? 0}, err=${delta.errors ?? delta.serverErrors ?? 0}, ${(delta.errorRate * 100).toFixed(1)}%) | p50=${http.p50Ms ?? '-'}ms p95=${delta.p95Ms ?? http.p95Ms ?? '-'}ms p99=${http.p99Ms ?? '-'}ms | inFlight=${http.inFlight ?? 0}`,
    ];

    for (const [service, up] of Object.entries(stats?.upstreams ?? {})) {
        lines.push(
            `  - ${service}: breaker=${STATE_NAME[up.breakerState] ?? up.breakerState} total=${up.total} err=${up.errors} retries=${up.retries} p95=${up.p95Ms ?? '-'}ms`,
        );
    }

    if (!result.ok) {
        for (const alert of result.alerts) {
            lines.push(`  ! ALERT: ${alert}`);
        }
    }

    return lines.join('\n');
}

async function loginAdmin({ gatewayUrl, username, password, fetchImpl = fetch }) {
    const res = await fetchImpl(`${gatewayUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
        signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) {
        throw new Error(`Login monitor gagal (${res.status})`);
    }
    const payload = await res.json();
    const token = payload?.data?.token;
    if (!token) {
        throw new Error('Token login monitor tidak ditemukan');
    }
    return token;
}

async function collect({
    gatewayUrl = process.env.GATEWAY_URL || `http://127.0.0.1:${config.port}`,
    services = Object.values(config.services),
    username = process.env.MONITOR_USER || process.env.MONITOR_USERNAME || 'admin',
    password = process.env.MONITOR_PASSWORD || 'rahasia123',
    token,
    getJson,
    previous = null,
    seconds = 0,
    fetchImpl = fetch,
} = {}) {
    const base = gatewayUrl.replace(/\/+$/, '');
    let activeToken = token || null;

    const defaultGetJson = async (path) => {
        for (let tries = 0; tries < 2; tries += 1) {
            if (!activeToken) {
                activeToken = await loginAdmin({
                    gatewayUrl: base,
                    username,
                    password,
                    fetchImpl,
                });
            }
            const res = await fetchImpl(`${base}${path}`, {
                headers: { Authorization: `Bearer ${activeToken}` },
                signal: AbortSignal.timeout(2000),
            });
            if (res.status === 401) {
                activeToken = null;
                continue;
            }
            if (!res.ok) {
                throw new Error(`Gagal mengambil ${path} (${res.status})`);
            }
            return res.json();
        }
        throw new Error('Gagal autentikasi monitor');
    };

    const fetcher = getJson || defaultGetJson;
    const gateway = { up: false, stats: null, circuits: [] };

    const [gwResult, checks] = await Promise.all([
        Promise.all([fetcher('/health/stats'), fetcher('/health/circuits')])
            .then(([statsRes, circuitsRes]) => {
                gateway.up = true;
                gateway.stats = statsRes.data;
                gateway.circuits = circuitsRes.data ?? [];
            })
            .catch(() => {
                // gateway.up tetap false
            }),
        Promise.all(
            services.map(async ({ name, url }) => {
                const started = performance.now();
                try {
                    const res = await fetchImpl(`${url.replace(/\/+$/, '')}/health`, {
                        signal: AbortSignal.timeout(2000),
                    });
                    return {
                        name,
                        up: res.ok,
                        ms: Math.round(performance.now() - started),
                    };
                } catch {
                    return { name, up: false, ms: null };
                }
            }),
        ),
    ]);
    void gwResult;

    const prevStats = previous?.gateway ? previous.gateway.stats : previous?.stats ?? null;
    const win = gateway.up ? windowOf(prevStats, gateway.stats, seconds) : { ...EMPTY };

    return {
        time: new Date(),
        gatewayUrl: base,
        gateway,
        services: checks,
        window: win,
        stats: gateway.stats,
        token: activeToken,
    };
}

function parseArgs(argv) {
    const get = (flag, fallback) => {
        const idx = argv.indexOf(flag);
        return idx === -1 ? fallback : argv[idx + 1];
    };
    return {
        once: argv.includes('--once'),
        intervalMs: Number(get('--interval', process.env.MONITOR_INTERVAL_MS ?? 3000)),
        gatewayUrl: get('--url', process.env.GATEWAY_URL || `http://127.0.0.1:${config.port}`),
        limits: {
            errorRate: Number(get('--error-rate', process.env.MONITOR_ERROR_RATE ?? limits.errorRate)),
            p95Ms: Number(get('--p95', process.env.MONITOR_P95_MS ?? limits.p95Ms)),
            minRequests: Number(get('--min-requests', process.env.MONITOR_MIN_REQUESTS ?? limits.minRequests)),
        },
    };
}

async function main(argv = process.argv.slice(2)) {
    const opts = parseArgs(argv);
    const pause = () => new Promise((resolve) => setTimeout(resolve, opts.intervalMs));
    let previous = null;
    let cachedToken = process.env.MONITOR_TOKEN || null;

    async function readOnce(prevReading) {
        const elapsedSec = prevReading ? (Date.now() - prevReading.time.getTime()) / 1000 : 0;
        const reading = await collect({
            gatewayUrl: opts.gatewayUrl,
            token: cachedToken,
            previous: prevReading,
            seconds: elapsedSec,
        });
        cachedToken = reading.token;
        return reading;
    }

    if (opts.once) {
        try {
            // Ambil dua pembacaan dengan jeda intervalMs agar delta window akurat (sesuai PDF)
            previous = await readOnce(null);
            await pause();
            const reading = await readOnce(previous);
            const result = evaluate(reading, opts.limits);
            process.stdout.write(`${format(reading, result)}\n`);
            process.exitCode = result.ok ? 0 : 1;
        } catch (error) {
            process.stderr.write(`Monitor error: ${error.message}\n`);
            process.exitCode = 1;
        }
        return;
    }

    let running = true;
    const stop = () => { running = false; };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);

    while (running) {
        try {
            const reading = await readOnce(previous);
            const result = evaluate(reading, opts.limits);
            process.stdout.write(`${format(reading, result)}\n`);
            previous = reading;
        } catch (error) {
            cachedToken = null;
            process.stderr.write(`Monitor error: ${error.message}\n`);
        }
        if (!running) break;
        await pause();
    }
}

if (require.main === module) {
    main();
}

module.exports = {
    DEFAULT_LIMITS,
    collect,
    evaluate,
    format,
    limits,
    parseArgs,
    windowOf,
};
