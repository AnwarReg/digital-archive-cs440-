from pydantic import BaseModel


class FilterLocation(BaseModel):
    id: int
    name: str


class FilterOptions(BaseModel):
    authors: list[str]
    subjects: list[str]
    locations: list[FilterLocation]
    year_min: int | None
    year_max: int | None
