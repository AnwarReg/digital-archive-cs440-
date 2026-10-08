# Digital Archive (CS 440)

React (Vite) frontend, FastAPI backend, PostgreSQL database.

For the consolidated architecture, API, storage, OCR, and deployment plan, see [the master design](docs/master-design.md). It distinguishes running code from provisional design decisions.

```
frontend/            React app (Vite)               http://localhost:5173
backend/             FastAPI                        http://localhost:5001  (API docs: /docs)
  app/main.py        app entry point, mounts routers under /api
  app/routers/       API endpoints, one file per resource (documents.py, health.py)
  app/schemas/       Pydantic schemas: the JSON shapes the API accepts and returns
  app/models/        SQLAlchemy models, one file per table (import each in __init__.py)
  app/db.py          database engine, session, and get_db dependency
  app/config.py      settings loaded from backend/.env
  alembic/           database migrations
docker-compose.yml   local Postgres (dev only, dummy data)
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
├── worker/                   OCR pipeline and PostgreSQL job worker (deployment pending)
│   ├── Dockerfile            scaffold; not functional until W1 is implemented
│   ├── requirements.txt
│   └── app/
│       └── worker.py         stub only
├── frontend/                 React 19 + Vite
└── docker-compose.yml        db only (worker service added when W1 is complete)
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

The **worker** is a separate service. When implemented, it will have its own database connection and its own model definitions for the tables it touches. It does not import anything from the backend package.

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
cp .env.example .env
alembic upgrade head             # apply all migrations
uvicorn app.main:app --reload --port 5001
```

Check http://localhost:5001/api/health and the interactive API docs at http://localhost:5001/docs.
Port 5001 is used because macOS reserves 5000 for AirPlay.

**3. Frontend** (in a second terminal):

```bash
cd frontend
npm install
npm run dev                      # http://localhost:5173
```

The home page shows "Backend status: ok" when everything is connected.

## Daily workflow

```bash
docker compose up -d --wait      # start the database (repo root)
cd backend && source .venv/bin/activate
alembic upgrade head             # apply migrations your teammates merged
uvicorn app.main:app --reload --port 5001
```

Run backend tests with `pytest` (from `backend/`, database running). Tests use a separate `archive_test` database that is created automatically, and every test is rolled back afterwards, so tests never touch your dev data. Use the `client` fixture for API tests and `db_session` for direct database access (see `tests/conftest.py`). Stop the database with `docker compose down`. Your data is kept in a Docker volume; `docker compose down -v` deletes it.

## Data model

The database schema below is implemented in SQLAlchemy models and Alembic migrations. API and worker features that use several of these tables are still planned. See the [master design](docs/master-design.md#3-data-model) for the full rationale and open questions.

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
        string ocr_text "extracted text for this page, searchable"
        timestamptz created_at
        timestamptz updated_at
    }

    ocr_jobs {
        int id PK
        int document_id FK
        string engine "gemini, qwen or kraken"
        string status "pending, processing, done or failed"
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
- Deleting a **document** soft-deletes it (`deleted_at`); its `document_images` and `ocr_jobs` rows are removed. Deleting an image nulls `ocr_pdf_key` to flag a re-run.
- Deleting a **location** soft-deletes it; existing `document_locations` rows are preserved but the location is excluded from map and filter results.
- Image and PDF bytes are **never** stored in the database — only their relative storage keys. Keys are never sent to browsers; images are streamed via authenticated API endpoints (SRS 5.1).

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

## Git workflow

Don't commit to `main` directly. Create a branch (`git checkout -b feature/short-name`), push it, and open a pull request. CI runs the backend tests and the frontend lint and build on every pull request.

## Archive API scaffold

Stub routes return HTTP **501** `{"detail":"This archive endpoint is not implemented yet."}`. Invalid parameters return 422. The full endpoint list with request/response shapes is in [`docs/api_contract.xlsx`](docs/api_contract.xlsx). Below is a summary by group.

**Documents**
- `POST /api/documents` — create a document through the service layer; duplicate references return 409
- `GET /api/documents/{id}` — fetch one document with its linked locations (implemented)
- `GET /api/documents?page=&page_size=` — paginated document list; soft-deleted documents are excluded
- `PATCH /api/documents/{id}` — update metadata; `subjects` replaces the full array
- `DELETE /api/documents/{id}` — soft-delete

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
- `GET /api/locations?has_coordinates=true` — implemented: list locations; `has_coordinates=true` returns map-ready records for the GIS view
- `GET /api/locations/{id}` — full detail with nested `images[]` and linked `documents[]`
- `PATCH /api/locations/{id}` — partial update
- `DELETE /api/locations/{id}` — soft-delete; preserves `document_locations` rows
- `POST /api/locations/{id}/images` — upload a location photograph
- `POST /api/documents/{id}/locations` — link a location to a document
- `DELETE /api/documents/{id}/locations/{location_id}` — remove the association

**Filters**
- `GET /api/filters` — distinct `authors`, `subjects`, `locations`, and year range from live documents

Add new contracts in `app/schemas`, routes in `app/routers`, and data access in `app/services`. Storage keys are never returned to clients — images are always served through the streaming endpoints above.

### Location create/list contract (L1, #33)

Both endpoints require an approved session: missing/invalid tokens return `401`,
and unapproved accounts return `403`. Every approved user may create locations.

`POST /api/locations` accepts a required, trimmed, nonblank historical `name`.
Names are exactly case-sensitive after trimming (`Annamaboe` and `annamaboe`
remain distinct); duplicate names return `409` via `uq_locations_name`, including
names reserved by soft-deleted records. Optional `kind`, `region`, `modern_name`,
and `description` default to null; `kind` has no fixed enum. Keep modern spelling
in `modern_name`. Coordinates must both be null/omitted or both finite numbers,
with latitude in [-90, 90] and longitude in [-180, 180]. Zero is valid. Invalid
payloads and malformed boolean filters return `422`.

Minimal request: `{"name":"Annamaboe"}`. Fully populated synthetic request:

```json
{"name":"Annamaboe","kind":"town","region":"Gold Coast","modern_name":"Anomabu","description":"Synthetic example","latitude":0,"longitude":0}
```

Example `201` response (IDs and timestamps are generated):

```json
{"id":1,"name":"Annamaboe","kind":"town","region":"Gold Coast","modern_name":"Anomabu","description":"Synthetic example","latitude":0.0,"longitude":0.0,"created_at":"2026-10-06T12:00:00Z","updated_at":"2026-10-06T12:00:00Z","thumbnail":null}
```

`GET /api/locations` returns a plain JSON array of these public records, ordered
by `name, id`, with no pagination or silent truncation. An empty collection returns
`[]`. Omitted/false `has_coordinates` returns all live records; true returns only
complete coordinate pairs. Soft-deleted records never appear. Storage keys and
`deleted_at` are excluded from the public response.

`thumbnail` is nullable and currently always null. Issue #36 will supply the first
photo by position through a protected URL, once shared media delivery is available;
L1 does not invent a streaming URL or expose a storage key.

### Location detail contract (L2, #34)

`GET /api/locations/{id}` returns `200` with the same public location metadata
as create/list, plus `images` and `documents` (both `[]` when empty). IDs must
be positive integers; malformed/nonpositive values return `422`. Missing and
soft-deleted places return `404`. The existing approved-session requirement
returns `401` for missing/invalid sessions and `403` for unapproved accounts.

The additional fields on a populated synthetic location look like:

```json
{
  "images": [
    {
      "id": 12,
      "position": 1,
      "caption": null,
      "image_url": "/api/locations/7/images/12/file?variant=full",
      "thumbnail_url": "/api/locations/7/images/12/file?variant=thumbnail"
    }
  ],
  "documents": [{"id": 3, "reference": "TEST 1"}]
}
```

Images are ordered by position then ID. Documents are ordered by reference
then ID, include only live records explicitly linked through
`document_locations`, and appear once. No storage keys, original paths, or
private roots are returned. Fixture-based PostgreSQL tests seed relationships
directly, without depending on future link/upload endpoints.

Image URLs use the protected route specified in #36. Its delivery endpoint,
shared-media coordination with #30/#31, and usable uploaded-photo URLs remain
#36 work; L2 does not implement streaming or storage. The inherited top-level
`thumbnail` remains null until that integration. No schema migration is needed.
