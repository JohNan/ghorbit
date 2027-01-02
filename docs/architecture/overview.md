# System Architecture & Security

ghOrbit is structured as a minimal TypeScript monorepo with zero native runtime addons, designed for safe, single-container self-hosting.

![ghOrbit system architecture](/diagrams/system-architecture.svg)

## Monorepo Layout

![ghOrbit monorepo architecture](/diagrams/monorepo-layout.svg)

- **`@ghorbit/shared`**: Single source of truth for request/response validation (`RepoNameSchema`, `WorkflowFileSchema`, `GitRefNameSchema`, `GROUP_ID_REGEX`, release statuses, Orbit dispatch schemas), snooze target-key builders (`repo#pr-N`, `repo#issue-N`, `repo#release`), and bot/Dependabot login classifiers.
- **`@ghorbit/server`**: Hono HTTP server serving `/api/*` and (in production) static SPA assets from `STATIC_DIR` (`/app/public`) with strict MIME mapping, path-traversal guards, immutable caching for `/assets/*`, and `no-cache` for `index.html`, `sw.js`, and `manifest.webmanifest`.
- **`@ghorbit/web`**: Responsive dark-first React SPA built with Vite, Tailwind CSS, `lucide-react`, `react-markdown` + `remark-gfm`, and `vite-plugin-pwa`.

## GitHub Sync Engine & Rate-Limit Tracking

`GitHubSyncService` (`apps/server/src/services/github-sync.ts`) combines GitHub **GraphQL** and **REST** APIs to keep API quota usage low:

- **Multi-owner & explicit collaborator sync**: Syncs the primary account via `viewer` (or `repositoryOwner(login:)` when `GH_OWNER` is set), each additional organization configured via `GH_ORGS` or `GH_ORG_TOKENS` using `repositoryOwner(login:)`, and opt-in explicit `owner/repo` collaborator/external repositories listed in `GH_REPOS` or repo-scoped `owner/repo=token` entries in `GH_ORG_TOKENS`. Caches GitHub API clients per repo/owner with precedence: repo token → org token → `GH_TOKEN`.
- **Release-automation PR classification**: When `DETECT_RELEASE_PRS=true` (default), classifies `release-please` and `changesets` PRs during sync so they are surfaced under Ready to Release / Releases (`release_pr_open`) and excluded from Dependabot bulk merge.
- **Partial sync safety**: If syncing one organization fails (e.g., expired org PAT or transient error), ghOrbit records the error for that owner and preserves the failed org's previously cached repositories instead of pruning them.
- **Batched GraphQL queries**: Fetches repository metadata, default branch CI rollup, allowed merge methods (`squash`, `merge`, `rebase`), open PRs (with CI checks/contexts, labels, diff stats, mergeability, and review decision), and open issues efficiently.
- **ETag-aware compare & commit tracking**: Stores `compare_etag`, `compared_base_ref`, `compared_head_sha`, and `workflows_sha` per repository in SQLite so unchanged repos skip redundant compare and workflow YAML fetches.
- **Workflow YAML discovery**: Parses candidate `.github/workflows/*.yml` / `*.yaml` files containing `workflow_dispatch` triggers into structured typed input metadata (`string`, `boolean`, `choice`, `number`, `environment`).
- **Rate-limit visibility**: Records `rate_limit_remaining` and `rate_limit_reset_at` inside `sync_runs` and exposes them via `GET /api/health`, `GET /api/queue`, and the header status pill.
- **Configurable interval**: Background polling runs every `SYNC_INTERVAL_MS` (default `180000` ms / 3 minutes; Zod enforces minimum `30000` ms, `60000` ms+ recommended).

## Zero-Native-Addon Storage (`node:sqlite`)

ghOrbit uses Node 24's built-in `node:sqlite` (`DatabaseSync`)—requiring **no** `better-sqlite3`, `node-gyp`, Python, or C++ compiler toolchain.

The database lives at `<GHORBIT_DATA_DIR>/ghorbit.sqlite` (`/data/ghorbit.sqlite` in Docker) and configures:

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
```

Core tables (schema v3):
- `schema_migrations` — Versioned schema tracking. Automatic `v1 → v2` migration re-keys repositories by `full_name` (`owner/repo`, `COLLATE NOCASE`) while preserving existing settings, snoozes, group assignments, and Orbit dispatch records. Automatic `v2 → v3` migration adds `is_release_pr` and `release_automation_tool` columns to `pull_requests` and backfills existing rows.
- `repos`, `repo_groups`, `repo_group_assignments` — Portfolio metadata keyed by `full_name` (`owner/repo`, `COLLATE NOCASE`), pinning/muting, ETag cache, and group relations (`ON DELETE CASCADE`). First boot seeds 5 default groups (`home-assistant`, `mobile`, `web`, `infra-tools`, `other`).
- `pull_requests`, `issues`, `releases`, `release_workflows` — Synced GitHub state indexed by update/creation time (`pull_requests` includes `is_release_pr` and `release_automation_tool`).
- `triage_state` — Timed (`snoozed_until`) and activity-triggered (`snooze_until_activity`, `snoozed_remote_updated_at`) snoozes.
- `orbit_dispatches` — Audit history of sent and failed [Orbit](https://johnan.github.io/orbit/) prompts, including `repo_owner` for multi-owner attribution.
- `sync_runs` & `meta` — Sync history, rate-limit telemetry, and global `lastSeenAt` marker.

## Workbox PWA Service Worker

`apps/web/vite.config.ts` configures `vite-plugin-pwa` with `registerType: "autoUpdate"` and:
- `navigateFallbackDenylist: [/^\/api\//]` — Prevents SPA navigation fallback from intercepting API calls.
- `runtimeCaching: [{ urlPattern: /^\/api\//, handler: "NetworkOnly" }]` — Guarantees PR status, CI checks, releases, and mutations are **never** served stale from service worker cache.

## Defense-in-Depth Security Model

### Container & Runtime Hardening

| Layer | Configuration |
| ----- | ------------- |
| Multi-stage image | `node:24.15.0-slim` builder/runtime; devDependencies excluded from runtime layer |
| Non-root user | `user: "1000:1000"` (`USER node`) |
| Read-only rootfs | `read_only: true` |
| Capabilities | `cap_drop: [ALL]` |
| Privilege escalation | `security_opt: ["no-new-privileges:true"]` |
| Writable `/tmp` | `tmpfs: ["/tmp:rw,noexec,nosuid,size=64m"]` |
| Network exposure | Bound strictly to `127.0.0.1:${GHORBIT_PORT:-3000}:3000` |
| Minimal OS packages | Only `git` and `ca-certificates` installed in runtime stage |

### Application & HTTP Security

- **Security headers**: Every response applies:
  - `Content-Security-Policy`: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: no-referrer`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- **Optional Bearer Auth (`GHORBIT_AUTH_TOKEN`)**: Protects all `/api/*` endpoints (except `/api/health` and `OPTIONS`) using SHA-256 hashing + `crypto.timingSafeEqual` to prevent timing side-channels. The web UI stores the entered token in `sessionStorage` for the current tab only.
- **CSRF Protection**: Mutating requests (`POST`, `PATCH`, `PUT`, `DELETE`) to `/api/*` reject `Sec-Fetch-Site: cross-site` and validate the `Origin` header against the request origin or explicit `GHORBIT_CORS_ORIGIN` allowlist (valid Bearer tokens bypass browser-origin checks).
- **CORS Allowlist**: Empty `GHORBIT_CORS_ORIGIN` means same-origin only. Wildcard `*` entries are ignored.
- **Safe Markdown**: `SafeMarkdown` uses `react-markdown` + `remark-gfm` **without** `rehype-raw` (no raw HTML injection), passes every link and image URL through `sanitizeMarkdownUrl()`, adds `rel="noopener noreferrer"` to external links, and sets `referrerPolicy="no-referrer"` on images.
- **Ephemeral Git Auth & Redaction**: Auto-cloning runs `git` with `shell: false`, `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_TERMINAL_PROMPT=0`, and an ephemeral `http.extraheader` env variable. `redactSecrets()` scrubs `GH_TOKEN`, all org- and repo-scoped tokens configured in `GH_ORG_TOKENS`, `ORBIT_AUTH_TOKEN`, `GHORBIT_AUTH_TOKEN`, and base64/bearer headers from all error messages and logs.
- **Input Validation**: All route parameters and JSON payloads are validated with Zod (`RepoNameSchema`, `WorkflowFileSchema`, `GitRefNameSchema`, `GROUP_ID_REGEX`, positive safe integers). Workspace and static asset paths are verified with `path.resolve()` prefix checks to prevent path traversal.
