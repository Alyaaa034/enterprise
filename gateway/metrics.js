const SECONDS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

const KNOWN_ROUTES = [
    '/catalog',
    '/health',
    '/health/circuits',
    '/health/stats',
    '/metrics',
    '/auth/login',
    '/auth/me',
    '/products',
    '/carts',
    '/orders',
    '/reviews',
];

function routeLabel(path = '/') {
    const clean = String(path).split('?')[0] || '/';
    // Cocokkan rute terpanjang lebih dulu agar /health/circuits tidak jatuh ke /health
    const sorted = [...KNOWN_ROUTES].sort((a, b) => b.length - a.length);
    for (const route of sorted) {
        if (clean === route || clean.startsWith(`${route}/`)) {
            return route;
        }
    }
    return 'other';
}

function escapeLabelValue(value) {
    return String(value)
        .replace(/\\/g, '\\\\')
        .replace(/\n/g, '\\n')
        .replace(/"/g, '\\"');
}

function labelKey(labels = {}) {
    const entries = Object.entries(labels).sort(([a], [b]) => a.localeCompare(b));
    return entries.map(([k, v]) => `${k}=${String(v)}`).join('\u0000');
}

function formatLabels(labels = {}, extra = {}) {
    const merged = { ...labels, ...extra };
    const entries = Object.entries(merged);
    if (entries.length === 0) return '';
    const parts = entries.map(([k, v]) => `${k}="${escapeLabelValue(v)}"`);
    return `{${parts.join(',')}}`;
}

function quantile(q, buckets) {
    if (!Array.isArray(buckets) || buckets.length === 0) return null;
    const norm = buckets.map((b) => (Array.isArray(b) ? { le: b[0], count: b[1] } : b));
    const total = norm[norm.length - 1]?.count ?? 0;
    if (!total) return null;
    const target = q * total;
    let prevLe = 0;
    let prevCount = 0;
    for (const { le, count } of norm) {
        if (count >= target) {
            if (!Number.isFinite(le)) {
                return prevLe;
            }
            const span = count - prevCount;
            if (span <= 0) return le;
            return prevLe + (le - prevLe) * ((target - prevCount) / span);
        }
        if (Number.isFinite(le)) {
            prevLe = le;
        }
        prevCount = count;
    }
    return prevLe;
}

function mergeBuckets(seriesList) {
    if (!seriesList || seriesList.length === 0) return [];
    const totals = new Map();
    for (const series of seriesList) {
        for (const [le, count] of series.buckets) {
            totals.set(le, (totals.get(le) ?? 0) + count);
        }
    }
    return [...totals.entries()].sort(([a], [b]) => a - b);
}

function createRegistry({ startedAt = Date.now(), now = Date.now } = {}) {
    const definitions = [];

    function counter(name, help) {
        const series = new Map();
        const metric = {
            name,
            help,
            type: 'counter',
            inc(labels = {}, delta = 1) {
                const key = labelKey(labels);
                const current = series.get(key) ?? { labels: { ...labels }, value: 0 };
                current.value += delta;
                series.set(key, current);
            },
            series: () => [...series.values()],
            render() {
                const lines = [`# HELP ${name} ${help}`, `# TYPE ${name} counter`];
                for (const item of series.values()) {
                    lines.push(`${name}${formatLabels(item.labels)} ${item.value}`);
                }
                return lines;
            },
        };
        definitions.push(metric);
        return metric;
    }

    function gauge(name, help) {
        const series = new Map();
        const metric = {
            name,
            help,
            type: 'gauge',
            set(labels = {}, value = 0) {
                const key = labelKey(labels);
                series.set(key, { labels: { ...labels }, value });
            },
            inc(labels = {}, delta = 1) {
                const key = labelKey(labels);
                const current = series.get(key) ?? { labels: { ...labels }, value: 0 };
                current.value += delta;
                series.set(key, current);
            },
            dec(labels = {}, delta = 1) {
                const key = labelKey(labels);
                const current = series.get(key) ?? { labels: { ...labels }, value: 0 };
                current.value -= delta;
                series.set(key, current);
            },
            series: () => [...series.values()],
            render() {
                const lines = [`# HELP ${name} ${help}`, `# TYPE ${name} gauge`];
                for (const item of series.values()) {
                    lines.push(`${name}${formatLabels(item.labels)} ${item.value}`);
                }
                return lines;
            },
        };
        definitions.push(metric);
        return metric;
    }

    function histogram(name, help, bounds = SECONDS) {
        const sortedBounds = [...bounds].sort((a, b) => a - b);
        const series = new Map();

        function ensure(labels = {}) {
            const key = labelKey(labels);
            let entry = series.get(key);
            if (!entry) {
                entry = {
                    labels: { ...labels },
                    counts: new Array(sortedBounds.length + 1).fill(0),
                    sum: 0,
                    count: 0,
                };
                series.set(key, entry);
            }
            return entry;
        }

        const metric = {
            name,
            help,
            type: 'histogram',
            observe(labels = {}, value = 0) {
                const entry = ensure(labels);
                entry.sum += value;
                entry.count += 1;
                for (let i = 0; i < sortedBounds.length; i += 1) {
                    if (value <= sortedBounds[i]) {
                        entry.counts[i] += 1;
                    }
                }
                entry.counts[sortedBounds.length] += 1;
            },
            series: () => [...series.values()].map((entry) => ({
                labels: entry.labels,
                sum: entry.sum,
                count: entry.count,
                buckets: [
                    ...sortedBounds.map((le, idx) => [le, entry.counts[idx]]),
                    [Infinity, entry.counts[sortedBounds.length]],
                ],
            })),
            render() {
                const lines = [`# HELP ${name} ${help}`, `# TYPE ${name} histogram`];
                for (const entry of series.values()) {
                    for (let i = 0; i < sortedBounds.length; i += 1) {
                        lines.push(
                            `${name}_bucket${formatLabels(entry.labels, { le: String(sortedBounds[i]) })} ${entry.counts[i]}`,
                        );
                    }
                    lines.push(
                        `${name}_bucket${formatLabels(entry.labels, { le: '+Inf' })} ${entry.counts[sortedBounds.length]}`,
                    );
                    lines.push(`${name}_sum${formatLabels(entry.labels)} ${entry.sum}`);
                    lines.push(`${name}_count${formatLabels(entry.labels)} ${entry.count}`);
                }
                return lines;
            },
        };
        definitions.push(metric);
        return metric;
    }

    const httpRequests = counter('gateway_http_requests_total', 'Total HTTP requests handled by gateway');
    const httpDuration = histogram('gateway_http_request_duration_seconds', 'HTTP request duration in seconds');
    const httpInFlight = gauge('gateway_http_requests_in_flight', 'Current in-flight HTTP requests');
    httpInFlight.set({}, 0);

    const upstreamRequests = counter('gateway_upstream_requests_total', 'Total upstream requests sent by gateway');
    const upstreamDuration = histogram('gateway_upstream_request_duration_seconds', 'Upstream request duration in seconds');
    const upstreamRetries = counter('gateway_upstream_retries_total', 'Total upstream retry attempts');
    const breakerTransitions = counter('gateway_breaker_transitions_total', 'Total circuit breaker state transitions');
    const breakerState = gauge('gateway_breaker_state', 'Current circuit breaker state (0=closed, 1=half_open, 2=open)');
    const uptimeGauge = gauge('gateway_uptime_seconds', 'Gateway uptime in seconds');

    function render() {
        uptimeGauge.set({}, Math.max(0, (now() - startedAt) / 1000));
        const blocks = definitions.map((metric) => metric.render().join('\n'));
        return `${blocks.join('\n')}\n`;
    }

    function stats() {
        const uptimeSeconds = Math.max(0, (now() - startedAt) / 1000);

        let httpTotal = 0;
        let httpErrors = 0;
        for (const item of httpRequests.series()) {
            httpTotal += item.value;
            if (Number(item.labels.status) >= 500) {
                httpErrors += item.value;
            }
        }
        const mergedHttp = mergeBuckets(httpDuration.series());
        const toMs = (sec) => (sec === null ? null : Math.round(sec * 1000 * 100) / 100);
        const inFlightSeries = httpInFlight.series();
        const inFlight = inFlightSeries.length > 0 ? inFlightSeries[0].value : 0;

        const byRoute = new Map();
        for (const item of httpRequests.series()) {
            const route = item.labels.route || 'other';
            const row = byRoute.get(route) ?? { route, requests: 0, serverErrors: 0 };
            row.requests += item.value;
            if (Number(item.labels.status) >= 500) {
                row.serverErrors += item.value;
            }
            byRoute.set(route, row);
        }
        const routes = [...byRoute.values()].map((row) => {
            const routeBuckets = mergeBuckets(
                httpDuration.series().filter((s) => s.labels.route === row.route),
            );
            return { ...row, p95Ms: toMs(quantile(0.95, routeBuckets)) };
        });

        const serviceNames = new Set();
        for (const item of upstreamRequests.series()) {
            if (item.labels.service) serviceNames.add(item.labels.service);
        }
        for (const item of breakerState.series()) {
            if (item.labels.service) serviceNames.add(item.labels.service);
        }

        const upstreams = {};
        for (const svc of serviceNames) {
            let total = 0;
            let errors = 0;
            let ok = 0;
            let rejected = 0;
            for (const item of upstreamRequests.series()) {
                if (item.labels.service !== svc) continue;
                total += item.value;
                if (item.labels.outcome === 'ok' || item.labels.outcome === 'http_4xx') {
                    ok += item.value;
                } else if (item.labels.outcome === 'circuit_open' || item.labels.outcome === 'rejected') {
                    rejected += item.value;
                    errors += item.value;
                } else if (item.labels.outcome) {
                    errors += item.value;
                }
            }
            const svcHist = mergeBuckets(
                upstreamDuration.series().filter((s) => s.labels.service === svc),
            );
            let retries = 0;
            for (const item of upstreamRetries.series()) {
                if (item.labels.service === svc) retries += item.value;
            }
            const stateItem = breakerState.series().find((s) => s.labels.service === svc);
            upstreams[svc] = {
                name: svc,
                total,
                errors,
                ok,
                error: errors - rejected,
                rejected,
                errorRate: total > 0 ? errors / total : 0,
                p95Ms: toMs(quantile(0.95, svcHist)),
                retries,
                breakerState: stateItem ? stateItem.value : 0,
            };
        }

        const p50Ms = toMs(quantile(0.5, mergedHttp));
        const p95Ms = toMs(quantile(0.95, mergedHttp));
        const p99Ms = toMs(quantile(0.99, mergedHttp));

        return {
            uptimeSeconds,
            inflight: inFlight,
            requests: {
                total: httpTotal,
                serverErrors: httpErrors,
            },
            latency: {
                p50Ms,
                p95Ms,
                buckets: mergedHttp.map(([le, count]) => ({
                    le: le === Infinity ? '+Inf' : le,
                    count,
                })),
            },
            routes,
            http: {
                total: httpTotal,
                errors: httpErrors,
                errorRate: httpTotal > 0 ? httpErrors / httpTotal : 0,
                p50Ms,
                p95Ms,
                p99Ms,
                inFlight,
            },
            upstreams,
        };
    }

    return {
        httpRequests,
        httpDuration,
        httpInFlight,
        upstreamRequests,
        upstreamDuration,
        upstreamRetries,
        breakerTransitions,
        breakerState,
        uptimeGauge,
        render,
        stats,
    };
}

module.exports = {
    KNOWN_ROUTES,
    SECONDS,
    createRegistry,
    mergeBuckets,
    quantile,
    routeLabel,
};
