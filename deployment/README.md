# Deployment, database, and release guide

Start with the [root README](../README.md) to run the app locally. This guide
covers Clerk, the Reclaim Cloud server, PostgreSQL, GitHub Actions releases, and
backup and recovery. Use synthetic data for setup and deployment checks. Keep
the deployed URL, SSH details, tokens, private keys, passwords, and actual
archive scans out of this repository.

The running production stack has four containers: frontend Nginx, FastAPI,
PostgreSQL 17, and an OCR worker. Reclaim Cloud's public HTTPS load balancer
forwards requests to the frontend; frontend Nginx serves the site and proxies
`/api` to FastAPI. Only the frontend publishes a host port. The other services
share an internal Docker network, and only the API and worker receive database
connection credentials and the persistent media mount among the application
containers. The frontend port binds to
`127.0.0.1` by default; confirm the actual Reclaim ingress path before changing
`HTTP_BIND`.

## 1. Configure Clerk and test locally

Create a Clerk **development** application for local work and use a separate
production instance for the deployed archive. Enable email verification and
choose your sign-in methods. In **Sessions → Customize session token**, add:

```json
{
  "email": "{{user.primary_email_address}}",
  "email_verified": "{{user.email_verified}}"
}
```

Use session token customization, **not a separate JWT template**. Never set
`email_verified` to a constant or use user-editable metadata for approval.
References: [session customization](https://clerk.com/docs/guides/sessions/customize-session-tokens),
[verification](https://clerk.com/docs/guides/sessions/manual-jwt-verification).

Copy `backend/.env.example` to `backend/.env` and `frontend/.env.example` to
`frontend/.env`. Set `CLERK_ISSUER` to the development instance's Frontend API
URL, `CLERK_AUTHORIZED_PARTIES` to the exact local frontend origin
(`http://localhost:5173`), and `VITE_CLERK_PUBLISHABLE_KEY` to its public
`pk_test_...` key. Set `ARCHIVE_ALLOWED_EMAILS` to a comma-separated list of
verified primary emails authorized to edit the archive. An empty list denies
everyone. Restart FastAPI after backend environment changes; restart or rebuild
the frontend after changing its publishable key.

The React Clerk components handle sign-in. Our frontend attaches the Clerk
session token to API requests. FastAPI fetches the instance's public signing
keys from `CLERK_ISSUER` and checks the signature, issuer, expiry, authorized
party (`azp`), verified email, and exact email allowlist. No Clerk secret key is
needed by this application. The publishable key is embedded in browser code;
never put a secret in a `VITE_` variable.

From the repository root (PowerShell):

```powershell
docker compose up -d db
```

In a backend terminal:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m alembic upgrade head
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 5001
```

In a frontend terminal:

```powershell
cd frontend
npm ci
npm run dev -- --port 5173 --strictPort
```

Open `http://localhost:5173`. Sign in with an approved verified primary email;
then try an unapproved account. Approved users should enter; others should be
denied. The editor area is at `http://localhost:5173/admin/`.
The health route is public and checks API availability, not database connectivity.

From browser developer tools, inspect `/api/auth/me`: it should carry a bearer
token and return 200 for an approved account. Do not share or log that token.
When the archive is private, signed-out calls to document, search, and image
endpoints return 401. An unapproved user's document POST returns 403. When an
approved editor uses **Make public** in the editor area, anonymous readers can
use read endpoints, while writes still require an approved session. The flag
is stored in PostgreSQL; `GET /api/site` reports it. Tokens are checked by
FastAPI on protected calls; cached JWKS keys avoid a Clerk lookup each time.

To test PostgreSQL as an approved user, use Postman with a fresh session bearer token:
POST `http://localhost:5001/api/documents` with
`{"reference":"DEPLOY-TEST-1","authors":["Synthetic Author"]}`; then GET the
returned document ID. Recreate application containers and confirm it persists.
Do not use real archive data for this check.

Automated tests: `pytest` from backend (PostgreSQL required for document tests),
and `npm test`, `npm run lint`, `npm run build` from frontend. Authentication tests
use generated RSA keys; real Clerk sign-in still requires the dashboard setup.

## 2. Build images manually (optional)

Normal releases use GitHub Actions in section 5; these commands are for a
first-time image test or recovery. Docker Engine must be running. Pick a unique
release tag and use the same tag for all three application images. Example
commands below use `test-001`; change it for new builds.

```powershell
docker login ghcr.io -u AnwarReg
docker build -t ghcr.io/anwarreg/digital-archive-backend:test-001 backend
docker build --build-arg VITE_CLERK_PUBLISHABLE_KEY=YOUR_ENVIRONMENT_PUBLISHABLE_KEY -t ghcr.io/anwarreg/digital-archive-frontend:test-001 frontend
docker build -t ghcr.io/anwarreg/digital-archive-worker:test-001 worker
docker push ghcr.io/anwarreg/digital-archive-backend:test-001
docker push ghcr.io/anwarreg/digital-archive-frontend:test-001
docker push ghcr.io/anwarreg/digital-archive-worker:test-001
```

Manual GHCR publishing needs suitable package-write credentials. The server needs
package-read access if packages are private. Enter credentials through Docker
login, not committed files. A publishable key is public but environment-specific;
changing it requires rebuilding the frontend image.
For a production recovery build, use the **production** Clerk publishable key.

## 3. Prepare and test the server

On the server, create the application and media directories **before copying
the Compose file**:

```bash
install -d -m 750 /opt/digital-archive
install -d -m 2770 -g 10001 /opt/digital-archive/media
```

The API and worker join GID `10001` without running as root. Compose refuses
to create the media host path implicitly. Kraken's default `blla` segmenter
ships with the worker image; no separate model file is mounted. Back up media
separately from PostgreSQL; never put archive files in an image.

Copy `deployment/compose.yml` there as `compose.yml` and
`deployment/.env.example` there as `.env`. Fill the private values on the
server and restrict `.env` to its administrator (`chmod 600 .env`). Never commit
that file. SSH is for commands; `scp` transfers files, for example:

```powershell
scp deployment/compose.yml USER@HOST:/opt/digital-archive/compose.yml
scp deployment/.env.example USER@HOST:/opt/digital-archive/.env
```

Use the Reclaim Cloud SSH host and port for `HOST`, not the public web URL; add
`-P PORT` to `scp` if SSH uses a non-default port. On the server, restrict the
private file and edit its values before starting Compose:

```bash
chmod 600 /opt/digital-archive/.env
nano /opt/digital-archive/.env
```

Set all three image versions, a strong database password, Clerk issuer, the
exact public HTTPS origin in `CLERK_AUTHORIZED_PARTIES`, approved-user list,
and `OPENROUTER_KEY`. Use the production Clerk publishable key for the frontend
image build (section 5). `HTTP_BIND` is the server interface accepted by the
Reclaim load balancer; keep the default loopback binding if that is how the
platform routes to this node.

| Server `.env` setting | What to supply |
| --- | --- |
| `FRONTEND_IMAGE`, `BACKEND_IMAGE`, `WORKER_IMAGE` | Existing GHCR image tags for first setup; Actions replaces them after each successful release. |
| `HTTP_BIND` | Host interface for frontend port 80; confirm the Reclaim ingress before changing the default. |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | Initial database name, account, and strong password. |
| `DATABASE_URL` | API/worker connection string using `db:5432`, not `localhost`; URL-encode special password characters. |
| `CLERK_ISSUER`, `CLERK_AUTHORIZED_PARTIES` | Production Clerk Frontend API URL and exact public HTTPS origin. |
| `ARCHIVE_ALLOWED_EMAILS` | Comma-separated verified editor emails, maintained privately on the server. |
| `ARCHIVE_MEDIA_HOST_PATH` | Existing persistent host directory for scans and PDFs. |
| `OPENROUTER_KEY` | OCR provider credential, kept only in the private server file. |
| `OCR_PREPARE_PAGES` | Optional worker behavior; leave the example default unless changing the OCR pipeline intentionally. |

PostgreSQL creates its user credentials only when its volume is first
initialized; changing `.env` later does not itself change the existing database
password. The production frontend Clerk publishable key is a **GitHub Actions
repository variable** used at image build time, not a server `.env` setting.

The default listener is loopback only. Verify how Reclaim terminates HTTPS and
forwards traffic to your node. If it requires a reachable node port, set
`HTTP_BIND=0.0.0.0` only after confirming that Reclaim limits direct access to
the node port; involve the platform administrator if that cannot be verified.
**Do not serve authenticated archive traffic over public HTTP.** This Nginx
configuration does not install certificates or listen on 443 itself.

On the Linux server, after private GHCR login if necessary:

```bash
cd /opt/digital-archive
docker compose config --quiet
docker compose pull
docker compose up -d --wait db
docker compose run --rm --no-deps api alembic upgrade head
docker compose up -d --wait
docker compose ps
```

Check HTTPS, approved/unapproved sign-in, missing-token rejection, synthetic
POST/GET and persistence. Verify that ports 8000 and 5432 are not published or
reachable externally. `/api/health` alone does not prove that migrations or the
database are working. Never run `docker compose down -v` on a valuable database.

Only frontend/Nginx publishes a host port. All four containers share one Docker
bridge, so this is not a per-container network firewall. The frontend has no
database credentials or media mount; the API and worker have both. Outbound
access is allowed so the API can retrieve Clerk public keys and the worker can
call the OCR provider.
The API and worker both mount the private host media directory. The worker starts
with a normal `docker compose up -d --wait`; it has no public port.
Use separate deployments, volumes, credentials and Clerk instances for staging
and production. Back up PostgreSQL and test restores before storing real data.

### OCR worker

The worker can claim `ocr_jobs`, read `document_images.image_key`, store
per-image text, and publish a searchable PDF. The complete-upload endpoint
creates its jobs. Test this flow end-to-end with synthetic images before using
real archive files. The server `.env` provides `WORKER_IMAGE` and `OPENROUTER_KEY`;
Kraken uses its bundled baseline segmentation model.
Both containers run as non-root users; grant them only the host-directory access
they need, without making archive files world-writable. The worker uses PostgreSQL
`LISTEN ocr_jobs` plus a 15-second poll; the job-creating API sends
`NOTIFY ocr_jobs` in the job transaction, delivered on commit. Never place archive images
or secrets in a container image.

## 4. Manage PostgreSQL and schema changes

The `db` service is the official `postgres:17` image from Docker Hub. GitHub
Actions builds only our frontend, backend, and worker images; Compose pulls the
PostgreSQL image directly. PostgreSQL data lives in the named `pgdata` volume,
while scans and PDFs live in the separate host media directory. Neither is
inside an application image. Only the API and worker receive `DATABASE_URL`.
The `POSTGRES_*` values initialize a **new** database volume; changing them in
`.env` later does not change an existing database user or password.

A migration is a versioned change to database structure, such as adding a
column or index. SQLAlchemy model edits alone do not update a running database.
For a schema change, edit the model, generate an Alembic migration from
`backend/`, review the generated file for accidental drops or data loss, then
test it on a disposable database:

```bash
cd backend
python -m alembic revision --autogenerate -m "describe schema change"
python -m alembic heads
python -m alembic upgrade head
python -m alembic current --check-heads
pytest
```

Commit the model and migration together. If another PR has added a migration,
update your branch from `main` and resolve any competing heads before merging.
Never rewrite a migration already deployed to another database. In production,
`release.sh` starts the database, runs `alembic upgrade head` in a one-off API
container, and then starts the full stack. CI also checks that there is exactly
one Alembic head and applies migrations to a fresh PostgreSQL service.

Useful **read-only** server checks, from `/opt/digital-archive`:

```bash
docker compose ps
docker compose exec -T db sh -c 'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT version_num FROM alembic_version;"'
docker compose exec -T db sh -c 'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT id, status, pages_done, pages_total FROM ocr_jobs ORDER BY id DESC LIMIT 5;"'
```

Do not use `docker compose down -v` on the server: that removes the database
volume. Before a potentially destructive migration, take and verify a fresh
database **and media** backup as described in section 6. Do not run an Alembic
downgrade on production without a migration-specific recovery plan.

## 5. Release through GitHub Actions

The repository has two workflows:

1. `.github/workflows/ci.yml` runs on pull requests and pushes to `main`.
   Its backend job starts a temporary PostgreSQL 17 service, checks for exactly
   one Alembic head, applies migrations to that service, verifies it reached
   the head, then runs backend tests (including integration coverage using a
   fake OCR engine). Its frontend job runs `npm ci`, lint, tests, and build.
   Its worker job installs development dependencies and runs worker tests.
   These checks use disposable CI infrastructure, not the live archive.
2. `.github/workflows/release.yml` runs on pushes to `main`, including merges,
   or via **Actions → Release archive → Run workflow**. It first calls the CI
   workflow again. If verification passes, it builds the three application
   images, tags each with the commit SHA, and pushes them to GitHub Container
   Registry (GHCR) using the workflow's `GITHUB_TOKEN`. It then connects over
   SSH and runs `deployment/release.sh` on the server. Release concurrency is
   serialized so two release jobs cannot deploy at once.

The server script pulls those exact image tags, starts PostgreSQL, applies
`alembic upgrade head` in a one-off API container, and starts the four-service
stack. Once successful, it records the three image tags in the server's
private `.env`. PostgreSQL comes from Docker Hub (`postgres:17`), not GHCR.
The server does not build images or need a copy of the source repository.

The intended contributor path is: make and test a change locally, open a PR,
wait for CI, merge into `main`, watch the Release archive workflow, then verify
the deployed behavior. A green CI run means the automated checks passed; it
does not replace checking the live release.

Before running it, confirm the server's Compose file, private `.env`, media
mount, and GHCR read access are working. In the repository's **Settings →
Secrets and variables → Actions**, add these repository variables:

- `VITE_CLERK_PUBLISHABLE_KEY`: the production Clerk publishable key used in
  the current frontend build. This value is embedded in browser code.
- `DEPLOY_HOST`: the SSH host or IP shown in Reclaim Cloud's direct SSH access
  settings. Check this is the engine node, not merely the public web endpoint.
- `DEPLOY_PORT`: the SSH port from those settings; leave unset for port 22.
- `DEPLOY_USER`: the Linux account permitted to run Docker Compose in
  `/opt/digital-archive`.

Add these repository secrets:

- `DEPLOY_SSH_KEY`: the **complete** private half of a dedicated SSH key,
  including its `BEGIN` and `END` lines. Add the matching public key through
  **Reclaim Cloud → Settings → SSH Access → Public Keys** for the account used
  here. Do not paste either key into a PR, issue, or chat.
- `DEPLOY_KNOWN_HOSTS`: the server's verified SSH host-key line. For a
  non-default port, its host field must use `[host]:port`. Verify the fingerprint
  against Reclaim Cloud or the server console before saving it; `ssh-keyscan`
  output alone is not proof of identity.

The repository is private. GitHub environment secrets and approval rules may
depend on the account plan, so this workflow reads repository-level settings.
The manual trigger is available for a release retry or an intentional redeploy.
The server needs GHCR read access if its images are private. The workflow's
`GITHUB_TOKEN` needs package write access to the three GHCR packages; connect
existing packages to this repository or grant it access if publishing fails.

After each merge to `main`, open **Actions → Release archive** and inspect both
`verify` and `release`. Do not assume a push is deployed just because its PR
CI passed. On the server, verify the configured image tags and running services:

```bash
cd /opt/digital-archive
docker compose config --images
docker compose ps
```

The three GHCR tags should match the merged commit SHA. Test the site through
the separately shared HTTPS URL: approved and unapproved sign-in, a document
read and scan image, and a small synthetic OCR job when the OCR budget permits.
The public `/api/health` endpoint proves the API responds, but not that
database reads, image delivery, or OCR work.

The release script saves the successful image versions into the server's
private `.env` so later manual Compose commands and backup restarts use the
same images. It changes only the three image entries. A release replaces
Compose containers and runs migrations; it is not a rolling deployment. The
release workflow does **not** run `backup.sh` before every migration; the
systemd backup timer in section 6 is separate. Check the most recent verified
backup before merging a migration that could remove or transform data.

### If a release fails

Open the failed **Release archive** job and identify whether it failed in CI,
image publishing, SSH, image pulling, migrations, or container startup. CI
failures require a code fix before deployment. For GHCR `denied`, check the
server's package-read login and the Actions token's package-write permission.
For SSH failures, check the host/port/user settings and the complete private
key and verified host key. For a server failure, inspect `docker compose ps`
and `docker compose logs --tail=100 api worker frontend db` on the server.
Fix the cause, then rerun the workflow for the intended `main` commit.
Do not assume that starting old images reverses a database migration; restore
or repair the schema only after reviewing the migration and a verified backup.

## 6. Back up and restore the database and media

Do this **before storing real archive scans**. A backup is one encrypted restic
snapshot containing a PostgreSQL dump and the private media directory. The
snapshot goes to an off-server repository. The backup briefly stops the API and
OCR worker while it reads both, then starts exactly the containers that were
running before. It waits for an active OCR job to finish before stopping the
worker; if that wait exceeds `BACKUP_WORKER_WAIT_SECONDS` (30 minutes by
default), the backup aborts and the API resumes. Users may see an outage while
the backup waits and uploads its first full copy. Schedule the first backup at
a quiet time, especially if the archive already contains many scans.
PostgreSQL stays up. The dump is removed from the server after upload. The
default retention keeps seven daily, four weekly, and six monthly snapshots;
adjust `BACKUP_KEEP_DAILY`, `BACKUP_KEEP_WEEKLY`, and `BACKUP_KEEP_MONTHLY` in
the private settings if needed.
The disk space and recovery time depend on the archive size and remote speed.

Install `restic`, Docker Compose, and `flock` on the Linux host. Create a remote
bucket or other off-server restic destination with its own credentials. Use a
separate repository for production. Do not use a path on this server as the
production destination. From your local repository, transfer the non-secret
backup templates and scripts using the Reclaim SSH host (add `-P PORT` if
needed):

```powershell
scp deployment/backup.env.example USER@HOST:/tmp/archive-backup.env.example
scp deployment/backup.sh USER@HOST:/tmp/archive-backup.sh
scp deployment/restore-staging.sh USER@HOST:/tmp/archive-restore-staging.sh
scp deployment/digital-archive-backup.service USER@HOST:/tmp/archive-backup.service
scp deployment/digital-archive-backup.timer USER@HOST:/tmp/archive-backup.timer
```

On the server, install those files, set the off-server repository URL and
credentials in the private environment file, and create a strong restic
password in a separate private file:

```bash
sudo install -d -m 700 /etc/digital-archive
sudo install -m 600 /tmp/archive-backup.env.example /etc/digital-archive/backup.env
sudo sh -c 'umask 077; openssl rand -base64 48 > /etc/digital-archive/restic-password'
sudoedit /etc/digital-archive/backup.env
sudo install -m 700 /tmp/archive-backup.sh /opt/digital-archive/backup.sh
sudo install -m 700 /tmp/archive-restore-staging.sh /opt/digital-archive/restore-staging.sh
sudo install -m 644 /tmp/archive-backup.service /etc/systemd/system/digital-archive-backup.service
sudo install -m 644 /tmp/archive-backup.timer /etc/systemd/system/digital-archive-backup.timer
sudo -s
set -a; source /etc/digital-archive/backup.env; set +a
restic init
exit
```

The password file and remote credentials must be recoverable separately from the
server, or the backup cannot be restored after server loss. Limit access to
both and do not commit them. `ARCHIVE_MEDIA_HOST_PATH` in `backup.env` must
equal the path in the deployment `.env`.

Run one manual backup and inspect it before enabling the timer:

```bash
sudo BACKUP_ENV_FILE=/etc/digital-archive/backup.env /opt/digital-archive/backup.sh
sudo systemctl daemon-reload
sudo systemctl enable --now digital-archive-backup.timer
systemctl list-timers digital-archive-backup.timer
journalctl -u digital-archive-backup.service -n 100 --no-pager
```

The script checks the repository after uploading. A failed backup exits with
an error, so also monitor the systemd unit and the remote storage account.
To inspect saved copies, load the private settings and run:

```bash
sudo -s
set -a; source /etc/digital-archive/backup.env; set +a
restic snapshots --tag digital-archive
restic check
exit
```

### Test a restore on staging

First create a staging archive with **synthetic data** and run a backup. Record
its snapshot ID from `restic snapshots --tag digital-archive`. The restore
command requires a new, unused directory; it does not replace the live media
or database. It restores the files, checks the database dump, and loads it into
a temporary PostgreSQL 17 container without a network or published ports.
The temporary database is removed when the check completes; the restored files
remain for inspection.

On a Linux development machine with Docker, restic, and `jq`, run
`bash deployment/test-restore.sh` first. It creates its own disposable database,
media file, and local test repository under `/tmp`, then checks that the backup
stops/restarts the test writers, removes its unencrypted dump, and restores the
database table and media file. It never uses production credentials or data.

```bash
sudo BACKUP_ENV_FILE=/etc/digital-archive/backup.env \
  /opt/digital-archive/restore-staging.sh SNAPSHOT_ID /var/tmp/archive-restore-test-001
```

Check that the printed media directory contains the expected synthetic scans.
The restore prints public table, document, and page counts; compare those with
the staging source before declaring the recovery test complete. Remove the
test directory only after checking its resolved path
and confirming it contains no needed files.

For a real recovery, provision a **new** server and a new empty media directory.
Restore a selected snapshot there, then restore `database.dump` into a new
PostgreSQL database with `pg_restore --no-owner --no-privileges`. Set the new
deployment `.env` to the restored database and media path, run migrations only
after verifying the schema version, and test document reads and file downloads
before directing users to the new server. Keep the original server untouched
until the recovery is verified. The staging restore command is a verification
tool; it deliberately never writes into the running database or media mount.
