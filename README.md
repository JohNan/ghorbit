# ghorbit

Self-hosted GitHub operations dashboard and PWA designed to run standalone or alongside Orbit (`agy-web-ui`). Built as a TypeScript monorepo on Node.js 24, Hono, React 19, and built-in `node:sqlite`.

## Features

- **Action Queue**: Prioritized triage feed aggregating review-requested PRs, failing checks, open issues, and pending release work across repositories.
- **Dependabot Bulk Merge**: Batch-inspect and squash-merge green Dependabot pull requests with status verification.
- **4-State Release Tracking**: Tracks repository release lifecycle across `unreleased`, `draft`, `prerelease`, and `published` states with commit comparison.
- **Dynamic `workflow_dispatch`**: Parses workflow YAML inputs (`choice`, `boolean`, `string`, `number`, `environment`) and renders validated dispatch forms.
- **Repo Portfolio**: Synced overview of repository metadata, default branch status, open counts, and local clone state under `WORKSPACE_DIR`.
- **Optional Orbit Integration**: Links repositories and issues directly to Orbit (`agy-web-ui`) sessions when `ORBIT_API_URL` and `ORBIT_PUBLIC_URL` are configured.

## Architecture

```text
ghorbit/
├── packages/
│   └── shared/      # Zod schemas, domain types, and shared contracts (@ghorbit/shared)
├── apps/
│   ├── server/      # Hono API, GitHub REST/GraphQL sync, node:sqlite store, WebSocket updates, static SPA serving
│   └── web/         # React 19 + Vite + Tailwind v4 PWA with Workbox service worker
├── docs/
│   └── SETUP_WITH_ORBIT.md
├── Dockerfile
└── docker-compose.yml
```

## Security Design

- **Zero native SQLite addons**: Uses Node.js 24 built-in `node:sqlite` (`ghorbit.db` under `/data`), eliminating native C++ build dependencies and supply-chain surface.
- **Safe Markdown rendering**: Renders GitHub Markdown via `react-markdown` + `remark-gfm` with raw HTML disabled (no `dangerouslySetInnerHTML`).
- **Ephemeral `git` authentication**: Injects credentials ephemerally during clone operations with `GIT_TERMINAL_PROMPT=0` rather than persisting tokens in `.git/config` or remote URLs.
- **Hardened container runtime**: Non-root `node` (`1000:1000`), `read_only: true` root filesystem, `cap_drop: [ALL]`, `no-new-privileges:true`, size-bounded `noexec,nosuid` `/tmp` tmpfs, and localhost-only port binding (`127.0.0.1:3000`).
- **Least-privilege tokens & optional bearer auth**: Supports fine-grained GitHub PATs scoped strictly to repo operations, same-origin CORS by default, and optional `GHORBIT_AUTH_TOKEN`.

## Quick Start (Local Development with `mise`)

Prerequisites: [`mise`](https://mise.jdx.dev/) (pins Node.js `24.15.0` and `pnpm` `10.30.3`).

```bash
cp .env.example .env
# Populate GH_TOKEN (and optionally GH_OWNER, ORBIT_* variables) in .env

mise trust
mise run install
mise run dev
```

Verify the full CI suite locally:

```bash
mise run check
```

## Docker Deployment

For production/server deployment alongside an existing Orbit installation (separate Compose stack, networking options, Caddy HTTPS reverse proxy for PWA installation, and verification runbook), see [docs/SETUP_WITH_ORBIT.md](./docs/SETUP_WITH_ORBIT.md).

```bash
cp .env.example .env
docker compose up -d --build
```

## Governance

- Security policy & vulnerability reporting: [SECURITY.md](./SECURITY.md)
- Contributing guidelines: [CONTRIBUTING.md](./CONTRIBUTING.md)
- License: **Pending selection** prior to public release (no license file is currently granted).
