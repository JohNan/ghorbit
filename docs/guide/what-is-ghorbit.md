# What is ghOrbit?

**ghOrbit** is a self-hosted GitHub operations command center and Progressive Web App (PWA) designed for developers who maintain multiple repositories and want a single, fast surface for daily triage, bulk merges, release management, and workflow dispatch.

It runs as a lightweight Node.js + SQLite container bound to localhost (or behind a private reverse proxy such as Caddy + Tailscale). You can run it **completely standalone**, or pair it with **[Orbit](https://johnan.github.io/orbit/)** ([`agy-web-ui`](https://github.com/JohNan/orbit)) to dispatch coding tasks straight into persistent AI agent terminal sessions.

![Before and after using ghOrbit](/diagrams/use-case-workflow.svg)

## The Multi-Repo Maintainer Problem

GitHub's web UI was designed under the charming assumption that you work on one repository at a time. Once you accumulate 10–50+ personal projects, Home Assistant integrations, mobile apps, and "quick weekend tools" that somehow have users, routine upkeep becomes a full-time tab-wrangling job:

- **The `/pulls` junk drawer**: GitHub's global `/pulls` list dumps real human PRs, half-baked drafts, failing builds, and a small army of Dependabot bumps into one flat list—no CI rollup badges, no conflict warnings, and no clue which merge methods a repo even allows.
- **Dependabot as a lifestyle**: Merging green patch bumps across 15 repositories means opening 15 tabs, waiting for status checks to load, and clicking *Squash and merge* until you question your career choices.
- **Release amnesia**: Commits quietly pile up on `main`, draft releases collect dust for months, and `v2.0.0-beta.1` stays a "temporary" pre-release forever because GitHub never shows cross-repo release state in one place.
- **Workflow dispatch gymnastics**: Running a `workflow_dispatch` release job means clicking *Actions → pick workflow → Run workflow → fill inputs* in every repo like a human shell script.
- **Guilt-inducing open tabs**: Intentionally leaving a PR open while waiting on an upstream fix means staring at it in your queue every day because GitHub has no "wake me up when something actually changes" button.

## Who Is ghOrbit For?

- **Serial repo creators & indie maintainers** juggling a sprawling mix of public open-source repos and private side projects (with built-in public/private filtering so nobody has to see your unfinished experiments).
- **Platform & tooling engineers** who want cross-repo release visibility and auto-generated `workflow_dispatch` forms without maintaining a spreadsheet of repo links.
- **[Orbit](https://johnan.github.io/orbit/) users** who would rather click one button to throw a merge conflict, failing Dependabot bump, or bug report at an `agy` agent workspace than manually `git clone` and copy-paste context.

## Standalone vs. Orbit-Paired Workflows

| Capability | Standalone Mode | Paired with [Orbit](https://johnan.github.io/orbit/) |
| ---------- | --------------- | ----------------- |
| Prioritized Action Queue (PRs, issues, releases) | Full support | Full support |
| Dependabot per-repo & global bulk squash-merge | Full support | Full support |
| Release lifecycle tracking & safe Markdown editor | Full support | Full support |
| Dynamic `workflow_dispatch` forms & run history | Full support | Full support |
| Portfolio, custom groups, pin/mute, snooze | Full support | Full support |
| Live agent session badges (`running`, `waiting`) | Disabled | Polled every `ORBIT_POLL_INTERVAL_MS` |
| One-click `/review`, conflict fix, issue fix dispatch | Disabled | Sent over WebSocket TTY framing |
| Automatic `git clone` of missing local workspaces | Not needed | Ephemeral `GH_TOKEN` clone into `WORKSPACE_DIR` |

::: tip Clean Decoupling
[Orbit](https://johnan.github.io/orbit/) integration is completely optional. Leave `ORBIT_API_URL` empty to run ghOrbit standalone—it never attempts to connect to [Orbit](https://johnan.github.io/orbit/) when disabled.
:::

## GitHub Web UI vs. ghOrbit

| Workflow | GitHub Web UI | ghOrbit |
| -------- | ------------- | ------- |
| Cross-repo PR triage | Flat `/pulls` list across all repos | Split into **Ready to Merge**, **PRs Needing Attention**, and **Dependabot / Bot PRs** |
| Green Dependabot merges | Manual click per PR across tabs | Per-repo or global **Merge All Green** (up to 100 PRs) with per-PR outcome report |
| Release drift detection | Check each repo's Releases page | Unified **Ready to Release** queue & `/releases` table with 6 lifecycle states |
| Draft editing & promotion | Separate form per repository | Side-by-side **Release Drawer** with Markdown preview & auto-generated notes |
| `workflow_dispatch` triggers | Navigate to Actions tab per repo | Auto-discovered YAML forms (`string`, `boolean`, `choice`, `number`, `environment`) + recent runs |
| Snoozing items | Unsubscribe or leave open | Timed (`1d`, `3d`, `1w`) or **Until next remote update** snooze per PR, issue, or release |
| Repository organization | Stars / lists only | Custom color-coded groups, pinning, muting, and `All / Public / Private` filtering |
| Mobile access | Heavy web UI | Installable standalone PWA with bottom navigation & `NetworkOnly` API caching |
| Rate-limit efficiency | Per-page API/UI fetches | Batched GraphQL sync + local `node:sqlite` cache with live remaining quota indicator |
