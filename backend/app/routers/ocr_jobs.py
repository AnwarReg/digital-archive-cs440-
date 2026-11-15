from typing import Annotated

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.auth import ArchiveUser, require_editor
from app.schemas.ocr_job import OcrJobRead, OcrJobStatus
from app.services import ocr_jobs

router = APIRouter(tags=["ocr-jobs"])
DbSession = Annotated[Session, Depends(get_db)]


@router.post(
    "/documents/{document_id}/complete-upload",
    response_model=OcrJobRead,
    status_code=status.HTTP_201_CREATED,
)
def complete_upload(document_id: int, db: DbSession, response: Response, _editor: Annotated[ArchiveUser, Depends(require_editor)]):
    job, created = ocr_jobs.complete_upload(db, document_id)
    # A repeated request returns its existing job instead of claiming creation.
    if not created:
        response.status_code = status.HTTP_200_OK
    return job


@router.get("/ocr-jobs/{document_id}", response_model=OcrJobStatus)
def get_latest_job(document_id: int, db: DbSession):
    return ocr_jobs.latest_job(db, document_id)
