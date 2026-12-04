import logging
import os

from app import create_app
from app.database import initialize_database

app = create_app()

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)

    initialize_database()
    app.extensions["review_database_initialized"] = True

    host = os.getenv("HOST", "0.0.0.0")
    port = int(os.getenv("PORT", "3002"))
    debug = os.getenv("FLASK_DEBUG", "0") == "1"

    app.run(host=host, port=port, debug=debug)
