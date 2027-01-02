# Using ghOrbit

ghOrbit organizes your GitHub portfolio into four views accessible from the desktop header or mobile bottom navigation bar: **Action Queue (`/`)**, **Releases (`/releases`)**, **Repo Portfolio (`/portfolio`)**, and **Groups (`/groups`)**.

## Global Controls & Filtering

- **Search (`/`)**: Press `/` from anywhere outside an input field to focus the global search bar. It filters repositories, PR numbers/titles/authors/branches, issues, labels, release tags, and topics.
- **Visibility Filter**: Toggle between **All**, **Public**, and **Private** repositories with the segmented control.
- **Group Chips**: Filter by any custom group, **All groups**, or **Ungrouped**.
- **Show Snoozed**: Available on the Action Queue view to temporarily reveal snoozed items (rendered at reduced opacity with an **Unsnooze** option).
- **Unread Tracking & Mark Seen**: Items updated remotely since your last mark-seen timestamp display an indigo dot. When unread items exist, the header displays the unread count and a **Mark seen** button (`POST /api/triage/mark-seen`).
- **Sync Status Pill**: Shows live sync state (`Syncing...`, last relative sync time, remaining GitHub API rate limit `RL <count>`), and a green/red **[Orbit](https://johnan.github.io/orbit/)** connectivity dot when `ORBIT_API_URL` is configured.
- **Sync Now**: Forces an immediate background refresh (`POST /api/sync`).

## Action Queue (`/`)

The Action Queue opens with a 6-card KPI strip (`Ready to Merge`, `Needs Attention`, `Ready to Release`, `Open Issues`, `Dependabot / Bot`, `Green Dependabot`). Clicking any KPI card smoothly scrolls to and expands its section.

### 1. Ready to Merge (Human PRs)

Non-bot pull requests that are ready to merge. Each row displays visibility, CI rollup badge, review decision badge, [Orbit](https://johnan.github.io/orbit/) session indicator (if enabled), group chips, branch direction, diff stats (`+additions -deletions (Nf)`), and relative update time.

Actions:
- **Merge** — Choose `Squash`, `Merge`, or `Rebase` (restricted to the repository's allowed merge methods from GitHub).
- **`/review`** — Visible when [Orbit](https://johnan.github.io/orbit/) is enabled; opens the [Orbit](https://johnan.github.io/orbit/) dispatch modal prefilled for `review_pr`.
- **Snooze** — Open the snooze popover (`1 day`, `3 days`, `1 week`, or `Until next remote update`).

### 2. PRs Needing Attention

Human pull requests that are drafts, failing CI, conflicting, or otherwise not yet ready to merge. Shows **Draft**, **Conflicts**, CI state, and review decision badges.

Actions:
- **Rerun Failed CI** — Shown when CI state is `FAILURE` or `ERROR`; triggers failed workflow runs to rerun.
- **Resolve Conflicts** — Shown when [Orbit](https://johnan.github.io/orbit/) is enabled and `mergeable === "CONFLICTING"`; dispatches `resolve_conflicts` to [Orbit](https://johnan.github.io/orbit/) with branch names (`headRefName` → `baseRefName`).
- **Update Branch** — Updates the PR branch from its base branch.
- **Approve** — Shown on non-draft PRs that are not yet `APPROVED`.
- **Comment** — Opens the comment modal (`POST /api/repos/:repo/prs/:number/comment`).
- **Close** — Closes the PR without merging.
- **`/review`** — Dispatches a code review prompt to [Orbit](https://johnan.github.io/orbit/) (when enabled).
- **Snooze / Unsnooze** — Hides the PR for a fixed window or until remote activity.

### 3. Ready to Release

Repositories with actionable release state (drafts, pre-releases awaiting promotion, open release-automation PRs, or unreleased commits on the default branch). Each card can expand its list of unreleased commits with short SHA links, commit subjects, authors, and timestamps.

When `DETECT_RELEASE_PRS=true` (the default), ghOrbit automatically detects open `release-please` and `changesets` pull requests and surfaces them here (and in `/releases` with status `release_pr_open`) rather than burying them under Dependabot / Bot PRs. Release PRs are explicitly excluded from Dependabot bulk merge and expose direct actions:
- **Merge** (choosing an allowed merge method), **Rerun Failed CI**, **Resolve Conflicts** (when [Orbit](https://johnan.github.io/orbit/) is enabled and conflicting), or **Update Branch** directly from the release card.
- Set `DETECT_RELEASE_PRS=false` in `.env` to opt out and treat those PRs as regular bot/PR entries.

Actions:
- **Edit / Publish Draft**, **Promote to Stable**, or **Create Release** — Opens the Release Drawer on the **Release Editor** tab.
- **Run Workflow** — Shown when `workflow_dispatch` release workflows are discovered; opens the Release Drawer on the **Workflow Dispatch** tab.
- **Snooze / Unsnooze** — Temporarily hides the repository from the Ready to Release queue.

### 4. Open Issues

Issues are grouped by repository inside collapsible disclosure rows using `hidden="until-found"` so browser in-page find (`Ctrl+F` / `Cmd+F`) automatically expands matching groups. Use **Expand all / Collapse all** in the section header to toggle all repository groups at once.

Actions per issue:
- **Preview / Hide** — Renders the issue body inline using `SafeMarkdown` (GitHub-Flavored Markdown with strict URL sanitization and no raw HTML).
- **Comment** — Opens the comment modal for the issue.
- **Labels** — Opens the label editor modal (`PUT /api/repos/:repo/issues/:number/labels`).
- **Close** — Closes the issue on GitHub.
- **Orbit dispatch** — Sends a `fix_issue` prompt when [Orbit](https://johnan.github.io/orbit/) is enabled.
- **Snooze / Unsnooze** — Hides the issue until a timestamp or next remote update.

### 5. Dependabot / Bot PRs & Bulk Merge

Bot pull requests are grouped by repository with green, failing, conflicting, pending, and unread summaries.

A Dependabot PR qualifies as **Green** (`isDependabotGreen`) only when **all** of the following hold:
- `isDependabot` is `true`
- `isDraft` is `false`
- `ciState === "SUCCESS"`
- `mergeable === "MERGEABLE"`
- `reviewDecision !== "CHANGES_REQUESTED"`

You can merge green PRs in two ways:
- **Per-repo merge**: Click the green merge action on a single repository group row to merge only that repo's green Dependabot PRs.
- **Global bulk merge**: Click **Merge All Green (N)** in the section header to batch-merge across all visible repositories (API accepts up to **100 items** per `POST /api/dependabot/bulk-merge` request), respecting each PR's selected merge method (`squash` by default where allowed).

After a bulk merge finishes, a **Bulk Merge Results** panel lists every attempted `repo#number` with either its merge method (`Merged (squash)`) or the exact upstream error message.

## Snooze Popover Behavior

Every PR, issue, and release card supports the **Snooze** popover with four options:
- **1 day** (`+24h`)
- **3 days** (`+72h`)
- **1 week** (`+7d`)
- **Until next remote update** — Sets `untilActivity: true` and records the item's current remote `updated_at` timestamp; the item automatically re-surfaces when GitHub reports newer activity.

When an item is already snoozed, the popover turns amber and adds an **Unsnooze** action.

## Releases (`/releases`) & Release Drawer

![ghOrbit release lifecycle states](/diagrams/release-lifecycle.svg)

The `/releases` view gives a sortable, filterable table (and mobile card list) across your entire portfolio, with status filter pills (`All`, `Released`, `Needs Release`, `No Releases`), sort modes (`Latest release date`, `Repository name`, `Release status`, `Unreleased commits`), a **Show muted repos** toggle, expandable **Notes** (`SafeMarkdown`), and expandable unreleased **commits**.

### Release Lifecycle States

| Status Value | Badge Label | Meaning |
| ------------ | ----------- | ------- |
| `draft_stable` | Draft Stable | Unpublished draft release targeting stable |
| `draft_prerelease` | Draft Pre-release | Unpublished draft release marked as pre-release |
| `prerelease_pending_stable` | Pre-release → Stable | Latest published release is a pre-release awaiting promotion to stable |
| `release_pr_open` | Release PR Open | Open `release-please` or `changesets` pull request detected (when `DETECT_RELEASE_PRS=true`) |
| `unreleased_commits` | Unreleased Commits (+N) | Commits pushed to the default branch after the latest release tag |
| `up_to_date` | Up to date | Default branch matches the latest published release |
| `no_releases` | No releases | No GitHub releases exist for the repository yet |

### Release Drawer: Release Editor Tab

The Release Drawer lets you switch between existing drafts, a pre-release awaiting promotion, or **+ Create New Release**:
- Edit **Tag Name**, **Target Branch / Commit**, **Release Title**, and **Release Notes (Markdown)** with a live **Write / Preview** toggle rendered safely via `SafeMarkdown`.
- Toggle **Mark as pre-release**.
- For new releases, toggle **Generate release notes automatically** (`generateReleaseNotes`).
- Save with **Save as Draft** or publish immediately with **Publish Release**.

### Release Drawer: Workflow Dispatch Tab

ghOrbit automatically inspects candidate release workflows under `.github/workflows/*.yml` / `*.yaml` during sync and builds a typed form for every `workflow_dispatch` input:

| Input Type | Control Rendered |
| ---------- | ---------------- |
| `string` | Text input |
| `boolean` | Checkbox toggle (`Enabled`) |
| `choice` | Dropdown populated from YAML `options` |
| `number` | Numeric input with client-side NaN validation |
| `environment` | Text input |

Select a **Workflow**, choose the **Git Ref (branch / tag)**, fill required inputs, click **Run Workflow**, and monitor execution under **Recent Runs** (with manual **Refresh** and direct links to each run and workflow YAML on GitHub).

## Repo Portfolio (`/portfolio`) & Groups (`/groups`)

The **Repo Portfolio** displays every synced repository (sorted pinned-first, muted-last, then alphabetically) with:
- **Pin / Unpin** toggle to keep priority repositories at the top of Portfolio and Releases.
- **Mute / Unmute** toggle to suppress noisy forks or archived experiments (`Show muted repos` toggle reveals them).
- **Visibility badges** (`Public` / `Private`) and default-branch CI dot.
- **PRs (H/B)** counter showing human vs. bot PR counts alongside open issue counts.
- **Inline Group Editor popover** to assign or unassign multiple groups directly from the table row.
- **Per-repo actions**: Sync single repo, open Release Drawer, or open [Orbit](https://johnan.github.io/orbit/) dispatch modal (`custom` prompt).

In **Groups (`/groups`)**, create, edit, reorder (`sortOrder`), pick hex colors, or delete custom groups. On first run, SQLite seeds five default groups: `home-assistant`, `mobile`, `web`, `infra-tools`, and `other`. Deleting or modifying groups persists immediately in SQLite without touching GitHub.
