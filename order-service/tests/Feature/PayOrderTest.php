<?php

namespace Tests\Feature;

use App\Models\Order;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class PayOrderTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        config(['services.product.url' => 'http://product.test']);
    }

    public function test_payment_decrements_stock_before_marking_order_paid(): void
    {
        Http::fake([
            '*' => Http::response([
                'message' => 'Stok produk berhasil diperbarui.',
            ], 200),
        ]);
        $order = $this->createPendingOrder();

        $response = $this->patchJson("/orders/{$order->id}/pay");

        $response->assertOk()
            ->assertJsonPath('data.status', 'PAID');
        $this->assertDatabaseHas('orders', [
            'id' => $order->id,
            'status' => 'PAID',
        ]);
        Http::assertSent(fn (Request $request) =>
            $request->url() === 'http://product.test/products/stock/decrement'
            && $request->method() === 'POST'
            && $request->data()['items'] === [[
                'product_id' => 17,
                'quantity' => 2,
            ]]
        );
    }

    public function test_insufficient_stock_keeps_order_pending(): void
    {
        Http::fake([
            '*' => Http::response([
                'message' => 'Stok produk ID 17 tidak mencukupi.',
            ], 409),
        ]);
        $order = $this->createPendingOrder();

        $response = $this->patchJson("/orders/{$order->id}/pay");

        $response->assertStatus(409)
            ->assertJsonPath(
                'message',
                'Stok produk ID 17 tidak mencukupi.'
            );
        $this->assertDatabaseHas('orders', [
            'id' => $order->id,
            'status' => 'PENDING',
        ]);
    }

    public function test_paid_order_cannot_decrement_stock_again(): void
    {
        Http::fake();
        $order = $this->createPendingOrder();
        $order->update(['status' => 'PAID']);

        $response = $this->patchJson("/orders/{$order->id}/pay");

        $response->assertStatus(409);
        Http::assertNothingSent();
    }

    private function createPendingOrder(): Order
    {
        $order = Order::create([
            'user_id' => '1',
            'total_amount' => 120000,
            'status' => 'PENDING',
        ]);
        $order->items()->create([
            'product_id' => 17,
            'product_name' => 'Laptop',
            'unit_price' => 60000,
            'quantity' => 2,
            'subtotal' => 120000,
        ]);

        return $order;
    }
}
