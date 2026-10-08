from app.models import Document, DocumentLocation, Location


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
