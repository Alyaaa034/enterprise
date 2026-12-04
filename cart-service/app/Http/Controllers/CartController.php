<?php

namespace App\Http\Controllers;

use App\Exceptions\CartItemNotFoundException;
use App\Exceptions\ProductNotFoundException;
use App\Http\Requests\AddCartItemRequest;
use App\Http\Requests\UpdateCartItemRequest;
use App\Services\CartService;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\RequestException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Throwable;
use UnexpectedValueException;

class CartController extends Controller
{
    public function __construct(
        private CartService $cartService
    ) {}

    public function show(int $userId): JsonResponse
    {
        try {
            return response()->json([
                'message' => 'Berhasil mengambil keranjang',
                'data' => $this->cartService->getCart($userId),
            ]);
        } catch (Throwable $e) {
            return $this->errorResponse($e, 'mengambil keranjang', ['user_id' => $userId]);
        }
    }

    public function store(AddCartItemRequest $request): JsonResponse
    {
        try {
            $data = $request->validated();
            $item = $this->cartService->addItem(
                (int) $data['user_id'],
                (int) $data['product_id'],
                (int) ($data['quantity'] ?? 1)
            );

            return response()->json([
                'message' => 'Item berhasil ditambahkan ke keranjang.',
                'data' => $item,
            ], $item->wasRecentlyCreated ? 201 : 200);
        } catch (ProductNotFoundException $e) {
            return response()->json(['message' => $e->getMessage()], 404);
        } catch (ConnectionException | RequestException | UnexpectedValueException $e) {
            return $this->errorResponse($e, 'menghubungi product-service', [], 503);
        } catch (Throwable $e) {
            return $this->errorResponse($e, 'menambahkan item');
        }
    }

    public function update(
        UpdateCartItemRequest $request,
        int $id
    ): JsonResponse {
        try {
            $existing = $this->cartService->findItem($id);
            if ($this->isForbiddenForOwner($request, (int) $existing->user_id)) {
                return response()->json([
                    'message' => 'Item ini bukan milikmu.',
                ], 403);
            }

            $data = $request->validated();
            $item = $this->cartService->updateQuantity(
                $id,
                (int) $data['quantity']
            );

            return response()->json([
                'message' => 'Jumlah item berhasil diperbarui.',
                'data' => $item,
            ]);
        } catch (CartItemNotFoundException $e) {
            return response()->json([
                'message' => $e->getMessage(),
            ], 404);
        } catch (Throwable $e) {
            return $this->errorResponse($e, 'memperbarui item', ['id' => $id]);
        }
    }

    public function destroy(Request $request, int $id): JsonResponse
    {
        try {
            $existing = $this->cartService->findItem($id);
            if ($this->isForbiddenForOwner($request, (int) $existing->user_id)) {
                return response()->json([
                    'message' => 'Item ini bukan milikmu.',
                ], 403);
            }

            $this->cartService->removeItem($id);

            return response()->json([
                'message' => 'Item berhasil dihapus.',
            ]);
        } catch (CartItemNotFoundException $e) {
            return response()->json([
                'message' => $e->getMessage(),
            ], 404);
        } catch (Throwable $e) {
            return $this->errorResponse($e, 'menghapus item', ['id' => $id]);
        }
    }

    private function isForbiddenForOwner(Request $request, int $ownerId): bool
    {
        $actorId = $request->header('X-User-Id');
        if ($actorId === null) {
            return false;
        }

        if ($request->header('X-User-Role') === 'admin') {
            return false;
        }

        return !ctype_digit((string) $actorId) || (int) $actorId !== $ownerId;
    }

    public function clear(int $userId): JsonResponse
    {
        try {
            $deleted = $this->cartService->clearCart($userId);

            return response()->json([
                'message' => 'Keranjang berhasil dikosongkan',
                'data' => ['deleted_items' => $deleted],
            ]);
        } catch (Throwable $e) {
            return $this->errorResponse($e, 'mengosongkan keranjang', ['user_id' => $userId]);
        }
    }

    private function errorResponse(
        Throwable $e,
        string $action,
        array $context = [],
        int $status = 500
    ): JsonResponse {
        Log::error("Gagal {$action}", array_merge($context, [
            'error' => $e->getMessage(),
            'file' => $e->getFile(),
            'line' => $e->getLine(),
        ]));

        $body = [
            'message' => $status === 503
                ? 'Product service tidak dapat dihubungi, coba lagi nanti.'
                : "Gagal {$action}.",
        ];

        if (config('app.debug') === true) {
            $body['error'] = $e->getMessage();
            $body['location'] = $e->getFile().':'.$e->getLine();
        }

        return response()->json($body, $status);
    }
}