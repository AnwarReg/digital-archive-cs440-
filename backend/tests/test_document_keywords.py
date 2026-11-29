"""Keywords suggested with each document's summary: shown with the document and searchable."""
from app.models import Document


def test_a_document_shows_its_keywords(client, db_session):
    document = Document(reference="T 70/30", keywords=["Annamaboe", "lime", "storeships"])
    db_session.add(document)
    db_session.commit()

    body = client.get(f"/api/documents/{document.id}").json()

    assert body["keywords"] == ["Annamaboe", "lime", "storeships"]


def test_new_documents_have_no_keywords_until_their_text_is_read(client):
    assert client.post("/api/documents", json={"reference": "T 70/31"}).json()["keywords"] == []


def test_searching_for_a_keyword_finds_the_document_and_says_why(client, db_session):
    db_session.add_all([
        Document(reference="T 70/30", keywords=["Annamaboe", "storeships"]),
        Document(reference="T 70/29", keywords=["Dixcove"]),
    ])
    db_session.commit()

    results = client.get("/api/documents", params={"q": "storeships"}).json()

    assert [item["reference"] for item in results["items"]] == ["T 70/30"]
    assert results["items"][0]["keywords"] == ["Annamaboe", "storeships"]
    assert results["items"][0]["metadata_match"] == {"field": "Keyword", "value": "storeships"}
