# Orbit Integration

ghOrbit integrates optionally with **[Orbit](https://johnan.github.io/orbit/)** so you can jump from any GitHub pull request, merge conflict, Dependabot update, or issue directly into a persistent AI agent terminal session (`agy`).

Leave `ORBIT_API_URL` empty to disable [Orbit](https://johnan.github.io/orbit/) integration completely.

![Orbit agent dispatch flow](/diagrams/orbit-dispatch-flow.svg)

## Supported Dispatch Actions

`POST /api/orbit/dispatch` accepts five structured action types (`OrbitDispatchActionSchema`):

| Action | Default Prompt Sent to `agy` | Typical Trigger |
| ------ | ---------------------------- | --------------- |
| `review_pr` | `/review PR #N (url) — title` | `/review` button in Ready to Merge or Needs Attention |
| `resolve_conflicts` | Instructs `agy` to fetch base/head branches, resolve merge conflicts cleanly, run lint/typecheck/tests, and push | **Resolve Conflicts** button when `mergeable === "CONFLICTING"` |
| `dependabot_pr` | `/dependabot N` | Dependabot PR dispatch |
| `fix_issue` | Investigates issue `#N` with title/URL, asks for a minimal plan, fix, and test verification | Issue action button |
| `custom` | User-supplied prompt text (required) | Portfolio [Orbit](https://johnan.github.io/orbit/) button or edited prompt in the dispatch modal |

You can always customize the prompt text in the **Orbit Dispatch Modal** before sending. Every dispatch (whether `sent` or `failed`) is logged in SQLite (`orbit_dispatches`) and queryable via `GET /api/orbit/dispatches`.

## Workspace-to-Repo Matching

When resolving which directory under `WORKSPACE_DIR` corresponds to a GitHub repository, `OrbitBridge.resolveWorkspaceName()` uses an owner-verified lookup to prevent cross-owner workspace or session bleed when two owners share a repository name (for example, `octocat/app` and `your-org/app`):

1. **Direct path match with remote verification**: Checks if `WORKSPACE_DIR/<repoName>` exists as a directory (validated strictly against path traversal via `REPO_NAME_REGEX`). If it has a Git `[remote "origin"]`, it must match the requested `owner/repo` (case-insensitive) to be accepted.
2. **Collision-safe directory & remote URL index**: Scans subdirectories in `WORKSPACE_DIR` (cached for 10 seconds) and parses `[remote "origin"]` URLs from `.git/config`. Both SSH (`git@github.com:owner/repo.git`) and HTTPS (`https://github.com/owner/repo.git`) remotes are supported, preferring exact `owner/repo` matches over repo-name-only matches and never binding a directory owned by a different GitHub owner.

This allows local workspace folders whose names differ from their GitHub repository names (including `<owner>-<repo>` clones created on collision) to map cleanly to both dispatch targets and live Orbit sessions.

## Ephemeral Auto-Cloning

If no matching directory exists in `WORKSPACE_DIR` during dispatch, ghOrbit clones the repository automatically before sending the prompt:

- Resolves the clone directory as `WORKSPACE_DIR/<repo>`, or falls back to a collision-safe `WORKSPACE_DIR/<owner>-<repo>` when `<repo>` is already occupied by a different owner's clone or non-matching directory.
- Resolves the per-owner authentication token from `GH_ORG_TOKENS` (case-insensitive owner match), falling back to `GH_TOKEN` when no owner-specific token is configured.
- Spawns `git clone -- https://github.com/<owner>/<repo>.git <targetDir>` via `execFile` with `shell: false` and a 120-second timeout.
- Injects authentication **ephemerally via environment variables**:
  - `GIT_TERMINAL_PROMPT=0`
  - `GIT_CONFIG_GLOBAL=/dev/null`
  - `GIT_CONFIG_COUNT=1`
  - `GIT_CONFIG_KEY_0=http.extraheader`
  - `GIT_CONFIG_VALUE_0=AUTHORIZATION: basic <base64("x-access-token:" + token)>`
- **Never** embeds the token in the clone URL or persists it inside `.git/config`.
- Scrubs `GH_TOKEN`, all tokens configured in `GH_ORG_TOKENS`, `ORBIT_AUTH_TOKEN`, `GHORBIT_AUTH_TOKEN`, and basic/bearer headers via `redactSecrets()` before returning or recording any error message.

::: note UID/GID Alignment
Inside Docker, ghOrbit runs as `1000:1000` (`node`). Ensure the host `WORKSPACE_DIR` mounted at `/workspace` is writable by UID/GID `1000:1000` so auto-cloning succeeds and matches [Orbit](https://johnan.github.io/orbit/)'s filesystem permissions.
:::

## WebSocket TTY Protocol Framing

Once the workspace is ready, `OrbitBridge.sendPromptToOrbit()` connects to [Orbit](https://johnan.github.io/orbit/)'s WebSocket endpoint using the `"tty"` subprotocol (with `Authorization: Bearer` header if `ORBIT_AUTH_TOKEN` is set):

```text
ws(s)://<orbitApiUrl>/ws?arg=<workspaceName>&arg=agy&sync=1
```

Handshake and prompt delivery sequence:

1. **Initial resize**: On `open`, sends JSON `{ "columns": 120, "rows": 40, "sync": true }`.
2. **Readiness detection**: Parses inbound binary command bytes (`buf[0]`):
   - `0x32` (`'2'`, prefs) and `0x33` (`'3'`, sync metadata): Ignored so prompts are never sent before `agy` finishes booting.
   - `0x31` (`'1'`, title): Extracts the trailing agent state token before `|`; triggers settle timer when not in `starting`, `initializing`, or `authenticating`.
   - `0x30` (`'0'`, output) and `0x34` (`'4'`, extended output starting at byte offset `9`): Strips ANSI escape sequences and watches the rolling 4 KB tail for `"Antigravity CLI"` followed by a `> ` prompt (or any output when the session is already running).
3. **Warm vs. cold timers**: Already-running sessions use a `150ms` settle delay (`1500ms` fallback); cold-booting sessions wait `300ms` after readiness (`8000ms` fallback).
4. **Prompt framing**: Sends `0` + UTF-8 prompt bytes, waits `150ms`, sends `0\r` to submit, waits `300ms`, and closes cleanly with code `1000`.

## Live Orbit Session Indicators

When `ORBIT_API_URL` is set, ghOrbit polls `GET <ORBIT_API_URL>/api/sessions` every `ORBIT_POLL_INTERVAL_MS` (default `15000` ms, minimum `5000` ms, `3000` ms timeout). Live sessions appear as status badges across the Action Queue and Portfolio views:

- **Orbit waiting** (amber) — `waitingConfirmation` is `true` (agent paused for user input/approval).
- **`agentState` / Orbit live** (emerald, pulsing icon) — Session is actively running.
- **Orbit idle** (slate) — Session exists but is not currently running.

The header sync status pill also displays a green (`orbitConnected: true`) or red (`orbitConnected: false`) dot.

## Deep Links (Web UI & Android App)

Orbit links across the header indicator, session badges, and dispatch modal target the resolved local workspace directly:

- **Web UI**: Appends `?workspace=<id>` to `ORBIT_PUBLIC_URL` (for example, `https://orbit.example.com/?workspace=ha` when a GitHub repository maps to a differently named local directory).
- **Android App**: On Android user agents, ghOrbit prefers the Orbit app deep link (`orbit://open?workspace=<id>`). On Android Chromium browsers when a validated fallback Web UI URL is available, it emits an `intent://open?workspace=<id>#Intent;scheme=orbit;package=com.johnan.orbit;S.browser_fallback_url=<encoded>;end` URL so the browser falls back to the Web UI if the native app is not installed.

Workspace IDs are validated against path separators, traversal segments (`.`/`..`), control characters, and length limits (`<= 128`) before constructing links.

## Docker Networking Options

ghOrbit intentionally runs as an **independent Compose stack** so updating or restarting ghOrbit never kills active [Orbit](https://johnan.github.io/orbit/) PTY sessions:

- **Option A (Recommended)**: Shared external Docker network `orbit-net` (`ORBIT_API_URL=http://backend:7681`).
- **Option B**: Host gateway (`ORBIT_API_URL=http://host.docker.internal:7681`).
- **Option C**: Standalone (`ORBIT_API_URL` left empty).

See **[Deploying Alongside Orbit](/SETUP_WITH_ORBIT)** for full Compose override files, preflight host inspection commands, and Caddy HTTPS reverse proxy templates.
