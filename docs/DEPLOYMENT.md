# Deployment

Self-hosting is the default. The separate, optional
[Windows executable](WINDOWS_APP.md) runs locally and does not change this
deployment or provide a public server.

The production site is served by Nginx and proxied to the Docker Compose service
`selfhostable-fishing-logbook` on `127.0.0.1:8081`. Nginx is the public HTTPS and HTTP Basic Auth boundary; the Docker port must never be published on a LAN or public interface.

The container serves MCP Streamable HTTP at `/mcp` on the same origin as the
website. The existing Nginx proxy and Basic Auth boundary must cover that path
as well. Set `FISH_MCP_ALLOWED_HOSTS` for production hostnames outside the
built-in loopback and `fishing.logbook` allowlist.

## Automatic deployment

`.gitlab-ci.yml` is the main integration pipeline and runs validation only; it
does not deploy any branch. Deployment belongs in a separate website pipeline.
That pipeline should deploy only its intended website branch after its own
checks pass. The deployment checkout must already exist on the server and have
its `origin` set to the GitLab repository.

When run manually, `launch-container.sh` fast-forward pulls the current branch.
It skips that pull under CI so a deployment job stays on the exact commit tested
by its pipeline.

Use a dedicated deployment directory, for example:

```text
/srv/fish-logbook
```

Do not use a working directory containing manual code edits. The deploy job
resets that checkout to the exact commit tested by the pipeline before rebuilding the
container.

Configure these protected GitLab CI/CD variables:

| Variable | Purpose |
| --- | --- |
| `DEPLOY_HOST` | Production server hostname or IP |
| `DEPLOY_USER` | SSH user allowed to deploy |
| `DEPLOY_PATH` | Absolute path to the deployment checkout |
| `DEPLOY_DATA_PATH` | Absolute path for the persistent database and uploads, outside the checkout |
| `DEPLOY_SSH_KEY` | SSH private key; File or Variable type |
| `DEPLOY_KNOWN_HOSTS` | The server's pinned SSH host key; File or Variable type |

The deployment user needs permission to run Docker Compose and to update the
deployment checkout. The checkout also needs read-only access to the GitLab
repository, normally through a repository deploy key.

For the first deployment, create the separate runtime-data directory and make
sure the deployment user can write to it. For example:

```sh
sudo mkdir -p /srv/fish-logbook-data/uploads
sudo chown -R deploy:deploy /srv/fish-logbook-data
```

Set `DEPLOY_DATA_PATH` to `/srv/fish-logbook-data`. If the site already has data under the checkout, stop the old container and copy the existing `data/` contents into this directory before the first deployment. The pipeline passes that
path to Docker Compose as `FISH_DATA_DIR`, so rebuilding the image or resetting
the Git checkout does not remove the database or uploaded photos. The pipeline
serializes production deployments so two pushes cannot rebuild the site at the
same time, and waits for the container health check before succeeding.
The deploy job also waits for the Flask smoke test. It builds the image before
replacing the running container, then allows up to 180 seconds for Compose's
startup wait (a container marked unhealthy can fail sooner). If startup fails,
the job prints container status, the last 200 log lines per service, and Docker's
container state including health-check output, and keeps the job failed. These
diagnostics distinguish application crashes and database errors from failed HTTP
health probes; an unhealthy container is not treated as a successful deployment.

## Database and photos

The Compose file mounts the configured data directory into `/app/data`. In
production this should be outside the checkout. It contains:

```text
data/logbook.sqlite3
data/uploads/
data/sync/account-token
data/sync/account-oauth-flows.json
data/trip-transfers/
```

The private account token and short-lived OAuth state remain under
`data/sync/`. `data/trip-transfers/` stores this installation's transfer secret,
request IDs, and exact `.trip` bytes while an upload is unfinished. Treat these
as private runtime data. Each installation generates its own transfer secret;
sign in on another device to register it separately. These files are not a
whole-logbook backup. Protect and back up the local data directory with the
SQLite database and uploads.

`data/uploads/` is intentionally ignored by Git. The database stores references
to those files, but not the binary photo data. Restore the photo files from a
backup into the deployment directory before expecting existing photos to load.

A shared drive such as MEGA or Google Drive is acceptable as a temporary backup
destination, preferably as a dated archive of both the database and uploads.
It should not be the live `/uploads` filesystem: propagation delays, permissions, and
unstable file URLs can cause broken images. For a longer-term setup, use object
storage such as S3-compatible storage, Cloudflare R2, or Backblaze B2.

## Great Lakes API

The desktop browser uses the public Great Lakes Trolling API directly, as the mobile app does. `GREAT_LAKES_API_URL` defaults to `https://greatlakestrolling.com`; an alternate host must allow browser cross-origin requests. The desktop server keeps only a local cache for bundled depth-contour indexes. It does not download or refresh Great Lakes forecast layers.

The Flask server also calls the account and manual trip-transfer relay endpoints on `GREAT_LAKES_API_URL`; the container needs outbound HTTPS access for sign-in, friend sharing, and transfers.
## Cloudflare D1 and R2 foundation

The production cloud API is maintained under `cloud/worker/` and deployed by
the self-hosted GitLab pipeline. Cloudflare's direct GitLab integration is not
used because the repository is hosted at `git.zionkoudijs.com`, not
GitLab.com.

The Worker has two native bindings:

| Binding | Cloudflare resource | Purpose |
| --- | --- | --- |
| `FISH_DB` | D1 `fish-logger-prod-data` | Versioned logbook documents and media inventory |
| `FISH_MEDIA` | R2 `fish-logger-prod-media` | Private photos and videos |

The Worker accesses both resources through bindings. No D1 or R2 storage key is
stored in GitLab, the Worker source, or a browser. GitLab only stores the scoped
Cloudflare deployment token, account ID, and D1 database ID.

`GET /api/media` returns up to 500 inventory entries per page, ordered by
upload time and object key, with an opaque `nextCursor` (or `null` on the last
page). Send that cursor as `cursor` and retain the category filter to continue.
The desktop cloud client follows every page for archives, galleries, queue
items, lookups, and orphan scans. An older Worker returning a full 500-item page
without pagination is refused rather than producing an incomplete backup.
Deploy the pagination-capable Worker before exporting a larger cloud library;
ordinary local development does not deploy it or change production storage.

The website pipeline's Cloudflare Worker deployment job should render the D1
UUID into an ignored Wrangler configuration, apply pending migrations, and
deploy `fish-logger-api`. It should run only on the protected website branch
when Worker or website-pipeline files change. The following project variables
should use the deployment environment scope:

- `CLOUDFLARE_API_TOKEN` — protected, masked and hidden.
- `CLOUDFLARE_ACCOUNT_ID` — protected.
- `CLOUDFLARE_D1_DATABASE_ID` — protected.

All `/api/*` Worker routes fail closed until the encrypted
`FISH_API_TOKEN` Worker secret is configured. Only `GET /health` is public.
The initial deployment does not route `fish.zionkoudijs.com` to the Worker and
does not modify the live SQLite/upload volume. Cutover happens only after the
existing data has been backed up, migrated, and verified.
