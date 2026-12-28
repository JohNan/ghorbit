# What is ghOrbit?

**ghOrbit** is a self-hosted GitHub operations command center and Progressive Web App (PWA) designed for developers who maintain multiple repositories and want a single, fast surface for daily triage, bulk merges, release management, and workflow dispatch.

It runs as a lightweight Node.js + SQLite container bound to localhost (or behind a private reverse proxy such as Caddy + Tailscale). You can run it **completely standalone**, or pair it with **[Orbit](https://johnan.github.io/orbit/)** ([`agy-web-ui`](https://github.com/JohNan/orbit)) to dispatch coding tasks straight into persistent AI agent terminal sessions.

![Before and after using ghOrbit](/diagrams/use-case-workflow.svg)

## The Multi-Repo Maintainer Problem

GitHub's native web interface is built around viewing one repository at a time. When you maintain 10–50+ personal, Home Assistant, mobile, web, and tooling repositories, daily upkeep turns into repetitive tab-hopping:

- **PR triage fragmentation**: GitHub's global `/pulls` list mixes human PRs, draft PRs, failing PRs, and dozens of Dependabot bumps without CI rollup badges, conflict markers, or allowed merge method controls.
- **Dependabot fatigue**: Reviewing and merging green dependency bumps across 15 repositories requires opening every repository individually, checking status checks, and clicking merge over and over.
- **Silent release drift**: Repositories accumulate commits on `main`, linger with unpublished draft releases, or sit on a pre-release waiting to be promoted to stable—none of which show up in a unified cross-repo dashboard.
- **Slow workflow dispatch**: Triggering a `workflow_dispatch` release pipeline requires navigating to *Actions → Workflow → Run workflow* inside each repo separately.
- **No snooze or unread signal**: Leaving a PR open intentionally while waiting on an upstream fix keeps cluttering your inbox with no lightweight "hide until next remote update" control.

## Who Is ghOrbit For?

- **Solo & indie maintainers** managing a portfolio of open-source and private repositories (public/private visibility filtering is built in).
- **Platform & tooling engineers** who need quick cross-repo release visibility and typed `workflow_dispatch` forms.
- **[Orbit](https://johnan.github.io/orbit/) operators** who want one-click handoffs from a failing PR, merge conflict, Dependabot update, or GitHub issue directly into a running or freshly cloned `agy` workspace.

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
