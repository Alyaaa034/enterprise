<?php

namespace App\Http\Requests;

class CreateOrderRequest extends ApiFormRequest
{
    public function rules(): array
    {
        return [
            'user_id' => [
                'required',
                'integer',
                'min:1',
            ],
        ];
    }

    public function messages(): array
    {
        return [
            'user_id.required' => 'User ID wajib diisi.',
            'user_id.integer' => 'User ID harus berupa bilangan bulat.',
            'user_id.min' => 'User ID minimal 1.',
        ];
    }
}
