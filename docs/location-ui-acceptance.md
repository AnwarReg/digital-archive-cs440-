# Location UI acceptance review

API PR #82 has merged. PR #93 targets `main`.

## #67 — Edit and delete locations

- The location page opens a form populated with name, kind, region, modern name, description, latitude and longitude. A successful save replaces the detail data immediately.
- Duplicate-name (409) and invalid-input (422) responses display place-specific messages. The form keeps the draft on both failures, allowing correction and retry.
- Deletion retains the database record, photos, and document associations through `deleted_at`, consistent with the master design. Deleted names remain reserved. The compatibility migration is a no-op and does not purge old records. Any database that applied the earlier destructive revision needs a backup to recover previously purged data.
- Deletion opens a confirmation dialog. Cancel makes no deletion request; confirmation sends DELETE and returns to the places list.
- API tests verify that deleted places disappear from location lists, coordinate-filtered lists, document details, document browsing, search and filter options. Direct detail and image requests return 404.
- Limitation: the Map page remains a placeholder in this project. The coordinate-filtered API excludes deleted places, but there is no rendered map to exercise. This review does not claim completion of a map UI.

## #70 — Location detail

- Shows all recorded metadata, including zero-valued coordinates.
- Sorts photos by position, then ID, with captions and an ordered thumbnail strip. Selecting a thumbnail changes the displayed photo and caption; the enlarged viewer has previous/next controls.
- Linked documents open their document routes. Document place chips target the location detail route.
- Missing/deleted places display “Place not found”.

## #71 — Upload location photos

- “Add photographs” is available for places with and without existing photos. It opens the editor's shared image tray.
- Multiple JPEG/PNG files up to 20 MiB each are accepted. Oversize and unsupported files receive filename-specific messages. The tray supports ordering and optional captions.
- Upload positions start after the maximum existing position and follow the arranged tray order. Retries preserve their original positions and skip successful uploads.
- Each photo has upload progress and an error message, including position conflicts. Successful uploads are retained during partial failure.
- After a successful batch, the location detail is fetched again and the gallery includes the newly uploaded photos without a reload. During partial failure, “View saved place” includes the successes immediately.

## Validation

- `npm test`: 88 passing tests, including five React DOM interaction tests in `frontend/tests/location-ui.test.js`.
- Interaction coverage: populated editor, preserved drafts after 409/422, immediate successful save, confirmation/cancellation, not-found state, metadata, photo order/captions, document route, multiple-file validation, rearrangement, captions, progress, 409 upload failure, retry and refreshed gallery.
- `npm run lint` and `npm run build`: pass.
- Backend location, photo and document-link suites: 114 passing tests using the isolated test database.
- React DOM tests run in jsdom with mocked API responses and multipart transport. They complement the backend tests; they do not constitute a signed-in, real-browser end-to-end check.

## Preview media

Browse document cards, place cards, and the flowing photo strip use protected API thumbnails. The large homepage showcase and detail viewers request full web derivatives.
