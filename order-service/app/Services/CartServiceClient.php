<?php

namespace App\Services;

use App\Exceptions\ServiceUnavailableException;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;

class CartServiceClient
{
    private function client()
    {
        return Http::baseUrl(rtrim(config('services.cart.url'), '/'))
            ->acceptJson()
            ->connectTimeout(2)
            ->timeout((int) config('services.timeout', 5));
    }

    public function getCart(int $userId): array
    {
        $response = $this->sendRequest(
            fn () => $this->client()->get("/carts/{$userId}")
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
}
