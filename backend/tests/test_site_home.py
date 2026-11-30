"""Homepage text editors can change: GET/PUT /api/site/home and GET /api/site/home/config."""
from app.auth import ArchiveUser, require_user
from app.main import app


def test_the_homepage_starts_with_no_changed_text(client):
    assert client.get("/api/site/home").json() == {"texts": {}, "images": {}}


def test_editors_save_changed_text_and_readers_see_it_without_editor_details(client):
    saved = client.put("/api/site/home", json={"texts": {
        "hero_title": "  Records of the forts\nand the people in them  ",
        "places_text": "Follow the gold markers.",
    }})

    assert saved.status_code == 200
    assert saved.json()["texts"] == {"hero_title": "Records of the forts\nand the people in them",
                                     "places_text": "Follow the gold markers."}
    assert saved.json()["updated_by"] == "editor@example.test"
    public = client.get("/api/site/home").json()
    assert public == {"texts": saved.json()["texts"], "images": {}}, "readers never see who changed it"
    assert client.get("/api/site/home/config").json()["updated_at"] is not None


def test_saving_replaces_the_set_and_blank_pieces_go_back_to_the_original(client):
    client.put("/api/site/home", json={"texts": {"hero_title": "New title", "welcome_text": "New welcome"}})

    saved = client.put("/api/site/home", json={"texts": {"hero_title": "   ", "welcome_text": "Kept"}})

    assert saved.json()["texts"] == {"welcome_text": "Kept"}


def test_unknown_pieces_and_overlong_text_are_refused(client):
    assert client.put("/api/site/home", json={"texts": {"footer_secret": "x"}}).status_code == 422
    assert client.put("/api/site/home", json={"texts": {"hero_title": "x" * 141}}).status_code == 422
    assert client.get("/api/site/home").json() == {"texts": {}, "images": {}}


def test_only_signed_in_editors_change_the_homepage(client):
    app.dependency_overrides.pop(require_user, None)
    try:
        assert client.put("/api/site/home", json={"texts": {"hero_title": "x"}}).status_code == 401
        assert client.get("/api/site/home/config").status_code == 401
        assert client.get("/api/site/home").status_code == 200, "the homepage text itself is public"
    finally:
        app.dependency_overrides[require_user] = lambda: ArchiveUser("user_test", "editor@example.test")
