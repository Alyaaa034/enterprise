
import os

from flask import g, has_request_context
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

from app.exceptions import (
    ProductNotFoundError,
    ProductServiceUnavailableError,
)

PRODUCT_SERVICE_URL = os.getenv(
    "PRODUCT_SERVICE_URL",
    "http://localhost:3000",
)

# Satu sesi dipakai bersama, supaya koneksi bisa dipakai ulang.
# total=1 berarti satu pengulangan, jadi paling banyak dua percobaan.
retry = Retry(
    total=1,
    backoff_factor=0.1,
    backoff_jitter=0.1,
    status_forcelist=[408, 429, 502, 503, 504],
    allowed_methods=["GET"],
    respect_retry_after_header=True,
    raise_on_status=False,
)
session = requests.Session()
session.mount("http://", HTTPAdapter(max_retries=retry))
session.mount("https://", HTTPAdapter(max_retries=retry))


def get_product(product_id):
    """Mengambil detail produk dari Product Service."""
    url = f"{PRODUCT_SERVICE_URL.rstrip('/')}/products/{product_id}"
    headers = {}
    if has_request_context() and getattr(g, "request_id", None):
        headers["X-Request-Id"] = g.request_id

    try:
        response = session.get(url, headers=headers, timeout=1)
    except requests.RequestException as exc:
        raise ProductServiceUnavailableError(
            "Product Service tidak dapat dihubungi"
        ) from exc

    if response.status_code == 404:
        raise ProductNotFoundError(
            f"Produk dengan id {product_id} tidak ditemukan"
        )

    if response.status_code != 200:
        raise ProductServiceUnavailableError(
            f"Product Service mengembalikan status {response.status_code}"
        )

    try:
        return response.json()
    except ValueError as exc:
        raise ProductServiceUnavailableError(
            "Respons Product Service bukan JSON yang valid"
        ) from exc
