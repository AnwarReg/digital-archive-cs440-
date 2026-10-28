from pydantic import BaseModel


class GeocodeMatch(BaseModel):
    id: str
    label: str
    latitude: float
    longitude: float
    category: str
