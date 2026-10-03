from app.models import Document


def test_search_and_filters_master_design(client, db_session):
    # Insert test documents matching historical archive context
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
    doc3 = Document(
        reference="T 70/32",
        authors=["Captain John Smith", "William Davies"],
        subjects=["Sierra Leone", "Trade"],
        year_from=1770,
        year_to=1775,
    )
    db_session.add_all([doc1, doc2, doc3])
    db_session.commit()

    # 1. Test /api/filters per master-design:
    # Sorted distinct values for file, author, subject; location is empty list
    res_filters = client.get("/api/filters")
    assert res_filters.status_code == 200
    filters = res_filters.json()
    assert filters["file"] == ["T 70/30", "T 70/31", "T 70/32"]
    assert filters["author"] == ["Captain John Smith", "Jane Doe", "William Davies"]
    assert "Gold Coast" in filters["subject"]
    assert filters["location"] == []  # Not in collection yet

    # 2. Browse without q: returns all pages with metadata
    res_browse = client.get("/api/search")
    assert res_browse.status_code == 200
    assert res_browse.json()["total"] == 3

    # 3. Search with q: returns match snippet
    res_search = client.get("/api/search", params={"q": "Gold Coast"})
    assert res_search.status_code == 200
    body = res_search.json()
    assert body["total"] == 1
    assert body["items"][0]["reference"] == "T 70/30"
    assert "Subject: Gold Coast" in body["items"][0]["snippet"]

    # 4. Relevance sorting: exact reference matches first
    res_rel = client.get("/api/search", params={"q": "T 70/31", "sort": "relevance"})
    assert res_rel.status_code == 200
    assert res_rel.json()["items"][0]["reference"] == "T 70/31"

    # 5. Author filter
    res_author = client.get("/api/search", params={"author": "Jane Doe"})
    assert res_author.status_code == 200
    assert res_author.json()["total"] == 1
    assert res_author.json()["items"][0]["reference"] == "T 70/31"

    # 6. Year range filter
    res_year = client.get("/api/search", params={"from": 1765, "to": 1775})
    assert res_year.status_code == 200
    assert res_year.json()["total"] == 1
    assert res_year.json()["items"][0]["reference"] == "T 70/32"

    # 7. Page detail with navigation (previousPageId / nextPageId)
    res_page = client.get(f"/api/pages/{doc2.id}")
    assert res_page.status_code == 200
    page_data = res_page.json()
    assert page_data["reference"] == "T 70/31"
    assert page_data["previousPageId"] == str(doc1.id)
    assert page_data["nextPageId"] == str(doc3.id)
    assert page_data["transcriptionStatus"] == "available"

    # 8. List documents (book cards)
    res_docs = client.get("/api/documents")
    assert res_docs.status_code == 200
    docs_data = res_docs.json()
    assert docs_data["total"] == 3
    assert len(docs_data["items"]) == 3
