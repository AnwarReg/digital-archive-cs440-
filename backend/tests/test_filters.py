from app.models import Document, DocumentLocation, Location
import pytest


def test_filters_returns_typed_metadata_options_and_openapi_schema(client, db_session):
    location = Location(name="Cape Coast", modern_name="Cape Coast")
    document = Document(
        reference="FILTER-1",
        authors=["Alice"],
        subjects=["commerce"],
        year_from=1700,
        year_to=1750,
    )
    db_session.add_all([location, document])
    db_session.flush()
    db_session.add(DocumentLocation(document_id=document.id, location_id=location.id))
    db_session.commit()

    response = client.get("/api/filters")

    assert response.status_code == 200
    assert response.json() == {
        "authors": ["Alice"],
        "subjects": ["commerce"],
        "locations": [{"id": location.id, "name": "Cape Coast"}],
        "year_min": 1700,
        "year_max": 1750,
    }
    openapi = client.get("/openapi.json").json()
    filter_response = openapi["paths"]["/api/filters"]["get"]["responses"]["200"]
    assert filter_response["content"]["application/json"]["schema"]["$ref"] == (
        "#/components/schemas/FilterOptions"
    )


@pytest.mark.parametrize("filters,expected", [
    ({"authors": "Alice"}, ["A", "B", "D"]),
    ({"subjects": "commerce"}, ["A", "C", "D"]),
    ({"location_id": "first"}, ["A", "C"]),
    ({"authors": "Alice", "subjects": "commerce"}, ["A", "D"]),
    ({"authors": "Alice", "location_id": "first"}, ["A"]),
    ({"authors": "Alice", "subjects": "commerce", "location_id": "first"}, ["A"]),
])
def test_dropdown_values_filter_documents_individually_and_together(client, db_session, filters, expected):
    first = Location(name="First historical place", modern_name="Shared modern place")
    second = Location(name="Second historical place", modern_name="Shared modern place")
    db_session.add_all([first, second])
    db_session.flush()
    for reference, author, subject, place in [
        ("A", "Alice", "commerce", first),
        ("B", "Alice", "shipping", second),
        ("C", "Bob", "commerce", first),
        ("D", "Alice", "commerce", second),
    ]:
        document = Document(reference=reference, authors=[author], subjects=[subject])
        db_session.add(document)
        db_session.flush()
        db_session.add(DocumentLocation(document_id=document.id, location_id=place.id))
    db_session.commit()
    options = client.get("/api/filters").json()
    assert options["authors"] == ["Alice", "Bob"]
    assert options["subjects"] == ["commerce", "shipping"]
    assert {place["id"] for place in options["locations"]} == {first.id, second.id}
    params = {key: first.id if value == "first" else value for key, value in filters.items()}
    response = client.get("/api/documents", params=params)
    assert response.status_code == 200
    assert [document["reference"] for document in response.json()["items"]] == expected
    assert response.json()["total"] == len(expected)
