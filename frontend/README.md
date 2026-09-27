# Trans-Atlantic Slave Trade: A Digital Archive

Read-only frontend built with React, Vite, JavaScript, and CSS Modules. Archive
screens request data from the backend; no sample records or preview images are bundled.

## Run

```sh
npm ci
npm run dev
```

Open http://localhost:5173. Vite forwards `/api` requests to FastAPI on port 5001.
See the root README for backend setup. The archive endpoints currently return
501 until their service logic is implemented; the UI displays an unavailable
message with retry controls.

## Validate

```sh
npm run lint
npm run build
node --test src/services/archiveApi.test.js
```

## Research flow

Home → browse/search → filter → open matching page → compare scan and text →
previous/next page → return to results. Hash URLs preserve search filters, sort,
and pagination. An empty query browses pages. Search and pagination run on the
backend; the frontend displays returned snippets and highlights the query.

## Structure

- `src/App.jsx`: home, search results, file cards, viewer, and research guide.
- `src/App.module.css`: responsive component styles.
- `src/index.css`: shared styles.
- `src/components/ScanViewer.jsx`: image loading/error states, zoom, and pan.
- `src/hooks/useArchive.js`: request state, cancellation, and retries.
- `src/services/api.js`: shared JSON request and error handling.
- `src/services/archiveApi.js`: archive endpoint functions.

File cards, filters, results, page metadata, extracted text, navigation IDs, and
image URLs come from the API. Errors never fall back to sample data. Editorial
content remains static. This frontend does not implement authentication, uploads,
editing, original downloads, maps, or OCR processing.
