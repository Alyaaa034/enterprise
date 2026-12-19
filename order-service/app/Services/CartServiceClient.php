<?php

namespace App\Services;

use App\Exceptions\ServiceUnavailableException;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\RequestException;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Throwable;

class CartServiceClient
{
    private const RETRYABLE_STATUS = [408, 429, 502, 503, 504];

    private function client()
    {
        return Http::baseUrl(rtrim(config('services.cart.url'), '/'))
            ->acceptJson()
            ->withHeaders($this->requestIdHeaders())
            ->connectTimeout(2)
            ->timeout((int) config('services.timeout', 5));
    }

    public function getCart(int $userId): array
    {
        $response = $this->sendRequest(
            fn () => Http::baseUrl(rtrim(config('services.cart.url'), '/'))
                ->acceptJson()
                ->withHeaders($this->requestIdHeaders())
                ->connectTimeout(1)
                ->timeout(1)
                ->retry(
                    2,
                    fn (int $attempt): int => $attempt * 100,
                    fn (Throwable $exception): bool => $this->shouldRetry($exception),
                    throw: false,
                )
                ->get("/carts/{$userId}")
        );

        if ($response->status() === 404) {
            return [
                'user_id' => $userId,
                'items' => [],
                'total_quantity' => 0,
            ];
        }

        if (!$response->successful()) {
            throw new ServiceUnavailableException(
                'Cart Service gagal mengambil keranjang.'
            );
        }

        $cart = $response->json('data');

        if (
            !is_array($cart) ||
            !isset($cart['user_id'], $cart['items']) ||
            !is_array($cart['items'])
        ) {
            throw new ServiceUnavailableException(
                'Format data keranjang tidak valid.'
            );
        }

        return $cart;
    }

    public function clearCart(int $userId): void
    {
        $response = $this->sendRequest(
            fn () => $this->client()->delete("/carts/{$userId}")
        );

        if (!$response->successful()) {
            throw new ServiceUnavailableException(
                'Cart Service gagal mengosongkan keranjang.'
            );
        }
    }

    private function sendRequest(callable $request): Response
    {
        try {
            return $request();
        } catch (ConnectionException $e) {
            throw new ServiceUnavailableException(
                'Cart Service tidak dapat dihubungi.',
                $e
            );
        }
    }

    private function requestIdHeaders(): array
    {
        if (!app()->bound('request')) {
            return [];
        }
        $requestId = request()->attributes->get('request_id');
        return is_string($requestId) && $requestId !== ''
            ? ['X-Request-Id' => $requestId]
            : [];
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
