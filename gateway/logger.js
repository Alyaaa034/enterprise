const { config } = require('./config');
const { getContext } = require('./context');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const SECRET_FIELD = /authorization|password|secret|token|cookie|api[-_]?key/i;

function plain(value, seen = new WeakSet()) {
    if (value === null || value === undefined) return value;
    if (value instanceof Error) {
        const out = { name: value.name, message: value.message };
        if (value.code !== undefined) out.code = value.code;
        if (value.status !== undefined) out.status = value.status;
        return out;
    }
    if (typeof value !== 'object') return value;
    if (seen.has(value)) return '[Circular]';
    seen.add(value);

    if (Array.isArray(value)) {
        return value.map((item) => plain(item, seen));
    }

    const out = {};
    for (const [key, val] of Object.entries(value)) {
        if (val === undefined) continue;
        out[key] = SECRET_FIELD.test(key) ? '[disembunyikan]' : plain(val, seen);
    }
    return out;
}

function defaultSink(line) {
    process.stdout.write(`${line}\n`);
}

function createLogger({
    service = 'api-gateway',
    level = config.logLevel,
    sink = defaultSink,
    context = {},
} = {}) {
    const normalized = String(level || 'info').toLowerCase();
    const threshold = LEVELS[normalized] ?? LEVELS.info;

    function write(lvl, msg, extra) {
        if ((LEVELS[lvl] ?? LEVELS.info) < threshold) return;
        const safeExtra = extra && typeof extra === 'object' ? plain(extra) : {};
        const entry = {
            time: new Date().toISOString(),
            level: lvl,
            msg,
            service,
            ...getContext(),
            ...context,
            ...safeExtra,
        };
        sink(JSON.stringify(entry));
    }

    return {
        debug: (msg, extra) => write('debug', msg, extra),
        info: (msg, extra) => write('info', msg, extra),
        warn: (msg, extra) => write('warn', msg, extra),
        error: (msg, extra) => write('error', msg, extra),
        child: (extra) => createLogger({
            service,
            level: normalized,
            sink,
            context: { ...context, ...(extra ? plain(extra) : {}) },
        }),
    };
}

const log = createLogger();

module.exports = {
    LEVELS,
    SECRET_FIELD,
    createLogger,
    log,
    plain,
};
