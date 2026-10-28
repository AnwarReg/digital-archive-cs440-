"""Small, user-triggered geocoding proxy with caching and a shared request limit."""
import threading
import time

import httpx2

from app.config import settings

_MIN_REQUEST_INTERVAL = 1.0
_cache: dict[str, list[dict[str, object]]] = {}
_lock = threading.Lock()
_last_request_at = 0.0


def search_places(query: str) -> list[dict[str, object]]:
    """Search the configured Nominatim-compatible service, at most once per second."""
    global _last_request_at
    normalized_query = query.strip()
    cache_key = normalized_query.casefold()
    with _lock:
        cached = _cache.get(cache_key)
        if cached is not None:
            return cached

        remaining = _MIN_REQUEST_INTERVAL - (time.monotonic() - _last_request_at)
        if remaining > 0:
            time.sleep(remaining)

        _last_request_at = time.monotonic()
        response = httpx2.get(
            settings.geocoder_url,
            params={"q": normalized_query, "format": "jsonv2", "limit": 5},
            headers={"User-Agent": "DigitalArchiveCS440/1.0 (https://github.com/AnwarReg/digital-archive-cs440-)"},
            timeout=10,
        )
        response.raise_for_status()
        raw_results = response.json()
        matches: list[dict[str, object]] = []
        if isinstance(raw_results, list):
            for result in raw_results:
                if not isinstance(result, dict) or not isinstance(result.get("display_name"), str):
                    continue
                try:
                    latitude = float(result["lat"])
                    longitude = float(result["lon"])
                except (KeyError, TypeError, ValueError):
                    continue
                if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
                    continue
                matches.append({
                    "id": str(result.get("place_id", f"{latitude},{longitude}")),
                    "label": result["display_name"],
                    "latitude": latitude,
                    "longitude": longitude,
                    "category": " · ".join(str(result[key]) for key in ("type", "class") if result.get(key)),
                })

        _cache[cache_key] = matches
        return matches
