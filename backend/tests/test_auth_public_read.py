"""Structural guarantee: every non-GET route must declare require_editor."""
import inspect
from typing import get_type_hints

from fastapi import Depends
from fastapi.routing import APIRoute

from app.auth import require_editor
from app.main import app


def _has_require_editor(route: APIRoute) -> bool:
    """True if require_editor appears in the handler's annotated parameters."""
    hints = get_type_hints(route.endpoint, include_extras=True)
    for annotation in hints.values():
        args = getattr(annotation, '__metadata__', ())
        for meta in args:
            if isinstance(meta, Depends) and meta.dependency is require_editor:
                return True
    return False


def test_all_write_routes_declare_require_editor():
    write_methods = {'POST', 'PUT', 'PATCH', 'DELETE'}
    failures = []
    for route in app.routes:
        if not isinstance(route, APIRoute):
            continue
        if not route.methods & write_methods:
            continue
        if not _has_require_editor(route):
            failures.append(f"{sorted(route.methods & write_methods)} {route.path}")
    assert failures == [], "Write routes missing require_editor:\n" + "\n".join(failures)
