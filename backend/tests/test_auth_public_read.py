"""Structural guarantee: every non-GET route must declare require_editor."""
from fastapi.routing import APIRoute

from app.auth import require_editor
from app.main import app


def _has_require_editor(route: APIRoute) -> bool:
    """True if require_editor is in the route's resolved dependency chain."""
    return any(dep.call is require_editor for dep in route.dependant.dependencies)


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


def test_guard_catches_unprotected_write():
    """Negative control: the guard must flag a mutation route lacking require_editor."""
    def unprotected():
        return {}
    fake = APIRoute("/fake", unprotected, methods=["POST"])
    assert not _has_require_editor(fake)
