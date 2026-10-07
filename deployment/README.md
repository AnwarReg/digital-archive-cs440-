# Authentication and deployment setup

These files are preparation only. Nothing has been pushed to GHCR, deployed to
Reclaim, or activated as a release workflow. Use synthetic data until all checks pass.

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
for both images. Example commands below use `test-001`; change it for new builds.

```powershell
docker login ghcr.io -u AnwarReg
docker build -t ghcr.io/anwarreg/digital-archive-backend:test-001 backend
docker build --build-arg VITE_CLERK_PUBLISHABLE_KEY=pk_test_YOUR_PUBLIC_KEY -t ghcr.io/anwarreg/digital-archive-frontend:test-001 frontend
docker push ghcr.io/anwarreg/digital-archive-backend:test-001
docker push ghcr.io/anwarreg/digital-archive-frontend:test-001
```

When the worker has passed its tests, build and push a matching worker image:

```powershell
docker build -t ghcr.io/anwarreg/digital-archive-worker:test-001 worker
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
`2770`). The API and worker containers join GID `10001` without running as root.
Compose deliberately refuses to create this directory
implicitly. Back it up separately from PostgreSQL; never place it inside an image.
Copy `deployment/compose.yml` there
as `compose.yml`. Copy the environment example as `.env`, fill its placeholders
on the server, and restrict it with `chmod 600 .env`. Never commit that private file.
SSH is for commands; `scp` transfers files, for example:

```powershell
scp deployment/compose.yml USER@HOST:/opt/digital-archive/compose.yml
```

Set both image versions, a strong database password, Clerk issuer, the exact
public HTTPS origin, and approved-user list. `DATABASE_URL` uses **db:5432**,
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
The API now mounts the private host media directory. The worker definition is in
the same Compose file but its `ocr` profile keeps it off until explicitly enabled.
Use separate deployments, volumes, credentials and Clerk instances for staging
and production. Back up PostgreSQL and test restores before storing real data.

### OCR deployment preparation (not active)

The worker can claim `ocr_jobs`, read `document_images.image_key`, store
per-image text, and publish a searchable PDF. The API endpoint that creates a job
after upload is still being built, so do not enable the worker on the server yet.
First finish that API flow and run an end-to-end test with synthetic images.

When ready, put the Kraken model at the private `KRAKEN_MODEL_HOST_PATH` and make
it readable by GID `10001`, set
`WORKER_IMAGE` and `OPENROUTER_KEY` in the server `.env`, then start the profile
with `docker compose --profile ocr up -d --wait`. The worker has no public port.
Both containers run as non-root users; grant them only the host-directory access
they need, without making archive files world-writable. The worker uses PostgreSQL
`LISTEN ocr_jobs` plus a 15-second poll; the job-creating API must send
`NOTIFY ocr_jobs` after committing its new job. Never place images, the model,
or secrets in a container image.

## 4. Activate GitHub Actions later

`github-actions.release.yml` is deliberately outside `.github/workflows`, so it
cannot run. Existing CI remains enabled; it now also runs frontend service tests.
The draft runs the existing CI first, builds SHA-tagged images (including the
worker), pushes them to GHCR and runs `release.sh`
on the server through SSH. It uses manual dispatch initially, not push-to-deploy.

Before activation, verify CI/manual deployment; configure a protected `production`
GitHub environment with required approval; arrange backups before migrations;
create a dedicated SSH deploy user; provision server GHCR read credentials; and
verify the server SSH host key through a trusted source. Then configure:

- Environment variables: `VITE_CLERK_PUBLISHABLE_KEY`, `DEPLOY_HOST`, `DEPLOY_USER`.
- Environment secrets: `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`.

Move the draft into `.github/workflows` only when ready. Review action versions,
permissions and deployment approval with the team before enabling it. The
release script assumes `/opt/digital-archive/compose.yml`, prepared OCR host
mounts, and private `.env`
already exist. It neither copies configuration nor generates secrets.

After a successful automated release, `release.env` records the image versions.
For subsequent manual commands, include both files so older `.env` tags do not
replace the deployed images:

```bash
docker compose --env-file .env --env-file release.env ps
```

This is a normal Compose replacement deployment, **not** a zero-downtime rolling
deployment. Migrations or partial container replacement can leave a failed
release needing intervention; there is no automatic rollback. Image rollback
does not undo a database migration. Use compatible migrations, backups and a
tested recovery procedure before production activation.
