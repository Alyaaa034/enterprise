import json
import logging
import os
import re
import sys
import time
import uuid
from datetime import datetime, timezone
from threading import Lock

from dotenv import load_dotenv
from flask import Flask, g, jsonify, request
from flask_cors import CORS
from werkzeug.exceptions import HTTPException

from app.database import initialize_database
from app.routes.review_routes import review_bp

VALID_ID = re.compile(r"[A-Za-z0-9._-]{8,64}")
LEVELS = {
    "DEBUG": "debug",
    "INFO": "info",
    "WARNING": "warn",
    "ERROR": "error",
    "CRITICAL": "error",
}


class JsonFormatter(logging.Formatter):
    """Satu baris JSON per log dengan requestId otomatis dari Flask g."""

    def __init__(self, service="review-service"):
        super().__init__()
        self.service = service

    def format(self, record):
        entry = {
            "time": datetime.fromtimestamp(record.created, timezone.utc)
            .isoformat(timespec="milliseconds")
            .replace("+00:00", "Z"),
            "level": LEVELS.get(record.levelname, "info"),
            "msg": record.getMessage(),
            "service": self.service,
        }
        req_id = getattr(g, "request_id", None) if request else None
        if req_id:
            entry["requestId"] = req_id
        fields = getattr(record, "fields", None)
        if isinstance(fields, dict):
            entry.update(fields)
        if record.exc_info and record.exc_info[1] is not None:
            err = record.exc_info[1]
            entry["error"] = {"name": type(err).__name__, "message": str(err)}
        return json.dumps(entry, ensure_ascii=False)

DEFAULT_CORS_ORIGINS = [
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://127.0.0.1:4173",
    "http://localhost:4173",
    "http://127.0.0.1:4174",
    "http://localhost:4174",
    "http://127.0.0.1:4175",
    "http://localhost:4175",
]


def create_app():
    """Merakit Flask app, koneksi/indeks database, CORS, routes, dan error handler."""
    load_dotenv()

    app = Flask(__name__)
    log_level_name = os.getenv("LOG_LEVEL", "INFO").upper()
    log_level = getattr(logging, log_level_name, logging.INFO)

    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter("review-service"))

    service_logger = logging.getLogger("review-service")
    service_logger.handlers = [handler]
    service_logger.setLevel(log_level)
    service_logger.propagate = False

    app.logger.handlers = [handler]
    app.logger.setLevel(log_level)
    app.logger.propagate = False

    logging.getLogger("werkzeug").setLevel(logging.WARNING)

    cors_env = os.getenv("CORS_ORIGINS", "")
    origins = [o.strip() for o in cors_env.split(",") if o.strip()] or DEFAULT_CORS_ORIGINS

    CORS(
        app,
        resources={r"/*": {"origins": origins}},
        methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization", "X-Request-Id"],
        expose_headers=["X-Request-Id"],
    )

    app.register_blueprint(review_bp)
    db_init_lock = Lock()

    @app.errorhandler(404)
    def not_found(_error):
        return jsonify({"message": "Endpoint tidak ditemukan"}), 404

    @app.errorhandler(405)
    def method_not_allowed(_error):
        return jsonify({"message": "Method tidak diizinkan"}), 405

    @app.errorhandler(Exception)
    def handle_unexpected_error(error):
        if isinstance(error, HTTPException):
            return jsonify({"message": error.description}), error.code

        service_logger.exception("Terjadi kesalahan yang tidak tertangani")
        response = {"message": "Terjadi kesalahan pada server"}

        if app.debug:
            response["error"] = str(error)

        return jsonify(response), 500

    @app.before_request
    def attach_request_context():
        incoming = request.headers.get("X-Request-Id", "")
        g.request_id = incoming if VALID_ID.fullmatch(incoming) else str(uuid.uuid4())
        g.start_time = time.perf_counter()

    @app.before_request
    def ensure_review_database_initialized():
        if request.endpoint in (None, "reviews.health_check"):
            return

        with db_init_lock:
            if app.extensions.get("review_database_initialized"):
                return

            initialize_database()
            app.extensions["review_database_initialized"] = True

    @app.after_request
    def log_request_and_attach_header(response):
        req_id = getattr(g, "request_id", None)
        if req_id:
            response.headers["X-Request-Id"] = req_id
        start = getattr(g, "start_time", None)
        duration_ms = round((time.perf_counter() - start) * 1000, 2) if start else 0
        py_level = (
            logging.DEBUG
            if request.path == "/health"
            else logging.ERROR
            if response.status_code >= 500
            else logging.WARNING
            if response.status_code >= 400
            else logging.INFO
        )
        service_logger.log(
            py_level,
            "http request",
            extra={
                "fields": {
                    "method": request.method,
                    "path": request.path,
                    "status": response.status_code,
                    "durationMs": duration_ms,
                }
            },
        )
        return response

    return app
