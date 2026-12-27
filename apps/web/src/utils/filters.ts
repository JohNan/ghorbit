import type {
  CiState,
  Issue,
  OrbitDispatchAction,
  PullRequest,
  ReleaseStatusType,
  RepoSummary,
  ReviewDecision,
  Visibility,
} from "@ghorbit/shared";
import { sanitizeMarkdownUrl } from "./safeUrl";

export type VisibilityFilter = "all" | Visibility;

export interface DashboardFilters {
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
    !pr.isDraft &&
    pr.ciState === "SUCCESS" &&
    pr.mergeable === "MERGEABLE" &&
    pr.reviewDecision !== "CHANGES_REQUESTED"
  );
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
    if (!matchesVisibility(pr.repoIsPrivate, filters.visibility)) return false;
    if (!matchesGroup(pr.repoGroups, filters.groupId)) return false;
    if (query.length === 0) return true;
    const haystack = [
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
    if (!matchesVisibility(issue.repoIsPrivate, filters.visibility)) return false;
    if (!matchesGroup(issue.repoGroups, filters.groupId)) return false;
    if (query.length === 0) return true;
    const haystack = [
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
    if (!matchesVisibility(repo.isPrivate, filters.visibility)) return false;
    if (!matchesGroup(repo.groups, filters.groupId)) return false;
    if (query.length === 0) return true;
    const haystack = [
      repo.name,
      repo.fullName,
      repo.description ?? "",
      repo.primaryLanguage ?? "",
      repo.latestRelease?.tagName ?? "",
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
}): string {
  const { action, repoName, targetNumber, targetTitle } = params;
  const suffix = targetTitle ? ` ("${targetTitle}")` : "";
  switch (action) {
    case "review_pr":
      return targetNumber
        ? `/review PR #${targetNumber} in ${repoName}${suffix}`
        : `/review open pull requests in ${repoName}`;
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

export function formatNumberCompact(value: number): string {
  if (value >= 1000) {
    return `${(value / 1000).toFixed(1)}k`;
  }
  return String(value);
}

export function hasActiveFilters(filters: DashboardFilters): boolean {
  return (
    filters.groupId !== null ||
    filters.visibility !== "all" ||
    filters.search.trim().length > 0 ||
    filters.showSnoozed
  );
}
