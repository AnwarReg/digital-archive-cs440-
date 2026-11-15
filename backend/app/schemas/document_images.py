from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, computed_field, field_validator


class DocumentImageUpdate(BaseModel):
    position: int | None = None
    page_label: str | None = None


class ImageCrop(BaseModel):
    # Fractions refer to the unchanged uploaded source, not a scaled browser preview.
    left: float = Field(ge=0, lt=1)
    top: float = Field(ge=0, lt=1)
    right: float = Field(gt=0, le=1)
    bottom: float = Field(gt=0, le=1)


class ImageSplit(BaseModel):
    # The editor defaults to the center but may move the dividing line.
    fraction: float = Field(gt=0, lt=1)


class DocumentImageOrder(BaseModel):
    """The document's complete new page order, first page first."""

    model_config = ConfigDict(extra="forbid")

    image_ids: list[int] = Field(min_length=1)

    @field_validator("image_ids")
    @classmethod
    def no_duplicates(cls, ids: list[int]) -> list[int]:
        if len(set(ids)) != len(ids):
            raise ValueError("each page may appear only once")
        return ids


class OcrTextLine(BaseModel):
    text: str
    bbox: list[int]


class DocumentImageRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    document_id: int
    filename: str
    position: int
    page_label: str | None
    ocr_text: str | None
    crop_box: list[int] | None
    crop_base_box: list[int] | None
    split_id: str | None
    split_side: str | None
    # Saved OCR lines with word positions; only their outline is sent (text_lines).
    ocr_lines: list[dict] | None = Field(default=None, exclude=True)
    created_at: datetime

    @computed_field
    @property
    def text_lines(self) -> list[OcrTextLine]:
        """Each transcribed line and its box in the page image's pixels, in reading order,
        so the reader can show where a line of text was written."""
        lines = []
        for line in self.ocr_lines or []:
            text = "".join((" " if word.get("space_before") else "") + word.get("text", "")
                           for word in line.get("words", [])).strip()
            if text and len(line.get("bbox", [])) == 4:
                lines.append(OcrTextLine(text=text, bbox=line["bbox"]))
        return lines

    @computed_field
    @property
    def thumbnail_url(self) -> str:
        return f"/api/documents/{self.document_id}/images/{self.id}/file?variant=thumbnail"
