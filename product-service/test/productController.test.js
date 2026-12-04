const assert = require('node:assert/strict');
const { afterEach, describe, it } = require('node:test');

const productModel = require('../models/productModel');
const productController = require('../controllers/productController');

const VALID_PNG_BASE64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

function mockResponse() {
    const res = {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        },
    };
    return res;
}

const originals = {
    getProductById: productModel.getProductById,
    createProduct: productModel.createProduct,
    updateProduct: productModel.updateProduct,
    deleteProduct: productModel.deleteProduct,
    decrementStock: productModel.decrementStock,
};

afterEach(() => {
    Object.assign(productModel, originals);
});

describe('productController CRUD, image validation, and stock decrement', () => {
    it('rejects invalid product IDs with 400 on show, update, and destroy', async () => {
        for (const handler of [productController.show, productController.update, productController.destroy]) {
            const res = mockResponse();
            await handler({ params: { id: 'abc' }, body: {} }, res);
            assert.equal(res.statusCode, 400);
            assert.equal(res.body.message, 'ID produk tidak valid');
        }
    });

    it('rejects non-image base64 payload (invalid magic bytes) on store', async () => {
        const res = mockResponse();
        const notAnImageBase64 = Buffer.from('hello world').toString('base64');

        await productController.store({
            body: {
                name: 'Keyboard',
                price: 500000,
                stock: 10,
                image: notAnImageBase64,
            },
        }, res);

        assert.equal(res.statusCode, 400);
        assert.match(res.body.message, /PNG, JPEG, GIF/);
    });

    it('creates product including stock and trimmed fields', async () => {
        let received;
        productModel.createProduct = async (payload) => {
            received = payload;
            return { id: 1, ...payload };
        };

        const res = mockResponse();
        await productController.store({
            body: {
                name: '  Keyboard Pro  ',
                description: 'Mechanical',
                price: 500000,
                stock: 15,
                image: VALID_PNG_BASE64,
            },
        }, res);

        assert.equal(res.statusCode, 201);
        assert.equal(received.name, 'Keyboard Pro');
        assert.equal(received.stock, 15);
        assert.equal(res.body.data.stock, 15);
    });

    it('updates product including stock and image', async () => {
        let updatedPayload;
        productModel.getProductById = async () => ({ id: 2, name: 'Old' });
        productModel.updateProduct = async (id, payload) => {
            updatedPayload = { id, ...payload };
            return updatedPayload;
        };

        const res = mockResponse();
        await productController.update({
            params: { id: '2' },
            body: {
                name: 'Mouse Gaming',
                price: 250000,
                stock: 8,
                image: VALID_PNG_BASE64,
            },
        }, res);

        assert.equal(res.statusCode, 200);
        assert.equal(updatedPayload.stock, 8);
        assert.equal(updatedPayload.image, VALID_PNG_BASE64);
    });

    it('validates and executes atomic stock decrement', async () => {
        const invalidRes = mockResponse();
        await productController.decrementStock({ body: { items: [] } }, invalidRes);
        assert.equal(invalidRes.statusCode, 422);

        productModel.decrementStock = async () => {
            const err = new Error('Stok produk ID 1 tidak mencukupi.');
            err.code = 'INSUFFICIENT_STOCK';
            throw err;
        };
        const conflictRes = mockResponse();
        await productController.decrementStock({
            body: { items: [{ product_id: 1, quantity: 99 }] },
        }, conflictRes);
        assert.equal(conflictRes.statusCode, 409);

        productModel.decrementStock = async () => {};
        const okRes = mockResponse();
        await productController.decrementStock({
            body: { items: [{ product_id: 1, quantity: 2 }] },
        }, okRes);
        assert.equal(okRes.statusCode, 200);
    });
});
