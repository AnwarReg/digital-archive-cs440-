# Authentication and deployment setup

The application has been deployed manually to Reclaim Cloud. Use synthetic data
for deployment checks until the backup and restore procedure has been verified.

## 1. Configure Clerk and test locally

Create a Clerk **development** application. Enable email verification and choose
your sign-in methods. In **Sessions → Customize session token**, add:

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
`frontend/.env`. Fill in the development Frontend API URL as `CLERK_ISSUER` and
the public `pk_test_...` key as `VITE_CLERK_PUBLISHABLE_KEY`. No Clerk secret key
is needed: FastAPI verifies signatures using your instance's public JWKS keys.

The six approved emails are already in both environment examples. All approved
users may create documents. An empty list denies everyone. Restart FastAPI after
environment changes.
Never put a secret in a `VITE_` variable; Vite exposes those values to browsers.

From the repository root (PowerShell):

```powershell
docker compose up -d db
```

In a backend terminal:

```powershell
cd backend
..\.venv\Scripts\python.exe -m pip install -r requirements.txt
..\.venv\Scripts\alembic.exe upgrade head
..\.venv\Scripts\uvicorn.exe app.main:app --reload --port 5001
```

In a frontend terminal:

```powershell
cd frontend
npm ci
npm run dev -- --port 5173 --strictPort
```

Open `http://localhost:5173`. Sign in with an approved verified primary email;
then try an unapproved account. Approved users should enter; others should be
denied. Archive search/pages still return 501 until the team implements them.
The health route is public and checks API availability, not database connectivity.

From browser developer tools, inspect `/api/auth/me`: it should carry a bearer
token and return 200 for an approved account. Do not share or log that token.
Signed-out calls to `/api/documents`, search and image endpoints must return 401.
An unapproved user's document POST must return 403. Tokens are verified on
every API call; cached JWKS keys avoid a profile lookup on every request.

To test PostgreSQL as an approved user, use Postman with a fresh session bearer token:
POST `http://localhost:5001/api/documents` with
`{"reference":"DEPLOY-TEST-1","authors":["Synthetic Author"]}`; then GET the
returned document ID. Recreate application containers and confirm it persists.
Do not use real archive data for this check.

Automated tests: `pytest` from backend (PostgreSQL required for document tests),
and `npm test`, `npm run lint`, `npm run build` from frontend. Authentication tests
use generated RSA keys; real Clerk sign-in still requires the dashboard setup.

## 2. Build images manually

Docker Engine must be running. Pick a unique release tag and use the same tag
for all three application images. Example commands below use `test-001`; change
it for new builds.

```powershell
docker login ghcr.io -u AnwarReg
docker build -t ghcr.io/anwarreg/digital-archive-backend:test-001 backend
docker build --build-arg VITE_CLERK_PUBLISHABLE_KEY=pk_test_YOUR_PUBLIC_KEY -t ghcr.io/anwarreg/digital-archive-frontend:test-001 frontend
docker build -t ghcr.io/anwarreg/digital-archive-worker:test-001 worker
docker push ghcr.io/anwarreg/digital-archive-backend:test-001
docker push ghcr.io/anwarreg/digital-archive-frontend:test-001
docker push ghcr.io/anwarreg/digital-archive-worker:test-001
```

Manual GHCR publishing needs suitable package-write credentials. The server needs
package-read access if packages are private. Enter credentials through Docker
login, not committed files. A publishable key is public but environment-specific;
changing it requires rebuilding the frontend image.

## 3. Prepare and test the server

Create `/opt/digital-archive` on the server. **Before replacing the current
Compose file**, create `/opt/digital-archive/media`, set its group ID to `10001`,
and give that group read/write/traverse access (for example, directory mode
`2770`). Kraken's default `blla` segmenter ships with the worker image, so no
separate model file is mounted. The API and worker containers join GID `10001` without
running as root. Compose deliberately refuses to create these host paths
implicitly. Back up media separately from PostgreSQL; never put archive files in an image.
Copy `deployment/compose.yml` there
as `compose.yml`. Copy the environment example as `.env`, fill its placeholders
on the server, and restrict it with `chmod 600 .env`. Never commit that private file.
SSH is for commands; `scp` transfers files, for example:

```powershell
scp deployment/compose.yml USER@HOST:/opt/digital-archive/compose.yml
```

Set all three image versions, a strong database password, Clerk issuer, the exact
public HTTPS origin, approved-user list, and `OPENROUTER_KEY`.
`DATABASE_URL` uses **db:5432**,
not localhost. URL-encode password characters in the URL. PostgreSQL creates
credentials only when its volume is first initialized; changing `.env` later
does not itself change the existing database password.

The default listener is loopback only. Verify how Reclaim terminates HTTPS and
forwards traffic to your node. If it requires a reachable node port, set
`HTTP_BIND=0.0.0.0` and restrict it to the platform ingress using its firewall.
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

Only frontend/Nginx publishes a host port. API and database share a private
bridge; outbound access is allowed so API can retrieve Clerk public keys.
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

## 4. Release through GitHub Actions

The release workflow in `.github/workflows/release.yml` runs manually from
`main` for its first deployment. It runs the existing CI, builds the three
images on a GitHub runner, pushes them to GHCR with the same commit SHA tag,
and runs `release.sh` on the server through SSH. It does not build images on a
developer laptop or copy application source onto the server.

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

- `DEPLOY_SSH_KEY`: the private half of a dedicated SSH key accepted by that
  Linux account. Keep the public half in its `~/.ssh/authorized_keys`.
- `DEPLOY_KNOWN_HOSTS`: the server's verified SSH host-key line. For a
  non-default port, its host field must use `[host]:port`. Verify the fingerprint
  against Reclaim Cloud or the server console before saving it; `ssh-keyscan`
  output alone is not proof of identity.

The repository is private. GitHub environment secrets and approval rules may
depend on the account plan, so this workflow reads repository-level settings.
The manual trigger remains the release gate until the SSH deployment has been tested.
The server needs GHCR read access if its images are private. The workflow's
`GITHUB_TOKEN` needs package write access to the three GHCR packages; connect
existing packages to this repository or grant it access if publishing fails.

After the workflow is merged into `main`, open **Actions → Release archive →
Run workflow**, select `main`, and run it. Check the three new image tags in
`docker compose ps` and test sign-in, an image read, and an OCR job. Only after
that first release works should the team decide whether to add a `push` trigger
for automatic deployments from `main`.

The release script saves the successful image versions into the server's
private `.env` so later manual Compose commands and backup restarts use the
same images. It changes only the three image entries. A release replaces
Compose containers and runs migrations; it is not a rolling deployment.

## 5. Back up and restore the database and media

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
production destination. Copy `backup.env.example` to
`/etc/digital-archive/backup.env`, set the remote URL and its credentials, and
create a strong random restic password in a separate private file:

```bash
sudo install -d -m 700 /etc/digital-archive
sudo install -m 600 deployment/backup.env.example /etc/digital-archive/backup.env
sudo sh -c 'umask 077; openssl rand -base64 48 > /etc/digital-archive/restic-password'
sudoedit /etc/digital-archive/backup.env
sudo restic --repository 'YOUR_OFF_SERVER_REPOSITORY' --password-file /etc/digital-archive/restic-password init
sudo install -m 700 deployment/backup.sh deployment/restore-staging.sh /opt/digital-archive/
sudo install -m 644 deployment/digital-archive-backup.service deployment/digital-archive-backup.timer /etc/systemd/system/
```

For the `restic init` command, use the same provider credentials as in
`backup.env`; alternatively load that file into the root shell first. The
password file and remote credentials must be recoverable separately from the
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
