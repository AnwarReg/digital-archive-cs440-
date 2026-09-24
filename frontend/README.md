# Digital Archive frontend

Read-only client preview built with React, Vite, JavaScript, and CSS Modules. All records, extracted text, and SVG facsimiles are fictional. No protected archival files or authentication implementation are included.

## Run

```sh
npm ci
npm run dev
```

Open the Vite URL (normally http://localhost:5173). The preview runs without a backend.

## Validate

```sh
npm run lint
npm run build
node --test src/services/archive.test.js
```

## Research flow

Home → browse/search → filter → open matching page → compare scan and text → previous/next page → return to results. Hash URLs preserve the query, filters, sort, and results page and can be bookmarked. An empty search browses all records. Preview search uses case-insensitive substring matching across metadata and sample text; it does not reproduce PostgreSQL ranking or linguistic matching.

## Structure and integration

- `src/App.jsx`: homepage, results, document detail, and project information.
- `src/App.module.css`: responsive component styles.
- `src/index.css`: shared design tokens and baseline styles.
- `src/components/ScanViewer.jsx`: image loading/error states, zoom, and drag/keyboard scrolling.
- `src/data/archive.js`: fictional records preserving file → book → page context.
- `src/services/archive.js`: explicit preview adapter and separate existing document API connector.
- `public/preview/`: locally authored illustrative SVG pages, not original scans or OCR outputs.

`getDocument(id, { signal })` calls the existing `/api/documents/{id}` endpoint through Vite's FastAPI proxy. The preview does not call this connector automatically: the existing API lacks page/search/image contracts and its IDs must not be confused with sample IDs. Server errors are surfaced, never replaced with demo records.

Pending team contracts: paginated unified search, supported filters/sorts, page identifiers and order, archival hierarchy, optimized image URLs, page-level metadata, extracted text, and transcription status. Replace the preview adapter when those APIs exist. Metadata can then map current backend fields (`reference`, `author`, `subject`, `description`, `year_from`, `year_to`) without introducing a title requirement.

Original downloads, uploads, editing, authentication, maps, 3D exploration, and OCR processing are outside this frontend implementation. Historical copy and acknowledgements remain draft content for client review. Images are fetched per selected page and result thumbnails load lazily. The pending transcription fixture can be found at `DSC_0211`.
