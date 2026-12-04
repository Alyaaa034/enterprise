const pool = require('../config/db');
async function getAllProducts() {
    const [rows] = await pool.query('SELECT * FROM products ORDER BY created_at DESC');
    return rows;
}

//ambil data product berdasarkan id
async function getProductById(id) {
    const [rows] = await pool.query('SELECT * FROM products WHERE id = ?', [id]);
    return rows[0];
}

async function decrementStock(items) {
    const connection = await pool.getConnection();
    const orderedItems = [...items].sort(
        (a, b) => a.product_id - b.product_id
    );

    try {
        await connection.beginTransaction();

        for (const item of orderedItems) {
            const [result] = await connection.execute(
                'UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?',
                [item.quantity, item.product_id, item.quantity]
            );

            if (result.affectedRows !== 1) {
                const [rows] = await connection.execute(
                    'SELECT id FROM products WHERE id = ?',
                    [item.product_id]
                );
                const error = new Error(
                    rows.length
                        ? `Stok produk ID ${item.product_id} tidak mencukupi.`
                        : `Produk ID ${item.product_id} tidak ditemukan.`
                );
                error.code = rows.length
                    ? 'INSUFFICIENT_STOCK'
                    : 'PRODUCT_NOT_FOUND';
                throw error;
            }
        }

        await connection.commit();
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

//simpan product ke database
async function createProduct(product) {
    const { name, description, price, stock, image } = product;
    const [result] = await pool.query(
        'INSERT INTO products (name, description, price, stock, image) VALUES (?, ?, ?, ?, ?)',
        [name, description, price, stock, image]
    );
    return getProductById(result.insertId);
}

//update product berdasarkan id
async function updateProduct(id, product) {
    const { name, description, price, stock, image } = product;
    await pool.query(
        'UPDATE products SET name = ?, description = ?, price = ?, stock = ?, image = ? WHERE id = ?',
        [name, description, price, stock, image, id]
    );
    return getProductById(id);
}

//hapus product berdasarkan id
async function deleteProduct(id) {
    const [result] = await pool.query('DELETE FROM products WHERE id = ?', [id]);
    return result.affectedRows > 0;
}

module.exports = {
    getAllProducts,
    getProductById,
    decrementStock,
    createProduct,
    updateProduct,
    deleteProduct,
};