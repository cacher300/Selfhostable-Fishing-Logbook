"""Account authentication and private friend-sharing API client."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import secrets
import threading
import time
from io import BytesIO
from pathlib import Path
from typing import Callable
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


USER_AGENT = "FishingLogbook/1.0 (+account; desktop)"
REQUEST_TIMEOUT_SECONDS = 120
AccountTransport = Callable[[str, str, dict[str, str], bytes | None], tuple[int, dict[str, str], bytes]]


class AccountError(RuntimeError):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


class AccountRemoteError(RuntimeError):
    def __init__(self, status: int, message: str, payload: dict | None = None):
        super().__init__(message)
        self.status = status
        self.payload = payload or {}


def urllib_transport(method: str, url: str, headers: dict[str, str], body: bytes | None):
    req = Request(url, data=body, headers=headers, method=method)
    try:
        with urlopen(req, timeout=REQUEST_TIMEOUT_SECONDS) as response:
            return response.status, {key.lower(): value for key, value in response.headers.items()}, response.read()
    except HTTPError as error:
        with error:
            return error.code, {key.lower(): value for key, value in (error.headers or {}).items()}, error.read()
    except (URLError, TimeoutError, OSError) as error:
        raise AccountRemoteError(0, "Could not reach the account service. Check the internet connection and try again.") from error


def _atomic_write(path: Path, content: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{secrets.token_hex(8)}.tmp")
    try:
        with temporary.open("xb") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    except BaseException:
        temporary.unlink(missing_ok=True)
        raise


class AccountService:
    """Owns the account token and short-lived OAuth state, never the logbook."""

    def __init__(self, data_dir: Path, server_url: str, *, transport: AccountTransport = urllib_transport):
        # Keep existing private account files in place so sign-in survives updates.
        self.directory = Path(data_dir) / "sync"
        self.server_url = server_url.rstrip("/")
        self.transport = transport
        self._token_path = self.directory / "account-token"
        self._oauth_path = self.directory / "account-oauth-flows.json"
        self._lock = threading.RLock()

    def _read_token(self) -> str:
        try:
            return self._token_path.read_text(encoding="utf-8").strip()
        except FileNotFoundError:
            return ""

    def _write_token(self, token: str | None) -> None:
        if token:
            _atomic_write(self._token_path, token.encode("utf-8"))
        else:
            self._token_path.unlink(missing_ok=True)

    def _read_flows(self) -> dict:
        try:
            value = json.loads(self._oauth_path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}
        except (OSError, ValueError) as error:
            raise AccountError("The pending account sign-in cannot be read. Start again to sign in.", 409) from error
        return value if isinstance(value, dict) else {}

    def _change_flows(self, change):
        with self._lock:
            flows = self._read_flows()
            result = change(flows)
            _atomic_write(self._oauth_path, json.dumps(flows).encode("utf-8"))
            return result

    def _json_request(self, method: str, url: str, *, token: str = "", body: dict | None = None) -> dict:
        headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        payload = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8") if body is not None else None
        if payload is not None:
            headers["Content-Type"] = "application/json"
        try:
            status, _headers, content = self.transport(method, url, headers, payload)
        except AccountRemoteError:
            raise
        except Exception as error:  # transport adapters may use different network exceptions
            raise AccountRemoteError(0, "Could not reach the account service. Check the internet connection and try again.") from error
        try:
            result = json.loads(content or b"{}")
        except (ValueError, UnicodeDecodeError) as error:
            raise AccountRemoteError(502, "The account service sent an unreadable response.") from error
        if not isinstance(result, dict):
            raise AccountRemoteError(502, "The account service sent an unreadable response.")
        if status not in {200, 201, 202}:
            if url.endswith("/password-token") and status == 404:
                raise AccountError("The account service needs an update to support password sign-in.", 503)
            raise AccountRemoteError(status, str(result.get("error_description") or result.get("error") or f"The account service returned HTTP {status}."), result)
        return result

    def _account_request(self, method: str, path: str, *, token: str = "", body: dict | None = None) -> dict:
        return self._json_request(method, f"{self.server_url}/api/v1/account{path}", token=token, body=body)

    def account_api_request(self, method: str, path: str, *, body: bytes | None = None,
                            content_type: str = "application/json", extra_headers: dict[str, str] | None = None):
        account_profile_picture = path == "/api/v1/account/profile-picture"
        shared_account_feature = path.startswith(("/api/v1/friends", "/api/v1/trip-shares"))
        picture_method = account_profile_picture and method in {"GET", "PUT", "DELETE"}
        sharing_method = shared_account_feature and method in {"GET", "POST", "DELETE"}
        if not (picture_method or sharing_method):
            raise AccountError("That account feature request is not supported.", 400)
        token = self._read_token()
        if not token:
            raise AccountError("Sign in to your Great Lakes Trolling account first.", 401)
        picture_read = account_profile_picture and method == "GET"
        headers = {
            "User-Agent": USER_AGENT,
            "Accept": "image/webp" if picture_read else "application/json",
            "Authorization": f"Bearer {token}",
        }
        if body is not None:
            headers["Content-Type"] = content_type
        for key, value in (extra_headers or {}).items():
            if key.lower() != "x-recipient-username" or not isinstance(value, str) or "\r" in value or "\n" in value:
                raise AccountError("That account feature request is not supported.", 400)
            headers[key] = value
        try:
            status, response_headers, content = self.transport(method, f"{self.server_url}{path}", headers, body)
        except AccountRemoteError:
            raise
        except Exception as error:
            raise AccountRemoteError(0, "Could not reach the account service. Check the internet connection and try again.") from error
        if status >= 400:
            try:
                payload = json.loads(content or b"{}")
            except (ValueError, UnicodeDecodeError):
                payload = {}
            message = str(payload.get("error") or f"The account service returned HTTP {status}.") if isinstance(payload, dict) else f"The account service returned HTTP {status}."
            raise AccountRemoteError(status, message, payload if isinstance(payload, dict) else {})
        return status, response_headers, content

    def open_trip_share_download(self, share_id: str):
        from re import fullmatch
        if not fullmatch(r"[A-Za-z0-9_-]{1,100}", share_id):
            raise AccountError("That shared trip is unavailable.", 404)
        token = self._read_token()
        if not token:
            raise AccountError("Sign in to your Great Lakes Trolling account first.", 401)
        path = f"/api/v1/trip-shares/{share_id}/download"
        if self.transport is not urllib_transport:
            _, headers, data = self.account_api_request("GET", path)
            return BytesIO(data), headers.get("content-length", str(len(data)))
        req = Request(f"{self.server_url}{path}", headers={"User-Agent": USER_AGENT, "Authorization": f"Bearer {token}", "Accept": "application/zip"})
        try:
            response = urlopen(req, timeout=REQUEST_TIMEOUT_SECONDS)
        except HTTPError as error:
            with error:
                raise AccountRemoteError(error.code, f"Could not download the shared trip (HTTP {error.code}).") from error
        except (URLError, OSError) as error:
            raise AccountRemoteError(0, "Could not reach the account service. Check the internet connection and try again.") from error
        return response, response.headers.get("Content-Length")

    def account_status(self) -> dict:
        token = self._read_token()
        if not token:
            return {"signedIn": False}
        try:
            profile = self._account_request("GET", "/me", token=token)
        except AccountRemoteError as error:
            if error.status == 401:
                self._write_token(None)
                return {"signedIn": False, "message": "Your account session expired. Sign in again."}
            raise
        return {"signedIn": True, "account": profile}

    def sign_in_account(self, username: str, password: str) -> dict:
        result = self._account_request("POST", "/password-token", body={
            "clientId": "fishing-logbook-desktop", "username": username, "password": password,
        })
        token = result.get("accessToken")
        if not isinstance(token, str) or not token:
            raise AccountRemoteError(502, "The account service did not issue a sign-in token.")
        return self._finish_account_signin(token)

    def _finish_account_signin(self, token: str) -> dict:
        profile = self._account_request("GET", "/me", token=token)
        self._write_token(token)
        return {"status": "authorized", "account": profile}

    def sign_out_account(self) -> dict:
        token = self._read_token()
        warning = None
        if token:
            try:
                self._account_request("POST", "/logout", token=token, body={})
            except AccountRemoteError as error:
                if error.status not in {401, 404}:
                    warning = "The local session was cleared, but the account service could not be notified."
        self._write_token(None)
        return {"signedOut": True, "warning": warning}

    def _relay_callback_uri(self) -> str:
        return f"{self.server_url}/oauth/desktop-callback"

    def begin_account_oauth(self, redirect_uri: str | None = None) -> str:
        redirect_uri = redirect_uri or self._relay_callback_uri()
        from urllib.parse import urlsplit
        parsed = urlsplit(redirect_uri)
        try:
            port = parsed.port
        except ValueError as error:
            raise AccountError("The account sign-in callback is invalid.", 400) from error
        loopback_callback = (
            parsed.scheme in {"http", "https"} and parsed.hostname in {"127.0.0.1", "localhost", "::1"}
            and port is not None and 1 <= port <= 65535 and parsed.path == "/api/account/oauth/callback"
            and parsed.query == "" and parsed.fragment == ""
        )
        relay_callback = redirect_uri == self._relay_callback_uri()
        if not (loopback_callback or relay_callback) or parsed.username is not None or parsed.password is not None:
            raise AccountError("The account sign-in callback is invalid.", 400)
        state = secrets.token_urlsafe(32)
        verifier = secrets.token_urlsafe(64)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).rstrip(b"=").decode("ascii")
        expires_at = time.time() + 600
        def add(flows):
            for key, value in list(flows.items()):
                if not isinstance(value, dict) or not isinstance(value.get("expiresAt"), (int, float)) or value["expiresAt"] <= time.time():
                    flows.pop(key, None)
            while len(flows) >= 8:
                flows.pop(next(iter(flows)))
            flows[state] = {"codeVerifier": verifier, "redirectUri": redirect_uri, "expiresAt": expires_at}
        self._change_flows(add)
        query = urlencode({"client_id": "fishing-logbook-desktop", "response_type": "code", "redirect_uri": redirect_uri,
                           "scope": "logbook", "state": state, "code_challenge": challenge, "code_challenge_method": "S256"})
        return f"{self.server_url}/oauth/authorize?{query}"

    def _take_oauth_flow(self, state: str) -> dict:
        if not isinstance(state, str) or not 32 <= len(state) <= 128:
            raise AccountError("The desktop account sign-in request is invalid or expired.", 400)
        flow = self._change_flows(lambda flows: flows.pop(state, None))
        if not isinstance(flow, dict) or not isinstance(flow.get("expiresAt"), (int, float)) or flow["expiresAt"] <= time.time():
            raise AccountError("The desktop account sign-in request is invalid or expired.", 400)
        if not isinstance(flow.get("codeVerifier"), str) or not isinstance(flow.get("redirectUri"), str):
            raise AccountError("The desktop account sign-in request is invalid or expired.", 400)
        return flow

    def cancel_account_oauth(self, state: str) -> None:
        try:
            self._take_oauth_flow(state)
        except AccountError:
            return

    def complete_account_oauth(self, state: str, code: str) -> dict:
        flow = self._take_oauth_flow(state)
        if not isinstance(code, str) or not code or len(code) > 128:
            raise AccountError("The desktop account sign-in request is invalid or expired.", 400)
        body = urlencode({"grant_type": "authorization_code", "client_id": "fishing-logbook-desktop", "code": code,
                          "redirect_uri": flow["redirectUri"], "code_verifier": flow["codeVerifier"]}).encode("ascii")
        headers = {"User-Agent": USER_AGENT, "Accept": "application/json", "Content-Type": "application/x-www-form-urlencoded"}
        try:
            status, _response_headers, content = self.transport("POST", f"{self.server_url}/oauth/token", headers, body)
        except AccountRemoteError:
            raise
        except Exception as error:
            raise AccountRemoteError(0, "Could not reach the account service. Check the internet connection and try again.") from error
        try:
            result = json.loads(content or b"{}")
        except (ValueError, UnicodeDecodeError) as error:
            raise AccountRemoteError(502, "The account service sent an unreadable response.") from error
        if not isinstance(result, dict):
            raise AccountRemoteError(502, "The account service sent an unreadable response.")
        if status != 200:
            raise AccountRemoteError(status, str(result.get("error_description") or result.get("error") or f"The account service returned HTTP {status}."), result)
        token = result.get("access_token")
        if result.get("token_type") != "Bearer" or not isinstance(token, str) or not token:
            raise AccountRemoteError(502, "The account service did not issue a sign-in token.")
        return self._finish_account_signin(token)

    def _redeem_oauth(self, state: str, verifier: str) -> dict:
        headers = {"User-Agent": USER_AGENT, "Accept": "application/json", "Content-Type": "application/json"}
        body = json.dumps({"clientId": "fishing-logbook-desktop", "state": state, "codeVerifier": verifier}, separators=(",", ":")).encode("utf-8")
        status, _headers, content = self.transport("POST", f"{self.server_url}/oauth/desktop-token", headers, body)
        if status == 404:
            raise AccountError("The account service needs an update to support provider sign-in.", 424)
        try:
            result = json.loads(content or b"{}")
        except (ValueError, UnicodeDecodeError) as error:
            raise AccountRemoteError(502, "The account service sent an unreadable response.") from error
        if not isinstance(result, dict):
            raise AccountRemoteError(502, "The account service sent an unreadable response.")
        if status not in {200, 202}:
            raise AccountRemoteError(status, str(result.get("error_description") or result.get("error") or f"The account service returned HTTP {status}."), result)
        return result

    def poll_account_oauth(self, state: str) -> dict:
        flow = self._read_flows().get(state)
        relay_uri = self._relay_callback_uri()
        if not isinstance(flow, dict) or flow.get("redirectUri") != relay_uri:
            status = self.account_status()
            if not status.get("signedIn"):
                status["status"] = "expired"
            return status
        expiry, verifier = flow.get("expiresAt"), flow.get("codeVerifier")
        if not isinstance(expiry, (int, float)) or expiry <= time.time() or not isinstance(verifier, str):
            self.cancel_account_oauth(state)
            return {"signedIn": False, "status": "expired"}
        token = flow.get("accessToken")
        if not isinstance(token, str):
            result = self._redeem_oauth(state, verifier)
            if result.get("status") == "pending":
                return {"signedIn": False, "status": "pending"}
            if result.get("status") == "denied":
                self.cancel_account_oauth(state)
                return {"signedIn": False, "status": "denied"}
            token = result.get("access_token")
            if result.get("token_type") != "Bearer" or not isinstance(token, str) or not token:
                raise AccountRemoteError(502, "The account service did not issue a sign-in token.")
            self._change_flows(lambda flows: flows[state].update(accessToken=token) if isinstance(flows.get(state), dict) else None)
        signed_in = self._finish_account_signin(token)
        self.cancel_account_oauth(state)
        return {"signedIn": True, "account": signed_in["account"]}

