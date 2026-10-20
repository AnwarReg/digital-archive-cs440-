from datetime import datetime

from pydantic import BaseModel, ConfigDict, computed_field


class DocumentImageUpdate(BaseModel):
    position: int | None = None
    page_label: str | None = None


class DocumentImageRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    document_id: int
    filename: str
    position: int
    page_label: str | None
    ocr_text: str | None
    created_at: datetime

    @computed_field
    @property
    def thumbnail_url(self) -> str:
        return f"/api/documents/{self.document_id}/images/{self.id}/file?variant=thumbnail"
