import logging
import os
from threading import Lock

from dotenv import load_dotenv
from flask import Flask, jsonify, request
from flask_cors import CORS
from werkzeug.exceptions import HTTPException

from app.database import initialize_database
from app.routes.review_routes import review_bp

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
    app.logger.setLevel(logging.INFO)

    cors_env = os.getenv("CORS_ORIGINS", "")
    origins = [o.strip() for o in cors_env.split(",") if o.strip()] or DEFAULT_CORS_ORIGINS

    CORS(
        app,
        resources={r"/*": {"origins": origins}},
        methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization"],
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

        logging.exception("Terjadi kesalahan yang tidak tertangani")
        response = {"message": "Terjadi kesalahan pada server"}

        if app.debug:
            response["error"] = str(error)

        return jsonify(response), 500

    @app.before_request
    def ensure_review_database_initialized():
        if request.endpoint in (None, "reviews.health_check"):
            return

        with db_init_lock:
            if app.extensions.get("review_database_initialized"):
                return

            initialize_database()
            app.extensions["review_database_initialized"] = True

    return app
