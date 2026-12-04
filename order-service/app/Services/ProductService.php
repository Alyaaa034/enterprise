<?php

namespace App\Services;

use App\Exceptions\PaymentConflictException;
use App\Exceptions\ProductNotFoundException;
use App\Exceptions\ServiceUnavailableException;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Facades\Http;

class ProductService
{
    private function client(): PendingRequest
    {
        return Http::baseUrl(
            rtrim(config('services.product.url'), '/')
        )
            ->acceptJson()
            ->connectTimeout(2)
            ->timeout((int) config('services.timeout', 5));
    }

    public function getProduct(int $productId): array
    {
        try {
            $response = $this->client()->get("/products/{$productId}");
        } catch (ConnectionException $e) {
            throw new ServiceUnavailableException(
                'Product Service tidak dapat dihubungi.',
                $e
            );
        }

        if ($response->serverError() || $response->status() === 429) {
            throw new ServiceUnavailableException(
                'Product Service sedang mengalami gangguan.'
            );
        }

        if ($response->status() === 404) {
            throw new ProductNotFoundException(
                "Produk dengan ID {$productId} tidak ditemukan."
            );
        }

        if (!$response->successful()) {
            throw new ServiceUnavailableException(
                'Product Service mengembalikan respons yang tidak valid.'
            );
        }

        $product = $response->json('data');

        if (
            !is_array($product)
            || !isset($product['id'], $product['name'], $product['price'], $product['stock'])
        ) {
            throw new ServiceUnavailableException(
                'Format data produk dari Product Service tidak valid.'
            );
        }

        return $product;
    }

    public function decrementStock(array $items): void
    {
        try {
            $response = $this->client()->post('/products/stock/decrement', [
                'items' => $items,
            ]);
        } catch (ConnectionException $e) {
            throw new ServiceUnavailableException(
                'Product Service tidak dapat dihubungi untuk memperbarui stok.',
                $e
            );
        }

        if ($response->status() === 409) {
            throw new PaymentConflictException(
                $response->json('message')
                    ?? 'Stok produk tidak mencukupi untuk pembayaran ini.'
            );
        }

        if (!$response->successful()) {
            throw new ServiceUnavailableException(
                'Product Service gagal memperbarui stok.'
            );
        }
    }
}