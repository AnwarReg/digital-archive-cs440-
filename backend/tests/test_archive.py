from app.models import Document


def test_search_and_filters(client, db_session):
    # Insert test documents
    doc1 = Document(
        reference="T 70/30",
        authors=["Captain John Smith"],
        subjects=["Gold Coast", "Trade"],
        year_from=1750,
        year_to=1755,
    )
    doc2 = Document(
        reference="T 70/31",
        authors=["Jane Doe"],
        subjects=["Cape Coast", "Shipping"],
        year_from=1760,
        year_to=1765,
    )
    db_session.add_all([doc1, doc2])
    db_session.commit()

    # Test /api/filters
    res_filters = client.get("/api/filters")
    assert res_filters.status_code == 200
    filters = res_filters.json()
    assert "T 70/30" in filters["file"]
    assert "Captain John Smith" in filters["author"]
    assert "Gold Coast" in filters["subject"]

    # Test /api/search with query text
    res_search = client.get("/api/search", params={"q": "Gold Coast"})
    assert res_search.status_code == 200
    body = res_search.json()
    assert body["total"] == 1
    assert body["items"][0]["reference"] == "T 70/30"

    # Test /api/search with author filter
    res_author = client.get("/api/search", params={"author": "Jane Doe"})
    assert res_author.status_code == 200
    assert res_author.json()["total"] == 1
    assert res_author.json()["items"][0]["reference"] == "T 70/31"

    # Test /api/search with year filter
    res_year = client.get("/api/search", params={"from": 1758})
    assert res_year.status_code == 200
    assert res_year.json()["total"] == 1
    assert res_year.json()["items"][0]["reference"] == "T 70/31"

    # Test /api/pages/{id}
    res_page = client.get(f"/api/pages/{doc1.id}")
    assert res_page.status_code == 200
    assert res_page.json()["reference"] == "T 70/30"
    assert "Gold Coast" in res_page.json()["subjects"]

