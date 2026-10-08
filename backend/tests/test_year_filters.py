from app.models import Document


def test_year_from_alone_returns_documents_at_or_after_that_year(client, db_session):
    db_session.add_all([
        Document(reference="BEFORE", year_from=1800, year_to=1810),
        Document(reference="SPANS_FROM", year_from=1840, year_to=1860),
        Document(reference="AFTER", year_from=1870, year_to=1875),
        Document(reference="SINGLE_BEFORE", year_from=1840),
        Document(reference="SINGLE_AFTER", year_from=1880),
        Document(reference="UNDATED"),
    ])
    db_session.commit()

    response = client.get("/api/documents", params={"year_from": 1850})

    assert response.status_code == 200
    assert {item["reference"] for item in response.json()["items"]} == {
        "SPANS_FROM", "AFTER", "SINGLE_AFTER",
    }


def test_year_to_alone_returns_documents_at_or_before_that_year(client, db_session):
    db_session.add_all([
        Document(reference="BEFORE", year_from=1800, year_to=1810),
        Document(reference="SPANS_TO", year_from=1840, year_to=1860),
        Document(reference="AFTER", year_from=1870, year_to=1875),
        Document(reference="SINGLE_BEFORE", year_to=1840),
        Document(reference="SINGLE_AFTER", year_to=1880),
        Document(reference="UNDATED"),
    ])
    db_session.commit()

    response = client.get("/api/documents", params={"year_to": 1850})

    assert response.status_code == 200
    assert {item["reference"] for item in response.json()["items"]} == {
        "BEFORE", "SPANS_TO", "SINGLE_BEFORE",
    }


def test_year_from_and_year_to_together_return_overlapping_ranges(client, db_session):
    db_session.add_all([
        Document(reference="BEFORE", year_from=1800, year_to=1849),
        Document(reference="MATCHES", year_from=1840, year_to=1860),
        Document(reference="AFTER", year_from=1861, year_to=1870),
        Document(reference="SINGLE_MATCH", year_from=1850),
        Document(reference="UNDATED"),
    ])
    db_session.commit()

    response = client.get("/api/documents", params={"year_from": 1850, "year_to": 1860})

    assert response.status_code == 200
    assert {item["reference"] for item in response.json()["items"]} == {
        "MATCHES", "SINGLE_MATCH",
    }
