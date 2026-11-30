from datetime import datetime
from hashlib import sha256

from pydantic import BaseModel, ConfigDict, Field, computed_field, field_validator, model_validator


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


class ImageRotation(BaseModel):
    # Signed clockwise turn; small angles straighten a tilted scan.
    degrees: int = Field()

    @field_validator("degrees")
    @classmethod
    def supported_turn(cls, value: int) -> int:
        if value == 0 or not -180 <= value <= 180:
            raise ValueError("rotation must be between -180 and 180 degrees, excluding zero")
        return value


class OcrRegion(BaseModel):
    """Fractions of the upright scan, shared by the editor preview and worker."""

    model_config = ConfigDict(extra="forbid")
    crop: tuple[float, float, float, float]
    split_x: float | None = None

    @model_validator(mode="after")
    def valid_geometry(self):
        left, top, right, bottom = self.crop
        if not (0 <= left < right <= 1 and 0 <= top < bottom <= 1):
            raise ValueError("crop must be a rectangle inside the image")
        if self.split_x is not None and not left < self.split_x < right:
            raise ValueError("split must fall inside the crop")
        return self


class TranscriptUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Empty text is a valid correction for a blank page; null is not.
    ocr_text: str = Field(max_length=200_000)
    expected_text: str | None = Field(max_length=200_000)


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
    # The outline of the written line ([[x, y], ...]), which follows slanted lines; null for
    # lines read before outlines were saved, which the reader highlights with `bbox`.
    outline: list[list[int]] | None = None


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
    rotation: int
    split_id: str | None
    split_side: str | None
    ocr_region: dict | None
    ocr_corrected: bool
    image_key: str = Field(exclude=True)
    # Saved OCR lines with word positions; only their outline is sent (text_lines).
    ocr_lines: list[dict] | None = Field(default=None, exclude=True)
    created_at: datetime

    @computed_field
    @property
    def image_version(self) -> str:
        # A new derivative path changes both display URLs without exposing storage paths.
        return sha256(self.image_key.encode()).hexdigest()[:12]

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
                outline = line.get("outline")
                if not (isinstance(outline, list) and len(outline) >= 3 and all(isinstance(p, list) and len(p) == 2 for p in outline)):
                    outline = None
                lines.append(OcrTextLine(text=text, bbox=line["bbox"], outline=outline))
        return lines

    @computed_field
    @property
    def thumbnail_url(self) -> str:
        return f"/api/documents/{self.document_id}/images/{self.id}/file?variant=thumbnail&v={self.image_version}"
