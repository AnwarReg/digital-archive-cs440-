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
