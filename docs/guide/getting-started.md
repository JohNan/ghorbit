# Getting Started

Run ghOrbit locally for development or deploy it in a hardened Docker container in minutes.

## Prerequisites

Choose either the local toolchain or Docker:

- **Local development**: [mise](https://mise.jdx.dev/) (automatically pins Node `24.15.0` and pnpm `10.30.3` from `mise.toml`), or Node `>=24.0.0` (required for built-in `node:sqlite`) and `pnpm@10.30.3`.
- **Container deployment**: Docker Engine with Docker Compose v2.
- **GitHub token**: A fine-grained Personal Access Token (PAT) scoped to the repositories you want to manage.

## 1. Create a Fine-Grained GitHub PAT

Create a **Fine-grained personal access token** scoped to your target user or organization repositories (all repositories or selected repositories):

| Permission | Access | Purpose |
| ---------- | ------ | ------- |
| `Metadata` | **Read-only** | Repository list, default branch, visibility, topics |
| `Contents` | **Read & Write** | Releases, tags, branch/commit comparison, ephemeral clones |
| `Pull requests` | **Read & Write** | Action Queue triage, approvals, merges, Dependabot bulk squash-merge |
| `Issues` | **Read & Write** | Issue listing, comments, labels, close/reopen |
| `Actions` | **Read & Write** | Workflow YAML discovery, run history, `workflow_dispatch`, rerun failed CI |

::: warning Disallowed Permissions
Explicitly **do NOT grant** `Administration`, `Secrets`, `Variables`, `Webhooks`, `Deployments`, or any Organization-level permissions. ghOrbit does not require them and enforces least privilege.
:::

### Multi-Organization & Collaborator Repository Setup (Optional)

You can sync repositories from your personal account, one or more GitHub organizations, and explicit collaborator/external repositories in the same ghOrbit instance:

- **Fine-grained PATs (recommended)**: Because each fine-grained PAT is scoped to a single **Resource Owner** (user or org), create one PAT per org and configure:

  ```env
  GH_TOKEN=github_pat_personal_token
  GH_ORG_TOKENS=your-org=github_pat_org_token,acme-org=github_pat_other_org_token
  ```

  Each org listed in `GH_ORG_TOKENS` is automatically added to sync. Check whether your org enforces a maximum PAT lifetime (e.g., ≤366 days) or requires org admin approval.
- **Collaborator / external repositories**: To opt in specific external repos without syncing an entire organization, list them in `GH_REPOS` (using `GH_TOKEN` or a matching org token) or provide a repo-scoped `owner/repo=token` entry in `GH_ORG_TOKENS`:

  ```env
  GH_REPOS=ext-org/shared-lib,octocat/hello-world
  GH_ORG_TOKENS=your-org=github_pat_org_token,ext-org/shared-lib=github_pat_repo_token
  ```

  Repo-scoped entries auto-add the repository to sync and take precedence over org tokens and `GH_TOKEN`.
- **Single classic PAT**: If one classic token already has access across your orgs, list the additional org logins in `GH_ORGS`:

  ```env
  GH_TOKEN=ghp_classic_token
  GH_ORGS=your-org,acme-org
  ```

## 2. Local Development Quick Start

Use `mise` to install pinned tool versions and run the monorepo dev servers concurrently (Hono API on port `3000`, Vite SPA on port `5173` proxying `/api` to `http://127.0.0.1:3000`):

```bash
# Copy environment template and restrict permissions
cp .env.example .env
chmod 600 .env
# Edit .env and set GH_TOKEN (and optionally GH_OWNER, GH_ORGS, GH_ORG_TOKENS, WORKSPACE_DIR, ORBIT_*)

# Trust mise.toml and install pinned Node 24.15.0 + pnpm 10.30.3
mise trust
mise run install

# Start server and web dev servers concurrently
mise run dev
```

To run the full verification suite (ESLint, TypeScript typechecks, Vitest tests, production build, and `pnpm audit --audit-level=high`):

```bash
mise run check
```

Available `mise` tasks defined in `mise.toml`: `install`, `dev`, `lint`, `typecheck`, `test`, `build`, `audit`, `check`, `docs:install`, `docs:dev`, and `docs:build`.

## 3. Docker Compose Quick Start

For always-on self-hosting, run ghOrbit as a hardened container bound to `127.0.0.1:3000`:

```bash
# 1. Configure environment secrets
cp .env.example .env
chmod 600 .env
# Set GH_TOKEN, WORKSPACE_DIR, and optional ORBIT_* / GHORBIT_AUTH_TOKEN values

# 2. Ensure the SQLite data directory is writable by UID/GID 1000:1000
mkdir -p "${GHORBIT_DATA_DIR:-./data}"
chown 1000:1000 "${GHORBIT_DATA_DIR:-./data}"

# 3. Build and start the container
docker compose up -d --build
```

The Compose file pins container-internal paths (`GHORBIT_DATA_DIR=/data`, `WORKSPACE_DIR=/workspace`, `GHORBIT_PORT=3000`, `GHORBIT_HOST=0.0.0.0`) so host-side mount and port values in `.env` never override internal runtime paths.

## 4. Verify Health & Trigger Initial Sync

Verify the server is running and inspect whether GitHub and [Orbit](https://johnan.github.io/orbit/) are configured:

```bash
# Health check (exempt from bearer auth even when GHORBIT_AUTH_TOKEN is set)
curl -fsS http://127.0.0.1:3000/api/health
```

Example response:

```json
{
  "ok": true,
  "version": "0.1.0",
  "sync": {
    "running": false,
    "lastRunAt": null,
    "lastSuccessAt": null,
    "lastDurationMs": null,
    "lastError": null,
    "rateLimitRemaining": null,
    "rateLimitResetAt": null,
    "githubConfigured": true
  },
  "orbitEnabled": false,
  "orbitConnected": false,
  "dbRepos": 0
}
```

Trigger your first full GitHub sync (include `-H "Authorization: Bearer $GHORBIT_AUTH_TOKEN"` if bearer auth is enabled):

```bash
curl -fsS -X POST http://127.0.0.1:3000/api/sync
```

If `GH_TOKEN` is left unset, ghOrbit boots in degraded mode and displays a banner explaining that `GH_TOKEN` must be configured before syncing.

## 5. Install as a PWA over HTTPS

ghOrbit ships a Workbox service worker and web manifest (`/manifest.webmanifest`) configured for `display: "standalone"` with auto-update registration and `NetworkOnly` handling for `/api/*`.

Browsers require a **valid HTTPS origin** for service worker registration and home-screen installation on desktop and mobile. Place ghOrbit behind Caddy using Tailscale MagicDNS TLS or DNS-01 ACME—see **[Deploying Alongside Orbit](/SETUP_WITH_ORBIT)** for copy-ready Caddyfile templates and Docker networking instructions.

## Next Steps

- Learn every workflow in **[Using ghOrbit](/guide/using-ghorbit)**.
- Connect persistent AI agent workspaces in **[Orbit Integration](/guide/orbit-integration)**.
- Review all `.env` variables and REST endpoints in **[Configuration & API](/reference/configuration)**.
