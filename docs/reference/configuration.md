# Configuration & API Reference

Complete reference for environment variables, GitHub PAT permissions, Docker runtime contract, and the REST API exposed by `@ghorbit/server`.

## Environment Variables (`.env`)

All values are validated at startup via Zod in `apps/server/src/config.ts`.

| Variable | Required | Default | Description |
| -------- | -------- | ------- | ----------- |
| `GH_TOKEN` | Yes (or `GH_ORG_TOKENS`) | *(empty)* | Primary GitHub PAT (fine-grained recommended). Store only in `.env` with `chmod 600 .env`. |
| `GH_OWNER` | No | *(auto)* | Target GitHub user or org login queried via `repositoryOwner(login:)`. Auto-detected from `GH_TOKEN` (`viewer`) if unset. |
| `GH_ORGS` | No | *(empty)* | Comma-separated additional GitHub org logins to sync with `GH_TOKEN` (e.g., `your-org,acme-org` for shared/classic PATs). |
| `GH_REPOS` | No | *(empty)* | Comma-separated explicit `owner/repo` collaborator or external repositories to sync using `GH_TOKEN` (or a matching org/repo token in `GH_ORG_TOKENS`), e.g., `ext-org/shared-lib,octocat/hello-world`. |
| `GH_ORG_TOKENS` | No | *(empty)* | Comma-separated `owner=token` or repo-scoped `owner/repo=token` fine-grained PAT mapping (e.g., `your-org=github_pat_...,ext-org/shared-lib=github_pat_...`). Automatically adds listed orgs/repos to sync; token precedence is repo token → org token → `GH_TOKEN`. |
| `DETECT_RELEASE_PRS` | No | `true` | Optional detection of `release-please` and `changesets` release-automation PRs, surfaced in Ready to Release / Releases instead of Dependabot/bot PRs. Set to `false` to opt out. |
| `GHORBIT_PORT` | No | `3000` | Host port bound on `127.0.0.1` in Compose (or server listen port locally). |
| `GHORBIT_HOST` | No | `0.0.0.0` | Listen address inside server/container. Pinned to `0.0.0.0` in Compose. |
| `GHORBIT_DATA_DIR` | No | `./data` | Directory holding `ghorbit.sqlite`. Pinned to `/data` inside Docker. |
| `WORKSPACE_DIR` | No | `/workspace` (`~/projects` in `.env.example`) | Shared workspace root for [Orbit](https://johnan.github.io/orbit/) session matching and auto-cloning. Pinned to `/workspace` inside Docker. |
| `SYNC_INTERVAL_MS` | No | `180000` | Background GitHub sync interval in ms. Schema minimum: `30000` (`60000`+ recommended). |
| `GHORBIT_AUTH_TOKEN` | No | *(empty)* | Optional bearer token required on `/api/*` (except `/api/health` and `OPTIONS`). |
| `GHORBIT_CORS_ORIGIN` | No | *(empty)* | Comma-separated allowed CORS origins (`http://` or `https://`). Empty = same-origin only; `*` is ignored. |
| `ORBIT_API_URL` | No | *(empty)* | Internal [Orbit](https://johnan.github.io/orbit/) API URL reachable from ghOrbit (e.g., `http://backend:7681`). Empty disables [Orbit](https://johnan.github.io/orbit/) integration. |
| `ORBIT_PUBLIC_URL` | No | *(empty)* | Browser-reachable HTTPS [Orbit](https://johnan.github.io/orbit/) URL for "Open in Orbit" deep links. |
| `ORBIT_AUTH_TOKEN` | No | *(empty)* | Bearer token sent to [Orbit](https://johnan.github.io/orbit/) REST and WebSocket endpoints if [Orbit](https://johnan.github.io/orbit/) enforces auth. |
| `ORBIT_POLL_INTERVAL_MS` | No | `15000` | Interval in ms for polling [Orbit](https://johnan.github.io/orbit/) `/api/sessions`. Schema minimum: `5000`. |
| `STATIC_DIR` | No | *(empty)* | Built web SPA directory served by Hono. Set to `/app/public` in `Dockerfile`. |

::: tip Compose Path Pinning
`docker-compose.yml` explicitly sets `GHORBIT_DATA_DIR: /data`, `WORKSPACE_DIR: /workspace`, `GHORBIT_PORT: "3000"`, and `GHORBIT_HOST: "0.0.0.0"` under `environment:` so host paths from `.env` are used solely for volume mounts and host port mapping.
:::

## Fine-Grained GitHub PAT Scope Checklist

- [x] **Metadata**: Read-only
- [x] **Contents**: Read & Write
- [x] **Pull requests**: Read & Write
- [x] **Issues**: Read & Write
- [x] **Actions**: Read & Write
- [ ] **Administration / Secrets / Variables / Webhooks / Deployments / Org permissions**: Leave **disabled**

::: tip Multi-Organization Fine-Grained PATs
Fine-grained PATs are scoped to a single **Resource Owner** (your personal account *or* one organization). To sync additional organizations with fine-grained tokens, create one PAT per org with the same permissions above and map them in `GH_ORG_TOKENS=your-org=github_pat_...` (or use a single classic PAT with `GH_ORGS=your-org`). Organizations may enforce a maximum PAT lifetime policy (e.g., ≤366 days) and require organization admin approval before the token becomes active.
:::

## Docker Container Contract

| Property | Value |
| -------- | ----- |
| Base image | `node:24.15.0-slim` (multi-stage; `git` + `ca-certificates` in runtime) |
| Runtime user | `node` (`1000:1000`) |
| Host binding | `127.0.0.1:${GHORBIT_PORT:-3000}:3000` |
| Volumes | `${GHORBIT_DATA_DIR:-./data}:/data`, `${WORKSPACE_DIR:-~/projects}:/workspace` |
| Hardening | `read_only: true`, `cap_drop: [ALL]`, `security_opt: ["no-new-privileges:true"]`, `tmpfs: ["/tmp:rw,noexec,nosuid,size=64m"]` |
| Extra hosts | `host.docker.internal:host-gateway` |
| Healthcheck | `GET http://127.0.0.1:3000/api/health` (interval `30s`, timeout `5s`, retries `3`) |
| Static assets | `/app/public` |

## REST API Reference

When `GHORBIT_AUTH_TOKEN` is configured, all endpoints below except `GET /api/health` require `Authorization: Bearer <GHORBIT_AUTH_TOKEN>`. Errors return JSON `{ "error": "..." }` with secrets redacted.

::: note Canonical `:owner/:repo` Routes & Backwards Compatibility
Repository-scoped routes use the canonical `/api/repos/:owner/:repo/...` and `/api/sync/:owner/:repo` form. Backwards-compatible single-segment `/api/repos/:repo/...` and `/api/sync/:repo` routes are also supported when the repository name is unambiguous across synced owners; if multiple synced owners share the same repo name, single-segment calls return HTTP `409 Conflict`.
:::

### Health & Sync

| Method | Path | Description |
| ------ | ---- | ----------- |
| `GET` | `/api/health` | Returns `{ ok, version, sync, orbitEnabled, orbitConnected, dbRepos }`. Always exempt from bearer auth. |
| `POST` | `/api/sync` | Runs a full GitHub sync across all tracked owners and repositories. Returns `503` if `GH_TOKEN` is unset. |
| `POST` | `/api/sync/:owner/:repo` | Syncs a single repository by owner and name (also accepts `/api/sync/:repo` if unambiguous; `409` on collision). |

### Queue, Repositories & Groups

| Method | Path | Query / Body | Description |
| ------ | ---- | ------------ | ----------- |
| `GET` | `/api/queue` | `owner`, `groupId`, `visibility` (`all`/`public`/`private`), `search`, `includeSnoozed` (`true`/`false`) | Returns the 5 Action Queue buckets, groups, `owners`, counts, sync status, and [Orbit](https://johnan.github.io/orbit/) connectivity. |
| `GET` | `/api/repos` | `owner`, `groupId`, `visibility`, `search`, `includeMuted` (`true`/`false`) | Lists portfolio repositories with `owners`, [Orbit](https://johnan.github.io/orbit/) session, and release summaries. |
| `GET` | `/api/repos/:owner/:repo` | — | Returns full detail for one repository (`repo`, `pullRequests`, `issues`, `releases`, [Orbit](https://johnan.github.io/orbit/) state). Single-segment `:repo` fallback supported if unambiguous. |
| `PATCH` | `/api/repos/:owner/:repo/settings` | `{ muted?, pinned?, groupIds? }` | Updates mute/pin flags or manual group assignments (max 20 group IDs). Single-segment `:repo` fallback supported if unambiguous. |
| `GET` | `/api/groups` | — | Lists all custom groups with repo counts. |
| `POST` | `/api/groups` | `{ id, name, color?, sortOrder? }` | Creates a group (`id` matches `^[a-z0-9][a-z0-9_-]{0,47}$`, hex color default `#6366f1`). Returns `201`. |
| `PATCH` | `/api/groups/:id` | `{ name?, color?, sortOrder? }` | Updates group metadata. |
| `DELETE` | `/api/groups/:id` | — | Deletes a group and cascades its assignments. |

### Pull Requests & Dependabot

| Method | Path | Body | Description |
| ------ | ---- | ---- | ----------- |
| `POST` | `/api/repos/:owner/:repo/prs/:number/merge` | `{ method?, commitTitle?, deleteBranch? }` | Merges a PR (`squash`, `merge`, or `rebase`). |
| `POST` | `/api/repos/:owner/:repo/prs/:number/update-branch` | — | Updates PR branch from its base branch. |
| `POST` | `/api/repos/:owner/:repo/prs/:number/rerun-ci` | — | Reruns failed CI workflow runs for the PR; returns `{ ok, rerunCount }`. |
| `POST` | `/api/repos/:owner/:repo/prs/:number/approve` | `{ body? }` | Submits an approving review on the PR. |
| `POST` | `/api/repos/:owner/:repo/prs/:number/comment` | `{ body }` | Posts a comment on the PR (max 65,536 chars). |
| `POST` | `/api/repos/:owner/:repo/prs/:number/close` | — | Closes the PR without merging. |
| `POST` | `/api/dependabot/bulk-merge` | `{ items: [{ owner?, repo, number, method? }] }` | Batch-merges 1–100 Dependabot PRs (`owner` optional when unambiguous); returns `{ results }` with per-PR success or error. |

### Issues

| Method | Path | Body | Description |
| ------ | ---- | ---- | ----------- |
| `POST` | `/api/repos/:owner/:repo/issues/:number/close` | — | Closes an issue. |
| `POST` | `/api/repos/:owner/:repo/issues/:number/reopen` | — | Reopens a closed issue. |
| `POST` | `/api/repos/:owner/:repo/issues/:number/comment` | `{ body }` | Posts a comment on an issue (max 65,536 chars). |
| `PUT` | `/api/repos/:owner/:repo/issues/:number/labels` | `{ labels: string[] }` | Replaces labels on an issue (up to 50 labels, max 50 chars each). |

### Releases & Workflows

| Method | Path | Body | Description |
| ------ | ---- | ---- | ----------- |
| `POST` | `/api/repos/:owner/:repo/releases` | `{ tagName, targetCommitish?, name?, body?, draft?, prerelease?, generateReleaseNotes? }` | Creates a new draft, pre-release, or published release. Returns `201`. |
| `PATCH` | `/api/repos/:owner/:repo/releases/:id` | `{ tagName?, targetCommitish?, name?, body?, draft?, prerelease? }` | Updates, publishes, or promotes an existing release. |
| `POST` | `/api/repos/:owner/:repo/workflows/:file/dispatch` | `{ ref?, inputs? }` | Dispatches a `workflow_dispatch` workflow (`ref` defaults to `"main"`). |
| `GET` | `/api/repos/:owner/:repo/workflows/:file/runs` | — | Lists recent workflow runs for the specified workflow file. |

### Orbit Integration

| Method | Path | Query / Body | Description |
| ------ | ---- | ------------ | ----------- |
| `GET` | `/api/orbit/sessions` | — | Returns `{ orbitEnabled, orbitConnected, sessions }`. |
| `GET` | `/api/orbit/dispatches` | `limit` (default `30`) | Lists recent [Orbit](https://johnan.github.io/orbit/) dispatch audit records. |
| `POST` | `/api/orbit/dispatch` | `{ owner?, repo, action, targetType?, targetNumber?, targetTitle?, targetUrl?, headRefName?, baseRefName?, prompt? }` | Auto-clones if missing and sends prompt over [Orbit](https://johnan.github.io/orbit/) WebSocket TTY framing (`owner` optional when unambiguous). Returns `503` if `ORBIT_API_URL` is unset. |

### Triage State (Snooze & Unread)

| Method | Path | Body | Description |
| ------ | ---- | ---- | ----------- |
| `POST` | `/api/triage/snooze` | `{ targetType, targetKey, until?, untilActivity? }` | Snoozes a `pr`, `issue`, or `release` target key until an ISO datetime or next remote update. At least one of `until` or `untilActivity` is required. |
| `DELETE` | `/api/triage/snooze` | `{ targetType, targetKey }` | Clears snooze state for the target. |
| `POST` | `/api/triage/mark-seen` | — | Updates global `lastSeenAt` timestamp and returns `{ ok, lastSeenAt }`. |
