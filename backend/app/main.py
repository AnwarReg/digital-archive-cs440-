from typing import Annotated
from fastapi import Depends, FastAPI

from app.routers import documents, health
from app.auth import ArchiveUser, require_user

app = FastAPI(title="Digital Archive API")
app.include_router(health.router, prefix="/api")
app.include_router(documents.router, prefix="/api", dependencies=[Depends(require_user)])


# The frontend checks backend authorization before mounting archive screens.
@app.get("/api/auth/me")
def current_user(user: Annotated[ArchiveUser, Depends(require_user)]):
    return {"email": user.email}
