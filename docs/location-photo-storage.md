# Location photo uploads (L4 / #36)

`POST /api/locations/{id}/images` requires an approved Clerk session, multipart
`file`, and integer `position > 0`. `caption` is optional. Example with a synthetic
photograph and a token supplied by the authenticated client:

```sh
curl -H "Authorization: Bearer $CLERK_TOKEN" \
  -F 'file=@synthetic.jpg;type=image/jpeg' -F 'position=1' \
  -F 'caption=Synthetic example' http://localhost:5001/api/locations/1/images
```

201 returns `id`, `location_id`, `position`, `caption`, `created_at`, `image_url`
and `thumbnail_url`. No storage keys are returned. Location detail includes the
photo; detail and list/map thumbnails select the lowest position (then ID).
Fetch the returned URLs with the same bearer token; plain unauthenticated `<img>`
requests cannot supply it, so the UI should fetch an authenticated blob URL.
Only `variant=full|thumbnail` is accepted. Both derivatives are JPEG and use
`Cache-Control: private, no-store`. Originals are not retained for location photos.

## Limits and errors

Location photos accept JPEG/PNG bytes with matching `image/jpeg` or `image/png`
MIME. Filename text never controls storage names. Limits are 20 MiB of file bytes,
40,000,000 decoded pixels, and 12,000 pixels on either side. Full derivatives keep
oriented dimensions, thumbnails fit 300 × 300, and both use JPEG quality 85.
EXIF orientation is applied before derivative generation. Storage names are UUIDs.
The byte reader stops at the limit plus one; it does not trust Content-Length.
Multipart parsing precedes application validation, so the Nginx 21 MiB request
limit applies only to `/api/locations/{id}/images` (including a trailing slash)
to bound inbound request spooling. Apply the same route-specific limit at any
external Reclaim proxy; do not impose it across `/api/`. Other API routes have
Nginx body-size limiting disabled so document scans are not subject to either
the photo limit or Nginx's default 1 MiB cap. A separate document-upload policy
still needs team agreement. Direct API exposure bypasses that outer limit.

- 401/403: missing/invalid session or unapproved account.
- 404: absent/deleted location, wrong image parent, missing image or media file.
- 409: position already used in this location (another location may reuse it).
- 413: byte, pixel or dimension limit exceeded.
- 415: unsupported MIME/decoded format, or MIME mismatch.
- 422: malformed fields, corrupt supported image, invalid variant.
- 503: `STORAGE_PATH` is unset.

These location limits are implementation defaults for review with #30/#31's
owner, not a claim of a completed team agreement or a new document-upload policy.
Both document and location media now reject an unset storage root with 503,
rather than silently using the current working directory.
The shared helpers provide derivative encoding and private path resolution;
location validation and transaction compensation are currently used by L4.

## Storage, failure handling and operations

Use an absolute `STORAGE_PATH` outside the repository, e.g. a private temporary
directory for synthetic local testing. Production Compose already mounts
`ARCHIVE_MEDIA_HOST_PATH` at `/archive-media` and sets `STORAGE_PATH` accordingly.
Follow deployment/README.md's non-root group/permissions setup. There is no media
mount in frontend or PostgreSQL. Container replacement preserves the host files.
The new Nginx upload limit requires rebuilding/replacing the frontend image.

An upload verifies the live location, decodes within the limits, and stages both
derivatives under `locations/{id}/.upload-*` on the same filesystem. It flushes
the database row (enforcing position uniqueness), atomically renames the directory
to a UUID, then commits. Normal encoding/flush/rename/commit failures roll back
and remove this upload's staged/final files. Tests inject each of these failures.
Post-commit response serialization uses data captured before commit, avoiding a
refresh failure that might accidentally remove committed files.

Filesystem and PostgreSQL commits are not atomic. A process crash between rename
and commit can leave an unreferenced UUID directory; an ambiguous database commit
(network loss after the server commits) can leave a row whose files were cleaned
up. Disk/permission failures can also prevent cleanup. These require reconciliation:
stop uploads, take paired database/media backups, compare every `location_images`
key to files, report missing referenced files for restore, and quarantine stale
`.upload-*` and UUID directories unreferenced by either key. Never remove files
while uploads are in progress. Restore and verify PostgreSQL and media together.

Issue #36 cannot be considered operationally closed until the team explicitly
assigns reconciliation, backup/restore, host permissions and external proxy-limit
ownership, and agrees the shared validation interface/limits with #30/#31.
#40 alone does not establish these agreements. No production deployment or team
coordination has been performed by this local implementation.
