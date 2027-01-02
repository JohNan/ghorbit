import {
  type CiState,
  type Issue,
  type OrbitDispatchAction,
  type OrbitSession,
  type PullRequest,
  type ReleaseRecord,
  type ReleaseStatusType,
  type RepoSummary,
  type ReviewDecision,
  type Visibility,
  buildRepoFullName,
} from "@ghorbit/shared";
import { sanitizeMarkdownUrl } from "./safeUrl";

export type VisibilityFilter = "all" | Visibility;

export interface DashboardFilters {
  owner?: string | null;
  groupId: string | null;
  visibility: VisibilityFilter;
  search: string;
  showSnoozed: boolean;
}

export type BadgeTone = "emerald" | "rose" | "amber" | "sky" | "indigo" | "slate" | "violet";

export interface StatusMeta {
  label: string;
  shortLabel: string;
  tone: BadgeTone;
}

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

export function normalizeHexColor(color: string | undefined | null, fallback = "#6366f1"): string {
  if (!color || !HEX_COLOR_REGEX.test(color)) {
    return fallback;
  }
  return color;
}

export function formatRelativeTime(iso: string | null | undefined, nowMs: number = Date.now()): string {
  if (!iso) {
    return "never";
  }
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) {
    return "unknown";
  }

  const diffSeconds = Math.round((timestamp - nowMs) / 1000);
  const absSeconds = Math.abs(diffSeconds);
  const isFuture = diffSeconds > 0;

  const format = (value: number, unit: string): string =>
    isFuture ? `in ${value}${unit}` : `${value}${unit} ago`;

  if (absSeconds < 45) {
    return isFuture ? "in <1m" : "just now";
  }
  const minutes = Math.round(absSeconds / 60);
  if (minutes < 60) {
    return format(minutes, "m");
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return format(hours, "h");
  }
  const days = Math.round(hours / 24);
  if (days < 30) {
    return format(days, "d");
  }
  const months = Math.round(days / 30);
  if (months < 12) {
    return format(months, "mo");
  }
  const years = Math.round(days / 365);
  return format(years, "y");
}

export function getCiStatusMeta(state: CiState): StatusMeta {
  switch (state) {
    case "SUCCESS":
      return { label: "CI Passing", shortLabel: "Pass", tone: "emerald" };
    case "FAILURE":
      return { label: "CI Failing", shortLabel: "Fail", tone: "rose" };
    case "ERROR":
      return { label: "CI Error", shortLabel: "Error", tone: "rose" };
    case "PENDING":
      return { label: "CI Pending", shortLabel: "Pending", tone: "amber" };
    case "EXPECTED":
      return { label: "CI Expected", shortLabel: "Queued", tone: "amber" };
    case "NONE":
    default:
      return { label: "No CI", shortLabel: "None", tone: "slate" };
  }
}

export function getReviewDecisionMeta(decision: ReviewDecision): StatusMeta {
  switch (decision) {
    case "APPROVED":
      return { label: "Approved", shortLabel: "Approved", tone: "emerald" };
    case "CHANGES_REQUESTED":
      return { label: "Changes Requested", shortLabel: "Changes", tone: "rose" };
    case "REVIEW_REQUIRED":
      return { label: "Review Required", shortLabel: "Review", tone: "amber" };
    case "NONE":
    default:
      return { label: "No Review", shortLabel: "No review", tone: "slate" };
  }
}

export function getReleaseStatusMeta(status: ReleaseStatusType, unreleasedCount = 0): StatusMeta {
  switch (status) {
    case "draft_stable":
      return { label: "Draft Stable", shortLabel: "Draft", tone: "indigo" };
    case "draft_prerelease":
      return { label: "Draft Pre-release", shortLabel: "Draft pre", tone: "violet" };
    case "release_pr_open":
      return { label: "Release PR Open", shortLabel: "Release PR", tone: "violet" };
    case "prerelease_pending_stable":
      return { label: "Pre-release → Stable", shortLabel: "Pre → Stable", tone: "amber" };
    case "unreleased_commits": {
      const suffix = unreleasedCount > 0 ? ` (+${unreleasedCount})` : "";
      return {
        label: `Unreleased Commits${suffix}`,
        shortLabel: unreleasedCount > 0 ? `+${unreleasedCount}` : "Unreleased",
        tone: "sky",
      };
    }
    case "up_to_date":
      return { label: "Up to date", shortLabel: "Current", tone: "emerald" };
    case "no_releases":
    default:
      return { label: "No releases", shortLabel: "None", tone: "slate" };
  }
}

export function isDependabotGreen(pr: PullRequest): boolean {
  return (
    pr.isDependabot &&
    !pr.isReleasePr &&
    !pr.isDraft &&
    pr.ciState === "SUCCESS" &&
    pr.mergeable === "MERGEABLE" &&
    pr.reviewDecision !== "CHANGES_REQUESTED"
  );
}

function matchesOwner(repoOwner: string, filterOwner?: string | null): boolean {
  if (!filterOwner) return true;
  return repoOwner.toLowerCase() === filterOwner.toLowerCase();
}

function matchesVisibility(isPrivate: boolean, visibility: VisibilityFilter): boolean {
  if (visibility === "all") return true;
  if (visibility === "private") return isPrivate;
  return !isPrivate;
}

function matchesGroup(groups: readonly string[], groupId: string | null): boolean {
  if (!groupId) return true;
  if (groupId === "__ungrouped__") return groups.length === 0;
  return groups.includes(groupId);
}

function normalizeQuery(search: string): string {
  return search.trim().toLowerCase();
}

export function filterPullRequests(
  items: readonly PullRequest[],
  filters: DashboardFilters,
): PullRequest[] {
  const query = normalizeQuery(filters.search);
  return items.filter((pr) => {
    if (!filters.showSnoozed && pr.isSnoozed) return false;
    if (!matchesOwner(pr.repoOwner, filters.owner)) return false;
    if (!matchesVisibility(pr.repoIsPrivate, filters.visibility)) return false;
    if (!matchesGroup(pr.repoGroups, filters.groupId)) return false;
    if (query.length === 0) return true;
    const haystack = [
      pr.repoOwner,
      `${pr.repoOwner}/${pr.repoName}`,
      pr.repoName,
      `#${pr.number}`,
      pr.title,
      pr.author,
      pr.headRefName,
      ...pr.labels.map((l) => l.name),
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(query);
  });
}

export function filterIssues(
  items: readonly Issue[],
  filters: DashboardFilters,
): Issue[] {
  const query = normalizeQuery(filters.search);
  return items.filter((issue) => {
    if (!filters.showSnoozed && issue.isSnoozed) return false;
    if (!matchesOwner(issue.repoOwner, filters.owner)) return false;
    if (!matchesVisibility(issue.repoIsPrivate, filters.visibility)) return false;
    if (!matchesGroup(issue.repoGroups, filters.groupId)) return false;
    if (query.length === 0) return true;
    const haystack = [
      issue.repoOwner,
      `${issue.repoOwner}/${issue.repoName}`,
      issue.repoName,
      `#${issue.number}`,
      issue.title,
      issue.author,
      ...issue.labels.map((l) => l.name),
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(query);
  });
}

export interface RepoFilterOptions extends DashboardFilters {
  showMuted?: boolean;
  requireReleaseAction?: boolean;
}

export function filterRepos(
  items: readonly RepoSummary[],
  filters: RepoFilterOptions,
): RepoSummary[] {
  const query = normalizeQuery(filters.search);
  return items.filter((repo) => {
    if (!filters.showMuted && repo.muted) return false;
    if (filters.requireReleaseAction && !filters.showSnoozed && repo.isSnoozed) return false;
    if (!matchesOwner(repo.owner, filters.owner)) return false;
    if (!matchesVisibility(repo.isPrivate, filters.visibility)) return false;
    if (!matchesGroup(repo.groups, filters.groupId)) return false;
    if (query.length === 0) return true;
    const haystack = [
      repo.name,
      repo.fullName,
      repo.description ?? "",
      repo.primaryLanguage ?? "",
      repo.latestRelease?.tagName ?? "",
      repo.latestRelease?.name ?? "",
      repo.latestPrerelease?.tagName ?? "",
      repo.latestPrerelease?.name ?? "",
      ...repo.draftReleases.map((r) => r.tagName),
      ...repo.releasePrs.flatMap((p) => [
        p.title,
        `#${p.number}`,
        p.releaseAutomationTool ?? "",
        p.headRefName,
      ]),
      ...repo.topics,
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(query);
  });
}

export function getSafeLinkUrl(url: string | null | undefined): string {
  if (!url) return "";
  return sanitizeMarkdownUrl(url);
}

// eslint-disable-next-line no-control-regex
const ORBIT_CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

export function sanitizeOrbitWorkspaceId(workspaceId: string | null | undefined): string | null {
  if (typeof workspaceId !== "string") {
    return null;
  }
  const trimmed = workspaceId.trim();
  if (
    !trimmed ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.length > 128 ||
    ORBIT_CONTROL_CHAR_REGEX.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

export function isAndroidUserAgent(userAgent?: string): boolean {
  const ua = userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  return /Android/i.test(ua);
}

export function isAndroidChromiumUserAgent(userAgent?: string): boolean {
  const ua = userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  return (
    /Android/i.test(ua) &&
    /(Chrome|CriOS|EdgA|SamsungBrowser|OPR|Brave)/i.test(ua) &&
    !/(Firefox|FxiOS)/i.test(ua)
  );
}

export function buildOrbitWorkspaceUrl(
  orbitPublicUrl: string | null | undefined,
  workspaceId?: string | null,
): string | null {
  const safeBase = getSafeLinkUrl(orbitPublicUrl);
  if (!safeBase) {
    return null;
  }
  const cleanId = sanitizeOrbitWorkspaceId(workspaceId);
  if (!cleanId) {
    return safeBase;
  }
  try {
    const url = new URL(safeBase);
    url.searchParams.set("workspace", cleanId);
    return url.toString();
  } catch {
    return safeBase;
  }
}

export function buildOrbitAndroidAppUrl(
  workspaceId?: string | null,
  fallbackWebUrl?: string | null,
  userAgent?: string,
): string {
  const cleanId = sanitizeOrbitWorkspaceId(workspaceId);
  const query = cleanId ? `?workspace=${encodeURIComponent(cleanId)}` : "";
  const safeFallback = getSafeLinkUrl(fallbackWebUrl);
  if (safeFallback && isAndroidChromiumUserAgent(userAgent)) {
    return `intent://open${query}#Intent;scheme=orbit;package=com.johnan.orbit;S.browser_fallback_url=${encodeURIComponent(safeFallback)};end`;
  }
  return `orbit://open${query}`;
}

export function extractOrbitWorkspaceFromUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    return sanitizeOrbitWorkspaceId(parsed.searchParams.get("workspace"));
  } catch {
    return null;
  }
}

export interface OrbitLaunchTarget {
  href: string | null;
  webHref: string | null;
  appHref: string;
  isAndroid: boolean;
}

export function getOrbitLaunchTarget(opts: {
  orbitPublicUrl?: string | null;
  workspaceId?: string | null;
  userAgent?: string;
}): OrbitLaunchTarget {
  const isAndroid = isAndroidUserAgent(opts.userAgent);
  const webHref = buildOrbitWorkspaceUrl(opts.orbitPublicUrl, opts.workspaceId);
  const appHref = buildOrbitAndroidAppUrl(opts.workspaceId, webHref, opts.userAgent);
  const href = isAndroid ? appHref : webHref;
  return { href, webHref, appHref, isAndroid };
}

export function parseLabelInput(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

export function buildDefaultOrbitPrompt(params: {
  action: OrbitDispatchAction;
  repoName: string;
  targetNumber?: number;
  targetTitle?: string;
  targetUrl?: string;
  headRefName?: string;
  baseRefName?: string;
}): string {
  const { action, repoName, targetNumber, targetTitle, targetUrl, headRefName, baseRefName } =
    params;
  const suffix = targetTitle ? ` ("${targetTitle}")` : "";
  switch (action) {
    case "review_pr":
      return targetNumber
        ? `/review PR #${targetNumber} in ${repoName}${suffix}`
        : `/review open pull requests in ${repoName}`;
    case "resolve_conflicts": {
      const branchPart =
        headRefName && baseRefName
          ? ` (\`${headRefName}\` -> \`${baseRefName}\`)`
          : headRefName
            ? ` (\`${headRefName}\`)`
            : "";
      const urlPart = targetUrl ? ` (${targetUrl})` : "";
      return targetNumber
        ? `Resolve merge conflicts on PR #${targetNumber} in ${repoName}${branchPart}${suffix}${urlPart}. Fetch the latest base and PR branches, resolve all merge conflicts cleanly while preserving both the PR's intent and upstream changes, run tests/checks to verify, and push the updated branch.`
        : `Check open pull requests in ${repoName} for merge conflicts, resolve them cleanly, verify with tests, and push the updated branches.`;
    }
    case "dependabot_pr":
      return targetNumber
        ? `/dependabot ${repoName}#${targetNumber}${suffix}`
        : `/dependabot review and merge safe updates in ${repoName}`;
    case "fix_issue":
      return targetNumber
        ? `Investigate and fix issue #${targetNumber} in ${repoName}${suffix}. Run tests and summarize the proposed fix.`
        : `Triage open issues in ${repoName} and propose fixes.`;
    case "custom":
    default:
      return targetNumber
        ? `Work on #${targetNumber} in ${repoName}${suffix}.`
        : `Inspect ${repoName} and report status.`;
  }
}

export function countGreenDependabot(prs: readonly PullRequest[]): number {
  let count = 0;
  for (const pr of prs) {
    if (isDependabotGreen(pr)) count += 1;
  }
  return count;
}

export interface DependabotRepoGroup {
  repoName: string;
  repoOwner: string;
  repoFullName: string;
  repoIsPrivate: boolean;
  repoGroups: string[];
  prs: PullRequest[];
  greenPrs: PullRequest[];
  failingCount: number;
  conflictingCount: number;
  pendingCount: number;
  unreadCount: number;
  latestUpdatedAt: string;
}

function parseTimestampOrZero(iso: string): number {
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function groupDependabotByRepo(prs: readonly PullRequest[]): DependabotRepoGroup[] {
  const byRepo = new Map<string, PullRequest[]>();
  for (const pr of prs) {
    const key = `${pr.repoOwner.toLowerCase()}/${pr.repoName.toLowerCase()}`;
    const bucket = byRepo.get(key);
    if (bucket) {
      bucket.push(pr);
    } else {
      byRepo.set(key, [pr]);
    }
  }

  const groups: DependabotRepoGroup[] = [];
  for (const repoPrs of byRepo.values()) {
    const sortedPrs = [...repoPrs].sort((a, b) => {
      const greenDiff = (isDependabotGreen(b) ? 1 : 0) - (isDependabotGreen(a) ? 1 : 0);
      if (greenDiff !== 0) return greenDiff;
      const timeDiff = parseTimestampOrZero(b.updatedAt) - parseTimestampOrZero(a.updatedAt);
      if (timeDiff !== 0) return timeDiff;
      return b.number - a.number;
    });

    const first = sortedPrs[0]!;
    const greenPrs = sortedPrs.filter(isDependabotGreen);
    let failingCount = 0;
    let conflictingCount = 0;
    let pendingCount = 0;
    let unreadCount = 0;
    let latestUpdatedAt = first.updatedAt;
    let latestTime = parseTimestampOrZero(first.updatedAt);

    for (const pr of sortedPrs) {
      if (pr.ciState === "FAILURE" || pr.ciState === "ERROR") failingCount += 1;
      if (pr.mergeable === "CONFLICTING") conflictingCount += 1;
      if (pr.ciState === "PENDING" || pr.ciState === "EXPECTED") pendingCount += 1;
      if (pr.isUnread) unreadCount += 1;
      const t = parseTimestampOrZero(pr.updatedAt);
      if (t > latestTime) {
        latestTime = t;
        latestUpdatedAt = pr.updatedAt;
      }
    }

    groups.push({
      repoName: first.repoName,
      repoOwner: first.repoOwner,
      repoFullName: buildRepoFullName(first.repoOwner, first.repoName),
      repoIsPrivate: first.repoIsPrivate,
      repoGroups: first.repoGroups,
      prs: sortedPrs,
      greenPrs,
      failingCount,
      conflictingCount,
      pendingCount,
      unreadCount,
      latestUpdatedAt,
    });
  }

  return groups.sort((a, b) => {
    const hasGreenDiff = (b.greenPrs.length > 0 ? 1 : 0) - (a.greenPrs.length > 0 ? 1 : 0);
    if (hasGreenDiff !== 0) return hasGreenDiff;
    const timeDiff =
      parseTimestampOrZero(b.latestUpdatedAt) - parseTimestampOrZero(a.latestUpdatedAt);
    if (timeDiff !== 0) return timeDiff;
    return a.repoFullName.localeCompare(b.repoFullName);
  });
}

export interface IssueRepoGroup {
  repoName: string;
  repoOwner: string;
  repoFullName: string;
  repoIsPrivate: boolean;
  repoGroups: string[];
  orbitSession: OrbitSession | null;
  localWorkspaceExists: boolean;
  issues: Issue[];
  unreadCount: number;
  latestUpdatedAt: string;
}

export function groupIssuesByRepo(issues: readonly Issue[]): IssueRepoGroup[] {
  const byRepo = new Map<string, Issue[]>();
  for (const issue of issues) {
    const key = `${issue.repoOwner.toLowerCase()}/${issue.repoName.toLowerCase()}`;
    const bucket = byRepo.get(key);
    if (bucket) {
      bucket.push(issue);
    } else {
      byRepo.set(key, [issue]);
    }
  }

  const groups: IssueRepoGroup[] = [];
  for (const repoIssues of byRepo.values()) {
    const sortedIssues = [...repoIssues].sort((a, b) => {
      const timeDiff = parseTimestampOrZero(b.updatedAt) - parseTimestampOrZero(a.updatedAt);
      if (timeDiff !== 0) return timeDiff;
      return b.number - a.number;
    });

    const first = sortedIssues[0]!;
    let unreadCount = 0;
    let latestUpdatedAt = first.updatedAt;
    let latestTime = parseTimestampOrZero(first.updatedAt);

    for (const issue of sortedIssues) {
      if (issue.isUnread) unreadCount += 1;
      const t = parseTimestampOrZero(issue.updatedAt);
      if (t > latestTime) {
        latestTime = t;
        latestUpdatedAt = issue.updatedAt;
      }
    }

    groups.push({
      repoName: first.repoName,
      repoOwner: first.repoOwner,
      repoFullName: buildRepoFullName(first.repoOwner, first.repoName),
      repoIsPrivate: first.repoIsPrivate,
      repoGroups: first.repoGroups,
      orbitSession: first.orbitSession,
      localWorkspaceExists: first.localWorkspaceExists,
      issues: sortedIssues,
      unreadCount,
      latestUpdatedAt,
    });
  }

  return groups.sort((a, b) => {
    const timeDiff =
      parseTimestampOrZero(b.latestUpdatedAt) - parseTimestampOrZero(a.latestUpdatedAt);
    if (timeDiff !== 0) return timeDiff;
    return a.repoFullName.localeCompare(b.repoFullName);
  });
}

export type ReleaseFilterMode = "all" | "released" | "actionable" | "no_releases";
export type ReleaseSortMode = "published" | "name" | "status" | "unreleased";

const RELEASE_STATUS_RANK: Record<ReleaseStatusType, number> = {
  draft_stable: 1,
  prerelease_pending_stable: 2,
  release_pr_open: 3,
  draft_prerelease: 4,
  unreleased_commits: 5,
  up_to_date: 6,
  no_releases: 7,
};

function getReleaseTimestamp(release: ReleaseRecord | null): number {
  if (!release) return Number.NEGATIVE_INFINITY;
  const parsed = Date.parse(release.publishedAt ?? release.createdAt);
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
}

export function getLatestPublishedRelease(repo: RepoSummary): ReleaseRecord | null {
  const { latestRelease, latestPrerelease } = repo;
  if (!latestRelease && !latestPrerelease) return null;
  if (!latestRelease) return latestPrerelease;
  if (!latestPrerelease) return latestRelease;
  return getReleaseTimestamp(latestPrerelease) > getReleaseTimestamp(latestRelease)
    ? latestPrerelease
    : latestRelease;
}

export function hasNewerPrerelease(repo: RepoSummary): boolean {
  if (!repo.latestRelease || !repo.latestPrerelease) return false;
  return getReleaseTimestamp(repo.latestPrerelease) > getReleaseTimestamp(repo.latestRelease);
}

export function formatIsoDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  return new Date(ts).toISOString().slice(0, 10);
}

export function filterAndSortRepoReleases(
  repos: readonly RepoSummary[],
  opts: { statusFilter: ReleaseFilterMode; sortBy: ReleaseSortMode },
): RepoSummary[] {
  const filtered = repos.filter((repo) => {
    switch (opts.statusFilter) {
      case "released":
        return repo.latestRelease !== null || repo.latestPrerelease !== null;
      case "actionable":
        return (
          repo.releaseStatus === "draft_stable" ||
          repo.releaseStatus === "draft_prerelease" ||
          repo.releaseStatus === "prerelease_pending_stable" ||
          repo.releaseStatus === "release_pr_open" ||
          repo.releaseStatus === "unreleased_commits"
        );
      case "no_releases":
        return repo.latestRelease === null && repo.latestPrerelease === null;
      case "all":
      default:
        return true;
    }
  });

  return [...filtered].sort((a, b) => {
    switch (opts.sortBy) {
      case "name":
        return a.name.localeCompare(b.name) || a.owner.localeCompare(b.owner);
      case "status": {
        const rankDiff =
          RELEASE_STATUS_RANK[a.releaseStatus] - RELEASE_STATUS_RANK[b.releaseStatus];
        if (rankDiff !== 0) return rankDiff;
        const aTs = getReleaseTimestamp(getLatestPublishedRelease(a));
        const bTs = getReleaseTimestamp(getLatestPublishedRelease(b));
        if (aTs !== bTs) return bTs - aTs;
        return a.name.localeCompare(b.name) || a.owner.localeCompare(b.owner);
      }
      case "unreleased": {
        const countDiff = b.unreleasedCommitCount - a.unreleasedCommitCount;
        if (countDiff !== 0) return countDiff;
        return a.name.localeCompare(b.name) || a.owner.localeCompare(b.owner);
      }
      case "published":
      default: {
        const aTs = getReleaseTimestamp(getLatestPublishedRelease(a));
        const bTs = getReleaseTimestamp(getLatestPublishedRelease(b));
        if (aTs !== bTs) return bTs - aTs;
        return a.name.localeCompare(b.name) || a.owner.localeCompare(b.owner);
      }
    }
  });
}

export function formatNumberCompact(value: number): string {
  if (value >= 1000) {
    return `${(value / 1000).toFixed(1)}k`;
  }
  return String(value);
}

export function hasActiveFilters(filters: DashboardFilters): boolean {
  return (
    Boolean(filters.owner) ||
    filters.groupId !== null ||
    filters.visibility !== "all" ||
    filters.search.trim().length > 0 ||
    filters.showSnoozed
  );
}
