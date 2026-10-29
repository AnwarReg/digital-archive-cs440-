from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    # extra="ignore": .env may hold vars meant for other tools (e.g. Docker's POSTGRES_*)
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    secret_key: str = "dev"
    database_url: str
    # CSV settings keep deployment .env files simple; empty lists grant no access.
    clerk_issuer: str = ""
    clerk_authorized_parties: str = "http://localhost:5173"
    archive_allowed_emails: str = ""
    public_read_access: bool = False
    storage_path: str = ""
    geocoder_url: str = "https://nominatim.openstreetmap.org/search"


settings = Settings()
