const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { log: defaultLog } = require('./logger');
const { findUser } = require('./users');

const DEFAULT_ISSUER = 'toko-gateway';
const DUMMY_HASH = bcrypt.hashSync('password-palsu', 10);

function createAuth({ jwtSecret, expiresIn = '15m', issuer = DEFAULT_ISSUER, log = defaultLog } = {}) {
    if (!jwtSecret) {
        throw new Error('JWT_SECRET belum diisi. Isi dulu di file .env, lalu jalankan ulang gateway.');
    }

    async function login(req, res) {
        const { username, password } = req.body ?? {};

        if (typeof username !== 'string' || typeof password !== 'string') {
            return res.status(400).json({ message: 'Username dan password wajib diisi' });
        }

        const user = findUser(username);
        const passwordOk = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);

        if (!user || !passwordOk) {
            log.warn('login gagal', { ip: req.ip });
            return res.status(401).json({ message: 'Username atau password salah' });
        }

        log.info('login berhasil', { userId: user.id, role: user.role, ip: req.ip });
        const token = jwt.sign({ role: user.role, name: user.name }, jwtSecret, {
            algorithm: 'HS256',
            subject: String(user.id),
            issuer,
            expiresIn,
        });

        return res.json({
            message: 'Login berhasil',
            data: {
                token,
                user: { id: user.id, name: user.name, role: user.role },
            },
        });
    }

    function authenticate(req, res, next) {
        req.user = null;
        req.authError = null;

        const [scheme, token] = (req.get('authorization') ?? '').split(' ');
        if (scheme?.toLowerCase() !== 'bearer' || !token) {
            return next();
        }

        try {
            const payload = jwt.verify(token, jwtSecret, {
                algorithms: ['HS256'],
                issuer,
            });
            const id = Number(payload.sub);
            if (!Number.isInteger(id)) {
                throw new Error('sub bukan angka');
            }
            req.user = { id, role: payload.role, name: payload.name };
        } catch (error) {
            req.authError = error.name === 'TokenExpiredError' ? 'expired' : 'invalid';
        }

        return next();
    }

    function rejectUnauthenticated(req, res) {
        const messages = {
            expired: 'Sesi sudah berakhir, silakan login lagi',
            invalid: 'Token tidak valid',
        };

        return res
            .set('WWW-Authenticate', 'Bearer')
            .status(401)
            .json({ message: messages[req.authError] ?? 'Silakan login terlebih dahulu' });
    }

    return { login, authenticate, rejectUnauthenticated };
}

module.exports = { createAuth, DEFAULT_ISSUER };
