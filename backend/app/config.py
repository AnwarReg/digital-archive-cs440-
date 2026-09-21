from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    # extra="ignore": .env may hold vars meant for other tools (e.g. Docker's POSTGRES_*)
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    secret_key: str = "dev"
    database_url: str


settings = Settings()
