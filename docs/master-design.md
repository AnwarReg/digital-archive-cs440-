# Digital Archive - master design (draft)

Last reviewed: 2026-10-03. This document distinguishes **implemented**, **agreed direction**, and **open decision**. It is a design baseline, not a claim that every endpoint or table exists. Update it alongside changes to the API, database, or deployment.

## 1. Purpose and vocabulary

The archive lets approved users browse scanned historical material and search its transcribed text. The material currently appears to be organized as **books identified by reference numbers**, with scanned **pages** inside each book. We have not yet confirmed the client's complete metadata or whether every archival item is literally a book. To avoid a premature rename, the existing `documents` table and `/api/documents` routes remain: for now, one `document` means one book/archival item, and one `document_page` means one scanned page of it.

An internal numeric `documents.id` identifies a row. `reference` is an indexed archival label, not currently unique in the database. Do not treat it as a primary key or enforce uniqueness until the source data is checked.

| State | Decision |
|---|---|
| Implemented | React/Vite frontend; FastAPI backend; PostgreSQL; Clerk sign-in and backend token verification; email allowlist; basic document metadata create/read. |
| Agreed direction | Image files on the server filesystem, outside application containers; metadata and page transcriptions in PostgreSQL; a separate OCR worker; PostgreSQL job table rather than a separate message broker initially; protected image delivery through the API. |
| Open | Exact book metadata, whether locations/keywords are first-class records, upload-completion rule, OCR engine/output integration, storage capacity and backups, and the final OCR retry policy. |

The earlier S3/object-store concept is **not** the current storage plan. The API contract's public `transcribed_pdf` link is also **not** a current requirement: readers should see transcribed text in the UI. The OCR pipeline may generate an internal PDF, but exposing or retaining that artifact needs a separate decision.

## 2. System shape

```text
Browser --HTTPS--> Reclaim Cloud Nginx load balancer (TLS and HTTP redirect)
                    --> Docker frontend/Nginx (React/Vite, /api proxy)
                        --> FastAPI API --> PostgreSQL (metadata, text, jobs)
                                        --> mounted private media directory
                        --> OCR worker --> same PostgreSQL and media directory
                                       --> transcription service, if required
```

Clerk handles sign-in. The browser sends its Clerk session token with API requests. FastAPI verifies the token and then checks a verified email against the approved-email allowlist. No archive endpoint trusts a client-supplied email. Today the allowlist is a server environment variable, not a users table. `/api/health` is public; archive data routes require an approved session.

The frontend container is the only Compose service publishing a host port. The API and database have no published host ports and share the private Docker bridge. The bridge still permits **outbound** traffic for Clerk public keys and a future transcription service. The Reclaim load balancer is a separate platform node in front of the Docker Engine node, not a fourth Compose service.

## 3. Data model

This extends the provisional ER diagram in the root README. **Only `documents` exists today.** All other entities and all fields marked planned require model changes and Alembic migrations. `locations` and `location_images` are retained from the README as optional concepts, not assumed to be the organizing hierarchy. A geographic location is not a filesystem folder.

```mermaid
erDiagram
    documents ||--o{ document_pages : contains
    document_pages ||--o{ ocr_jobs : may_have
    locations |o--o{ documents : optionally_describes
    locations ||--o{ location_images : optionally_has

    documents {
        int id PK
        string reference "indexed; not unique yet"
        string_array authors
        string_array subjects
        int year_from
        int year_to
        boolean is_handwritten "planned"
        int location_id FK "planned; optional"
        timestamptz created_at
        timestamptz updated_at
        string updated_by
        timestamptz deleted_at
    }
    document_pages {
        int id PK
        int document_id FK
        int page_number "unique within document"
        string file_key "relative private storage key"
        string thumbnail_key "planned derivative"
        text ocr_text "nullable until processed"
        string transcription_status
        timestamptz created_at
    }
    ocr_jobs {
        int id PK
        int page_id FK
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
        int location_id FK
        string file_key
        string caption
    }
```

For example, searching OCR text might find `document_pages.id = 7`; that row gives `document_id`, `page_number`, and `file_key`. Joining to `documents` gives the book's reference and metadata. The API reads the image from its private storage root and streams an authorized browser derivative. Image bytes are **not** database rows, and filesystem paths are **not** sent to browsers.

`document_pages` should enforce unique `(document_id, page_number)` and index the relationship. Search will need an index appropriate to PostgreSQL full-text search over `ocr_text`; the exact search/ranking implementation is open. `ocr_jobs` may have multiple historical attempts or reprocessing jobs for a page, but only one active job should be claimable at a time. The job table is operational state, not a copy of the OCR text.

Metadata such as authors and subjects currently lives in PostgreSQL arrays on `documents`. Search words found in OCR text do **not** require a separate `keywords` table. Add curated keyword/tag records only if the client actually provides or needs them. Keep `locations` optional until the archive's organization is confirmed.

## 4. Private media storage

The current Compose file does **not** mount an archive directory yet. When page upload and OCR are built, create a dedicated directory on the Docker Engine host, outside image layers and separate from the PostgreSQL volume. Bind-mount it into **only the API and worker**. The frontend and database do not need that mount. Both services need carefully scoped filesystem permissions; the API image runs as a non-root user.

Store a relative key such as `scans/42/page-1.jpg` in PostgreSQL and resolve it under a configured storage root. Do not accept arbitrary paths from clients. Validate upload MIME type and actual image content, size, page number, and document ownership/permission. Write the file safely, create its database row, and clean up either side if the operation fails. Generate separate browser-quality and thumbnail derivatives; never expose an original archival master directly. The exact retention and backup rules must be settled before real data is uploaded.

For local development and CI, use **synthetic images and metadata only**. Production secrets belong in an uncommitted server-side `.env`; production archive files do not belong in Git, GHCR images, or developer laptops.

## 5. API contract

All paths below are under `/api`. The source PDF is a **draft**; this section records the intended behavior adjusted for the decisions above. Authentication applies to all archive endpoints. `401` means an invalid/missing session; `403` means a valid session without archive permission. Invalid inputs return `422` unless a more specific conflict applies.

| Endpoint | State | Intended function |
|---|---|---|
| `GET /health` | Implemented | Public process health check. It does not prove database connectivity or migration status. |
| `GET /auth/me` | Implemented | Verify Clerk session and approved email; return the verified email. |
| `POST /documents` | Partly implemented | Create a book/archival-item metadata row. Today accepts reference, authors, subjects, and year range; records the editor email. The draft additionally proposes location and `is_handwritten`. Creation alone does not enqueue OCR. |
| `GET /documents/{id}` | Implemented, not in PDF | Return one metadata row by internal ID, or 404 if absent/soft-deleted. |
| `GET /documents?page=&page_size=` | 501 scaffold | Paginated book/archival-item cards with reference, metadata, page count, thumbnail, and transcription state. No images or OCR text are returned inline. |
| `POST /documents/{id}/pages` | Planned | Multipart upload of one JPEG/PNG page plus `page_number`. Store the image privately, create a page row, reject duplicate page numbers, and enqueue eligible OCR work after successful persistence. Return page metadata, **not** an absolute server path. |
| `GET /search` | 501 scaffold | Browse pages when `q` is absent; with `q`, search transcribed page text. Combine optional file/reference, author, location, subject, year, sort, and pagination filters. Return matching page summaries/snippets and document context. |
| `GET /filters` | 501 scaffold | Return available values for the browse/search dropdowns. Only include dimensions that the final metadata actually supports. |
| `GET /pages/{id}` | 501 scaffold | Return one page's document metadata, page number, OCR text/status, protected image URLs, and previous/next page IDs. Text may be null while OCR is pending or failed. |
| `GET /pages/{id}/image?variant=full\|thumbnail` | 501 scaffold | After auth, stream the allowed browser derivative with the correct image content type. Do not expose filesystem paths or original masters. |

The current frontend already calls the read-only scaffold and displays its 501 “not available yet” state. The current `POST /documents` does **not** accept an image or start OCR. The draft PDF describes a message-queue event both “after all pages” and “on each page upload”; the team must settle that contradiction. A simple first version is **one page job after each completed page upload**. If OCR or summary generation needs the entire book, add an explicit “uploads complete” operation rather than guessing when the last page arrived.

### Proposed request and response details

- **Document creation:** JSON `reference` (required, nonblank), `authors` and `subjects` (string arrays, default empty), `year_from` and `year_to` (optional; end cannot precede start). The draft adds optional `location_id` and `is_handwritten` (default false), but neither exists in the current model. Return `201` with the new internal ID and saved metadata. The authenticated editor's email comes from the token, never the payload.
- **Page upload:** `multipart/form-data` with `file` (JPEG or PNG) and a positive `page_number`; the page number must be unique within its document. Return `201` with the page ID, document ID, page number, and initial transcription status. A duplicate page number should return `409`. Do not return a storage path. Define upload size limits before implementation.
- **Book/document list:** query `page` (default 1) and `page_size` (default 6, maximum 100). Return a list of cards and pagination metadata. A card can contain the reference, descriptive metadata that actually exists, number of pages, protected thumbnail URL, and transcription state. No public downloadable PDF is assumed.
- **Page search/browse:** query `q` (optional text), `file` (reference), `author`, `location`, `subject`, `from`, `to`, `sort`, `page`, and `page_size`. Without `q`, browse pages; with `q`, find matching page transcriptions. Return page summaries with book reference, page position, optional match snippet, thumbnail URL, and pagination metadata. Supported filters must be revised if the corresponding metadata is not present.
- **Filters:** return sorted distinct available values for supported dropdowns. The PDF proposes `file`, `author`, `location`, and `subject`; do not invent a location list if the collection has no location metadata.
- **Page detail and image:** detail returns page/book identifiers, page number, metadata, OCR status, nullable `text`, previous/next page IDs, and protected image URLs. The image endpoint returns bytes with the right content type for `full` or `thumbnail`; neither variant returns the original master.

Before calling the PDF contract final, reconcile its response examples with code: current read schemas use string page IDs in some places while the PDF uses integers; transcription status names differ; `pageCount` is used both for a book's number of pages and for pagination. Choose one consistent meaning/name for each (for example, `page_count` versus `total_pages`). The PDF's document `summary` is optional future work, not a guaranteed OCR output. Remove the proposed public `transcribed_pdf` field unless the team deliberately restores that feature. Never return the PDF's example `file_key` absolute path to a client.

## 6. OCR using PostgreSQL as the job queue

The OCR code is currently separate and **not integrated** into this repo or Compose deployment. When integrated, it should run in a separate worker container rather than inside the API request handler. The worker needs access to the private media mount and database; it may also need a Kraken model and the school's OpenRouter credential, depending on the finalized pipeline. The chosen engine and output format remain open. The API should display page transcription text, not require public access to a generated searchable PDF.

Proposed durable flow:

1. API validates and stores a page image, then commits its page row and a `pending` OCR job in PostgreSQL. It sends a PostgreSQL `NOTIFY` **after commit** as a wake-up signal.
2. Worker waits with `LISTEN` and also checks the table periodically so missed notifications do not strand jobs. In a transaction, it claims one ready job (for example with `FOR UPDATE SKIP LOCKED`) and sets a processing lease. This prevents two workers processing the same job at once.
3. Worker reads the mounted image, runs OCR/transcription, saves searchable text and status on the page, and marks the job finished. On a recoverable error it records the failure and schedules a bounded retry. Expired leases let a restarted worker recover abandoned jobs.

The **table** is the durable queue; `NOTIFY` is only a low-latency nudge. This avoids another broker container at the project's expected volume, while leaving room to adopt a dedicated queue if throughput or operational needs change. Do not send real archive data to an external transcription provider until the school's privacy/no-retention arrangement and the specific pipeline are confirmed.

## 7. Deployment and release plan

### Current manual test deployment

- Reclaim Cloud has a platform Nginx load balancer providing HTTPS for the generated `*.reclaim.cloud` URL and redirecting HTTP to HTTPS. It forwards to the Docker Engine host's frontend port. Its `large_client_header_buffers` setting was raised from `4 2k` to `4 16k` to handle Clerk sessions; verify that setting after future topology changes.
- Docker Compose currently runs three containers: frontend/Nginx, FastAPI API, and PostgreSQL 17. The API uses `db:5432` over the Compose network. PostgreSQL persists in the `pgdata` named volume. There is **no archive media mount or OCR worker yet**.
- Frontend and backend images were built and pushed manually to GHCR, then pulled by the server. The public Clerk publishable key was supplied at frontend image build time. Backend Clerk issuer, exact authorized HTTPS origin (no trailing slash), approved emails, and database credentials are in the uncommitted server `.env`.
- HTTPS routing, approved-user sign-in, unapproved-user denial, and expected 501 archive scaffolds have been checked. This is not a full data/backup/OCR test and should not be treated as production readiness.

### Planned additions and automation

1. Add the private host media directory and API/worker bind mounts when upload/OCR is implemented. Add the worker service/image only after its code and tests are integrated. Keep API and database without public ports.
2. Add Alembic migrations for new tables/columns. Back up PostgreSQL **and** media together and test restore before real data or automated releases.
3. Continue local/CI testing with synthetic fixtures. Keep testing/staging and production as separate environments with distinct volumes, credentials, and Clerk instances when those environments are created.
4. Activate the draft release workflow only when manual deployment and recovery are verified. CI runs first; GitHub Actions builds commit-SHA-tagged frontend, API, and eventually worker images, pushes them to GHCR, then connects over SSH. The server pulls those image tags, applies migrations, and runs Compose. The current draft workflow is intentionally outside `.github/workflows` and does not run.

The existing release script is a **Compose replacement**, not a zero-downtime rolling deployment and not an automatic rollback. A failed migration can require intervention, and rolling back an image does not reverse a migration. Review backups, compatible migrations, server SSH access, GHCR read credentials, and approval rules before enabling automatic deployment from `main`.

## 8. Decisions to confirm with the team/client

1. Does one `documents` row correspond to one physical book, a volume, or another archival unit? Can reference numbers repeat?
2. Which metadata is actually supplied per book versus per page? Are locations, subjects, authors, and curated keywords real fields or search-derived labels?
3. How does the uploader declare that a book's pages are complete, if whole-book OCR or summaries need that signal?
4. Which OCR outputs must be retained: page text only, word coordinates, an internal searchable PDF, or all three? What may users download, if anything?
5. What are the host disk limit, media backup/restore process, file retention rules, and permitted external transcription providers?
6. What exact error/retry policy and resource limits should the OCR worker use?

## 9. Source of truth and update rule

- Existing code and Alembic migrations define what is implemented today. The root [README](../README.md) contains the original provisional ER diagram. [Deployment notes](../deployment/README.md) describe the current manual commands and inactive release draft.
- The team's **API Contract PDF** informed section 5 but is not checked into this repository. This document records deliberate changes to it; the team should update the shared contract before treating it as final.
- When a schema/API decision is finalized, update this document, the README diagram, API schemas, tests, and migration in the same pull request. Do not edit an Alembic migration already merged to `main`.
