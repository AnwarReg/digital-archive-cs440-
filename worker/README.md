# OCR worker integration

The core modules in `app/pipeline/` and `app/fonts/DejaVuSans.ttf` were copied
from `minhvdq/handwritting-ocr-pipeline` at commit `6531ab48` so this worker
image can run the same Kraken + OpenRouter transcription and PDF assembly.
The source repository's CLI, tuning tools, data, output files, and secrets were
not copied. Its focused pipeline tests are in `tests/`.

The adapted `process_images()` reports each page's text through a callback.
`app.worker` claims pending PostgreSQL jobs with `FOR UPDATE SKIP LOCKED`,
reads the ordered `document_images.image_key` files from the private mount,
records text/progress per page, and atomically publishes a job-specific PDF.
It stores the relative PDF key in `documents.ocr_pdf_key` and marks the job done.
Failed jobs retry up to three times, at least 30 seconds apart. `LISTEN ocr_jobs`
wakes the worker promptly; polling also catches missed notifications.

The API upload-completion endpoint must commit a pending job with `engine='gemini'`
and `pages_total` equal to the image count, then send `NOTIFY ocr_jobs`. That API
flow is not implemented here. Crashed `processing` jobs currently require manual
recovery; do not deploy against real archive files before this and backup/restore
procedures are settled. The worker can be enabled through the `ocr` profile in
the main deployment Compose file after the API flow and synthetic integration
tests are complete.

For local tests, install `requirements-dev.txt` and run `pytest` from `worker/`.
The tests use a fake OCR engine and synthetic images, not an API key or real
archive files.
