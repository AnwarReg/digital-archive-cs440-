"""Verify Clerk session tokens before applying the archive's email permissions."""

from dataclasses import dataclass
from functools import lru_cache
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.config import settings
from app.db import get_db
from app.models.site_config import SiteConfig

bearer = HTTPBearer(auto_error=False)


def csv_set(value: str) -> set[str]:
    # Exact matching avoids approving similar addresses or an entire email domain.
    return {item.strip().lower() for item in value.split(",") if item.strip()}


@dataclass(frozen=True)
class ArchiveUser:
    user_id: str
    email: str


@lru_cache(maxsize=1)
def jwks_client(issuer: str) -> jwt.PyJWKClient:
    # Fetch only from our configured instance, never a URL supplied by the token.
    # The cached key set avoids a Clerk request on every archive request.
    return jwt.PyJWKClient(f"{issuer}/.well-known/jwks.json", lifespan=300, timeout=5)


def require_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> ArchiveUser:
    # Reject missing credentials before contacting Clerk or the database.
    if credentials is None:
        raise HTTPException(401, "Sign in required", headers={"WWW-Authenticate": "Bearer"})
    issuer = settings.clerk_issuer.rstrip("/")
    parties = {item.strip() for item in settings.clerk_authorized_parties.split(",") if item.strip()}
    if not issuer.startswith("https://") or not parties:
        raise HTTPException(503, "Authentication is not configured")

    # Restrict algorithm, issuer, timestamps and session claims before trusting email.
    try:
        key = jwks_client(issuer).get_signing_key_from_jwt(credentials.credentials).key
        claims = jwt.decode(
            credentials.credentials, key, algorithms=["RS256"], issuer=issuer,
            options={"require": ["exp", "iat", "nbf", "iss", "sub", "sid", "azp"]},
        )
    except jwt.PyJWKClientConnectionError:
        raise HTTPException(503, "Authentication service unavailable") from None
    except jwt.PyJWTError:
        raise HTTPException(401, "Invalid or expired session", headers={"WWW-Authenticate": "Bearer"}) from None
    if not isinstance(claims["azp"], str) or claims["azp"] not in parties or claims.get("sts") == "pending":
        raise HTTPException(401, "Invalid session")
    if not isinstance(claims["sub"], str) or not claims["sub"] or not isinstance(claims["sid"], str) or not claims["sid"]:
        raise HTTPException(401, "Invalid session")

    # Only Clerk-signed, verified primary emails are eligible for archive access.
    email = claims.get("email")
    if not isinstance(email, str) or claims.get("email_verified") is not True:
        raise HTTPException(403, "A verified approved email is required")
    email = email.strip().lower()
    if email not in csv_set(settings.archive_allowed_emails):
        raise HTTPException(403, "This account is not approved for the archive")
    return ArchiveUser(user_id=claims["sub"], email=email)


# Write routes use this name to make the permission requirement self-documenting.
require_editor = require_user


def allow_reader(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    db: Annotated[Session, Depends(get_db)],
) -> ArchiveUser | None:
    """Pass anonymous requests through when the archive is open; otherwise require sign-in."""
    config = db.query(SiteConfig).first()
    if config and config.public_read:
        return None
    return require_user(credentials)
