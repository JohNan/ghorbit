<div align="center">
  <p align="center">
    <img src="docs/public/logo.svg" alt="ghOrbit logo" width="132" height="132" />
  </p>

# ghOrbit

**Self-hosted GitHub operations command center & PWA — standalone or paired with [Orbit](https://johnan.github.io/orbit/).**

[![Documentation](https://img.shields.io/badge/docs-GitHub%20Pages-6366f1?style=flat-square)](https://johnan.github.io/ghorbit/)
[![CI](https://github.com/JohNan/ghorbit/actions/workflows/ci.yml/badge.svg)](https://github.com/JohNan/ghorbit/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg?style=flat-square)](./LICENSE)
![Node.js 24](https://img.shields.io/badge/node-24.15-38bdf8?style=flat-square)
[![Companion: Orbit](https://img.shields.io/badge/companion-Orbit-8b5cf6?style=flat-square)](https://johnan.github.io/orbit/)

</div>

![ghOrbit dashboard preview](docs/public/diagrams/dashboard-preview.svg)

Built as a TypeScript monorepo on Node.js 24, Hono, React 19, and built-in `node:sqlite`.

## Why This Exists

GitHub's web UI is great right up until you maintain 15+ repositories and Sunday morning triage turns into 37 browser tabs, a Dependabot cookie-clicker marathon, and discovering a `v1.4.0` draft release you meant to publish "right after lunch" three months ago.

- **One triage feed instead of 30 tabs**: Pulls review-requested PRs, red CI runs, open issues, and overdue releases from every synced repo into a single prioritized queue (complete with snooze for PRs you're strategically ignoring until upstream wakes up).
- **Dependabot bulk therapy**: Groups bot PRs by repo and lets you verify and squash-merge every green, conflict-free bump in one shot instead of clicking *Squash and merge* 42 times like it's a side quest.
- **No more fossilized releases**: Tracks every repo across **unreleased commits**, **drafts**, **pre-releases waiting to grow up into stable**, and **published** releases—with commit diffs right next to the publish button.
- **1-click chore delegation to [Orbit](https://johnan.github.io/orbit/)**: Sends PR reviews, merge conflicts, and issues straight to an [Orbit](https://johnan.github.io/orbit/) ([agy-web-ui](https://github.com/JohNan/orbit)) AI agent session—auto-cloning missing repos on demand so you can stop playing copy-paste middleman between GitHub and your terminal.

## Key Features

| Feature | Summary | Guide |
| --- | --- | --- |
| **Action Queue** | Prioritized triage feed aggregating review-requested PRs, failing checks, open issues, and pending release work across repositories. | [Using ghOrbit](https://johnan.github.io/ghorbit/guide/using-ghorbit) |
| **Dependabot Bulk Merge** | Batch-inspect and squash-merge green Dependabot pull requests with status verification. | [Using ghOrbit](https://johnan.github.io/ghorbit/guide/using-ghorbit) |
| **4-State Release Tracking** | Tracks repository release lifecycle across `unreleased`, `draft`, `prerelease`, and `published` states with commit comparison. | [Using ghOrbit](https://johnan.github.io/ghorbit/guide/using-ghorbit) |
| **Dynamic `workflow_dispatch`** | Parses workflow YAML inputs (`choice`, `boolean`, `string`, `number`, `environment`) and renders validated dispatch forms. | [Using ghOrbit](https://johnan.github.io/ghorbit/guide/using-ghorbit) |
| **Repo Portfolio** | Synced overview of repository metadata, default branch status, open counts, and local clone state under `WORKSPACE_DIR`. | [Architecture Overview](https://johnan.github.io/ghorbit/architecture/overview) |
| **Optional [Orbit](https://johnan.github.io/orbit/) Integration** | Links repositories and issues directly to [Orbit](https://johnan.github.io/orbit/) ([agy-web-ui](https://github.com/JohNan/orbit)) sessions when `ORBIT_API_URL` and `ORBIT_PUBLIC_URL` are configured. | [Orbit Integration](https://johnan.github.io/ghorbit/guide/orbit-integration) |
| **Environment & Runtime Config** | Typed configuration reference covering GitHub tokens, polling, workspace paths, auth, and [Orbit](https://johnan.github.io/orbit/) endpoints. | [Configuration Reference](https://johnan.github.io/ghorbit/reference/configuration) |

## Architecture

![ghOrbit system architecture](docs/public/diagrams/system-architecture.svg)

```text
ghorbit/
├── packages/
│   └── shared/          # Zod schemas, domain types, and shared contracts (@ghorbit/shared)
├── apps/
│   ├── server/          # Hono API, GitHub REST/GraphQL sync, node:sqlite store, WebSocket updates, static SPA serving
│   └── web/             # React 19 + Vite + Tailwind v4 PWA with Workbox service worker
├── docs/                # VitePress documentation site (GitHub Pages) + diagrams
│   └── SETUP_WITH_ORBIT.md
├── Dockerfile
└── docker-compose.yml
```

## Security Design

- **Zero native SQLite addons**: Uses Node.js 24 built-in `node:sqlite` (`ghorbit.sqlite` under `/data`), eliminating native C++ build dependencies and supply-chain surface.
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

## Docker & Orbit Deployment

For production/server deployment alongside an existing [Orbit](https://johnan.github.io/orbit/) installation (separate Compose stack, networking options, Caddy HTTPS reverse proxy for PWA installation, and verification runbook), see [docs/SETUP_WITH_ORBIT.md](./docs/SETUP_WITH_ORBIT.md).

```bash
cp .env.example .env
docker compose up -d --build
```

## Documentation Site

The VitePress documentation site lives under `docs/` and is published to [GitHub Pages](https://johnan.github.io/ghorbit/).

```bash
mise run docs:install
mise run docs:dev
mise run docs:build
```

## Governance

- Security policy & vulnerability reporting: [SECURITY.md](./SECURITY.md)
- Contributing guidelines: [CONTRIBUTING.md](./CONTRIBUTING.md)
- License: [Apache-2.0](./LICENSE)
