"""Tests for GET /api/site and PATCH /api/site."""


def test_get_site_returns_private_by_default(client):
    response = client.get("/api/site")
    assert response.status_code == 200
    data = response.json()
    assert data["public_read"] is False
    assert data["updated_by"] is None
    assert data["updated_at"] is None


def test_get_site_is_idempotent(client):
    """Calling GET /site twice should not error even though it creates a row on first call."""
    r1 = client.get("/api/site")
    r2 = client.get("/api/site")
    assert r1.status_code == 200
    assert r2.status_code == 200
    assert r1.json()["public_read"] == r2.json()["public_read"]


def test_patch_site_makes_archive_public(client):
    response = client.patch("/api/site", json={"public_read": True})
    assert response.status_code == 200
    data = response.json()
    assert data["public_read"] is True
    assert data["updated_by"] == "editor@example.test"
    assert data["updated_at"] is not None


def test_patch_site_then_get_reflects_change(client):
    client.patch("/api/site", json={"public_read": True})
    response = client.get("/api/site")
    assert response.status_code == 200
    assert response.json()["public_read"] is True


def test_patch_site_make_private(client):
    client.patch("/api/site", json={"public_read": True})
    response = client.patch("/api/site", json={"public_read": False})
    assert response.status_code == 200
    assert response.json()["public_read"] is False


def test_patch_site_requires_auth(client, db_session):
    """PATCH /api/site must reject unauthenticated callers."""
    from app.auth import require_user
    from app.main import app

    app.dependency_overrides.pop(require_user, None)
    try:
        # Without a valid bearer token the TestClient should get 401
        response = client.patch("/api/site", json={"public_read": True})
        assert response.status_code == 401
    finally:
        from app.auth import ArchiveUser
        app.dependency_overrides[require_user] = lambda: ArchiveUser("user_test", "editor@example.test")


def test_patch_site_rejects_invalid_body(client):
    response = client.patch("/api/site", json={"public_read": "yes"})
    assert response.status_code == 422
