"""Runtime settings for the OCR worker and transcription pipeline."""

import os
from pathlib import Path


class _Config:
    # Only the database and API credentials are supplied at runtime.
    OPENROUTER_KEY = os.getenv("OPENROUTER_KEY", "")
    DATABASE_URL = os.getenv("DATABASE_URL", "")
    ARCHIVE_MEDIA_ROOT = Path(os.getenv("ARCHIVE_MEDIA_ROOT", "/archive-media"))

    # Debug annotations belong in temporary storage, not the private media mount.
    OUTPUT_DIR = Path(os.getenv("OCR_DEBUG_DIR", "/tmp/ocr-debug"))
    FONT_PATH = str(Path(__file__).parent / "fonts" / "DejaVuSans.ttf")
    RENDER_DPI = int(os.getenv("RENDER_DPI", "300"))
    TEXT_LAYER_VISIBLE = os.getenv("TEXT_LAYER_VISIBLE", "0") == "1"
    OCR_SAVE_DEBUG_IMAGES = os.getenv("OCR_SAVE_DEBUG_IMAGES", "0") == "1"
    OCR_PREPARE_PAGES = os.getenv("OCR_PREPARE_PAGES", "0") == "1"
    OCR_POLL_SECONDS = int(os.getenv("OCR_POLL_SECONDS", "15"))


settings = _Config()
