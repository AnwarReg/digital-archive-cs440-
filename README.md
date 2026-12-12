# Digital Archive (CS 440)

React (Vite) frontend, FastAPI backend, PostgreSQL database, and an OCR worker.

New to the project? [DEVELOPMENT.md](DEVELOPMENT.md) walks through the whole cycle: setting up your machine and editor, making a change, testing it, opening a pull request, and how a merge is released.

For Reclaim Cloud and PostgreSQL setup, Clerk configuration, CI/CD, backups,
and release recovery, follow the [deployment and release guide](deployment/README.md).
Keep credentials, the private deployed URL, and archive scans out of the repo.

For the original architecture and design decisions, see [the master design](docs/master-design.md). It is a historical design baseline; the code, migrations, and deployment guide describe the current implementation.

For the upload review, OCR start, and deleted-reference behavior, see [upload workflow and deletion](docs/upload-workflow-and-deletion.md).

```
frontend/            React app (Vite)               http://localhost:5173  (editor area: /admin/)
backend/             FastAPI                        http://localhost:5001  (API docs: /docs)
  app/main.py        app entry point, mounts routers under /api
  app/routers/       API endpoints, one file per resource (documents.py, health.py)
  app/schemas/       Pydantic schemas: the JSON shapes the API accepts and returns
  app/models/        SQLAlchemy models, one file per table (import each in __init__.py)
  app/db.py          database engine, session, and get_db dependency
  app/config.py      settings loaded from backend/.env
  alembic/           database migrations
worker/              OCR job worker (optional locally, see "OCR worker" below)
docker-compose.yml   local Postgres and OCR worker (dev only, dummy data)
```

In development, Vite forwards every `/api/*` request to the backend, so frontend code calls `fetch('/api/...')` with no hostname and no CORS setup.

## Architecture

```
DigitalArchive/
├── backend/                  FastAPI — HTTP layer and business logic
│   ├── Dockerfile
│   ├── requirements.txt
│   ├── alembic/              ALL migrations (single source of truth for the schema)
│   └── app/
│       ├── main.py           mounts routers, registers exception handlers
│       ├── auth.py           Clerk JWT validation and allowlist check
│       ├── config.py         pydantic-settings, reads backend/.env
│       ├── db.py             engine, session, get_db dependency
│       ├── models/           SQLAlchemy ORM models, one file per table
│       ├── schemas/          Pydantic request/response shapes (the JSON contract)
│       ├── routers/          HTTP surface only — one file per resource group
│       └── services/         All business logic and database access
├── worker/                   OCR pipeline and PostgreSQL job worker
│   ├── Dockerfile
│   ├── requirements.txt
│   └── app/
│       ├── worker.py         claims pending OCR jobs, saves page text, builds the searchable PDF
│       └── pipeline/         Kraken line segmentation + Gemini transcription
├── frontend/                 React 19 + Vite
└── docker-compose.yml        db, plus the worker under the "ocr" profile
```

### Request flow (backend)

The backend enforces a strict three-layer pattern. Every request travels the same path:

```
HTTP request
    → router   (app/routers/)   parse request, call one service function, return response
    → service  (app/services/)  business logic, validation, database access, error handling
    → model    (app/models/)    SQLAlchemy ORM definitions
```

**Routers** are HTTP-only. They receive the database session via `Depends(get_db)` and pass it to the service — they never call db methods directly. No business logic.

**Services** receive the `db` session as a parameter, apply business rules, access the database, and raise application-level exceptions (e.g. `DocumentNotFound`, `DuplicateReference`). Exception handlers registered in `main.py` convert these to HTTP responses. Services never import from FastAPI.

**Models** are ORM definitions only — no methods, no logic.

The **worker** is a separate service with its own database connection and its own SQL for the tables it touches. It does not import anything from the backend package.

## Prerequisites

- Node.js 20.19+ or 22.12+
- Python 3.11+
- Docker Desktop (must be running)

## First-time setup

**1. Start the database** (from the repo root):

```bash
docker compose up -d --wait
```

Postgres listens on port **5433** (not 5432), so it won't clash with a Postgres you may already have installed.

**2. Backend:**

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
pip install -r ../worker/requirements-dev.txt   # one backend test runs the worker
cp .env.example .env
alembic upgrade head             # apply all migrations
uvicorn app.main:app --reload --port 5001
```

Check http://localhost:5001/api/health and the interactive API docs at http://localhost:5001/docs.
Port 5001 is used because macOS reserves 5000 for AirPlay.
Before starting, fill in `CLERK_ISSUER`, `CLERK_AUTHORIZED_PARTIES`, and
`ARCHIVE_ALLOWED_EMAILS` in `backend/.env` using the [Clerk instructions](deployment/README.md#1-configure-clerk-and-test-locally).

**3. Frontend** (in a second terminal):

```bash
cd frontend
cp .env.example .env             # set VITE_CLERK_PUBLISHABLE_KEY
npm ci
npm run dev                      # http://localhost:5173
```

Open http://localhost:5173 for the reader and http://localhost:5173/admin/ for
the editor area. A private archive requires an approved Clerk account.
Step-by-step instructions for beginners, including editor setup, are in
[DEVELOPMENT.md](DEVELOPMENT.md).

## Daily workflow

```bash
docker compose up -d --wait      # start the database (repo root)
cd backend && source .venv/bin/activate
alembic upgrade head             # apply migrations your teammates merged
uvicorn app.main:app --reload --port 5001
```

Run backend tests with `pytest` (from `backend/`, database running). Tests use a separate `archive_test` database that is created automatically, and every test is rolled back afterwards, so tests never touch your dev data. Use the `client` fixture for API tests and `db_session` for direct database access (see `tests/conftest.py`). Stop the database with `docker compose down`. Your data is kept in a Docker volume; `docker compose down -v` deletes it.

## OCR worker (optional)

Without the worker, uploaded documents stay at OCR "pending". Run it when you work on OCR features:

```bash
cp worker/.env.example worker/.env      # then set OPENROUTER_KEY (never commit it)
docker compose --profile ocr up -d --build --wait
docker compose logs -f worker           # watch jobs being claimed and finished
```

The first build takes several minutes (it installs CPU-only PyTorch for Kraken). The worker reads and writes the same media folder as the backend: `/tmp/digital-archive-media` by default. If you changed `STORAGE_PATH` in `backend/.env`, start it with `LOCAL_MEDIA_PATH=<that folder>` too.

Test with synthetic pages only (SRS DC-2): each OCR run sends page images to OpenRouter and costs money. Upload a document with a few pages, and its job should go from pending to done, with text on each page and a searchable PDF to download. To check jobs directly:

```bash
docker compose exec db psql -U archive -c "SELECT id, document_id, status, pages_done, pages_total, attempts, error FROM ocr_jobs ORDER BY id DESC LIMIT 5;"
```

Without a key the worker exits at startup ("OpenRouter key are required" in its logs). Stop the worker with `docker compose --profile ocr stop worker`; `docker compose down` stops everything.

## Data model

The schema is implemented through SQLAlchemy models and Alembic migrations.
The diagram below is an overview; the model and migration files are the source
of truth for current columns and constraints. See the [master design](docs/master-design.md#3-data-model) for the original rationale.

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
        string_array authors "unknown authors left out"
        string_array subjects "human-entered + LLM-enriched after OCR"
        int year_from "indexed"
        int year_to "must be >= year_from"
        string summary "optional, AI-written volume summary"
        string ocr_pdf_key "optional, whole-volume searchable PDF"
        timestamptz created_at
        timestamptz updated_at
        string updated_by "email of last editor"
        timestamptz deleted_at "legacy soft deletes, empty = live"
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
        string ocr_text "extracted text for this page, searchable"
        timestamptz created_at
        timestamptz updated_at
    }

    ocr_jobs {
        int id PK
        int document_id FK
        string engine "gemini, qwen or kraken"
        string status "pending, processing, done, failed or cancelled"
        int pages_total "images in the volume when the job started"
        int pages_done "live progress"
        string error "optional, why it failed"
        int attempts
        timestamptz created_at
        timestamptz started_at
        timestamptz finished_at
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

| Table | Status | Notes |
|---|---|---|
| `documents` | Built | One handwritten book or archival volume. Requires a `reference`. `subjects` is seeded by the editor and enriched by the LLM pipeline after OCR. |
| `document_locations` | Schema built | Many-to-many join between documents and locations. A document may mention many places; a location may appear in many documents. |
| `locations` | Schema built | A named real-world place. `latitude`/`longitude` are optional but must be supplied as a pair; used by the GIS map stretch goal. |
| `document_images` | Schema built | One scanned page per row. `ocr_text` is stored per page; full-text search and image handling are planned. `original_key` is never served to browsers. |
| `ocr_jobs` | Schema built | One job per OCR run. Tracks engine, live progress, and failure details. Queue and worker behavior are planned. |
| `location_images` | Schema built | Photographs of a location — illustrative, not archival. Ordered by `position` within their location. |

**Relationships and delete rules**

- A document can mention **many** locations; a location can appear in **many** documents. The association is recorded in `document_locations` (composite PK, no extra columns).
- Deleting a **document** permanently removes its database row, pages, location links, OCR jobs, and stored image/PDF files. Active OCR must finish first. Deleting an image nulls `ocr_pdf_key` to flag a re-run. Previously soft-deleted documents are not purged by this change.
- Deleting a **location** permanently removes its record, photos, stored files, and document links; linked documents remain. Previously soft-deleted locations are not purged.
- Image and PDF bytes are **never** stored in the database — only their relative storage keys. Keys are never sent to browsers; images and searchable PDFs are delivered through authenticated API endpoints (SRS 5.1).

Document uploads accept JPEG and PNG files up to 20 MiB, or Nikon NEF files up to 64 MiB. Decoded images must be no larger than 40 million pixels or 12,000 pixels on either side; this excludes some 45 MP cameras unless their scans are resized first. The API prepares at most two uploads at once per backend process to limit memory use during RAW conversion.

**Later, when the features that need them are built:** word-level bounding boxes from OCR (SRS 5.2.3), related documents (SRS 3.5), and user/allowlist table to replace the env-var allowlist.

## Changing the database schema

1. Edit or add models in `backend/app/models/`. A new model file must be imported in `app/models/__init__.py`, or Alembic won't see it.
2. Generate a migration: `alembic revision --autogenerate -m "add documents table"`
3. **Read the generated file in `alembic/versions/`**. Autogenerate misses some changes (e.g. renames look like drop + add).
4. Apply it: `alembic upgrade head`
5. Commit the model change and the migration together.
6. If tables or relationships changed, update the [Data model](#data-model) diagram in the same pull request.

**Before merging a pull request that has a migration**, pull the latest `main` into your branch and run `alembic heads`. If it prints **more than one** revision, a teammate's migration was merged first and both now claim to come next. Fix it by rebuilding yours on top of theirs:

```bash
alembic downgrade -1          # undo your migration in your local database
# delete your migration file from alembic/versions/
alembic upgrade head          # apply the teammate's migration
alembic revision --autogenerate -m "your message"   # regenerate yours, now after theirs
```

Never edit a migration that is already on `main`; teammates' databases have already applied it. Write a new migration instead.

## Reader access

The archive is private by default. An approved editor can use **Make public** or
**Make private** in the editor area; this stores the reader-access flag in the
database. Public mode permits unauthenticated reads, while editing still
requires an approved Clerk session. `GET /api/site` reports the current flag.

## Git workflow

Don't commit to `main` directly. Create a branch (`git switch -c feat/short-name`, or `fix/` or `docs/`), push it, and open a pull request. CI runs backend tests and migrations, frontend lint/tests/build, and worker tests. After a PR is merged to `main`, the release workflow reruns CI, builds the three application images, pushes them to GHCR, and deploys over SSH. Follow [DEVELOPMENT.md](DEVELOPMENT.md) for the contributor steps and the [release walkthrough](deployment/README.md#5-release-through-github-actions) for server details.

## API routes

Invalid parameters return 422. When running the API locally, open
`http://localhost:5001/docs` for the current endpoint list and request/response
shapes. Below is a summary by group.

**Documents**
- `POST /api/documents` — create a document through the service layer; duplicate references return 409
- `GET /api/documents/{id}` — fetch one document with its linked locations (implemented)
- `GET /api/documents/{id}/searchable-pdf` — download the finished OCR PDF with an approved session; returns 404 until it is ready
- `GET /api/documents?q=&authors=&subjects=&year_from=&year_to=&location_id=&sort=&page=&page_size=` — paginated document list, metadata filters, and optional full-text search; soft-deleted documents are excluded (implemented)
- `PATCH /api/documents/{id}` — partially update supplied metadata; `subjects` replaces the full array; unknown and soft-deleted IDs return 404 (implemented)
- `DELETE /api/documents/{id}` — permanently delete the document and its media; active OCR returns 409; unknown and previously soft-deleted IDs return 404 (implemented)

**Document images** (scanned pages)
- `POST /api/documents/{id}/images` — upload one page (`multipart/form-data`, `file` + `position`). For 40–100 pages, upload 4–6 in parallel; check existing positions with `GET /api/documents/{id}/images` before resuming an interrupted session.
- `GET /api/documents/{id}/images/{image_id}` — metadata and OCR text for one page
- `GET /api/documents/{id}/images/{image_id}/file?variant=full|thumbnail` — stream authenticated image derivative; originals are never served
- `PATCH /api/documents/{id}/images/{image_id}` — reorder or relabel a page
- `DELETE /api/documents/{id}/images/{image_id}` — remove page and its files; nulls `ocr_pdf_key`
- `POST /api/documents/{id}/complete-upload` — declare pages complete and enqueue one OCR job (idempotent)
- `GET /api/ocr-jobs/{document_id}` — live OCR progress (`pages_done`, `pages_total`, `status`)

**Locations**
- `POST /api/locations` — implemented: create a location; `latitude`/`longitude` must be a pair or both omitted
- `GET /api/locations` — implemented authenticated location list with original and modern names and their IDs; `has_coordinates=true` filters to map-ready records; optional `document_id` filters to places linked to an active document, and `document_count` reports active linked writings. See [Map explorer](docs/map-view.md)
- `GET /api/locations/{id}` — full detail with nested `images[]` and linked `documents[]`
- `PATCH /api/locations/{id}` — implemented: partial metadata update; coordinates must be sent together (both null clears them); returns updated location detail
- `DELETE /api/locations/{id}` — permanently delete the location, its photos, files, and document links; linked documents remain
- `POST /api/locations/{id}/images` — upload a location photograph
- `POST /api/documents/{id}/locations` — implemented: link a location to a document
- `DELETE /api/documents/{id}/locations/{location_id}` — implemented: remove the association

**Document browse and search**
- `GET /api/filters` — distinct authors, subjects, linked locations, and year bounds for the filter UI
- `GET /api/documents` — paginated browsing and search with optional metadata filters and `q`; when present, `q` searches document metadata and OCR text after the metadata filters are applied
- `sort=relevance` ranks matching results by full-text relevance; without a search term, the default sort is by archive reference

Add new contracts in `app/schemas`, routes in `app/routers`, and data access in `app/services`. Storage keys are never returned to clients — images are always served through the streaming endpoints above.

## Location photo uploads (L4)

In the frontend, open **Places → Add place** to include multiple optional photos
when creating a place, or use **Edit place** to append photos later. Choose JPEG
or PNG files up to 20 MB each, arrange them in the tray, and add optional captions.
Each photo shows upload progress and errors. Partial failures preserve the saved
place and successful photos; retry sends only unsaved photos at their original
positions. The detail page displays the stored photos immediately after saving.

The Add/Edit place form also offers an optional **Linked documents** picker.
Search existing records, select one or more documents across result pages, and
save to create the associations. Existing links remain in place; successful
links are retained on partial failure, and retries send only unfinished links.
The place detail page and each linked document reflect the saved association.

`POST /api/locations/{id}/images` accepts multipart JPEG/PNG `file`, required
positive `position`, and optional `caption`. It returns 201 with photo metadata
and protected full/thumbnail URLs. Fetch these URLs with the approved Clerk
session; `GET /api/locations/{id}/images/{image_id}/file?variant=full|thumbnail`
serves JPEG derivatives. Location detail/list thumbnails select the first ordered
photo. Location photos never enqueue OCR work.

Configure `STORAGE_PATH` to a private media directory. See the
[photo storage contract](docs/location-photo-storage.md) for examples, exact
limits/status codes, persistent deployment storage, cleanup and recovery, and
outstanding team ownership agreements.

### Editing and deleting locations (#66)

Approved users may PATCH any of `name`, `kind`, `region`, `modern_name`,
`description`, `latitude`, and `longitude`. Omitted fields are preserved;
optional fields accept `null`. Names are trimmed and cannot be blank or null.
Coordinates must be sent together, within their geographic bounds, or both
`null` to remove the map position. Unknown fields and invalid input return 422;
names reserved by another location (including a deleted one) return 409.

DELETE returns an empty 204 and permanently deletes the place, its photos,
stored files, and document links. Linked documents remain. Previously soft-deleted
places remain stored and continue to reserve their names. Missing and already deleted locations
return 404 for both write endpoints. Writes lock only the location row through
commit, coordinating with association writes without acquiring document locks
in reverse order. No migration is needed.


### Document/location association contract (L3, #35)

Approved users may POST `{"location_id": 1}` to `/api/documents/{id}/locations`.
A new link returns `201` with `{"document_id": 2, "location_id": 1}`;
an existing link returns `409`. DELETE `/api/documents/{id}/locations/{location_id}`
returns an empty `204`, including retries when the link is already absent.
Both operations return `404` for missing or soft-deleted parents and `422` for
invalid IDs or payloads. JSON location IDs must be positive integers; extra fields
are rejected. Missing/invalid sessions return `401`, unapproved accounts `403`.

Only actual relationship changes update the document's `updated_at` and
`updated_by` (the verified editor email). Unlinking removes only the join row,
preserving both parents and all images. Document detail includes `locations: []`
or live `{ "id": ..., "name": ... }` summaries sorted by name then ID. Location
detail immediately reflects changes through its existing live `documents` list.
No storage keys or deleted records are exposed.

L3 owns the additive `DocumentRead.locations` integration specified by #35;
#26's list/create behavior is preserved. Association transactions acquire
`FOR UPDATE` locks on the live document first, then the live location, and hold
them through commit. Future #27 and location lifecycle writers must coordinate
this same order when locking both parents; permanent location deletion removes associations.
The existing composite primary key enforces uniqueness, and only its PostgreSQL
unique-violation error is translated to `409`. No schema migration is added.
