const productModel = require('../models/productModel');
const validateImage = require('./imageValidation');

function parsePositiveId(rawId) {
    const id = Number(rawId);
    return Number.isInteger(id) && id > 0 ? id : null;
}

function validateProductPayload(body) {
    const { name, description, price, stock, image } = body ?? {};

    if (typeof name !== 'string' || name.trim() === '' || price === undefined || price === null || stock === undefined || stock === null) {
        return { error: 'Field name, price, dan stock wajib diisi' };
    }

    const numericPrice = typeof price === 'boolean' || price === '' ? NaN : Number(price);
    if (!Number.isFinite(numericPrice) || numericPrice < 0) {
        return { error: 'Field price harus berupa angka minimal 0' };
    }

    const numericStock = typeof stock === 'boolean' || stock === '' ? NaN : Number(stock);
    if (!Number.isInteger(numericStock) || numericStock < 0) {
        return { error: 'Field stock harus berupa bilangan bulat minimal 0' };
    }

    const imageError = validateImage(image);
    if (imageError) {
        return { error: imageError };
    }

    return {
        data: {
            name: name.trim(),
            description: description || null,
            price: numericPrice,
            stock: numericStock,
            image: image.trim(),
        },
    };
}

async function index(req, res) {
    try {
        const products = await productModel.getAllProducts();
        res.json({
            message: 'Berhasil mengambil data produk',
            data: products,
        });
    } catch (error) {
        res.status(500).json({
            message: 'Gagal mengambil data produk',
            error: error.message,
        });
    }
}

async function show(req, res) {
    try {
        const id = parsePositiveId(req.params.id);
        if (!id) {
            return res.status(400).json({ message: 'ID produk tidak valid' });
        }

        const product = await productModel.getProductById(id);

        if (!product) {
            return res.status(404).json({
                message: 'Produk tidak ditemukan',
            });
        }

        res.json({
            message: 'Berhasil mengambil detail produk',
            data: product,
        });
    } catch (error) {
        res.status(500).json({
            message: 'Gagal mengambil detail produk',
            error: error.message,
        });
    }
}

async function decrementStock(req, res) {
    const items = req.body?.items;

    if (
        !Array.isArray(items) ||
        items.length === 0 ||
        items.some((item) =>
            !Number.isSafeInteger(item?.product_id) ||
            item.product_id < 1 ||
            !Number.isSafeInteger(item?.quantity) ||
            item.quantity < 1
        ) ||
        new Set(items.map((item) => item.product_id)).size !== items.length
    ) {
        return res.status(422).json({
            message: 'Daftar produk dan jumlah stok tidak valid.',
        });
    }

    try {
        await productModel.decrementStock(items);
        return res.json({
            message: 'Stok produk berhasil diperbarui.',
        });
    } catch (error) {
        if (
            error.code === 'PRODUCT_NOT_FOUND' ||
            error.code === 'INSUFFICIENT_STOCK'
        ) {
            return res.status(409).json({
                message: error.message,
            });
        }

        return res.status(500).json({
            message: 'Gagal memperbarui stok produk.',
        });
    }
}

async function store(req, res) {
    const { error: validationError, data } = validateProductPayload(req.body);
    if (validationError) {
        return res.status(400).json({ message: validationError });
    }

    try {
        const product = await productModel.createProduct(data);
        res.status(201).json({
            message: 'Produk berhasil ditambahkan',
            data: product,
        });
    } catch (error) {
        res.status(500).json({
            message: 'Gagal menambahkan produk',
            error: error.message,
        });
    }
}

async function update(req, res) {
    try {
        const id = parsePositiveId(req.params.id);
        if (!id) {
            return res.status(400).json({ message: 'ID produk tidak valid' });
        }

        const { error: validationError, data } = validateProductPayload(req.body);
        if (validationError) {
            return res.status(400).json({ message: validationError });
        }

        const existing = await productModel.getProductById(id);
        if (!existing) {
            return res.status(404).json({
                message: 'Produk tidak ditemukan',
            });
        }

        const product = await productModel.updateProduct(id, data);

        res.json({
            message: 'Produk berhasil diperbarui',
            data: product,
        });
    } catch (error) {
        res.status(500).json({
            message: 'Gagal memperbarui produk',
            error: error.message,
        });
    }
}

async function destroy(req, res) {
    try {
        const id = parsePositiveId(req.params.id);
        if (!id) {
            return res.status(400).json({ message: 'ID produk tidak valid' });
        }

        const deleted = await productModel.deleteProduct(id);

        if (!deleted) {
            return res.status(404).json({
                message: 'Produk tidak ditemukan',
            });
        }

        res.json({
            message: 'Produk berhasil dihapus',
        });
    } catch (error) {
        res.status(500).json({
            message: 'Gagal menghapus produk',
            error: error.message,
        });
    }
}

module.exports = {
    index,
    show,
    decrementStock,
    store,
    update,
    destroy,
};