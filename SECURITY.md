# Security Policy

## Supported Versions

| Version | Supported |
| ------- | --------- |
| `main`  | Yes       |
| `0.1.x` | Yes       |

## Reporting a Vulnerability

Do not open public issues for security vulnerabilities.

Report vulnerabilities privately through **GitHub Security Advisories** (Repository → **Security** → **Advisories** → **Report a vulnerability**). Include:

- Affected version or commit SHA
- Component (`apps/server`, `apps/web`, `packages/shared`, `Dockerfile`, or `docker-compose.yml`)
- Minimal reproduction steps and expected vs. actual security impact

## Deployment Hardening Checklist

- **Bind to localhost only**: Keep `"127.0.0.1:${GHORBIT_PORT:-3000}:3000"` in `docker-compose.yml`. Never expose port `3000` directly to the public internet.
- **Terminate HTTPS at a reverse proxy**: Place `ghOrbit` behind Caddy, Tailscale Serve, or an equivalent TLS-terminating proxy on a private network/tailnet.
- **Use a fine-grained GitHub PAT**: Grant only the minimum required repository permissions (`Metadata: Read-only`, `Contents: Read & Write`, `Pull requests: Read & Write`, `Issues: Read & Write`, `Actions: Read & Write`). Do not grant `Administration`, `Secrets`, or Organization-level scopes.
- **Preserve container hardening**: Keep `user: "1000:1000"`, `read_only: true`, `cap_drop: [ALL]`, `security_opt: ["no-new-privileges:true"]`, and `tmpfs: ["/tmp:rw,noexec,nosuid,size=64m"]`.
- **Enable defense-in-depth auth**: Set `GHORBIT_AUTH_TOKEN` when multiple clients or proxies share the host network, and keep `GHORBIT_CORS_ORIGIN` empty unless cross-origin browser access is explicitly required.
- **Protect secrets and databases**: Ensure `.env` and `data/ghorbit.sqlite` have restrictive filesystem permissions (`chmod 600 .env`) and are never committed to Git.
- **Keep dependencies audited**: Run `pnpm audit --audit-level=high` regularly and review Dependabot PRs for `npm`, `docker`, and `github-actions` updates.
