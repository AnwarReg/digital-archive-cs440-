from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class LocationCreate(BaseModel):
    name: str
    kind: str | None = None
    region: str | None = None
    modern_name: str | None = None
    description: str | None = None
    latitude: float | None = Field(default=None, ge=-90, le=90, allow_inf_nan=False)
    longitude: float | None = Field(default=None, ge=-180, le=180, allow_inf_nan=False)

    @field_validator("name")
    @classmethod
    def trim_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("name cannot be blank")
        return value

    @model_validator(mode="after")
    def check_coordinates(self) -> "LocationCreate":
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("latitude and longitude must both be supplied or both absent")
        return self


class LocationPatch(LocationCreate):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None

    @field_validator("name")
    @classmethod
    def trim_name(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("name cannot be null")
        return super().trim_name(value)

    @model_validator(mode="after")
    def require_coordinate_pair(self) -> "LocationPatch":
        if ("latitude" in self.model_fields_set) != ("longitude" in self.model_fields_set):
            raise ValueError("latitude and longitude must be sent together")
        return self


class LocationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    kind: str | None
    region: str | None
    modern_name: str | None
    description: str | None
    latitude: float | None
    longitude: float | None
    created_at: datetime
    updated_at: datetime
    document_count: int = Field(default=0, ge=0, description="Number of linked, active documents.")
    thumbnail: str | None = Field(
        default=None,
        description="Protected thumbnail URL of the first ordered photograph, or null.",
    )


class LocationImageRead(BaseModel):
    id: int
    position: int
    caption: str | None
    image_url: str = Field(description="Protected full derivative URL; delivery owned by #36.")
    thumbnail_url: str = Field(description="Protected thumbnail URL; delivery owned by #36.")


class LocationDocumentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    reference: str


class LocationDetail(LocationRead):
    images: list[LocationImageRead] = Field(default_factory=list)
    documents: list[LocationDocumentRead] = Field(default_factory=list)


class LocationImageUploadRead(LocationImageRead):
    location_id: int
    created_at: datetime


class LocationImageUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    position: int | None = Field(default=None, gt=0)
    caption: str | None = None

    @model_validator(mode="after")
    def require_change(self) -> "LocationImageUpdate":
        if not self.model_fields_set:
            raise ValueError("provide a position or caption to update")
        return self


class LocationImageOrder(BaseModel):
    model_config = ConfigDict(extra="forbid")

    image_ids: list[Annotated[int, Field(gt=0, strict=True)]]

    @field_validator("image_ids")
    @classmethod
    def unique_image_ids(cls, values: list[int]) -> list[int]:
        if len(values) != len(set(values)):
            raise ValueError("image_ids must not contain duplicates")
        return values
