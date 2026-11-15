"""Shared pytest fixtures.

Tests run against a separate `<dev db name>_test` database (created automatically), so they
never touch development data. Each test runs inside a transaction that is rolled back
afterwards, so tests can't affect each other, even when the code under test calls commit().
"""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app import models  # noqa: F401  (registers every model on Base.metadata)
from app.config import settings
from app.db import Base, get_db
from app.main import app
from app.auth import ArchiveUser, allow_reader, require_user

_dev_url = make_url(settings.database_url)
TEST_DATABASE_URL = _dev_url.set(database=f"{_dev_url.database}_test")


def _create_test_database_if_missing() -> None:
    admin = create_engine(TEST_DATABASE_URL.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        exists = conn.scalar(
            text("SELECT 1 FROM pg_database WHERE datname = :name"),
            {"name": TEST_DATABASE_URL.database},
        )
        if not exists:
            conn.execute(text(f'CREATE DATABASE "{TEST_DATABASE_URL.database}"'))
    admin.dispose()


@pytest.fixture(scope="session")
def test_engine() -> Iterator[Engine]:
    _create_test_database_if_missing()
    engine = create_engine(TEST_DATABASE_URL)
    # Rebuild the tables from the models on every run, so the test schema always matches the code.
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    yield engine
    engine.dispose()


@pytest.fixture
def db_session(test_engine: Engine) -> Iterator[Session]:
    connection = test_engine.connect()
    transaction = connection.begin()
    # commit() in the code under test only releases a savepoint; everything is rolled back below.
    session = Session(bind=connection, join_transaction_mode="create_savepoint")
    yield session
    session.close()
    transaction.rollback()
    connection.close()


@pytest.fixture
def client(db_session: Session) -> Iterator[TestClient]:
    """A TestClient whose endpoints use the test session instead of the dev database."""
    app.dependency_overrides[get_db] = lambda: db_session
    # Document behavior tests use an explicit principal; auth tests use real verification.
    app.dependency_overrides[require_user] = lambda: ArchiveUser("user_test", "editor@example.test")
    app.dependency_overrides[allow_reader] = lambda: ArchiveUser("user_test", "editor@example.test")
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture(autouse=True)
def private_media_root(tmp_path, monkeypatch):
    """All media tests use disposable synthetic files, never local archive storage."""
    monkeypatch.setattr(settings, "storage_path", str(tmp_path))
    return tmp_path
