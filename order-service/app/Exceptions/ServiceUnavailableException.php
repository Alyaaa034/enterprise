<?php

namespace App\Exceptions;

use RuntimeException;
use Throwable;

/**
 * Dilempar saat service eksternal (Cart/Product Service) tidak dapat dihubungi atau membalas 5xx.
 */
class ServiceUnavailableException extends RuntimeException
{
    public function __construct(string $message, ?Throwable $previous = null)
    {
        parent::__construct($message, 0, $previous);
    }
}
