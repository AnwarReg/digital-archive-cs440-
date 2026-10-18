# Digital Archive - master design (draft)

Last reviewed: 2026-10-04. This document distinguishes **implemented**, **agreed direction**, and **open decision**. It is a design baseline, not a claim that every endpoint or table exists. Update it alongside changes to the API, database, or deployment.

## 1. Purpose and vocabulary

The archive has three entity types that users interact with:

- **Document** (`documents`) — one handwritten book or archival volume, identified by a reference number. Each document may mention one or more real-world locations.
- **Document image** (`document_images`) — one scanned page of a document. OCR runs against these images to extract text and produce a searchable PDF.
- **Location** (`locations`) — a named real-world place (fort, town, region, or landmark). A document can be associated with many locations; a location can appear in many documents (many-to-many via `document_locations`).
- **Location image** (`location_images`) — a photograph of a location. These are wholly separate from document scans; they exist to illustrate the place, not a page of handwriting.

A **stretch goal** is a GIS map view: markers on a world map for each location with coordinates. Clicking a marker shows its location images and links to all documents that mention it.

| State | Decision |
|---|---|
| Implemented | React/Vite frontend; FastAPI backend; PostgreSQL; Clerk sign-in and backend token verification; email allowlist; basic document metadata create/read. |
| Agreed direction | Documents and location images in separate tables (no shared polymorphic `archive_items` table); UNION-based search across both; many-to-many documents↔locations via `document_locations`; image files and generated searchable PDFs on the private server filesystem; OCR worker generates one `ocr_pdf_key` per document; PostgreSQL job table as the durable OCR queue; protected image delivery through the API; OCR pipeline: Kraken for line segmentation, Gemini for transcription. |
| Dropped | Shared `archive_items` polymorphic table — join complexity outweighs benefit at this scale; separate tables with UNION search are simpler and sufficient. |
| Open | GIS map scope and priority; exact location_image metadata fields to confirm with client; whether `ocr_pdf_key` is ever exposed as a user-facing download; upload-completion rule; storage capacity and backups; final OCR retry policy. |

The earlier S3/object-store concept is **not** the current storage plan. The OCR worker will generate a searchable PDF per handwritten document and save it on the private filesystem. Store its **relative storage key** in `documents.ocr_pdf_key`. The PDF is an internal output; a public downloadable PDF link is **not** currently required — readers see transcribed text in the UI.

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

This **replaces** the provisional ER diagram in the root README and the earlier `archive_items` polymorphic proposal. The tables in this diagram were added by #25. API and worker features are still being implemented; schema availability does not imply those features are complete.

```mermaid
erDiagram
    documents ||--o{ document_images : "contains"
    documents ||--o{ document_locations : "written at"
    locations ||--o{ document_locations : "is the place of"
    locations ||--o{ location_images : "has photos"
    documents ||--o{ ocr_jobs : "is processed by"

    documents {
        int id PK
        string reference "UNIQUE, one row per volume, e.g. T 70/30"
        string_array authors "unknown authors left out, never TBD"
        string_array subjects
        int year_from "indexed"
        int year_to "must be >= year_from"
        string summary "optional, AI-written summary of the whole volume"
        string ocr_pdf_key "optional, whole-volume searchable PDF"
        timestamptz created_at "set by the database"
        timestamptz updated_at "set by the database"
        string updated_by "email of last editor"
        timestamptz deleted_at "soft delete, empty = live"
    }

    document_locations {
        int document_id PK, FK
        int location_id PK, FK
    }

    locations {
        int id PK
        string name "UNIQUE, as written, e.g. Annamaboe"
        string kind "optional: fort, town, region or landmark"
        string region "e.g. Gold Coast"
        string modern_name "optional, e.g. Anomabu, Ghana"
        string description "optional, hover text"
        float latitude "optional, both or neither"
        float longitude "optional, both or neither"
        timestamptz created_at
        timestamptz updated_at
        timestamptz deleted_at
    }

    document_images {
        int id PK
        int document_id FK
        string filename "e.g. DSC_0161, unique per document"
        int position "reading order, unique per document"
        string page_label "optional, e.g. 6-7"
        string original_key "NEF or JPG on the server, never served"
        string image_key "web JPEG, left panel, OCR input"
        string thumbnail_key "small JPEG for result lists"
        string ocr_text "this photo's extracted text, searchable"
        timestamptz created_at
        timestamptz updated_at
    }

    ocr_jobs {
        int id PK
        int document_id FK
        string engine "gemini, qwen or kraken"
        string status "pending, processing, done, failed or cancelled"
        int pages_total "photos in the volume when the job started"
        int pages_done "progress, e.g. 12 of 34"
        string error "optional, why it failed and on which photo"
        int attempts
        timestamptz created_at
        timestamptz started_at "optional"
        timestamptz finished_at "optional"
    }

    location_images {
        int id PK
        int location_id FK
        int position "display order, unique per location"
        string image_key "photo on the server"
        string thumbnail_key "small version"
        string caption "optional"
        timestamptz created_at
    }
```

### Relationships and invariants

`documents` and `locations` have a **many-to-many** relationship via `document_locations` (composite PK on both FKs, no extra columns needed). A document may reference zero or more locations; a location may appear in zero or more documents. This join table is the single source of truth for which books mention which places — do not denormalize it.

`document_images` holds the scanned pages in reading order. `position` is unique per document and determines rendering order; `page_label` is the optional human-readable label (e.g. "6-7" for a spread). `original_key` stores the raw camera file and is never served to browsers; `image_key` is the web-quality JPEG used for display and OCR input; `thumbnail_key` is the card-list thumbnail. `ocr_text` is populated per-image by the OCR worker and is the source for full-text search.

`locations` records each place as named in the source documents. `latitude` and `longitude` must both be present or both absent (partial coordinates are rejected). `kind`, `region`, `modern_name`, and `description` are editorial metadata used for the GIS map and hover cards. Soft-delete via `deleted_at` follows the same pattern as documents.

`location_images` are **photographs of the place**, wholly separate from document scans. They are ordered by `position` within their location. There is no metadata (subjects, authors, year) on location images — they are illustrative, not archival records.

`ocr_jobs` tracks one processing run per document per attempt. `engine` records which OCR backend was used. `pages_total` is a snapshot of how many images existed when the job started; `pages_done` is live progress. `error` explains the last failure, including which image caused it. Only one `pending` or `processing` job should be active per document at a time; enforce this at job creation.

### Search strategy

Documents are filtered and searched against their own metadata (`authors`, `subjects`, `year_from`, `year_to`) and against `document_images.ocr_text` via full-text search. Location images are not independently searchable beyond their location's metadata. The GIS map is a distinct view driven by `locations.latitude`/`longitude`; it is not a search result list.

`documents.subjects` is the unified keyword store. It is seeded by the editor at creation time (human-curated topics) and **enriched after OCR** by the LLM summarization step, which appends semantic keywords including synonyms and related concepts. The final value is the deduplicated union of both sources. Do not treat subjects as a static editor-only field — the LLM pass materially improves search recall without requiring any LLM call at query time.

`ocr_pdf_key` follows the same relative-path convention as `image_key` — never an absolute path, never sent to browsers directly. It is `NULL` until the OCR worker successfully generates and moves the PDF into place.

## 4. Private media storage

The current Compose file does **not** mount an archive directory yet. When document-image upload, location-image upload, and OCR are built, create a dedicated directory on the Docker Engine host, outside image layers and separate from the PostgreSQL volume. Bind-mount it into **only the API and worker**. The frontend and database do not need that mount. Both services need carefully scoped filesystem permissions; the API image runs as a non-root user.

Store relative keys such as `documents/42/images/DSC_0161.jpg`, `documents/42/thumbnails/DSC_0161.jpg`, `locations/17/images/full.jpg`, and `ocr/42/searchable.pdf` in PostgreSQL and resolve them under a configured storage root. `documents.ocr_pdf_key` is **null until the worker successfully writes the PDF**. Do not accept arbitrary paths from clients. Validate upload MIME type and actual image content, size, position when applicable, and access permission. Write files safely, create their database rows, and clean up either side if an operation fails. The worker should write its PDF to a temporary file, then move it into place and update the document row only after success. Generate separate web-quality and thumbnail derivatives; never expose an original archival master directly. The exact retention and backup rules must be settled before real data is uploaded.

For local development and CI, use **synthetic images and metadata only**. Production secrets belong in an uncommitted server-side `.env`; production archive files do not belong in Git, GHCR images, or developer laptops.

## 5. API contract

All paths below are under `/api`. Authentication applies to all archive endpoints. `401` means an invalid/missing session; `403` means a valid session without archive permission. Invalid inputs return `422` unless a more specific conflict applies.

| Endpoint | State | Intended function |
|---|---|---|
| `GET /health` | Implemented | Public process health check. |
| `GET /auth/me` | Implemented | Verify Clerk session and approved email; return the verified email. |
| `POST /documents` | Partly implemented | Create document metadata (reference, authors, subjects, year range). Creation alone does not enqueue OCR. |
| `GET /documents/{id}` | Implemented | Return one document by internal ID with its locations, or 404 if absent/soft-deleted. |
| `GET /documents?page=&page_size=` | 501 scaffold | Paginated document cards with reference, metadata, image count, thumbnail, and OCR state. |
| `POST /documents/{id}/images` | Planned | Multipart upload of one image page plus `position` and optional `page_label`. Store original and web-quality derivatives privately. Return image metadata, not a filesystem path. |
| `PATCH /documents/{id}` | Planned | Partial update of document metadata — any subset of `reference`, `authors`, `subjects`, `year_from`, `year_to`, `summary`. Records `updated_by` from the token. Returns the full updated document. |
| `DELETE /documents/{id}` | Planned | Soft-delete: sets `deleted_at`; the row is excluded from all list/search results but recoverable. Hard-delete is out of scope. |
| `POST /documents/{id}/complete-upload` | Proposed | Declare pages complete and atomically enqueue one document-level OCR job. Idempotent — repeated calls must not create duplicate active jobs. |
| `GET /documents/{id}/images/{image_id}` | Planned | Return one image's metadata, OCR text, and protected image URLs. |
| `GET /documents/{id}/images/{image_id}/file?variant=full\|thumbnail` | Planned | Stream the allowed derivative after auth. Never expose originals. |
| `POST /locations` | Implemented (L1; DB range checks pending) | Create a location record (name required; coordinates optional but paired). |
| `GET /locations` | Implemented | All live public records ordered by name, id; optional `has_coordinates=true` restricts to coordinate pairs. |
| `GET /locations/{id}` | Implemented (L2) | Return location detail with its images and linked document references. |
| `PATCH /locations/{id}` | Planned | Partial update of location metadata — any subset of `name`, `kind`, `region`, `modern_name`, `description`, `latitude`, `longitude`. Coordinates must still be paired or both absent. |
| `DELETE /locations/{id}` | Planned | Soft-delete the location. Existing `document_locations` rows are preserved but the location is excluded from map and filter results. |
| `PATCH /documents/{id}/images/{image_id}` | Planned | Update `position` or `page_label` on a single image. Reordering must not produce duplicate positions within the document. |
| `DELETE /documents/{id}/images/{image_id}` | Planned | Remove an image and its stored files. If OCR has already run, mark the document's `ocr_pdf_key` stale (set to `NULL`) so a re-run is triggered. |
| `POST /locations/{id}/images` | Implemented (L4) | JPEG/PNG photograph with required positive position and optional caption; returns protected derivative URLs. |
| `GET /locations/{id}/images/{image_id}/file?variant=full\|thumbnail` | Implemented (L4) | Authenticated JPEG derivative delivery; checks live parent and image ownership. |
| `POST /documents/{id}/locations` | Implemented (L3) | Associate a location with a document (add a `document_locations` row). |
| `DELETE /documents/{id}/locations/{location_id}` | Implemented (L3) | Remove a document↔location association. |
| `GET /documents?page=&page_size=&q=&authors=&subjects=&year_from=&year_to=&location_id=` | 501 scaffold | Filter documents by metadata or full-text OCR search. Each result optionally includes matching page snippet. |
| `GET /filters` | 501 scaffold | Return distinct filter values (authors, subjects, year range, locations) drawn from live documents. |
| `GET /ocr-jobs/{document_id}` | Planned | Return the latest OCR job status for a document (engine, status, pages_done/total, error). |

### Proposed request and response details

- **Document creation:** JSON `reference` (required, nonblank), `authors` and `subjects` (string arrays, default empty), `year_from` and `year_to` (optional; end cannot precede start), optional `summary`. Return `201` with the document ID and saved metadata. The authenticated editor's email comes from the token, never the payload.
- **Image upload:** `multipart/form-data` with `file` (JPEG, PNG, or NEF) and a positive integer `position`; `page_label` is optional. Position must be unique within the document. Return `201` with image ID, document ID, and position. Duplicate position returns `409`. Do not return storage paths.
- **Multi-image upload pattern (40–100 pages):** The frontend should not bundle all images into one request. Instead: (1) create the document first to get an `id`; (2) upload images in parallel to `POST /documents/{id}/images` with a concurrency limit of 4–6 simultaneous requests — the browser queues remaining uploads and fires the next as each completes; (3) call `POST /documents/{id}/complete-upload` once all uploads return `201`. This gives live per-image progress feedback and limits exposure to a single failed upload rather than losing the entire batch. **Resume support:** if an upload session is interrupted, `GET /documents/{id}/images` returns which positions already exist — the client re-uploads only the missing ones before calling complete-upload.
- **Document metadata update:** `PATCH /documents/{id}` accepts a JSON body with any subset of `reference`, `authors`, `subjects`, `year_from`, `year_to`, `summary`. Only supplied fields are changed; omitted fields are left untouched. Validate the same invariants as creation (year range, nonblank reference). Return `200` with the full updated document. `updated_by` is always set from the token. If `subjects` is supplied it **replaces** the array (client owns the merge); the LLM enrichment step will re-append its keywords on the next summarization run.
- **Location creation (L1):** JSON `name` is trimmed and nonblank, with exact case-sensitive uniqueness enforced by `uq_locations_name` (`409` on conflict, including soft-deleted names). Nullable metadata: `kind`, `region`, `modern_name`, `description`; no kind enum. Coordinates are paired finite values in latitude [-90,90], longitude [-180,180], or both absent; zero is valid. Return `201` with public metadata, ID, timestamps, and nullable `thumbnail`. API validation is implemented; database range checks require a coordinated follow-up migration with #25 owner (the merged schema enforces only the pair check).
- **Document↔location association (L3):** POST accepts a positive integer `location_id` only and returns `201` with `{document_id, location_id}`; duplicate links return `409`. DELETE returns empty `204`, also when the link is already absent. Both require live parents (`404` for missing/deleted), valid IDs/payload (`422`), and an approved verified principal (`401`/`403` otherwise). Only actual changes update document `updated_at` and `updated_by`; unlink removes only the join row. Document detail includes live `{id, name}` location summaries ordered by name then ID, with `[]` for none. The existing location detail reflects live linked documents. L3 owns this additive detail schema/service extension under #35; no migration or shared-media change is needed. Transactions lock document then location with `FOR UPDATE` through commit; future #27/location soft-delete writers must coordinate the same order if locking both parents and preserve associations. Only `23505` on `pk_document_locations` maps to `409`, with rollback. See the [L3 contract](../README.md#documentlocation-association-contract-l3-35).
- **Document filter/search:** query `q` (optional text search against OCR), `authors`, `subjects`, `year_from`, `year_to`, `location_id`, `sort`, `page`, `page_size`. Without `q`, browse by metadata filters; with `q`, also search `document_images.ocr_text`. Each result card includes reference, metadata, page count, thumbnail URL, OCR status, and any matching locations.
- **Filters:** return sorted distinct values for `authors`, `subjects`, locations, and year range drawn from live (non-deleted) documents.
- **Location detail (L2):** `GET /locations/{id}` accepts a positive integer ID (malformed/nonpositive: `422`); absent or soft-deleted locations return `404`. Returns public location fields plus `images[]` ordered by position then ID and `documents[]` ordered by reference then ID. Empty collections are `[]`. Images contain `id`, `position`, nullable `caption`, `image_url`, and `thumbnail_url`; documents contain only `id` and `reference`, drawn from live records linked through `document_locations`. Separate collection queries prevent cross-product duplication. Image URLs follow #36’s protected `/api/locations/{id}/images/{image_id}/file?variant=full|thumbnail` contract; delivery is implemented by L4 using the shared private-media helpers. No filesystem keys are exposed. The top-level `thumbnail` selects the first image by position, or is null for an empty collection. See the README L2 contract.
- **Location list / GIS:** `GET /locations` returns a plain, unpaginated JSON array of all live public location records ordered by `name, id`; empty is `[]`. `has_coordinates=true` restricts to complete coordinate pairs, omitted/false includes unlocated records, and malformed booleans return `422`. Records include nullable metadata, coordinates, timestamps, and `thumbnail`; storage keys and `deleted_at` are excluded. Thumbnails select the first photo by position then ID, using the protected delivery endpoint; empty collections return null. See [request/response examples](../README.md#location-createlist-contract-l1-33). Full detail (images + linked documents) is a separate `GET /locations/{id}` call on marker click.

`ocr_pdf_key` is an internal DB field. Never return it to clients unless the team deliberately adds protected PDF access. Never return any `image_key`, `original_key`, or `thumbnail_key` path to the client — use authenticated streaming endpoints instead.

### Hybrid document search (stretch goal)

With only ~10 volumes, a vector database or embedding pipeline is unnecessary. The planned approach is a two-signal hybrid entirely inside the existing stack:

**Signal 1 — keyword match (high precision):** Normalize the query (lowercase, strip punctuation, tokenize). Match tokens against `documents.subjects` (which includes both human and LLM-extracted keywords). Strong overlap scores highly; this is fast and deterministic.

**Signal 2 — summary full-text match (recall):** Run a PostgreSQL `tsvector`/`tsquery` search against `documents.summary`. This catches cases where the query concept is described in prose but not captured as a discrete keyword.

**Combining scores:** Weight keyword matches more heavily than summary matches (e.g. 2:1). Return results ranked by combined score, filtering out zero-score documents. No LLM call at query time.

**If that proves insufficient:** Precompute a single embedding vector per document summary (one LLM/embedding API call per book, stored as a `float[]` or `pgvector` column). At query time, embed the user's query (one call) and compute cosine similarity in PostgreSQL. This adds one dependency (`pgvector` extension) and one query-time API call but no separate vector database. Implement only if the keyword + summary approach misses meaningful results in practice.

Implementation is a stretch goal. The data model already supports it — `documents.summary` and `documents.subjects` are in the schema. No new tables or columns are needed to begin.

## 6. OCR using PostgreSQL as the job queue

The OCR pipeline and worker adapter are now included in this repo. The worker is defined in the deployment Compose file behind the optional `ocr` profile; it is not deployed yet. The API upload-completion flow that creates pending jobs is still under development. The worker needs access to the private media mount and database. The API displays indexed per-image transcription text without requiring any public access to the generated PDF.

**Decided pipeline:** Kraken performs line segmentation on each page image, producing numbered line regions. Those regions are sent to Gemini for transcription in `[N]: text` format. A second Gemini pass corrects the output. The worker writes per-image `ocr_text` into `document_images` and assembles a searchable PDF. Deployment details (image, Compose wiring, credentials) are owned by the worker track.

Proposed durable flow:

1. API validates and stores each image and its `document_images` row. Once the uploader explicitly marks a document complete, the API commits one `pending` `ocr_jobs` row in PostgreSQL, recording the chosen `engine` and the current `pages_total`. It sends a PostgreSQL `NOTIFY` **after commit** as a wake-up signal. Repeating the completion request must not create a duplicate active job.
2. Worker waits with `LISTEN` and also polls periodically so missed notifications do not strand jobs. In a transaction, it claims one ready job (`FOR UPDATE SKIP LOCKED`) and transitions it to `processing`. This prevents two workers handling the same document at once.
3. Worker claims only jobs for live documents and checks again before OCR requests and before publishing the PDF. It reads the document's ordered images by `position`, transcribes each one, increments `pages_done` after each success, produces the multi-page searchable PDF on the private filesystem, and writes extracted text into each `document_images.ocr_text` row. After the PDF is safely in place, it stores `documents.ocr_pdf_key`, sets job `status` to `done`, and records `finished_at`. If it detects a soft-deleted document, it sets the job to `cancelled`; on a recoverable error it records `error` and increments `attempts`; on exhausting retries it sets `status` to `failed`.

The **table** is the durable queue; `NOTIFY` is only a low-latency nudge. PostgreSQL cannot search text merely because a PDF exists on disk — the worker must write OCR text into `document_images.ocr_text` for the database index. This avoids another broker container at the project's expected volume. Do not send real archive data to an external transcription provider until the school's privacy/no-retention arrangement and the specific pipeline are confirmed.

### LLM summarization and keyword enrichment

After OCR completes (job reaches `done`), the worker — or a lightweight follow-up task — makes one LLM call with the full concatenated `ocr_text` and requests two outputs:

1. A ~200-word prose **summary** of the volume → stored in `documents.summary`.
2. **10–15 semantic keywords**: topics, themes, era, place names, concepts, and useful synonyms that a researcher might search for → merged (deduplicated) into `documents.subjects`.

Both are generated in a single call to minimize latency and cost. The LLM does not run at query time; keywords are pre-indexed alongside the editor-supplied subjects. This means a search for "slave trade" can match a document whose subject was stored as "commerce" if the LLM emitted "slave trade" as a keyword — without any runtime inference overhead.

If the LLM call fails, the job is still considered `done` (OCR text is preserved); summarization failure should be tracked separately (e.g. `summary` remains `NULL`, retried lazily) so a transient API error does not block the OCR result from being searchable.

## 7. Deployment and release plan

### Current manual test deployment

- Reclaim Cloud has a platform Nginx load balancer providing HTTPS for the generated `*.reclaim.cloud` URL and redirecting HTTP to HTTPS. It forwards to the Docker Engine host's frontend port. Its `large_client_header_buffers` setting was raised from `4 2k` to `4 16k` to handle Clerk sessions; verify that setting after future topology changes.
- The deployed stack currently runs frontend/Nginx, FastAPI API, and PostgreSQL 17. The updated Compose file adds a host media mount to the API and an OCR worker behind the optional `ocr` profile; neither change has been deployed yet. The API uses `db:5432` over the Compose network, and PostgreSQL persists in the `pgdata` named volume.
- Frontend and backend images were built and pushed manually to GHCR, then pulled by the server. The public Clerk publishable key was supplied at frontend image build time. Backend Clerk issuer, exact authorized HTTPS origin (no trailing slash), approved emails, and database credentials are in the uncommitted server `.env`.
- HTTPS routing, approved-user sign-in, unapproved-user denial, and expected 501 archive scaffolds have been checked. This is not a full data/backup/OCR test and should not be treated as production readiness.

### Planned additions and automation

1. Add the private host media directory and API/worker bind mounts when uploads/OCR are implemented. That directory must hold document image originals and derivatives, location images, and generated PDFs with appropriate access controls. Add the worker service/image only after its code and tests are integrated.
2. Add Alembic migrations for: `document_images` (replacing or renaming the old page table), `locations`, `document_locations`, `location_images`, `ocr_jobs` with the new fields, and `documents.ocr_pdf_key`/`summary`. Back up PostgreSQL **and** media together and test restore before real data or automated releases.
3. Continue local/CI testing with synthetic fixtures. Keep testing/staging and production as separate environments with distinct volumes, credentials, and Clerk instances when those environments are created.
4. Activate the draft release workflow only when manual deployment and recovery are verified. CI runs first; GitHub Actions builds commit-SHA-tagged frontend, API, and eventually worker images, pushes them to GHCR, then connects over SSH. The server pulls those image tags, applies migrations, and runs Compose. The current draft workflow is intentionally outside `.github/workflows` and does not run.

The existing release script is a **Compose replacement**, not a zero-downtime rolling deployment and not an automatic rollback. A failed migration can require intervention, and rolling back an image does not reverse a migration. Review backups, compatible migrations, server SSH access, GHCR read credentials, and approval rules before enabling automatic deployment from `main`.

## 8. Decisions to confirm with the team/client

1. Does one `documents` row correspond to one physical book, a volume, or another archival unit? Can reference numbers repeat?
2. Confirm `document_images` field names and semantics before migration: is `position` the right ordering key, or should it be `page_number`? Is `filename` from the original camera file always available?
3. Which location metadata fields are supplied by the client? The design assumes `name`, `kind`, `region`, `modern_name`, `description`, and optional coordinates. Confirm before writing migrations.
4. GIS map scope: is this a confirmed stretch goal or explicitly out of scope for CS 440? Coordinates and `kind`/`region` fields are designed for it — remove them if the map is not happening.
5. How does the uploader declare that a book's pages are complete before the whole-book OCR job is queued? What happens if pages are later replaced or added?
6. Should `ocr_pdf_key` ever be exposed as a download link to users, or is it permanently internal?
7. What are the host disk limit, media backup/restore process, file retention rules, permitted external transcription providers, and OCR retry/resource limits?

## 9. Source of truth and update rule

- Existing code and Alembic migrations define what is implemented today. The root [README](../README.md) contains the original provisional ER diagram. [Deployment notes](../deployment/README.md) describe the current manual commands and inactive release draft.
- The team's **API Contract PDF** informed section 5 but is not checked into this repository. This document records deliberate changes to it; the team should update the shared contract before treating it as final.
- When a schema/API decision is finalized, update this document, the README diagram, API schemas, tests, and migration in the same pull request. Do not edit an Alembic migration already merged to `main`.


### L4 location-photo storage contract

See [location photo operations](location-photo-storage.md) for the exact limits,
failure protocol, deployment prerequisites and outstanding ownership decisions.
L4 uses the existing `STORAGE_PATH` root and `location_images` constraint without
schema changes. Shared `app/services/media.py` helpers serve both document and
location derivatives. Document upload acceptance and original retention remain
unchanged; L4 accepts decoded JPEG/PNG only and never creates OCR work.
