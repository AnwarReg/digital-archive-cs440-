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

This is the original provisional schema. Only `documents` exists so far. The [master design](docs/master-design.md#3-data-model) now proposes shared searchable metadata for documents **and location images**, plus document-level OCR jobs and private searchable-PDF storage; review that proposal before implementing these other tables.

```mermaid
erDiagram
    locations |o--o{ documents : "is the place of"
    locations ||--o{ location_images : "has photos"
    documents ||--o{ document_pages : "has pages"

    documents {
        int id PK
        string reference "indexed, required, NOT unique"
        string_array authors "defaults to empty array"
        string_array subjects "defaults to empty array"
        int year_from "indexed"
        int year_to "must be >= year_from"
        int location_id FK "planned, optional"
        timestamptz created_at "set by the database"
        timestamptz updated_at "set by the database"
        string updated_by "email of last editor, set once auth exists"
        timestamptz deleted_at "soft delete, empty = live"
    }

    locations {
        int id PK
        string name
        string description
        float latitude "optional, for the map view"
        float longitude "optional, for the map view"
        timestamptz created_at
        timestamptz updated_at
        string updated_by
        timestamptz deleted_at
    }

    document_pages {
        int id PK
        int document_id FK
        int page_number "unique per document"
        string file_key "path in file storage, not the image itself"
        timestamptz created_at
    }

    location_images {
        int id PK
        int location_id FK
        string file_key "path in file storage"
        string caption
        timestamptz created_at
    }
```

| Table | Status | Notes |
|---|---|---|
| `documents` | Built | One archival item (a letter, a ledger...). No title: the client's metadata doesn't have one. A document requires a `reference`. |
| `locations` | Planned | A place related to documents. Adds the optional `documents.location_id` foreign key. |
| `document_pages` | Planned | One row per scanned page. Text extracted from a page (SRS 5.2.3) will also be stored here. |
| `location_images` | Planned | Photos of a location. |

**Relationships and delete rules**

- A document has **zero or one** location; a location has many documents. The foreign key lives on the "many" side (`documents.location_id`).
- Deleting a **location** keeps its documents (`location_id` is set to empty) and deletes its photos.
- Deleting a **document** deletes its pages.
- Documents and locations are normally **soft-deleted** (`deleted_at` is set) so nothing is lost by accident.
- Image files are never stored in the database, only their `file_key` (SRS 5.1).

**Later, when the features that need them are built:** users / allowlist (auth), keywords and categories (search and browse, SRS 2.2), related documents (SRS 3.5), and text-extraction jobs (SRS 5.2.3).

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

The read-only archive routes are contracts only: valid requests return HTTP **501**
with `{"detail":"This archive endpoint is not implemented yet."}`. Invalid query
parameters return 422. No database queries, image serving, search, or authentication
are implemented by these stubs. Add Clerk validation and project authorization
before implementing protected data responses. Existing document routes are unchanged.

- `GET /api/documents?page=1&page_size=6`: paginated archival file cards.
- `GET /api/search`: paginated page results. Optional query parameters: `q`, `file`,
  `author`, `location`, `subject`, `from`, `to`, `sort`, `page`, `page_size`.
  Omit `q` to browse. Sort values: `reference` (default), `oldest`, `newest`, `relevance`.
- `GET /api/filters`: dropdown values keyed by `file`, `author`, `location`, `subject`.
- `GET /api/pages/{page_id}`: page metadata, text, image URL, and previous/next IDs.
- `GET /api/pages/{page_id}/image?variant=full`: browser derivative; use
  `variant=thumbnail` for thumbnails. Neither variant exposes originals.

Paginated JSON contracts contain `items`, `total`, `page`, and `pageCount`.
Full response schemas are in `/docs`. Authors and subjects are arrays matching the
existing document model; unavailable descriptive metadata may be null.

`frontend/src/services/archiveApi.js` exposes `listDocuments`, `search`, `getFilters`,
`getPage`, and `imageUrl`, using the existing Vite `/api` proxy. JSON methods return
promises, accept an optional `{ signal }`, and reject unsuccessful responses (including
501). `frontend/src/services/api.js` provides the shared transport for future services.

The archive screens now call these services with loading/error states and retry
controls. Search sends only supported query parameters. File cards and results use
server pagination; the viewer uses `previousPageId`/`nextPageId`, metadata arrays,
and returned image URLs. Failed requests do not fall back to static records.
Until backend services are implemented, archive screens show the 501 unavailable
state. The research guide and other editorial content remain static.

Add future contracts in `app/schemas`, routes in `app/routers`, and data operations
in `app/services`. This scaffold adds no database schema or migrations.
