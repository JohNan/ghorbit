---
layout: home

hero:
  name: "ghOrbit"
  text: "GitHub Operations Command Center"
  tagline: "One self-hosted tab for PR triage, Dependabot bulk merges, forgotten releases, workflow_dispatch forms, and optional Orbit AI agent handoffs."
  image:
    src: /logo.svg
    alt: ghOrbit Logo
  actions:
    - theme: brand
      text: Why ghOrbit?
      link: /guide/what-is-ghorbit
    - theme: alt
      text: Get Started
      link: /guide/getting-started
    - theme: alt
      text: Deploy with Orbit
      link: /SETUP_WITH_ORBIT

features:
  - icon:
      svg: '<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/></svg>'
    title: Prioritized Action Queue
    details: Triage every repository in one view across Ready to Merge, PRs Needing Attention, Ready to Release, Open Issues, and Dependabot PRs—with timed or activity-based snoozing and unread tracking.
  - icon:
      svg: '<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9"/></svg>'
    title: Dependabot Bulk Merge
    details: Group bot updates per repository, filter automatically to green CI and mergeable PRs, and squash-merge single repositories or up to 100 PRs at once with per-PR result reporting.
  - icon:
      svg: '<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/></svg>'
    title: Release Tracking & workflow_dispatch
    details: Spot drafts, pre-releases waiting for promotion, and unreleased commits across every repo. Edit or publish releases with safe Markdown preview and trigger typed workflow_dispatch forms.
  - icon:
      svg: '<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/></svg>'
    title: Repo Portfolio & Groups
    details: Organize repositories into custom color-coded groups, pin high-priority projects, mute noisy forks, and inspect CI status, PR/issue counts, and visibility badges from one responsive table.
  - icon:
      svg: '<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/></svg>'
    title: Optional Orbit Agent Dispatch
    details: Pair with Orbit (agy-web-ui) to launch /review, conflict resolution, Dependabot verification, issue fixes, or custom prompts directly into persistent PTY agent workspaces—auto-cloning missing repos on demand.
  - icon:
      svg: '<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10"/></svg>'
    title: Hardened Zero-Native-Addon Runtime
    details: Built on Node 24's built-in node:sqlite—no native C++ bindings. Runs non-root (UID 1000) with a read-only root filesystem, cap_drop ALL, no-new-privileges, localhost binding, and strict CSP.
---

![ghOrbit Action Queue and Release Dashboard](/diagrams/dashboard-preview.svg)

## Why ghOrbit?

GitHub's web UI works nicely when you have two repositories. When you have twenty, "just checking on things" turns into an archaeological dig across dozens of browser tabs—hunting for which CI broke, which Dependabot bumps are actually green, and which repos have been sitting on 14 unreleased commits since last month.

**ghOrbit** replaces the tab safari with one fast, installable PWA backed by a local SQLite cache:

1. **Triage by what's on fire, not by repo** — Open `/` and immediately see what's ready to merge, what broke CI, what's ready to ship, and what can safely be snoozed until someone else replies.
2. **End the Dependabot clicker game** — Group bot PRs per repo and batch-merge only the non-draft, green-CI, conflict-free bumps in one click—without turning your mouse into a repetitive-strain hazard.
3. **Rescue forgotten releases** — Spot unreleased commits, dusty draft releases, and pre-releases waiting for promotion across every repo, and fire off typed `workflow_dispatch` pipelines without hunting through six *Actions* tabs.
4. **Fly solo or delegate to Orbit** — Run ghOrbit completely standalone against GitHub, or pair it with [Orbit](https://johnan.github.io/orbit/) to toss PR reviews, merge conflicts, and issue fixes straight to an AI coding agent.

<div class="terminal-window">
  <div class="terminal-header">
    <span class="terminal-dot red"></span>
    <span class="terminal-dot yellow"></span>
    <span class="terminal-dot green"></span>
    <span class="terminal-title">ghOrbit — Docker Compose quick start</span>
  </div>
  <div class="terminal-body">
    <span class="terminal-comment"># 1. Configure fine-grained PAT and host paths</span><br/>
    <span class="terminal-prompt">$ </span><span class="terminal-command">cp .env.example .env &amp;&amp; chmod 600 .env</span><br/>
    <span class="terminal-prompt">$ </span><span class="terminal-command">mkdir -p ./data &amp;&amp; chown 1000:1000 ./data</span><br/>
    <br/>
    <span class="terminal-comment"># 2. Build and start hardened container bound to 127.0.0.1:3000</span><br/>
    <span class="terminal-prompt">$ </span><span class="terminal-command">docker compose up -d --build</span><br/>
    <span class="terminal-output">[+] Running 1/1</span><br/>
    <span class="terminal-output"> ✔ Container ghorbit  Started (read_only, cap_drop=ALL, uid=1000)</span><br/>
    <br/>
    <span class="terminal-comment"># 3. Verify health and run the initial GitHub sync</span><br/>
    <span class="terminal-prompt">$ </span><span class="terminal-command">curl -fsS http://127.0.0.1:3000/api/health</span><br/>
    <span class="terminal-output">{"ok":true,"version":"0.1.0","orbitEnabled":false,"orbitConnected":false,"dbRepos":0}</span><br/>
    <span class="terminal-prompt">$ </span><span class="terminal-command">curl -fsS -X POST http://127.0.0.1:3000/api/sync</span><br/>
    <span class="terminal-output">{"ok":true,"sync":{"running":false,"rateLimitRemaining":4892,...}}</span>
  </div>
</div>
