const express = require('express');

const READ = ['GET'];
const WRITE = ['POST', 'PUT', 'PATCH', 'DELETE'];
const ALL = [...READ, ...WRITE];

// Aturan akses (default deny: rute di luar daftar ini ditolak dengan 404).
const rules = [
    // Publik: katalog produk dan ulasan produk
    { methods: READ, path: /^\/products(\/\d+)?$/, access: 'public' },
    { methods: READ, path: /^\/reviews\/product\/\d+$/, access: 'public' },

    // Admin: lihat keadaan circuit breaker, statistik, metrik, dan tulis/ubah/hapus produk
    { methods: READ, path: /^\/health\/circuits$/, access: 'admin' },
    { methods: READ, path: /^\/health\/stats$/, access: 'admin' },
    { methods: READ, path: /^\/metrics$/, access: 'admin' },
    { methods: WRITE, path: /^\/products(\/\d+)?$/, access: 'admin' },

    // Login + kepemilikan (admin dikecualikan)
    { methods: ['POST'], path: /^\/reviews$/, access: 'login', ownerInBody: 'user_id' },
    { methods: ['POST'], path: /^\/carts$/, access: 'login', ownerInBody: 'user_id' },
    { methods: ALL, path: /^\/carts\/(\d+)$/, access: 'login', ownerInPath: 1 },
    { methods: ['POST'], path: /^\/orders$/, access: 'login', ownerInBody: 'user_id' },
    { methods: READ, path: /^\/orders\/user\/(\d+)$/, access: 'login', ownerInPath: 1 },

    // Login wajib; kepemilikan objek diperiksa oleh service tujuan
    { methods: ['PUT', 'DELETE'], path: /^\/reviews\/[A-Za-z0-9]+$/, access: 'login' },
    { methods: ALL, path: /^\/carts\/items\/\d+$/, access: 'login' },
    { methods: ALL, path: /^\/orders\/\d+(\/pay)?$/, access: 'login' },
];

const parseJson = express.json({ limit: '100kb' });
const readBody = (req, res) =>
    new Promise((resolve, reject) => {
        parseJson(req, res, (error) => (error ? reject(error) : resolve()));
    });

function createAuthorize(rejectUnauthenticated) {
    return async function authorize(req, res, next) {
        let match = null;
        const rule = rules.find((candidate) => {
            if (!candidate.methods.includes(req.method)) return false;
            match = candidate.path.exec(req.path);
            return match !== null;
        });

        if (!rule) {
            return res.status(404).json({ message: 'Rute tidak ditemukan' });
        }

        if (rule.access === 'public') {
            return next();
        }

        if (!req.user) {
            return rejectUnauthenticated(req, res);
        }

        if (rule.access === 'admin' && req.user.role !== 'admin') {
            return res.status(403).json({ message: 'Hanya admin yang boleh melakukan ini' });
        }

        if (req.user.role !== 'admin' && (rule.ownerInPath || rule.ownerInBody)) {
            let ownerId;

            if (rule.ownerInPath) {
                ownerId = Number(match[rule.ownerInPath]);
            } else {
                try {
                    await readBody(req, res);
                } catch (error) {
                    const tooLarge = error.status === 413;
                    return res.status(tooLarge ? 413 : 400).json({
                        message: tooLarge
                            ? 'Body request terlalu besar'
                            : 'Body request harus berupa JSON yang valid',
                    });
                }

                const value = req.body?.[rule.ownerInBody];
                if (value === undefined) {
                    return res.status(400).json({ message: `${rule.ownerInBody} wajib diisi` });
                }
                ownerId = Number(value);
            }

            if (ownerId !== req.user.id) {
                return res.status(403).json({ message: 'Kamu tidak boleh mengakses data milik user lain' });
            }
        }

        return next();
    };
}

module.exports = { createAuthorize, rules };
