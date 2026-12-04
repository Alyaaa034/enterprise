<?php

namespace App\Http\Controllers;

use App\Exceptions\CheckoutConflictException;
use App\Exceptions\PaymentConflictException;
use App\Exceptions\ProductNotFoundException;
use App\Exceptions\ServiceUnavailableException;
use App\Http\Requests\CreateOrderRequest;
use App\Http\Requests\ListUserOrdersRequest;
use App\Services\OrderQueryService;
use App\Services\OrderService;
use App\Services\PaymentService;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Throwable;

class OrderController extends Controller
{
    public function __construct(
        private OrderService $orderService,
        private OrderQueryService $orderQueryService,
        private PaymentService $paymentService
    ) {}

    // Membuat pesanan berdasarkan isi keranjang pengguna.
    public function store(CreateOrderRequest $request): JsonResponse
    {
        $userId = (int) $request->validated()['user_id'];

        try {
            $order = $this->orderService->createFromCart($userId);

            return response()->json([
                'message' => 'Pesanan berhasil dibuat.',
                'data' => $order,
            ], 201);

        } catch (CheckoutConflictException | ProductNotFoundException $e) {
            Log::warning('Checkout ditolak.', [
                'user_id' => $userId,
                'reason' => $e->getMessage(),
            ]);

            return response()->json([
                'message' => $e->getMessage(),
            ], 409);

        } catch (ServiceUnavailableException $e) {
            return $this->errorResponse($e, 'membuat pesanan', 503, [
                'user_id' => $userId,
            ]);

        } catch (Throwable $e) {
            return $this->errorResponse($e, 'membuat pesanan', 500, [
                'user_id' => $userId,
            ]);
        }
    }

    // Mengambil daftar pesanan milik pengguna.
    public function indexByUser(
        ListUserOrdersRequest $request,
        string $userId
    ): JsonResponse {
        if (!ctype_digit($userId) || (int) $userId < 1) {
            return response()->json([
                'message' => 'Pengguna tidak valid.',
            ], 404);
        }

        try {
            $orders = $this->orderQueryService->listForUser(
                (int) $userId,
                $request->validated('status')
            );

            return response()->json([
                'message' => 'Daftar pesanan berhasil diambil.',
                'data' => $orders,
            ], 200);
        } catch (Throwable $e) {
            return $this->errorResponse($e, 'mengambil daftar pesanan', 500, [
                'user_id' => $userId,
            ]);
        }
    }

    // Mengambil detail pesanan berdasarkan ID.
    public function show(Request $request, string $id): JsonResponse
    {
        if (!ctype_digit($id) || (int) $id < 1) {
            return response()->json([
                'message' => 'Pesanan tidak ditemukan.',
            ], 404);
        }

        try {
            $order = $this->orderQueryService->findById((int) $id);

            if (!$order) {
                return response()->json([
                    'message' => 'Pesanan tidak ditemukan.',
                ], 404);
            }

            if ($this->isForbiddenForOwner($request, (string) $order->user_id)) {
                return response()->json([
                    'message' => 'Pesanan ini bukan milikmu.',
                ], 403);
            }

            return response()->json([
                'message' => 'Detail pesanan berhasil diambil.',
                'data' => $order,
            ], 200);
        } catch (Throwable $e) {
            return $this->errorResponse($e, 'mengambil detail pesanan', 500, [
                'order_id' => $id,
            ]);
        }
    }

    // Memproses pembayaran pesanan.
    public function pay(Request $request, string $id): JsonResponse
    {
        if (!ctype_digit($id) || (int) $id < 1) {
            return response()->json([
                'message' => 'Pesanan tidak ditemukan.',
            ], 404);
        }

        try {
            $existing = $this->orderQueryService->findById((int) $id);
            if (!$existing) {
                return response()->json([
                    'message' => 'Pesanan tidak ditemukan.',
                ], 404);
            }

            if ($this->isForbiddenForOwner($request, (string) $existing->user_id)) {
                return response()->json([
                    'message' => 'Pesanan ini bukan milikmu.',
                ], 403);
            }

            $order = $this->paymentService->pay((int) $id);

            return response()->json([
                'message' => 'Pembayaran pesanan berhasil.',
                'data' => $order,
            ], 200);
        } catch (ModelNotFoundException $e) {
            return response()->json([
                'message' => 'Pesanan tidak ditemukan.',
            ], 404);
        } catch (PaymentConflictException $e) {
            Log::warning('Pembayaran ditolak.', [
                'order_id' => $id,
                'reason' => $e->getMessage(),
            ]);

            return response()->json([
                'message' => $e->getMessage(),
            ], 409);
        } catch (ServiceUnavailableException $e) {
            return $this->errorResponse($e, 'memproses pembayaran', 503, [
                'order_id' => $id,
            ]);
        } catch (Throwable $e) {
            return $this->errorResponse($e, 'memproses pembayaran', 500, [
                'order_id' => $id,
            ]);
        }
    }

    private function isForbiddenForOwner(Request $request, string $ownerId): bool
    {
        $actorId = $request->header('X-User-Id');
        if ($actorId === null) {
            return false;
        }

        if ($request->header('X-User-Role') === 'admin') {
            return false;
        }

        return !ctype_digit((string) $actorId) || (string) ((int) $actorId) !== $ownerId;
    }

    private function errorResponse(
        Throwable $e,
        string $action,
        int $status,
        array $context = []
    ): JsonResponse {
        Log::error("Gagal {$action}.", array_merge($context, [
            'error' => $e->getMessage(),
            'exception' => $e::class,
            'file' => $e->getFile(),
            'line' => $e->getLine(),
        ]));

        $body = [
            'message' => $status === 503
                ? $e->getMessage()
                : "Terjadi kesalahan saat {$action}.",
        ];

        if (config('app.debug') === true) {
            $body['error'] = $e->getMessage();
            $body['location'] = $e->getFile().':'.$e->getLine();
        }

        return response()->json($body, $status);
    }
}

