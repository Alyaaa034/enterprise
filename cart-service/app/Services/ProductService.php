<?php

namespace App\Services;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\RequestException;
use Illuminate\Support\Facades\Http;
use Throwable;
use UnexpectedValueException;

class ProductService
{
    private const RETRYABLE_STATUS = [408, 429, 502, 503, 504];

    public function getProduct(int $productId): ?array
    {
        $response = Http::baseUrl(rtrim(config('services.product.url'), '/'))
            ->acceptJson()
            ->connectTimeout(1)
            ->timeout(1)
            ->retry(
                2,
                fn (int $attempt): int => $attempt * 100,
                fn (Throwable $exception): bool => $this->shouldRetry($exception),
                throw: false,
            )
            ->get("/products/{$productId}");

        if ($response->notFound()) {
            return null;
        }

        $response->throw();

        $product = $response->json('data');
        if (!is_array($product)) {
            throw new UnexpectedValueException(
                "Respons product service untuk id {$productId} tidak memiliki data produk yang valid."
            );
        }

        return $product;
    }

    private function shouldRetry(Throwable $exception): bool
    {
        if ($exception instanceof ConnectionException) {
            return true;
        }

        return $exception instanceof RequestException
            && in_array($exception->response->status(), self::RETRYABLE_STATUS, true);
    }
}