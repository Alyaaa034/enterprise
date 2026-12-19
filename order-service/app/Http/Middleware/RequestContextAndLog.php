<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;

class RequestContextAndLog
{
    private const VALID_ID = '/^[A-Za-z0-9._-]{8,64}\z/';

    private const LEVELS = [
        'debug' => 10,
        'info' => 20,
        'warn' => 30,
        'error' => 40,
    ];

    public function handle(Request $request, Closure $next): Response
    {
        $incoming = (string) $request->header('X-Request-Id', '');
        $requestId = preg_match(self::VALID_ID, $incoming) === 1
            ? $incoming
            : (string) Str::uuid();

        $request->attributes->set('request_id', $requestId);
        Log::withContext(['requestId' => $requestId]);
        $start = hrtime(true);

        /** @var Response $response */
        $response = $next($request);
        $response->headers->set('X-Request-Id', $requestId);

        $durationMs = round((hrtime(true) - $start) / 1_000_000, 2);
        $status = $response->getStatusCode();
        $path = '/' . ltrim($request->path(), '/');

        $level = ($path === '/health' || $path === '/up')
            ? 'debug'
            : ($status >= 500 ? 'error' : ($status >= 400 ? 'warn' : 'info'));

        $this->emitLog($level, 'http request', [
            'requestId' => $requestId,
            'method' => $request->method(),
            'path' => $path,
            'status' => $status,
            'durationMs' => $durationMs,
        ]);

        return $response;
    }

    private function emitLog(string $level, string $msg, array $extra): void
    {
        $minName = strtolower((string) env('LOG_LEVEL', 'info'));
        $min = self::LEVELS[$minName] ?? self::LEVELS['info'];
        if ((self::LEVELS[$level] ?? self::LEVELS['info']) < $min) {
            return;
        }

        $entry = array_merge([
            'time' => gmdate('Y-m-d\TH:i:s\Z'),
            'level' => $level,
            'msg' => $msg,
            'service' => 'order-service',
        ], $extra);

        $stream = @fopen('php://stderr', 'wb');
        if ($stream !== false) {
            @fwrite($stream, json_encode($entry, JSON_UNESCAPED_SLASHES) . "\n");
            @fclose($stream);
        }
    }
}
