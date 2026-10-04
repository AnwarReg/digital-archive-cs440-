# Digital Archive - master design (draft)

Last reviewed: 2026-10-04. This document distinguishes **implemented**, **agreed direction**, and **open decision**. It is a design baseline, not a claim that every endpoint or table exists. Update it alongside changes to the API, database, or deployment.

## 1. Purpose and vocabulary

The archive lets approved users search and filter **both handwritten documents and location images** by metadata. They can also search transcribed document text. The handwritten material currently appears to be organized as books identified by reference numbers, with scanned pages inside each book. We have not yet confirmed the client's complete metadata or whether every archival item is literally a book. The existing `documents` table and `/api/documents` routes remain for now: one `document` means one book/archival item, and one `document_page` means one scanned page of it.

An internal numeric `documents.id` identifies a row. `reference` is an indexed archival label, not currently unique in the database. Do not treat it as a primary key or enforce uniqueness until the source data is checked.

| State | Decision |
|---|---|
| Implemented | React/Vite frontend; FastAPI backend; PostgreSQL; Clerk sign-in and backend token verification; email allowlist; basic document metadata create/read. |
| Agreed direction | Image files and generated searchable PDFs on the private server filesystem, outside application containers; searchable metadata and page transcriptions in PostgreSQL; metadata search/filter across both item types; a separate OCR worker; PostgreSQL job table rather than a separate message broker initially; protected image delivery through the API. |
| Proposed schema | Shared `archive_items` metadata with document and location-image subtype tables. This requires a future migration of the existing document metadata; it is not implemented. |
| Open | Exact shared/type-specific metadata, whether a separate `locations` table is useful, upload-completion rule, OCR output/engine details, storage capacity and backups, and final OCR retry policy. |

The earlier S3/object-store concept is **not** the current storage plan. The OCR worker is now expected to generate a searchable PDF per handwritten document and save it on the private filesystem. Store its **relative storage key** in the document row. The PDF is an internal output; a public/downloadable `transcribed_pdf` API link is **not** currently required. Readers should see transcribed text in the UI.

## 2. System shape

```text
Browser --HTTPS--> Reclaim Cloud Nginx load balancer (TLS and HTTP redirect)
                    --> Docker frontend/Nginx (React/Vite, /api proxy)
                        --> FastAPI API --> PostgreSQL (shared metadata, text, jobs)
                                        --> mounted private media directory
                        --> OCR worker --> same PostgreSQL and media directory
                                       --> searchable PDFs on that directory
                                       --> transcription service, if required
```

Clerk handles sign-in. The browser sends its Clerk session token with API requests. FastAPI verifies the token and then checks a verified email against the approved-email allowlist. No archive endpoint trusts a client-supplied email. Today the allowlist is a server environment variable, not a users table. `/api/health` is public; archive data routes require an approved session.

The frontend container is the only Compose service publishing a host port. The API and database have no published host ports and share the private Docker bridge. The bridge still permits **outbound** traffic for Clerk public keys and a future transcription service. The Reclaim load balancer is a separate platform node in front of the Docker Engine node, not a fourth Compose service.

## 3. Data model

This **revises** the provisional ER diagram in the root README to support the client's request for combined metadata search/filter. **Only the current `documents` table exists today.** Everything else in this diagram is a proposal requiring models, data migration where needed, and Alembic migrations. `archive_items` holds fields that both item types can search/filter; `documents` and `location_images` hold fields specific to each type. Do not put `is_handwritten`, a PDF path, and image-only file paths into one wide metadata row just because both types appear in the same search results. A geographic location is not a filesystem folder; the separate `locations` table remains optional.

```mermaid
erDiagram
    archive_items ||--o| documents : document_details
    archive_items ||--o| location_images : image_details
    documents ||--o{ document_pages : contains
    documents ||--o{ ocr_jobs : may_have
    locations |o--o{ archive_items : optionally_describes

    archive_items {
        int id PK
        string item_type "document or location_image"
        string reference "required for documents; uniqueness open"
        string description "searchable shared metadata"
        string_array authors "if supplied"
        string_array subjects "if supplied"
        int year_from
        int year_to
        int location_id FK "optional if locations exist"
        timestamptz created_at
        timestamptz updated_at
        string updated_by
        timestamptz deleted_at
    }

    documents {
        int id PK
        int archive_item_id FK "one shared metadata row"
        boolean is_handwritten "planned"
        string searchable_pdf_key "null until OCR finishes"
        string ocr_status "pending, processing, finished, failed"
    }
    document_pages {
        int id PK
        int document_id FK
        int page_number "unique within document"
        string file_key "relative private storage key"
        string thumbnail_key "planned derivative"
        text ocr_text "search index source; nullable until processed"
        string transcription_status
        timestamptz created_at
    }
    ocr_jobs {
        int id PK
        int document_id FK
        string status
        int attempts
        timestamptz available_at
        timestamptz lease_until
        string last_error
        timestamptz created_at
    }
    locations {
        int id PK
        string name
        string description
        float latitude
        float longitude
    }
    location_images {
        int id PK
        int archive_item_id FK "one shared metadata row"
        string file_key "private image storage key"
        string thumbnail_key "planned derivative"
        string caption
    }
```

Every `archive_items` row must have **exactly one** matching subtype: a `documents` row or a `location_images` row, consistent with `item_type`. For example, a query might find OCR text on `document_pages.id = 7`; joining through `documents` to `archive_items` gives the reference and shared metadata. A location image instead joins directly to its `archive_items` row, so the same subject/year/location filters can apply. The API streams authorized image derivatives using private storage keys. Image and PDF bytes are **not** database rows, and storage keys are **not** sent to browsers.

`document_pages` should enforce unique `(document_id, page_number)` and index the relationship. `archive_items.item_type` and each subtype's `archive_item_id` should be constrained so a row cannot silently become both types. Search needs appropriate indexes for shared metadata and PostgreSQL full-text search over `ocr_text`; the exact ranking/query implementation is open. `ocr_jobs` may record reprocessing of a document, but only one active job should be claimable for it at a time. The job table is operational state, not a copy of the OCR text or PDF.

Today, authors and subjects still live in PostgreSQL arrays on `documents`. The proposed shared table would require backfilling those values before moving them; do not drop live columns in the first migration. Search words found in OCR text do **not** require a separate `keywords` table. Add curated keyword/tag records only if the client actually provides or needs them. If the two item types have very little metadata in common, keep separate metadata tables and combine search results in the API instead of forcing a shared table.

## 4. Private media storage

The current Compose file does **not** mount an archive directory yet. When document-page upload, location-image upload, and OCR are built, create a dedicated directory on the Docker Engine host, outside image layers and separate from the PostgreSQL volume. Bind-mount it into **only the API and worker**. The frontend and database do not need that mount. Both services need carefully scoped filesystem permissions; the API image runs as a non-root user.

Store relative keys such as `scans/42/page-1.jpg`, `location-images/17/full.jpg`, and `ocr/42/searchable.pdf` in PostgreSQL and resolve them under a configured storage root. `documents.searchable_pdf_key` is **null until the worker successfully writes the PDF**. Do not accept arbitrary paths from clients. Validate upload MIME type and actual image content, size, page number when applicable, and access permission. Write files safely, create their database rows, and clean up either side if an operation fails. The worker should write its PDF to a temporary file, then move it into place and update the document row only after success. If source pages change, mark the old PDF stale and reprocess rather than serving an out-of-date artifact. Generate separate browser-quality and thumbnail image derivatives; never expose an original archival master directly. The exact retention and backup rules must be settled before real data is uploaded.

For local development and CI, use **synthetic images and metadata only**. Production secrets belong in an uncommitted server-side `.env`; production archive files do not belong in Git, GHCR images, or developer laptops.

## 5. API contract

All paths below are under `/api`. The source PDF is a **draft**; this section records the intended behavior adjusted for the decisions above. Authentication applies to all archive endpoints. `401` means an invalid/missing session; `403` means a valid session without archive permission. Invalid inputs return `422` unless a more specific conflict applies.

| Endpoint | State | Intended function |
|---|---|---|
| `GET /health` | Implemented | Public process health check. It does not prove database connectivity or migration status. |
| `GET /auth/me` | Implemented | Verify Clerk session and approved email; return the verified email. |
| `POST /documents` | Partly implemented | Create document metadata. Today accepts reference, authors, subjects, and year range; records the editor email. Under the shared-metadata proposal, create both `archive_items` and `documents` rows. Creation alone does not enqueue OCR. |
| `GET /documents/{id}` | Implemented, not in PDF | Return one metadata row by internal ID, or 404 if absent/soft-deleted. |
| `GET /documents?page=&page_size=` | 501 scaffold | Paginated **document-only** cards with reference, metadata, page count, thumbnail, and OCR state. No images or OCR text are returned inline. |
| `POST /documents/{id}/pages` | Planned | Multipart upload of one JPEG/PNG page plus `page_number`. Store the image privately, create a page row, and reject duplicate page numbers. Return page metadata, **not** an absolute server path. |
| `POST /documents/{id}/complete-upload` | Proposed addition | Explicitly declare the ordered pages complete and atomically enqueue one document-level OCR/PDF job if handwriting OCR is required. Decide whether this or an expected page count is the final trigger. |
| `POST /location-images` | Proposed addition | Create shared metadata and upload one location image into private storage. Return its IDs and protected image URL, not a filesystem path. Exact fields depend on the client data. |
| `GET /location-images/{id}` and `/location-images/{id}/image` | Proposed additions | Return location-image metadata or an authenticated full/thumbnail derivative. Do not expose original files. |
| `GET /search` | 501 scaffold; contract must change | Unified search/browse across documents **and location images**. Match shared metadata for both, plus OCR page text for documents and caption/description for images. Combine supported filters, sort, and pagination. Each result has a type so the UI can render the right card. |
| `GET /filters` | 501 scaffold; contract must change | Return filter values drawn from both item types. Only include dimensions that the final shared metadata supports. |
| `GET /pages/{id}` | 501 scaffold | Return one page's document metadata, page number, OCR text/status, protected image URLs, and previous/next page IDs. Text may be null while OCR is pending or failed. |
| `GET /pages/{id}/image?variant=full\|thumbnail` | 501 scaffold | After auth, stream the allowed browser derivative with the correct image content type. Do not expose filesystem paths or original masters. |

The current frontend already calls the read-only scaffold and displays its 501 “not available yet” state. The current `POST /documents` does **not** accept an image or start OCR. The draft PDF describes a separate message queue and inconsistently says OCR starts both “after all pages” and “on each page upload.” For a **multi-page searchable PDF**, the recommended first version is one document job after an explicit upload-complete action. A simple page upload alone cannot prove that the last page has arrived. The new location-image and unified-result shapes require a revised API contract and frontend changes; they are not present in the PDF or current code.

### Proposed request and response details

- **Document creation:** JSON `reference` (required, nonblank), `authors` and `subjects` (string arrays, default empty), `year_from` and `year_to` (optional; end cannot precede start). The draft adds optional `location_id` and `is_handwritten` (default false), but neither exists in the current model. Return `201` with the document ID and saved metadata; the API would manage the shared metadata row internally. The authenticated editor's email comes from the token, never the payload.
- **Page upload:** `multipart/form-data` with `file` (JPEG or PNG) and a positive `page_number`; the page number must be unique within its document. Return `201` with page ID, document ID, and page number. A duplicate page number should return `409`. Do not return a storage path. Define upload size limits before implementation.
- **Location-image creation:** proposed multipart upload with image and the common searchable metadata. Define whether a location image must link to a `locations` row only after reviewing source data. Use a separate subtype row for its `file_key` and caption.
- **Document list:** query `page` (default 1) and `page_size` (default 6, maximum 100). Return document-only cards and pagination metadata. A card can contain reference, metadata, number of pages, protected thumbnail URL, and OCR state. No public downloadable PDF is assumed.
- **Unified search/browse:** query `q` (optional text), `type` (`document` or `location_image`, optional), supported common filters such as reference, author, location, subject and years, plus `sort`, `page`, and `page_size`. Without `q`, browse both item types; with `q`, search shared metadata and document transcriptions. Each result needs a discriminator (`type`) and appropriate IDs/preview: a document text hit may include matching `page_id`, page number and snippet; a location image includes its caption and protected thumbnail. Applying a filter to an item without that metadata should not invent a value or match it accidentally.
- **Filters:** return sorted distinct values across both types for supported common dimensions. The old PDF proposes `file`, `author`, `location`, and `subject`; add a `type` filter and confirm which others are meaningful for location images.
- **Page detail and image:** detail returns page/book identifiers, page number, metadata, OCR status, nullable `text`, previous/next page IDs, and protected image URLs. The image endpoint returns bytes with the right content type for `full` or `thumbnail`; neither variant returns the original master.

Before calling the PDF contract final, reconcile its response examples with code: current read schemas use string page IDs in some places while the PDF uses integers; transcription status names differ; `pageCount` is used both for a book's number of pages and for pagination. Choose one consistent meaning/name for each (for example, `page_count` versus `total_pages`). The PDF's document `summary` is optional future work, not a guaranteed OCR output. Keep `searchable_pdf_key` as an internal DB field unless the team deliberately adds protected PDF access. Never return the PDF's example `file_key` absolute path to a client.

## 6. OCR using PostgreSQL as the job queue

The OCR code is currently separate and **not integrated** into this repo or Compose deployment. The supplied OCR prototype already targets searchable PDFs, but its integration, chosen engine, and exact output are not final. When integrated, run it in a separate worker container rather than inside the API request handler. The worker needs access to the private media mount and database; it may also need a Kraken model and the school's OpenRouter credential. The API should display indexed page transcription text without requiring public access to the generated PDF.

Proposed durable flow:

1. API validates and stores each page image and its page row. Once the uploader explicitly marks a handwritten document complete (or a confirmed expected page count is reached), the API commits one `pending` **document-level** OCR job in PostgreSQL. It sends a PostgreSQL `NOTIFY` **after commit** as a wake-up signal. Repeating the completion request must not create duplicate active jobs.
2. Worker waits with `LISTEN` and also checks the table periodically so missed notifications do not strand jobs. In a transaction, it claims one ready job (for example with `FOR UPDATE SKIP LOCKED`) and sets a processing lease. This prevents two workers processing the same document at once.
3. Worker reads the document's ordered page images, transcribes them, produces the multi-page searchable PDF on the private filesystem, and saves extracted **per-page text** in PostgreSQL for text search and UI display. After the PDF is safely in place, it stores `documents.searchable_pdf_key`, updates OCR status, and marks the job finished. On a recoverable error it records the failure and schedules a bounded retry. Expired leases let a restarted worker recover abandoned jobs.

The **table** is the durable queue; `NOTIFY` is only a low-latency nudge. The PDF is useful for preservation/search outside the app, but PostgreSQL cannot search text merely because a PDF exists on disk: the worker must also supply text for the database index. This avoids another broker container at the project's expected volume, while leaving room to adopt a dedicated queue if throughput or operational needs change. Do not send real archive data to an external transcription provider until the school's privacy/no-retention arrangement and the specific pipeline are confirmed.

## 7. Deployment and release plan

### Current manual test deployment

- Reclaim Cloud has a platform Nginx load balancer providing HTTPS for the generated `*.reclaim.cloud` URL and redirecting HTTP to HTTPS. It forwards to the Docker Engine host's frontend port. Its `large_client_header_buffers` setting was raised from `4 2k` to `4 16k` to handle Clerk sessions; verify that setting after future topology changes.
- Docker Compose currently runs three containers: frontend/Nginx, FastAPI API, and PostgreSQL 17. The API uses `db:5432` over the Compose network. PostgreSQL persists in the `pgdata` named volume. There is **no archive media mount or OCR worker yet**.
- Frontend and backend images were built and pushed manually to GHCR, then pulled by the server. The public Clerk publishable key was supplied at frontend image build time. Backend Clerk issuer, exact authorized HTTPS origin (no trailing slash), approved emails, and database credentials are in the uncommitted server `.env`.
- HTTPS routing, approved-user sign-in, unapproved-user denial, and expected 501 archive scaffolds have been checked. This is not a full data/backup/OCR test and should not be treated as production readiness.

### Planned additions and automation

1. Add the private host media directory and API/worker bind mounts when uploads/OCR are implemented. That directory must hold document scans, location images, and generated PDFs with appropriate access controls. Add the worker service/image only after its code and tests are integrated. Keep API and database without public ports.
2. Add Alembic migrations for shared metadata, the two subtype relationships, page text, document PDF key, and document-level OCR jobs. Backfill existing document metadata before removing old columns. Back up PostgreSQL **and** media together and test restore before real data or automated releases.
3. Continue local/CI testing with synthetic fixtures. Keep testing/staging and production as separate environments with distinct volumes, credentials, and Clerk instances when those environments are created.
4. Activate the draft release workflow only when manual deployment and recovery are verified. CI runs first; GitHub Actions builds commit-SHA-tagged frontend, API, and eventually worker images, pushes them to GHCR, then connects over SSH. The server pulls those image tags, applies migrations, and runs Compose. The current draft workflow is intentionally outside `.github/workflows` and does not run.

The existing release script is a **Compose replacement**, not a zero-downtime rolling deployment and not an automatic rollback. A failed migration can require intervention, and rolling back an image does not reverse a migration. Review backups, compatible migrations, server SSH access, GHCR read credentials, and approval rules before enabling automatic deployment from `main`.

## 8. Decisions to confirm with the team/client

1. Does one `documents` row correspond to one physical book, a volume, or another archival unit? Can reference numbers repeat?
2. Which metadata fields and filters genuinely apply to **both** documents and location images? Are authors, subjects, years, locations, captions, and curated keywords supplied, or derived from search? If few fields overlap, would two metadata tables plus a unified search be simpler?
3. Should unified search show one card per document or one per matching page, and how should a location-image result appear alongside it?
4. How does the uploader declare that a book's pages are complete before a whole-book searchable PDF job is queued? What happens if pages are later replaced or added?
5. Which OCR outputs besides searchable PDF and page text must be retained, such as word coordinates? May users download the PDF, or is it internal only?
6. What are the host disk limit, media backup/restore process, file retention rules, permitted external transcription providers, and OCR retry/resource limits?

## 9. Source of truth and update rule

- Existing code and Alembic migrations define what is implemented today. The root [README](../README.md) contains the original provisional ER diagram. [Deployment notes](../deployment/README.md) describe the current manual commands and inactive release draft.
- The team's **API Contract PDF** informed section 5 but is not checked into this repository. This document records deliberate changes to it; the team should update the shared contract before treating it as final.
- When a schema/API decision is finalized, update this document, the README diagram, API schemas, tests, and migration in the same pull request. Do not edit an Alembic migration already merged to `main`.
