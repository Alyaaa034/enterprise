const { CircuitOpenError } = require('./failures');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Full jitter: jeda dipilih acak antara 0 dan batas atas yang naik dua kali lipat
// setiap percobaan, tetapi tidak melewati capMs.
function backoffDelay(attempt, { baseMs, capMs }, random = Math.random) {
    const ceiling = Math.min(capMs, baseMs * 2 ** attempt);
    return Math.floor(random() * ceiling);
}

// Menjalankan task, dan mengulanginya kalau gagal dengan alasan yang layak diulang.
async function retry(
    task,
    {
        retries,
        baseMs,
        capMs,
        budgetMs = Infinity,
        shouldRetry = () => true,
        onRetry,
        random = Math.random,
        wait = sleep,
        now = Date.now,
    },
) {
    const deadline = now() + budgetMs;

    for (let attempt = 0; ; attempt += 1) {
        try {
            return await task({ attempt, remainingMs: deadline - now() });
        } catch (error) {
            if (attempt >= retries || !shouldRetry(error)) {
                throw error;
            }

            let delay = backoffDelay(attempt, { baseMs, capMs }, random);
            if (error.retryAfterMs !== undefined) {
                delay = Math.max(delay, error.retryAfterMs);
            }

            if (delay >= deadline - now()) {
                throw error;
            }

            onRetry?.({ attempt: attempt + 1, delayMs: delay, error });
            await wait(delay);
        }
    }
}

// Circuit breaker dengan tiga keadaan: closed, open, half-open.
function createBreaker({
    name,
    failureThreshold = 5,
    resetMs = 10_000,
    isFailure = () => true,
    onStateChange,
    now = Date.now,
}) {
    let state = 'closed';
    let failures = 0;
    let openedAt = 0;
    let probing = false; // Hanya izinkan satu request percobaan saat half-open

    const retryAfterMs = () => Math.max(0, openedAt + resetMs - now());

    function setState(next) {
        if (next === state) return;
        const from = state;
        state = next;
        onStateChange?.({ name, from, to: next, failures });
    }

    function open() {
        openedAt = now();
        probing = false;
        setState('open');
    }

    function tryAcquire() {
        if (state === 'open') {
            if (retryAfterMs() > 0) return false;
            probing = false;
            setState('half-open');
        }
        if (state === 'half-open') {
            if (probing) return false;
            probing = true;
        }
        return true;
    }

    function recordSuccess() {
        // Jawaban terlambat dari request lama tidak boleh menutup breaker yang sedang open.
        if (state === 'open') return;
        failures = 0;
        probing = false;
        setState('closed');
    }

    function recordFailure() {
        if (state === 'half-open') return open();
        if (state === 'closed' && ++failures >= failureThreshold) open();
    }

    // Kembalikan jatah percobaan jika request half-open dibatalkan sebelum ada hasil.
    function release() {
        if (state === 'half-open') probing = false;
    }

    async function execute(task) {
        if (!tryAcquire()) throw new CircuitOpenError(name, retryAfterMs());
        try {
            const result = await task();
            recordSuccess();
            return result;
        } catch (error) {
            if (isFailure(error)) recordFailure();
            else release();
            throw error;
        }
    }

    const snapshot = () => ({
        name,
        state,
        failures,
        retryAfterMs: state === 'open' ? retryAfterMs() : 0,
    });

    return { name, tryAcquire, recordSuccess, recordFailure, release, execute, snapshot };
}

module.exports = { sleep, backoffDelay, retry, createBreaker };
