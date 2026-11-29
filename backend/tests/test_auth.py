"""Exercise real JWT verification with synthetic keys, without Clerk or a database."""

import time
from types import SimpleNamespace

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from app.auth import jwks_client
from app.config import settings
from app.db import get_db
from app.main import app


@pytest.fixture
def auth_client(monkeypatch, db_session):
    # Replace only key retrieval; signature and all claim checks still run.
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    monkeypatch.setattr(settings, "clerk_issuer", "https://clerk.example.test")
    monkeypatch.setattr(settings, "clerk_authorized_parties", "http://localhost:5173")
    monkeypatch.setattr(settings, "archive_allowed_emails", "approved@example.test")
    client = jwks_client(settings.clerk_issuer)
    monkeypatch.setattr(client, "get_signing_key_from_jwt", lambda token: SimpleNamespace(key=key.public_key()))
    app.dependency_overrides[get_db] = lambda: db_session
    try:
        with TestClient(app) as test_client:
            yield test_client, key
    finally:
        app.dependency_overrides.pop(get_db, None)


def token(key, **changes):
    # Synthetic claims mirror a normal Clerk session, not a custom JWT template.
    now = int(time.time())
    claims = {"iss": "https://clerk.example.test", "sub": "user_test", "sid": "sess_test",
              "iat": now, "nbf": now, "exp": now + 60, "azp": "http://localhost:5173",
              "email": "approved@example.test", "email_verified": True}
    claims.update(changes)
    return {"Authorization": f"Bearer {jwt.encode(claims, key, algorithm='RS256')}"}


def test_approved_verified_email(auth_client):
    client, key = auth_client
    result = client.get("/api/auth/me", headers=token(key, email="APPROVED@example.test"))
    assert result.status_code == 200
    assert result.json() == {"email": "approved@example.test"}


@pytest.mark.parametrize("path", ["/api/auth/me", "/api/documents", "/api/documents?q=fort", "/api/documents/1", "/api/locations"])
def test_missing_token_cannot_reach_archive(auth_client, path):
    client, _ = auth_client
    assert client.get(path).status_code == 401


@pytest.mark.parametrize("changes,status", [
    ({"email": "stranger@example.test"}, 403),
    ({"email": "approved@example.test.evil"}, 403),
    ({"email_verified": False}, 403),
    ({"email_verified": "true"}, 403),
    ({"email": None}, 403),
    ({"exp": 1}, 401),
    ({"nbf": int(time.time()) + 600}, 401),
    ({"iss": "https://wrong.example.test"}, 401),
    ({"azp": "https://evil.example.test"}, 401),
    ({"sid": ""}, 401),
    ({"sts": "pending"}, 401),
])
def test_rejected_claims(auth_client, changes, status):
    client, key = auth_client
    assert client.get("/api/auth/me", headers=token(key, **changes)).status_code == status


def test_wrong_signature_and_missing_session(auth_client):
    client, key = auth_client
    other_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    assert client.get("/api/auth/me", headers=token(other_key)).status_code == 401
    claims = jwt.decode(token(key)["Authorization"].split()[1], options={"verify_signature": False})
    del claims["sid"]
    headers = {"Authorization": f"Bearer {jwt.encode(claims, key, algorithm='RS256')}"}
    assert client.get("/api/auth/me", headers=headers).status_code == 401


def test_empty_allowlist_denies_read_and_write(auth_client, monkeypatch):
    client, key = auth_client
    headers = token(key)
    monkeypatch.setattr(settings, "archive_allowed_emails", "")
    assert client.get("/api/auth/me", headers=headers).status_code == 403
    assert client.post("/api/documents", headers=headers, json={"reference": "TEST"}).status_code == 403


def test_health_stays_public(auth_client):
    client, _ = auth_client
    assert client.get("/api/health").status_code == 200


@pytest.mark.parametrize("method,path", [("get", "/api/locations"), ("post", "/api/locations"), ("get", "/api/locations/1"), ("patch", "/api/locations/1"), ("delete", "/api/locations/1"), ("post", "/api/locations/1/images"), ("get", "/api/locations/1/images/1/file"), ("get", "/api/documents/1/images/1/file")])
@pytest.mark.parametrize("access,expected", [("missing", 401), ("invalid", 401), ("unapproved", 403)])
def test_locations_require_approved_session(auth_client, method, path, access, expected):
    client, key = auth_client
    headers = {}
    if access == "invalid":
        headers = {"Authorization": "Bearer invalid"}
    elif access == "unapproved":
        headers = token(key, email="stranger@example.test")
    kwargs = {"json": {"name": "Synthetic place"}} if method == "post" else {}
    assert client.request(method, path, headers=headers, **kwargs).status_code == expected


@pytest.mark.parametrize("method,path", [
    ("post", "/api/documents/1/locations"),
    ("delete", "/api/documents/1/locations/1"),
])
@pytest.mark.parametrize("access,expected", [("missing", 401), ("invalid", 401), ("unapproved", 403)])
def test_associations_require_approved_session(auth_client, monkeypatch, method, path, access, expected):
    from app.services import document_locations

    def unexpected_write(*args, **kwargs):
        pytest.fail("Rejected authentication reached a mutation service")

    monkeypatch.setattr(document_locations, "link_location", unexpected_write)
    monkeypatch.setattr(document_locations, "unlink_location", unexpected_write)
    client, key = auth_client
    headers = {}
    if access == "invalid":
        headers = {"Authorization": "Bearer invalid"}
    elif access == "unapproved":
        headers = token(key, email="stranger@example.test")
    kwargs = {"json": {"location_id": 1}} if method == "post" else {}
    assert client.request(method, path, headers=headers, **kwargs).status_code == expected


@pytest.mark.parametrize("access,expected", [("missing", 401), ("invalid", 401), ("unapproved", 403)])
def test_transcript_requires_approved_session(auth_client, access, expected):
    client, key = auth_client
    headers = {"Authorization": "Bearer invalid"} if access == "invalid" else token(key, email="stranger@example.test") if access == "unapproved" else {}
    assert client.put("/api/documents/1/images/1/transcript", headers=headers, json={"ocr_text": "Correction", "expected_text": None}).status_code == expected
