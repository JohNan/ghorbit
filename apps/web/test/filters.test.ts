import { describe, expect, it } from "vitest";
import type { Issue, PullRequest, RepoSummary } from "@ghorbit/shared";
import {
  buildDefaultOrbitPrompt,
  countGreenDependabot,
  filterIssues,
  filterPullRequests,
  filterRepos,
  formatRelativeTime,
  getCiStatusMeta,
  getReleaseStatusMeta,
  hasActiveFilters,
  isDependabotGreen,
  normalizeHexColor,
  parseLabelInput,
} from "../src/utils/filters";

function makePr(overrides: Partial<PullRequest> = {}): PullRequest {
  return {
    repoOwner: "octocat",
    repoName: "sample-web-app",
    repoIsPrivate: false,
    repoGroups: ["web"],
    repoAllowedMergeMethods: ["squash", "merge"],
    repoDefaultMergeMethod: "squash",
    number: 42,
    title: "Add health check endpoint",
    body: "Implements /health",
    url: "https://github.com/octocat/sample-web-app/pull/42",
    author: "octocat",
    isBot: false,
    isDependabot: false,
    isDraft: false,
    headRefName: "feat/health",
    headSha: "abc1234",
    baseRefName: "main",
    mergeable: "MERGEABLE",
    reviewDecision: "APPROVED",
    ciState: "SUCCESS",
    ciChecks: [],
    labels: [{ name: "enhancement", color: "a2eeef" }],
    commentsCount: 1,
    additions: 20,
    deletions: 4,
    changedFiles: 2,
    createdAt: "2026-01-01T10:00:00.000Z",
    updatedAt: "2026-01-01T11:00:00.000Z",
    snoozedUntil: null,
    snoozeUntilActivity: false,
    isSnoozed: false,
    isUnread: false,
    orbitSession: null,
    localWorkspaceExists: true,
    ...overrides,
  };
}

function makeIssue(overrides: Partial<Issue> = {}): Issue {
  return {
    repoOwner: "octocat",
    repoName: "sample-android-app",
    repoIsPrivate: true,
    repoGroups: ["mobile"],
    number: 7,
    title: "Crash on cold start",
    body: "Steps to reproduce",
    url: "https://github.com/octocat/sample-android-app/issues/7",
    author: "octocat",
    labels: [{ name: "bug", color: "d73a4a" }],
    commentsCount: 2,
    createdAt: "2026-01-01T08:00:00.000Z",
    updatedAt: "2026-01-01T09:00:00.000Z",
    snoozedUntil: null,
    snoozeUntilActivity: false,
    isSnoozed: false,
    isUnread: true,
    orbitSession: null,
    localWorkspaceExists: false,
    ...overrides,
  };
}

function makeRepo(overrides: Partial<RepoSummary> = {}): RepoSummary {
  return {
    owner: "octocat",
    name: "sample-ha-integration",
    fullName: "octocat/sample-ha-integration",
    description: "Sample smart home integration",
    url: "https://github.com/octocat/sample-ha-integration",
    isPrivate: false,
    primaryLanguage: "Python",
    topics: ["automation", "python"],
    defaultBranch: "main",
    defaultBranchSha: "deadbeef",
    defaultBranchCi: "SUCCESS",
    allowedMergeMethods: ["squash"],
    defaultMergeMethod: "squash",
    pushedAt: "2026-01-01T12:00:00.000Z",
    updatedAt: "2026-01-01T12:00:00.000Z",
    groups: ["iot"],
    manualGroups: false,
    muted: false,
    pinned: false,
    humanPrCount: 1,
    botPrCount: 2,
    openIssueCount: 3,
    releaseStatus: "unreleased_commits",
    unreleasedCommitCount: 4,
    unreleasedCommits: [],
    latestRelease: null,
    latestPrerelease: null,
    draftReleases: [],
    releaseWorkflows: [],
    orbitSession: null,
    localWorkspaceExists: true,
    snoozedUntil: null,
    snoozeUntilActivity: false,
    isSnoozed: false,
    isUnread: false,
    ...overrides,
  };
}

describe("filters & formatting utilities", () => {
  it("formats relative timestamps in past and future", () => {
    const base = Date.parse("2026-01-10T12:00:00.000Z");
    expect(formatRelativeTime(null, base)).toBe("never");
    expect(formatRelativeTime("invalid", base)).toBe("unknown");
    expect(formatRelativeTime("2026-01-10T11:59:40.000Z", base)).toBe("just now");
    expect(formatRelativeTime("2026-01-10T11:50:00.000Z", base)).toBe("10m ago");
    expect(formatRelativeTime("2026-01-10T09:00:00.000Z", base)).toBe("3h ago");
    expect(formatRelativeTime("2026-01-08T12:00:00.000Z", base)).toBe("2d ago");
    expect(formatRelativeTime("2026-01-10T12:30:00.000Z", base)).toBe("in 30m");
  });

  it("identifies green dependabot PRs accurately", () => {
    const green = makePr({ isBot: true, isDependabot: true });
    const failing = makePr({ isBot: true, isDependabot: true, ciState: "FAILURE" });
    const conflicting = makePr({ isBot: true, isDependabot: true, mergeable: "CONFLICTING" });
    const draft = makePr({ isBot: true, isDependabot: true, isDraft: true });
    const changes = makePr({
      isBot: true,
      isDependabot: true,
      reviewDecision: "CHANGES_REQUESTED",
    });
    const human = makePr({ isBot: false, isDependabot: false });

    expect(isDependabotGreen(green)).toBe(true);
    expect(isDependabotGreen(failing)).toBe(false);
    expect(isDependabotGreen(conflicting)).toBe(false);
    expect(isDependabotGreen(draft)).toBe(false);
    expect(isDependabotGreen(changes)).toBe(false);
    expect(isDependabotGreen(human)).toBe(false);
    expect(countGreenDependabot([green, failing, conflicting, draft, changes, human])).toBe(1);
  });

  it("filters PRs by group, visibility, search, and snooze state", () => {
    const prs = [
      makePr({ number: 1, repoName: "sample-web-app", repoGroups: ["web"], repoIsPrivate: false }),
      makePr({
        number: 2,
        repoName: "sample-android-app",
        repoGroups: ["mobile"],
        repoIsPrivate: true,
        isSnoozed: true,
      }),
      makePr({
        number: 3,
        repoName: "sample-ha-integration",
        repoGroups: [],
        repoIsPrivate: false,
        title: "Bump httpx",
      }),
    ];

    expect(
      filterPullRequests(prs, {
        groupId: null,
        visibility: "all",
        search: "",
        showSnoozed: false,
      }).map((p) => p.number),
    ).toEqual([1, 3]);

    expect(
      filterPullRequests(prs, {
        groupId: "mobile",
        visibility: "private",
        search: "",
        showSnoozed: true,
      }).map((p) => p.number),
    ).toEqual([2]);

    expect(
      filterPullRequests(prs, {
        groupId: "__ungrouped__",
        visibility: "public",
        search: "httpx",
        showSnoozed: false,
      }).map((p) => p.number),
    ).toEqual([3]);
  });

  it("filters issues and repos cleanly", () => {
    const issues = [
      makeIssue({ number: 7, repoName: "sample-android-app", isSnoozed: false }),
      makeIssue({ number: 8, repoName: "sample-web-app", repoIsPrivate: false, repoGroups: ["web"], isSnoozed: true }),
    ];
    expect(
      filterIssues(issues, {
        groupId: null,
        visibility: "all",
        search: "cold",
        showSnoozed: false,
      }).map((i) => i.number),
    ).toEqual([7]);

    const repos = [
      makeRepo({ name: "sample-ha-integration", muted: false, isSnoozed: false }),
      makeRepo({ name: "sample-web-app", muted: true, isSnoozed: false }),
      makeRepo({ name: "sample-android-app", muted: false, isSnoozed: true }),
    ];
    expect(
      filterRepos(repos, {
        groupId: null,
        visibility: "all",
        search: "",
        showSnoozed: false,
        showMuted: false,
        requireReleaseAction: true,
      }).map((r) => r.name),
    ).toEqual(["sample-ha-integration"]);

    expect(
      filterRepos(repos, {
        groupId: null,
        visibility: "all",
        search: "",
        showSnoozed: true,
        showMuted: true,
      }).length,
    ).toBe(3);
  });

  it("returns crisp status metadata and prompts", () => {
    expect(getCiStatusMeta("SUCCESS").tone).toBe("emerald");
    expect(getCiStatusMeta("FAILURE").shortLabel).toBe("Fail");
    expect(getReleaseStatusMeta("draft_stable").label).toBe("Draft Stable");
    expect(getReleaseStatusMeta("prerelease_pending_stable").label).toBe("Pre-release → Stable");
    expect(getReleaseStatusMeta("unreleased_commits", 5).label).toBe("Unreleased Commits (+5)");

    expect(
      buildDefaultOrbitPrompt({
        action: "review_pr",
        repoName: "sample-web-app",
        targetNumber: 12,
        targetTitle: "Fix layout",
      }),
    ).toContain("/review PR #12 in sample-web-app");

    expect(
      buildDefaultOrbitPrompt({
        action: "dependabot_pr",
        repoName: "sample-web-app",
        targetNumber: 99,
      }),
    ).toContain("/dependabot sample-web-app#99");
  });

  it("parses labels, validates hex colors, and detects active filters", () => {
    expect(parseLabelInput("bug, Enhancement, bug,  help wanted ,")).toEqual([
      "bug",
      "Enhancement",
      "help wanted",
    ]);
    expect(normalizeHexColor("#10b981")).toBe("#10b981");
    expect(normalizeHexColor("not-a-hex")).toBe("#6366f1");
    expect(
      hasActiveFilters({ groupId: null, visibility: "all", search: "", showSnoozed: false }),
    ).toBe(false);
    expect(
      hasActiveFilters({ groupId: "web", visibility: "all", search: "", showSnoozed: false }),
    ).toBe(true);
  });
});
