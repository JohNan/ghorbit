# Server Deployment Runbook: ghOrbit Alongside Orbit

Deterministic, machine-executable deployment guide for running ghOrbit on a Linux host alongside an existing [Orbit](https://johnan.github.io/orbit/) installation. All identifiers in this guide are generic placeholders (`your-github-user`, `ghorbit.your-tailnet.ts.net`, `orbit.your-tailnet.ts.net`, `ghorbit.example.com`).

## 1. Architecture Rationale

ghOrbit runs as an **independent Docker Compose stack** behind a **decoupled Caddy reverse proxy** rather than being merged into [Orbit](https://johnan.github.io/orbit/)'s Compose file:

- **Fault isolation**: Rebuilding, updating, or restarting ghOrbit never recreates [Orbit](https://johnan.github.io/orbit/) containers or terminates active PTY/terminal sessions.
- **Independent rollback**: Each stack pins its own image, `.env`, and volumes.
- **Minimal blast radius**: ghOrbit runs with a read-only root filesystem, `cap_drop: [ALL]`, no privileged access, and only mounts its own SQLite directory and the shared `WORKSPACE_DIR`.

## 2. Service Contract

| Property | Value |
| -------- | ----- |
| Internal container port | `3000` (`GHORBIT_HOST=0.0.0.0`) |
| Host binding | `127.0.0.1:${GHORBIT_PORT:-3000}:3000` |
| Health endpoint | `GET /api/health` (JSON; returns HTTP `200` when healthy) |
| SQLite database path | `/data/ghorbit.sqlite` (mounted from `${GHORBIT_DATA_DIR:-./data}`) |
| Workspace mount | `/workspace` (mounted from `${WORKSPACE_DIR:-~/projects}`) |
| Runtime user | `node` (`UID/GID 1000:1000`) |
| Hardening flags | `read_only: true`, `cap_drop: [ALL]`, `security_opt: ["no-new-privileges:true"]`, `tmpfs: ["/tmp:rw,noexec,nosuid,size=64m"]` |
| Static assets | Built SPA served from `/app/public` |

## 3. Least-Privilege Fine-Grained GitHub PAT Scope

Create a GitHub **Fine-grained personal access token** scoped to the target owner's repositories (all repositories or selected repositories):

| Permission | Access | Purpose |
| ---------- | ------ | ------- |
| `Metadata` | **Read-only** | Repository list, default branch, visibility |
| `Contents` | **Read & Write** | Releases, tags, branch/commit metadata, clones |
| `Pull requests` | **Read & Write** | Action Queue triage, Dependabot bulk squash-merge |
| `Issues` | **Read & Write** | Issue listing, triage, comments/state updates |
| `Actions` | **Read & Write** | Workflow YAML discovery, run status, `workflow_dispatch` |

Explicitly **do NOT grant**: `Administration`, `Secrets`, `Variables`, `Webhooks`, `Deployments`, or any Organization-level permissions.

::: tip Multi-Organization PATs
Each fine-grained PAT is bound to a single **Resource Owner** (one user account or one organization). To sync multiple organizations:
- **Fine-grained (recommended)**: Create one PAT per org with the repository permissions above and set `GH_ORG_TOKENS=your-org=github_pat_...,acme-org=github_pat_...`. Each listed org is synced automatically using its own token.
- **Classic PAT**: Set `GH_ORGS=your-org,acme-org` alongside `GH_TOKEN` if a single token already covers those orgs.

Organizations may enforce a maximum PAT lifetime cap (e.g., ≤366 days) and require admin approval before fine-grained tokens take effect.
:::

## 4. `.env` Reference Table

| Variable | Required | Default | Semantics | Notes |
| -------- | -------- | ------- | --------- | ----- |
| `GH_TOKEN` | Yes (or `GH_ORG_TOKENS`) | *(empty)* | Primary GitHub PAT (fine-grained recommended) | Store only in `.env` (`chmod 600 .env`) |
| `GH_OWNER` | No | *(auto)* | Primary GitHub user/org login | Auto-detected from `GH_TOKEN` if unset; queries `repositoryOwner(login:)` |
| `GH_ORGS` | No | *(empty)* | Comma-separated additional org logins | Uses `GH_TOKEN` (for shared/classic PATs), e.g., `your-org,acme-org` |
| `GH_REPOS` | No | *(empty)* | Comma-separated explicit `owner/repo` repos | Opt-in collaborator/external repos synced via `GH_TOKEN` or matching org/repo token (e.g., `ext-org/shared-lib,octocat/hello-world`) |
| `GH_ORG_TOKENS` | No | *(empty)* | Comma-separated `owner=token` or `owner/repo=token` PAT map | Automatically adds listed orgs/repos to sync; precedence: repo token → org token → `GH_TOKEN` |
| `DETECT_RELEASE_PRS` | No | `true` | Detect `release-please` / `changesets` PRs | Surfaces release PRs in Ready to Release / Releases instead of Dependabot/bot PRs (`false` to disable) |
| `GHORBIT_PORT` | No | `3000` | Host port bound on `127.0.0.1` | Container always listens on `3000` |
| `GHORBIT_DATA_DIR` | No | `./data` | Host directory bound to `/data` | Must be writable by UID/GID `1000:1000` |
| `WORKSPACE_DIR` | No | `~/projects` | Host directory bound to `/workspace` | Match [Orbit](https://johnan.github.io/orbit/)'s workspace root for clone parity |
| `SYNC_INTERVAL_MS` | No | `180000` | GitHub background sync interval (ms) | Minimum recommended: `60000` |
| `GHORBIT_AUTH_TOKEN` | No | *(empty)* | Optional bearer token for `/api/*` | Defense-in-depth alongside proxy/tailnet auth |
| `GHORBIT_CORS_ORIGIN` | No | *(empty)* | Comma-separated allowed CORS origins | Empty = same-origin only; set only if cross-origin |
| `ORBIT_API_URL` | No | *(empty)* | Internal [Orbit](https://johnan.github.io/orbit/) API URL from container | Empty disables [Orbit](https://johnan.github.io/orbit/) integration |
| `ORBIT_PUBLIC_URL` | No | *(empty)* | Browser-reachable [Orbit](https://johnan.github.io/orbit/) HTTPS URL | Used for "Open in Orbit" deep links |
| `ORBIT_AUTH_TOKEN` | No | *(empty)* | Bearer token matching [Orbit](https://johnan.github.io/orbit/) auth | Required only if [Orbit](https://johnan.github.io/orbit/) enforces API auth |
| `ORBIT_POLL_INTERVAL_MS` | No | `15000` | [Orbit](https://johnan.github.io/orbit/) session polling interval (ms) | Ignored when `ORBIT_API_URL` is empty |

Note: `docker-compose.yml` pins `GHORBIT_DATA_DIR=/data`, `WORKSPACE_DIR=/workspace`, `GHORBIT_PORT=3000`, and `GHORBIT_HOST=0.0.0.0` under `environment:` so host-side mount/port values in `.env` do not override internal container paths.

## 5. Preflight Host Discovery Commands

Run these read-only checks before writing `.env` or configuring networking:

```bash
# 1. Inspect running Orbit containers and published ports
docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Ports}}\t{{.Networks}}'

# 2. List existing Docker networks
docker network ls

# 3. Inspect Orbit backend mounts and UID/GID (replace <orbit-container> with actual name)
docker inspect <orbit-container> --format 'User={{.Config.User}}
{{range .Mounts}}{{.Source}} -> {{.Destination}} ({{.Mode}})
{{end}}'

# 4. Check host workspace directory ownership (must be writable by 1000:1000)
stat -c '%u:%g %a %n' ~/projects

# 5. Check whether Orbit defines an auth token WITHOUT printing its value
docker inspect <orbit-container> --format '{{range .Config.Env}}{{println .}}{{end}}' \
  | awk -F= '/AUTH_TOKEN|TOKEN/ {print $1 "=<redacted len=" length($2) ">"}'

# 6. Check existing Caddy / Tailscale status
command -v caddy && caddy version || echo "caddy: not installed"
command -v tailscale && tailscale status --self || echo "tailscale: not installed"
```

## 6. Orbit Networking Options

### Option A (Recommended): Shared External Docker Network

Keeps [Orbit](https://johnan.github.io/orbit/)'s API port unexposed on the host while allowing container-to-container calls from ghOrbit to `http://backend:7681`.

1. Create the shared network once:

   ```bash
   docker network create orbit-net
   ```

2. Attach [Orbit](https://johnan.github.io/orbit/)'s backend service via `~/.config/orbit/compose.override.yml`:

   ```yaml
   services:
     backend:
       networks:
         - default
         - orbit-net

   networks:
     orbit-net:
       external: true
   ```

   Reconcile [Orbit](https://johnan.github.io/orbit/) with the override file during a safe maintenance window (when no active PTY session is critical):

   ```bash
   docker compose -f <orbit-compose.yml> -f ~/.config/orbit/compose.override.yml up -d
   ```

3. Uncomment the `networks:` entries in `ghorbit/docker-compose.yml`:

   ```yaml
   services:
     ghorbit:
       networks:
         - orbit-net

   networks:
     orbit-net:
       external: true
   ```

4. Set in `ghorbit/.env`:

   ```env
   ORBIT_API_URL=http://backend:7681
   ORBIT_PUBLIC_URL=https://orbit.your-tailnet.ts.net
   ```

### Option B: Host Gateway

Use if [Orbit](https://johnan.github.io/orbit/) already publishes port `7681` on the host interface (and you do not want to attach [Orbit](https://johnan.github.io/orbit/) to `orbit-net`). Leave `networks:` commented in `ghorbit/docker-compose.yml` (`extra_hosts: host.docker.internal:host-gateway` is already configured).

```env
ORBIT_API_URL=http://host.docker.internal:7681
ORBIT_PUBLIC_URL=https://orbit.your-tailnet.ts.net
```

Verify [Orbit](https://johnan.github.io/orbit/) is listening on a gateway-reachable interface (not strictly `127.0.0.1` inside host network namespace, which Docker bridges cannot route to without firewall/listener configuration).

### Option C: Standalone (No Orbit Integration)

Leave `ORBIT_API_URL`, `ORBIT_PUBLIC_URL`, and `ORBIT_AUTH_TOKEN` empty in `.env`. ghOrbit runs all GitHub features without contacting [Orbit](https://johnan.github.io/orbit/).

## 7. Reverse Proxy & HTTPS (Caddy)

A valid HTTPS origin is **required** for PWA installation, service worker registration, and Web Push/offline caching on mobile and desktop browsers.

### Template 1: Tailscale MagicDNS TLS (No Public DNS Needed)

Requires Tailscale on the host with HTTPS certificates enabled in the tailnet admin console.

```caddyfile
ghorbit.your-tailnet.ts.net {
  reverse_proxy 127.0.0.1:3000
}

orbit.your-tailnet.ts.net {
  @orbit_backend path /ws /ws/* /api/* /healthz
  reverse_proxy @orbit_backend 127.0.0.1:7681
  reverse_proxy 127.0.0.1:5173
}
```

### Template 2: Private Custom Domain over Tailscale (DNS-01 ACME)

For a private domain resolving to the host's Tailscale IP using a Caddy build with your DNS provider plugin (e.g., `cloudflare`):

```caddyfile
ghorbit.example.com {
  tls {
    dns cloudflare {env.CLOUDFLARE_API_TOKEN}
  }
  reverse_proxy 127.0.0.1:3000
}
```

### Template 3: Standalone Caddy Compose Stack (If Caddy Is Not Yet Installed)

Create a separate directory (e.g., `~/caddy/docker-compose.yml`):

```yaml
services:
  caddy:
    image: caddy:2-alpine
    container_name: caddy
    restart: unless-stopped
    network_mode: host
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config

volumes:
  caddy_data:
  caddy_config:
```

(If using Tailscale MagicDNS TLS in a container, mount the host Tailscale socket `/var/run/tailscale/tailscaled.sock:/var/run/tailscale/tailscaled.sock`.)

### Notes on `GHORBIT_CORS_ORIGIN` and `ORBIT_PUBLIC_URL`

- **Same-origin reverse proxy**: Leave `GHORBIT_CORS_ORIGIN` empty — the SPA and `/api/*` are both served from `https://ghorbit.your-tailnet.ts.net`.
- **Cross-origin access**: Set `GHORBIT_CORS_ORIGIN=https://ghorbit.your-tailnet.ts.net,https://ghorbit.example.com` only if a separate frontend origin calls `/api/*`.
- **`ORBIT_PUBLIC_URL`**: Always set to the browser-reachable HTTPS origin of [Orbit](https://johnan.github.io/orbit/) (e.g., `https://orbit.your-tailnet.ts.net`), never the internal `http://backend:7681` address.

## 8. Startup & Idempotent Verification Checklist

```bash
# 1. Prepare env and persistent data directory
cp .env.example .env
chmod 600 .env
# Edit .env with GH_TOKEN, WORKSPACE_DIR, and optional ORBIT_* values
mkdir -p "${GHORBIT_DATA_DIR:-./data}"
chown 1000:1000 "${GHORBIT_DATA_DIR:-./data}"

# 2. Build and start ghorbit
docker compose up -d --build

# 3. Verify container health and hardening
docker inspect ghorbit --format 'Status={{.State.Health.Status}} ReadOnly={{.HostConfig.ReadonlyRootfs}} User={{.Config.User}}'

# 4. Check /api/health (add -H "Authorization: Bearer $GHORBIT_AUTH_TOKEN" if enabled)
curl -fsS http://127.0.0.1:3000/api/health | tee /dev/stderr | grep -q '"ok":true'
# When Orbit is configured, confirm "orbitConnected":true in the JSON payload above.

# 5. Trigger an initial GitHub sync
curl -fsS -X POST http://127.0.0.1:3000/api/sync

# 6. Confirm UID 1000 write access to /workspace inside the container
docker exec ghorbit sh -c 'touch /workspace/.ghorbit-write-test && rm /workspace/.ghorbit-write-test && echo OK'

# 7. Confirm HTTPS PWA manifest is served correctly through Caddy
curl -fsSI https://ghorbit.your-tailnet.ts.net/manifest.webmanifest
```

### Troubleshooting & Rollback

```bash
# Inspect logs
docker compose logs --tail=100 -f ghorbit

# Check connectivity to Orbit from inside ghorbit (Option A)
docker exec ghorbit node -e "fetch(process.env.ORBIT_API_URL + '/api/health').then(r=>console.log(r.status)).catch(e=>{console.error(e);process.exit(1)})"

# Stop and remove ghorbit without touching Orbit or host data
docker compose down
```
