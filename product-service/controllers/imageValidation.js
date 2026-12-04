const MAX_IMAGE_SIZE = 2 * 1024 * 1024;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const MAGIC_BYTES = [
    [0x89, 0x50, 0x4e, 0x47], // PNG
    [0xff, 0xd8, 0xff],       // JPEG
    [0x47, 0x49, 0x46, 0x38], // GIF
];

/**
 * Validasi gambar Base64 (tanpa prefix data URI): format, ukuran maks 2 MB,
 * dan magic bytes (PNG, JPEG, GIF). Mengembalikan null jika valid.
 */
function validateImage(value) {
    if (typeof value !== 'string' || value.trim() === '') {
        return 'Field image wajib diisi';
    }

    const normalized = value.trim();

    if (normalized.length % 4 !== 0 || !BASE64_PATTERN.test(normalized)) {
        return 'Field image harus berupa Base64 yang valid';
    }

    const decodedImage = Buffer.from(normalized, 'base64');

    if (decodedImage.length > MAX_IMAGE_SIZE) {
        return 'Ukuran image maksimal 2 MB';
    }

    const hasValidSignature = MAGIC_BYTES.some((signature) =>
        signature.every((byte, index) => decodedImage[index] === byte)
    );

    if (!hasValidSignature) {
        return 'Format image tidak dikenali (hanya PNG, JPEG, GIF)';
    }

    return null;
}

module.exports = validateImage;
