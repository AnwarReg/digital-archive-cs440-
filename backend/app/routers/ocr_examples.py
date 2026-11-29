from typing import Annotated

from fastapi import APIRouter, Depends, Form, Query, UploadFile, status
from fastapi.responses import FileResponse, Response
from sqlalchemy.orm import Session

from app.auth import ArchiveUser, require_editor
from app.db import get_db
from app.schemas.ocr_example import OcrExampleFromPage, OcrExampleRead, OcrExampleUpdate
from app.services import ocr_examples

# Editors only: examples are working material for text recognition, not part of the public archive.
router = APIRouter(prefix="/ocr-examples", tags=["ocr-examples"])
DbSession = Annotated[Session, Depends(get_db)]
Editor = Annotated[ArchiveUser, Depends(require_editor)]


@router.get("", response_model=list[OcrExampleRead])
def list_examples(db: DbSession, _editor: Editor, source_image_id: Annotated[int | None, Query(gt=0)] = None):
    return ocr_examples.list_examples(db, source_image_id)


@router.get("/{example_id}/image", response_class=FileResponse)
def example_image(example_id: int, db: DbSession, _editor: Editor):
    return FileResponse(ocr_examples.image_path(db, example_id), media_type="image/jpeg")


@router.post("", response_model=OcrExampleRead, status_code=status.HTTP_201_CREATED)
def create_example(file: UploadFile, text: Annotated[str, Form()], db: DbSession, editor: Editor,
                   name: Annotated[str, Form()] = ""):
    """Add an uploaded image of handwriting and its exact text to the library."""
    return ocr_examples.create_from_upload(db, file, text, name, editor.email)


@router.post("/from-page", response_model=OcrExampleRead)
def example_from_page(body: OcrExampleFromPage, db: DbSession, editor: Editor):
    """Add a page with a verified transcript to the library, or update its text if it is in already."""
    return ocr_examples.from_page(db, body, editor.email)


@router.patch("/{example_id}", response_model=OcrExampleRead)
def update_example(example_id: int, body: OcrExampleUpdate, db: DbSession, editor: Editor):
    return ocr_examples.update(db, example_id, body, editor.email)


@router.delete("/{example_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_example(example_id: int, db: DbSession, _editor: Editor):
    ocr_examples.delete(db, example_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
