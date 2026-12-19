const { log: defaultLog } = require('./logger');
const { routeLabel } = require('./metrics');

const INTERNAL = /^\/(metrics$|health\/)/;

function createAccessLog({ log = defaultLog, metrics } = {}) {
    return function accessLog(request, response, next) {
        const path = (request.originalUrl || request.url || '/').split('?')[0];
        const route = routeLabel(path);
        const isInternal = INTERNAL.test(path);
        const start = process.hrtime.bigint();
        let recorded = false;

        if (!isInternal && metrics) {
            metrics.httpInFlight.inc();
        }

        response.on('close', () => {
            if (recorded) return;
            recorded = true;

            if (!isInternal && metrics) {
                metrics.httpInFlight.dec();
            }

            const durationSec = Number(process.hrtime.bigint() - start) / 1e9;
            const durationMs = Math.round(durationSec * 1000 * 100) / 100;
            const status = response.writableFinished ? response.statusCode : 499;

            if (!isInternal && metrics) {
                metrics.httpRequests.inc({
                    method: request.method,
                    route,
                    status: String(status),
                });
                metrics.httpDuration.observe({ method: request.method, route }, durationSec);
            }

            let level = 'info';
            if (isInternal) level = 'debug';
            else if (status >= 500) level = 'error';
            else if (status >= 400) level = 'warn';

            log[level]('http request', {
                requestId: request.id,
                method: request.method,
                path,
                route,
                status,
                durationMs,
                userId: request.user?.id ?? null,
                ip: request.ip,
            });
        });

        next();
    };
}

module.exports = { INTERNAL, createAccessLog };
