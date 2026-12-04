<?php

namespace App\Http\Requests;

class ListUserOrdersRequest extends ApiFormRequest
{
    // Aturan validasi parameter daftar pesanan.
    public function rules(): array
    {
        return [
            'status' => [
                'sometimes',
                'string',
                'in:PENDING,PAID',
            ],
        ];
    }

    // Pesan validasi dalam Bahasa Indonesia.
    public function messages(): array
    {
        return [
            'status.string' => 'Status pesanan harus berupa teks.',
            'status.in' => 'Status hanya boleh PENDING atau PAID.',
        ];
    }
}
