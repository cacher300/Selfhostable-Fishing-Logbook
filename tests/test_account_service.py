from __future__ import annotations

import json
from urllib.parse import parse_qs, urlsplit

SERVER_URL = "https://greatlakestrolling.test"


def test_password_signin_keeps_token_server_side_and_signout_is_independent_of_trip_transfer(fish):
    calls = []

    def transport(method, url, headers, body):
        calls.append((method, url, headers, body))
        if url.endswith("/api/v1/account/password-token"):
            payload = json.loads(body)
            assert payload["clientId"] == "fishing-logbook-desktop"
            assert payload["username"] == "Angler"
            return 200, {}, b'{"accessToken":"private-account-token"}'
        if url.endswith("/api/v1/account/me"):
            assert headers["Authorization"] == "Bearer private-account-token"
            return 200, {}, b'{"accountId":"account-one","username":"Angler"}'
        if url.endswith("/api/v1/account/logout"):
            assert headers["Authorization"] == "Bearer private-account-token"
            return 200, {}, b'{"signedOut":true}'
        raise AssertionError(url)

    account = fish.app.extensions["fish.account"]
    account.server_url = SERVER_URL
    account.transport = transport
    response = fish.client.post("/api/account/password-signin", json={"username": "Angler", "password": "passphrase"},
                                headers={"X-CSRF-Token": fish.csrf()})
    assert response.status_code == 200
    assert response.get_json()["account"] == {"accountId": "account-one", "username": "Angler"}
    assert "private-account-token" not in response.get_data(as_text=True)
    token_path = fish.config.data_dir / "sync" / "account-token"
    assert token_path.read_text(encoding="utf-8") == "private-account-token"
    assert fish.client.get("/api/account").get_json() == {"signedIn": True, "account": {"accountId": "account-one", "username": "Angler"}}

    signed_out = fish.client.post("/api/account/logout", json={}, headers={"X-CSRF-Token": fish.csrf()})
    assert signed_out.status_code == 200 and signed_out.get_json()["signedOut"] is True
    assert not token_path.exists()
    assert any(url.endswith("/api/v1/account/logout") for _method, url, _headers, _body in calls)


def test_provider_oauth_uses_pkce_and_new_account_callback_surface(fish):
    calls = []

    def transport(method, url, headers, body):
        calls.append((method, url, headers, body))
        if url.endswith("/oauth/token"):
            payload = parse_qs(body.decode("ascii"))
            assert payload["client_id"] == ["fishing-logbook-desktop"]
            assert payload["code_verifier"][0]
            assert payload["redirect_uri"][0].endswith("/api/account/oauth/callback")
            return 200, {}, b'{"token_type":"Bearer","access_token":"oauth-token"}'
        if url.endswith("/api/v1/account/me"):
            assert headers["Authorization"] == "Bearer oauth-token"
            return 200, {}, b'{"accountId":"provider-account","username":"ProviderUser"}'
        raise AssertionError(url)

    account = fish.app.extensions["fish.account"]
    account.server_url = SERVER_URL
    account.transport = transport
    start = fish.client.get("/api/account/oauth/start/google")
    assert start.status_code == 302
    location = urlsplit(start.headers["Location"])
    params = parse_qs(location.query)
    assert params["provider"] == ["google"]
    next_url = parse_qs(params["next"][0].partition("?")[2])
    state = next_url["state"][0]
    assert next_url["code_challenge_method"] == ["S256"]

    finish = fish.client.get(f"/api/account/oauth/callback?state={state}&code=oauth-code")
    assert finish.status_code == 200
    assert b"Sign-in complete" in finish.data
    assert fish.client.get("/api/account").get_json()["account"]["username"] == "ProviderUser"


def test_account_routes_still_require_csrf_for_mutations(fish):
    assert fish.client.post("/api/account/logout", json={}).status_code == 403
