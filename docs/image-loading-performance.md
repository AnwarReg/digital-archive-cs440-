# Image loading performance — issue #137

## Implemented behavior

`useNearViewport` reveals previews within 240 CSS pixels of the viewport and disconnects its observer. Revealed images remain mounted. Browsers without IntersectionObserver load eagerly. `ProtectedImage loading="lazy"` now defers the authenticated fetch itself, not just browser image decoding. Its same-style placeholder reserves the image slot and does not trigger consumer load callbacks. Unmount/source changes abort requests and revoke created object URLs.

Homepage, document-card and place-card observers share this hook. Cards already gated by their frame use eager images internally, avoiding a second observer. Missing card candidates retain existing fallback behavior; no automatic full-size download is introduced when a thumbnail is missing.

## Source audit

- Homepage featured cards: document cover candidates and place thumbnails; frame deferral. Existing 300 px derivatives retained pending visual validation.
- Homepage selected globe place: thumbnail, eager because explicitly selected.
- Browse/search document cards: thumbnail cover candidates, deferred by card frame; existing alternate-cover fallback.
- Places list: thumbnail, deferred by card frame; unavailable-photo placeholder on error.
- Associated-place previews and document page strips: thumbnail via App's shared Thumbnail; authenticated requests now deferred.
- Place detail and editor gallery strips: thumbnail, deferred. Selected gallery photo remains full and eager.
- EditFiles page thumbnails: thumbnail, deferred. Selected page/image editor and OCR review remain full and eager.
- ScanViewer: selected full derivative, eager; zoom behavior unchanged.
- Map selected-place gallery: selected full photo (or thumbnail when no full photo exists), eager.
- Places animated hero: at most eight unique thumbnail sources, fetched through a four-worker pool and reused across repeated strips; eager as an above-fold animation.
- Local upload trays: local object URLs, native lazy loading; no archive image API transfer.
- Uploaded final-page previews: full derivatives for editing verification; eager.

## Automated validation

Frontend suite: 156 passing tests. Regression coverage verifies zero API requests before intersection, one request on reveal, observer disconnection, placeholder load-event suppression, fetch abort and object URL revocation on unmount, eager full-image requests, unsupported-observer behavior, and recovery from a missing derivative with a replacement source. Existing cover tests verify thumbnail URLs and alternate candidates.

These are behavioral tests, not a production performance benchmark.

## Remaining acceptance validation

The local Docker daemon was unavailable during project inspection. No live archive dataset, cold-cache browser benchmark, or desktop/mobile visual approval has been obtained. Do not close #137 based only on automated tests.

Use identical representative synthetic portrait scans, book spreads and place photos on baseline and changed builds. Include existing records, edited images, absent thumbnails and failed images. Disable browser cache, use the same throttled connection and CPU settings, and record browser version, viewport and device pixel ratio. Run each condition at least three times and report median values.

For homepage and browse separately, capture image request count and transferred image bytes before scrolling, after scrolling the entire page, and after opening a document. Record navigation-to-LCP and the selected scan's load time. Keep API image fetches in the measurement even though they appear as Fetch rather than Img in DevTools. Compare identical routes and content; preserve HAR files privately if they contain authentication headers.

Check desktop/mobile at 1x and 2x pixel density: thumbnail sharpness, portrait/spread cropping, stable image slots, gallery keyboard interactions, missing-image states and edited-image freshness. Confirm opening a document fetches the selected full derivative. Add an intermediate derivative only if actual display dimensions and visual inspection establish that 300 px is insufficient; cover both old records and edited-image regeneration if added.

Record baseline and changed values, sample size and visual observations here before marking acceptance complete. No transfer reduction percentage or timing improvement is claimed yet.
