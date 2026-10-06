from datetime import datetime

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
    thumbnail: str | None = Field(
        default=None,
        description="Protected thumbnail URL; null until location media is available (#36).",
    )
