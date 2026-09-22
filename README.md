# Digital Archive (CS 440)

React (Vite) frontend, FastAPI backend, PostgreSQL database.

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

## Changing the database schema

1. Edit or add models in `backend/app/models/`. A new model file must be imported in `app/models/__init__.py`, or Alembic won't see it.
2. Generate a migration: `alembic revision --autogenerate -m "add documents table"`
3. **Read the generated file in `alembic/versions/`**. Autogenerate misses some changes (e.g. renames look like drop + add).
4. Apply it: `alembic upgrade head`
5. Commit the model change and the migration together.

## Git workflow

Don't commit to `main` directly. Create a branch (`git checkout -b feature/short-name`), push it, and open a pull request. CI runs the backend tests and the frontend lint and build on every pull request.
