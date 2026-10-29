# Map explorer — issue #69

The map uses real archive locations, Leaflet and Esri World Street Map tiles. Its map-and-list layout adapts the supplied design and 21st Interactive Map / Proximity Sidebar references, preserving the archive's existing tokens, typography and CSS modules.

## API

`GET /api/locations` now returns `document_count`, the total number of linked active documents. Counts are grouped in one SQL query rather than fetched per place. Existing callers remain compatible.

`GET /api/locations?has_coordinates=true&document_id=12` restricts results to live places with complete coordinates that are linked to active document 12. `document_id` must be a positive integer; malformed values return 422, missing/deleted document IDs return an empty list. Counts still describe all active documents connected to each returned place. The detail response also includes the count. No migration is needed.

The frontend requests mapped and complete filtered lists together so places without coordinates remain discoverable in “Not yet on the map.” Place details and connected writings load only on selection. The document selector uses paginated, searchable existing document endpoints. All archive requests use existing Clerk authorization.

## Interaction

- The map fits actual coordinates, including zero values. Exact coordinate overlaps share a marker that exposes every place in its popup; each is also independently selectable in the list.
- Marker and list selection update `#view=map&id=...`, open a popup and show a place preview with connected-document links. The popup links directly to the existing place detail page.
- Place details include “View on map.” Direct links select and center the place. Marker selection preserves page scroll; browser Back/Forward restores selection through the hash route.
- Search matches original/modern names, kind or region. “Show all places” clears that search and refits places within the active document filter. “All documents” clears the document filter.
- On phones, the map appears above the place preview and collapsible lists. Keyboard users can use marker focus, zoom buttons and the complete Places list. Mouse-wheel and touchpad scrolling over the map zoom it; scrolling outside the map scrolls the page. Panning does not animate.
- Loading, empty/filtered-empty, API retry, missing selection and background-tile errors have explicit states. A tile failure does not disable the list or direct links.
- Small previews use authenticated thumbnails. Full photographs and scans remain on existing detail viewers. Place names are inserted into popup DOM as text, not raw HTML.

## Tiles

Default tiles: `https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}`, with visible Esri/OpenStreetMap attribution and an expandable “Map credits” control containing the full source list. This replaces the original OpenStreetMap standard tiles to provide English translations/transliterations of map labels. Some local names may still appear alongside English. A sample Sudan tile was checked visually for English labels. Ordinary browser caching is retained, with no bulk prefetch or offline download.

An operator may set `VITE_MAP_TILE_URL` and `VITE_MAP_ATTRIBUTION` at build time for a different provider; configure both together and follow that provider's terms. These are public frontend values, not secret credentials. The map is lazy-loaded with its styles and Leaflet code.

## Validation

Backend coverage checks active-document counts, shared associations, coordinate filtering, zero coordinates, deleted documents/places, absent document IDs, validation and agreement between detail/list counts. Existing authorization and soft-delete coverage remains intact.

Frontend service tests check coordinate validity, grouping, search and API query propagation. React DOM tests use real Leaflet in jsdom with mocked archive responses, covering grouped markers, location/document navigation, filtering, resetting and tile failures. These do not verify real tile delivery or a signed-in browser layout; desktop/phone visual testing remains a manual check.
