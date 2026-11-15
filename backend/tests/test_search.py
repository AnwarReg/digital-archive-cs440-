from app.models import Document, DocumentImage


def test_search_across_metadata_fields_reports_metadata_match_without_pages(client, db_session):
    db_session.add_all([
        Document(
            reference="META-CROSS-FIELD",
            authors=["Alice"],
            subjects=["commerce"],
        ),
        Document(
            reference="FILTERED-OUT",
            authors=["Alice"],
            subjects=["shipping"],
            summary="commerce",
        ),
    ])
    db_session.commit()

    response = client.get(
        "/api/documents",
        params={"q": "Alice commerce", "subjects": "commerce", "sort": "relevance"},
    )

    assert response.status_code == 200
    result = response.json()["items"][0]
    assert result["reference"] == "META-CROSS-FIELD"
    assert result["page_count"] == 0
    assert result["match_source"] == "metadata"
    assert result["metadata_match"]["field"] == "Metadata"
    assert "Alice" in result["metadata_match"]["value"]
    assert "commerce" in result["metadata_match"]["value"]
    assert "<b>" not in result["metadata_match"]["value"]


def test_search_marks_ocr_only_match_as_ocr(client, db_session):
    document = Document(reference="OCR-MATCH")
    db_session.add(document)
    db_session.flush()
    db_session.add(
        DocumentImage(
            document_id=document.id,
            filename="page-1.jpg",
            position=1,
            page_label="1",
            original_key="originals/page-1.jpg",
            image_key="images/page-1.jpg",
            thumbnail_key="thumbnails/page-1.jpg",
            ocr_text="A record of the Cape Coast voyage.",
        )
    )
    db_session.commit()

    response = client.get("/api/documents", params={"q": "voyage"})

    assert response.status_code == 200
    result = response.json()["items"][0]
    assert result["match_source"] == "ocr"
    assert result["metadata_match"] is None
    assert "voyage" in result["snippet"]


def test_only_combined_documents_search_route_is_registered(client):
    paths = client.get("/openapi.json").json()["paths"]

    assert "/api/documents" in paths
    assert "/api/documents/search" not in paths
    assert "/api/search" not in paths


def test_quoted_phrase_requires_adjacent_words_in_metadata_and_ocr(client, db_session):
    exact = Document(reference="EXACT", summary="Arrival at Cape Coast yesterday")
    separated = Document(reference="SEPARATED", summary="Cape records from the Gold Coast")
    page_match = Document(reference="OCR-PHRASE")
    db_session.add_all([exact, separated, page_match])
    db_session.flush()
    db_session.add(DocumentImage(
        document_id=page_match.id, filename="page.jpg", position=1, page_label="1",
        original_key="originals/page.jpg", image_key="images/page.jpg",
        thumbnail_key="thumbnails/page.jpg", ocr_text="Sailed to Cape Coast in June",
    ))
    db_session.commit()

    phrase = client.get("/api/documents", params={"q": '"Cape Coast"'})
    assert phrase.status_code == 200
    assert {item["reference"] for item in phrase.json()["items"]} == {"EXACT", "OCR-PHRASE"}

    words = client.get("/api/documents", params={"q": "Cape Coast"})
    assert words.status_code == 200
    assert {item["reference"] for item in words.json()["items"]} == {
        "EXACT", "SEPARATED", "OCR-PHRASE",
    }


def test_search_handles_reference_punctuation_and_apostrophes(client, db_session):
    db_session.add_all([
        Document(reference="T 70/30"),
        Document(reference="CAPTAINS", summary="Captain's journal from the voyage"),
    ])
    db_session.commit()

    for query, reference in [
        ("T 70/30", "T 70/30"),
        ('"Captain\'s journal"', "CAPTAINS"),
    ]:
        response = client.get("/api/documents", params={"q": query})
        assert response.status_code == 200
        assert [item["reference"] for item in response.json()["items"]] == [reference]


def test_newest_year_sort_uses_latest_known_year_and_puts_undated_last(client, db_session):
    db_session.add_all([
        Document(reference="UNDATED"),
        Document(reference="START-ONLY", year_from=1790),
        Document(reference="RANGE", year_from=1750, year_to=1800),
        Document(reference="END-ONLY", year_to=1820),
    ])
    db_session.commit()

    response = client.get("/api/documents", params={"sort": "year_newest"})
    assert response.status_code == 200
    assert [item["reference"] for item in response.json()["items"]] == [
        "END-ONLY", "RANGE", "START-ONLY", "UNDATED",
    ]


def test_transcript_correction_replaces_search_matches_immediately(client, db_session):
    document = Document(reference="CORRECTION", summary="Outdatedsummary")
    db_session.add(document); db_session.flush()
    page = DocumentImage(document_id=document.id, filename="page.jpg", position=1,
                         original_key="original.jpg", image_key="image.jpg", thumbnail_key="thumb.jpg",
                         ocr_text="Obsoletetranscript")
    db_session.add(page); db_session.commit()
    assert client.get("/api/documents", params={"q": "Obsoletetranscript"}).json()["total"] == 1
    response = client.put(f"/api/documents/{document.id}/images/{page.id}/transcript",
                          json={"ocr_text": "Correctedtranscript", "expected_text": "Obsoletetranscript"})
    assert response.status_code == 200
    for obsolete in ["Obsoletetranscript", "Outdatedsummary"]:
        assert client.get("/api/documents", params={"q": obsolete}).json()["total"] == 0
    found = client.get("/api/documents", params={"q": "Correctedtranscript"}).json()["items"]
    assert found[0]["id"] == document.id and found[0]["match_source"] == "ocr"
