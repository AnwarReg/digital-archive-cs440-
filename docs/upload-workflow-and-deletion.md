# Upload, image preparation, and document deletion

## Upload and text recognition

The **Add documents** screen accepts images before creating a document. Each image can be cropped, split, and arranged in the upload tray. **Save adjustment** saves that choice in the tray and keeps the image editor open; Previous image and Next image switch between selected images. No OCR request is made at this stage.

Creating the document saves its metadata, uploads the chosen originals, then applies each saved crop or split to the uploaded pages. The original file remains available for undo. The stored cropped page, or the two stored halves of a split, are the pages displayed to readers and used for the searchable PDF. Each final page is recognized separately when OCR is started.

After upload, **Review uploaded pages** appears on the same Add documents screen. It shows the resulting saved pages and lets an editor adjust or undo them. **Start text recognition** is available at the top of that review, so an editor can inspect the result before choosing to spend OCR API budget. Upload and image adjustment do not start OCR automatically. An active OCR job is shown as queued or processing instead of offering another start button. The same review and OCR action are available when adding images to an existing document through Add documents.

If an upload fails after the document record is created, the record remains and the failed images can be retried against its ID. If creation finds an active document with the same reference, the screen offers to add the selected images to that document instead of discarding the tray. A deleted document is not offered as an active destination.

## Why deletion used to block a new document

Document deletion is a **soft delete**. The backend sets `documents.deleted_at` and hides that row from the document list and detail endpoints. It also clears the published PDF key and cancels pending OCR work. The row and its image records remain in the database for history. A new document with the same reference is a separate record with a new ID; it does not recover or overwrite the deleted record or its images.

An editor can delete a document either from its Edit files detail page or directly from the Edit files document list. Both actions confirm the reference and call the same delete endpoint. The list refreshes after a successful deletion and displays an error if the request fails.

Before the fix, PostgreSQL enforced a unique constraint on `documents.reference` across **all** rows. This included rows with `deleted_at` set. Consequently, the editor could correctly show “No documents yet” while creating a document with the reference of a deleted row returned HTTP 409, “A document with this reference already exists.” The frontend's active-document lookup could not offer that hidden row as an upload destination. This was a database constraint issue, not an upload retry issue.

The local incident exposed one more diagnostic trap: Docker contained both `archive` and `archive_main_local`. The running backend was connected to `archive_main_local`; an initial check of `archive` found a visible `T 70/30` and led to the wrong conclusion. Checking the backend's active database showed deleted `T 70/30` rows and no visible document. When investigating a mismatch between the editor and SQL, confirm the database used by the running backend before interpreting its rows.

Migration `2026_11_11_0000_active_document_references.py` replaces that constraint with the unique index `uq_documents_active_reference` on `reference` **where `deleted_at IS NULL`**. Active documents still cannot share a reference. Deleted rows no longer reserve one. The document service checks only active rows when explaining a uniqueness error. The migration preserves every deleted row and its images.

Run `alembic upgrade head` against the same database URL used by the backend when deploying this branch. The frontend change alone cannot fix the duplicate error on a database that has not run the migration. A downgrade to the old global constraint requires resolving any references reused after deletion first.

The regression checks cover active-reference conflicts, reuse after deletion, saving an upload adjustment without closing the editor, switching images, and continuing to review split pages in Edit files. These checks do not call the external OCR API.
