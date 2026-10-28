from app.services import geocoding


def test_search_places_maps_valid_nominatim_matches_and_caches(monkeypatch):
    calls = []

    class Response:
        def raise_for_status(self):
            pass

        def json(self):
            return [
                {"place_id": 42, "display_name": "Elmina, Ghana", "lat": "5.08", "lon": "-1.35", "type": "town"},
                {"display_name": "Outside", "lat": "91", "lon": "0"},
                {"display_name": "Missing coordinates"},
            ]

    def get(url, **kwargs):
        calls.append((url, kwargs))
        return Response()

    monkeypatch.setattr(geocoding, "_cache", {})
    monkeypatch.setattr(geocoding, "_last_request_at", 0)
    monkeypatch.setattr(geocoding.httpx2, "get", get)

    expected = [{
        "id": "42", "label": "Elmina, Ghana", "latitude": 5.08,
        "longitude": -1.35, "category": "town",
    }]
    assert geocoding.search_places(" Elmina, Ghana ") == expected
    assert geocoding.search_places("elmina, ghana") == expected
    assert len(calls) == 1
    assert calls[0][0] == geocoding.settings.geocoder_url
    assert calls[0][1]["params"] == {"q": "Elmina, Ghana", "format": "jsonv2", "limit": 5}
    assert calls[0][1]["headers"]["User-Agent"].startswith("DigitalArchiveCS440/")
