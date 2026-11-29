# OCR worker integration

The core modules in `app/pipeline/` and `app/fonts/DejaVuSans.ttf` were copied
from `minhvdq/handwritting-ocr-pipeline` at commit `6531ab48`; the segmentation-
only engine was adapted from commit `4831ca6a`. Kraken's bundled `blla` model
finds line boxes, while Gemini through OpenRouter transcribes them. No external
recognition model or model mount is needed.
The source repository's CLI, tuning tools, data, output files, and secrets were
not copied. Its focused pipeline tests are in `tests/`.

For a controlled page-preparation trial, set `OCR_PREPARE_PAGES=1` on the worker.
It finds the light paper against a dark background and splits a wide scan only
when a dark center binding is visible. Kraken and Gemini read temporary crops;
their text boxes are shifted back onto the full original image for the PDF.
The original image and database page count stay unchanged. The heuristic can
miss a faint gutter or dark paper, so compare results on approved sample scans
before turning it on for routine processing. The default is `0`.

The adapted `process_images()` reports each page's text through a callback.
`app.worker` claims pending PostgreSQL jobs for live documents with `FOR UPDATE SKIP LOCKED`,
reads the ordered `document_images.image_key` files from the private mount,
records text, positioned OCR lines, and progress per page, then atomically
publishes a job-specific PDF.
It checks that the document is still live before each OCR call and before publishing
the PDF. If a running job detects a soft-deleted document, it marks the job
`cancelled`; it stores the relative PDF key in `documents.ocr_pdf_key` and marks
the job `done` only for a live document.
Failed jobs retry up to three times, at least 30 seconds apart. `LISTEN ocr_jobs`
wakes the worker promptly; polling also catches missed notifications.

The API upload-completion endpoint commits a pending job with `engine='gemini'`
and `pages_total` equal to the image count, then sends `NOTIFY ocr_jobs`.
When an existing PDF must be refreshed after a page is moved or deleted, the
API queues `engine='pdf_rebuild'` if every remaining page has saved OCR lines.
This job reads the current page order
and saved word positions and makes a new searchable PDF without calling Gemini.
After new pages are added, `engine='incremental'` sends only pages without
saved OCR lines to Gemini, then rebuilds the complete PDF in reading order.
Retries also skip any pages whose lines were saved on an earlier attempt. If
no page has saved lines, including documents processed before the OCR-lines
migration, the API queues normal OCR because plain text alone cannot
reproduce the positioned PDF layer.
Crashed `processing` jobs currently require manual recovery; do not use real
archive files before this and backup/restore procedures are settled. The worker
starts with the normal deployment Compose stack; test with synthetic images first.
For local development, the root `docker-compose.yml` runs it under the `ocr` profile
(see "OCR worker" in the root README).

## How a page is read

By default (`OCR_READING=whole_page`) Gemini reads the clean page, then each of its
text lines is matched to one of Kraken's line boxes, so the searchable PDF still puts
the text over the handwriting. Before each page Gemini sees up to `OCR_EXAMPLE_COUNT`
(default 4) earlier pages with their correct transcriptions (few-shot examples). On
the team's first 5 hand-transcribed pages this lowered errors from 14.7% to 5.8% of
characters and 25.8% to 11.2% of words, compared with the numbered-box method.

The examples are pairs `NAME.jpg` + `NAME.txt` (a single page and its transcription,
following the team's transcription guide) in `OCR_EXAMPLES_DIR`. Compose mounts the
git-ignored `data/ocr-examples/` there. They are archive data: keep them out of the
repository, and remember that they are sent to OpenRouter with every page. Pages full
of abbreviations and lists made better examples than plain prose. Without examples
the worker still reads whole pages.

Gemini copies the examples' layout: with examples written in paragraphs it answers in
paragraphs, and the words are then spread over Kraken's lines in proportion to each
line's width (close to, but not exactly, where they were written). Examples written
one line per page line keep the exact line matching.

`OCR_READING=numbered_boxes` restores the earlier method, where Gemini transcribes
numbered boxes drawn on the page.

## Tests

For local tests, install `requirements-dev.txt` and run `pytest` from `worker/`.
The tests use a fake OCR engine and synthetic images, not an API key or real
archive files.
