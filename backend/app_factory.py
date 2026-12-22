"""Flask application factory."""

from __future__ import annotations

from flask import Flask, Response, jsonify, request

from . import cloud_storage
from . import great_lakes_cache
from .config import PROJECT_ROOT, AppConfig
from .frontend_assets import asset_url
from .logbook_store import LogbookStorageError
from .media_service import MediaNotFound
from .request_security import configure_request_security
from .routes import account, environment, logbook, media, mcp_settings, pages, trip_transfers
from .storage import InvalidRevision, MediaInventoryIncomplete, MediaRequestError, RevisionConflict, Storage, create_storage
from .account_service import AccountService
from .trip_transfer_service import TripTransferService


SELF_CACHED_ENDPOINTS = {"pages.static_files"}
CACHED_MEDIA_ENDPOINTS = {"media.uploaded_file", "media.uploaded_preview_file"}


def create_app(config: AppConfig | None = None, *, storage: Storage | None = None) -> Flask:
    config = config or AppConfig.from_env()
    app = Flask(__name__, static_folder=None, template_folder=str(PROJECT_ROOT / "templates"))
    app.config.update(
        SECRET_KEY=config.secret_key,
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Strict",
        # Enabled by the production deployment once Cloudflare/Nginx enforce
        # HTTPS. Keep the default off for the documented local HTTP workflow.
        SESSION_COOKIE_SECURE=config.session_cookie_secure,
        TESTING=config.testing,
    )
    app.extensions["fish.config"] = config
    app.extensions["fish.storage"] = storage or create_storage(config)
    app.extensions["fish.account"] = AccountService(config.data_dir, config.great_lakes_api_url)
    app.extensions["fish.trip_transfers"] = TripTransferService(
        config.data_dir, app.extensions["fish.storage"], app.extensions["fish.account"], config.great_lakes_api_url
    )
    app.jinja_env.globals["asset_url"] = asset_url
    configure_request_security(app)
    _register_error_handlers(app)

    @app.after_request
    def set_cache_policy(response: Response) -> Response:
        # Uploaded media can stay in the browser cache for an hour. Shared
        # proxies must not cache it; API responses and errors remain no-store.
        if response.status_code >= 400:
            response.headers["Cache-Control"] = "no-store"
        elif request.endpoint in CACHED_MEDIA_ENDPOINTS and request.method in {"GET", "HEAD"}:
            response.headers["Cache-Control"] = "private, max-age=3600"
        elif request.endpoint not in SELF_CACHED_ENDPOINTS:
            response.headers["Cache-Control"] = "no-store"
        return response

    for module in (pages, logbook, media, environment, account, trip_transfers, mcp_settings):
        app.register_blueprint(module.blueprint)
    great_lakes_cache.configure(config.great_lakes_cache_dir or None)
    return app


def _register_error_handlers(app: Flask) -> None:
    def error(message: str, status: int, **extra) -> tuple[Response, int]:
        return jsonify({"error": message, **extra}), status

    @app.errorhandler(cloud_storage.CloudStorageError)
    def cloud_storage_error(exception: cloud_storage.CloudStorageError) -> tuple[Response, int]:
        app.logger.error("Cloud storage request failed: %s", exception)
        return error(str(exception), exception.status)

    @app.errorhandler(LogbookStorageError)
    def logbook_storage_error(exception: LogbookStorageError) -> tuple[Response, int]:
        """Keep an unreadable local database from turning the API into an HTML 500."""
        app.logger.error("Stored logbook could not be loaded: %s", exception)
        return error(str(exception), 503, databaseUnavailable=True)

    @app.errorhandler(RevisionConflict)
    def revision_conflict(exception: RevisionConflict) -> tuple[Response, int]:
        response, status = error(str(exception), 412, revisionConflict=True)
        response.headers["ETag"] = exception.current_revision
        return response, status

    @app.errorhandler(InvalidRevision)
    def invalid_revision(exception: InvalidRevision) -> tuple[Response, int]:
        return error(str(exception), 400)

    @app.errorhandler(MediaRequestError)
    def media_request_error(exception: MediaRequestError) -> tuple[Response, int]:
        return error(str(exception), 400)

    @app.errorhandler(MediaNotFound)
    def media_not_found(exception: MediaNotFound) -> tuple[Response, int]:
        return error(str(exception) or "Not found", 404)

    @app.errorhandler(MediaInventoryIncomplete)
    def media_inventory_incomplete(exception: MediaInventoryIncomplete) -> tuple[Response, int]:
        return error(str(exception), 503)
