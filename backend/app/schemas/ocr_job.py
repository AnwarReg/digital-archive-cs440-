from typing import Literal

from pydantic import BaseModel, ConfigDict


class OcrJobStatus(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    status: Literal["pending", "processing", "done", "failed", "cancelled"]
    pages_done: int
    pages_total: int
    error: str | None


class OcrJobRead(OcrJobStatus):
    id: int
    document_id: int
    engine: str
