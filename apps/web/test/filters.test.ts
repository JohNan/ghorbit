import { describe, expect, it } from "vitest";
import { type Issue, type PullRequest, type ReleaseRecord, type RepoSummary } from "@ghorbit/shared";
import {
  buildDefaultOrbitPrompt,
  buildOrbitAndroidAppUrl,
  buildOrbitWorkspaceUrl,
  countGreenDependabot,
  extractOrbitWorkspaceFromUrl,
  filterAndSortRepoReleases,
  filterIssues,
  filterPullRequests,
  filterRepos,
  formatIsoDate,
  formatRelativeTime,
  getCiStatusMeta,
  getLatestPublishedRelease,
  getOrbitLaunchTarget,
  getReleaseStatusMeta,
  groupDependabotByRepo,
  groupIssuesByRepo,
  hasActiveFilters,
  hasNewerPrerelease,
  isDependabotGreen,
  normalizeHexColor,
  parseLabelInput,
  sanitizeOrbitWorkspaceId,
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
    isReleasePr: false,
    releaseAutomationTool: null,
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

function makeRelease(overrides: Partial<ReleaseRecord> = {}): ReleaseRecord {
  return {
    id: 1,
    nodeId: null,
    repoName: "sample-ha-integration",
    tagName: "v1.0.0",
    targetCommitish: "main",
    name: "Release 1.0.0",
    body: "## Changes\n- Initial release",
    isDraft: false,
    isPrerelease: false,
    url: "https://github.com/octocat/sample-ha-integration/releases/tag/v1.0.0",
    createdAt: "2026-01-01T10:00:00.000Z",
    publishedAt: "2026-01-01T12:00:00.000Z",
    updatedAt: "2026-01-01T12:00:00.000Z",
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
    releasePrs: [],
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
    const releasePr = makePr({ isBot: true, isDependabot: true, isReleasePr: true });

    expect(isDependabotGreen(green)).toBe(true);
    expect(isDependabotGreen(failing)).toBe(false);
    expect(isDependabotGreen(conflicting)).toBe(false);
    expect(isDependabotGreen(draft)).toBe(false);
    expect(isDependabotGreen(changes)).toBe(false);
    expect(isDependabotGreen(human)).toBe(false);
    expect(isDependabotGreen(releasePr)).toBe(false);
    expect(
      countGreenDependabot([green, failing, conflicting, draft, changes, human, releasePr]),
    ).toBe(1);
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
    expect(getReleaseStatusMeta("release_pr_open")).toEqual({
      label: "Release PR Open",
      shortLabel: "Release PR",
      tone: "violet",
    });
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

    const conflictWithAll = buildDefaultOrbitPrompt({
      action: "resolve_conflicts",
      repoName: "sample-web-app",
      targetNumber: 55,
      targetTitle: "Upgrade router",
      targetUrl: "https://github.com/octocat/sample-web-app/pull/55",
      headRefName: "feat/router-v2",
      baseRefName: "main",
    });
    expect(conflictWithAll).toBe(
      `Resolve merge conflicts on PR #55 in sample-web-app (\`feat/router-v2\` -> \`main\`) ("Upgrade router") (https://github.com/octocat/sample-web-app/pull/55). Fetch the latest base and PR branches, resolve all merge conflicts cleanly while preserving both the PR's intent and upstream changes, run tests/checks to verify, and push the updated branch.`,
    );
    expect(conflictWithAll).not.toContain("\n");

    const conflictNumberOnly = buildDefaultOrbitPrompt({
      action: "resolve_conflicts",
      repoName: "sample-web-app",
      targetNumber: 55,
    });
    expect(conflictNumberOnly).toBe(
      `Resolve merge conflicts on PR #55 in sample-web-app. Fetch the latest base and PR branches, resolve all merge conflicts cleanly while preserving both the PR's intent and upstream changes, run tests/checks to verify, and push the updated branch.`,
    );
    expect(conflictNumberOnly).not.toContain("\n");

    const conflictRepoFallback = buildDefaultOrbitPrompt({
      action: "resolve_conflicts",
      repoName: "sample-web-app",
    });
    expect(conflictRepoFallback).toBe(
      "Check open pull requests in sample-web-app for merge conflicts, resolve them cleanly, verify with tests, and push the updated branches.",
    );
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

  it("groups and sorts dependabot PRs by repository", () => {
    expect(groupDependabotByRepo([])).toEqual([]);

    const groups = groupDependabotByRepo([
      makePr({
        repoName: "beta-repo",
        number: 10,
        isBot: true,
        isDependabot: true,
        ciState: "FAILURE",
        mergeable: "MERGEABLE",
        updatedAt: "2026-01-03T12:00:00.000Z",
        isUnread: true,
      }),
      makePr({
        repoName: "zeta-repo",
        number: 2,
        isBot: true,
        isDependabot: true,
        ciState: "PENDING",
        mergeable: "UNKNOWN",
        updatedAt: "2026-01-02T12:00:00.000Z",
      }),
      makePr({
        repoName: "zeta-repo",
        number: 3,
        isBot: true,
        isDependabot: true,
        ciState: "SUCCESS",
        mergeable: "MERGEABLE",
        updatedAt: "2026-01-01T08:00:00.000Z",
        isUnread: true,
      }),
      makePr({
        repoName: "zeta-repo",
        number: 4,
        isBot: true,
        isDependabot: true,
        ciState: "SUCCESS",
        mergeable: "MERGEABLE",
        updatedAt: "2026-01-01T12:00:00.000Z",
      }),
      makePr({
        repoName: "alpha-repo",
        number: 5,
        isBot: true,
        isDependabot: true,
        ciState: "SUCCESS",
        mergeable: "MERGEABLE",
        updatedAt: "2026-01-02T12:00:00.000Z",
      }),
      makePr({
        repoName: "alpha-repo",
        number: 6,
        isBot: true,
        isDependabot: true,
        ciState: "ERROR",
        mergeable: "CONFLICTING",
        updatedAt: "2026-01-01T10:00:00.000Z",
      }),
      makePr({
        repoName: "gamma-repo",
        number: 7,
        isBot: true,
        isDependabot: true,
        ciState: "EXPECTED",
        mergeable: "UNKNOWN",
        updatedAt: "2026-01-03T12:00:00.000Z",
      }),
    ]);

    expect(groups.map((g) => g.repoName)).toEqual([
      "alpha-repo",
      "zeta-repo",
      "beta-repo",
      "gamma-repo",
    ]);

    const zeta = groups[1]!;
    expect(zeta.prs.map((p) => p.number)).toEqual([4, 3, 2]);
    expect(zeta.greenPrs.map((p) => p.number)).toEqual([4, 3]);
    expect(zeta.failingCount).toBe(0);
    expect(zeta.conflictingCount).toBe(0);
    expect(zeta.pendingCount).toBe(1);
    expect(zeta.unreadCount).toBe(1);
    expect(zeta.latestUpdatedAt).toBe("2026-01-02T12:00:00.000Z");

    const alpha = groups[0]!;
    expect(alpha.greenPrs.map((p) => p.number)).toEqual([5]);
    expect(alpha.failingCount).toBe(1);
    expect(alpha.conflictingCount).toBe(1);
    expect(alpha.pendingCount).toBe(0);
    expect(alpha.unreadCount).toBe(0);
    expect(alpha.latestUpdatedAt).toBe("2026-01-02T12:00:00.000Z");

    const beta = groups[2]!;
    expect(beta.greenPrs).toEqual([]);
    expect(beta.failingCount).toBe(1);
    expect(beta.unreadCount).toBe(1);

    const gamma = groups[3]!;
    expect(gamma.pendingCount).toBe(1);
  });

  it("groups and sorts open issues by repository", () => {
    expect(groupIssuesByRepo([])).toEqual([]);

    const sampleSession = {
      id: "sess-1",
      running: true,
      cols: 80,
      rows: 24,
      attachedClients: 1,
      waitingConfirmation: false,
      unreadAttention: false,
      lastActivityEpochMs: 1000,
    };

    const groups = groupIssuesByRepo([
      makeIssue({
        repoName: "zeta-repo",
        repoOwner: "acme",
        repoIsPrivate: true,
        repoGroups: ["backend"],
        number: 2,
        updatedAt: "2026-01-02T12:00:00.000Z",
        isUnread: false,
        orbitSession: sampleSession,
        localWorkspaceExists: true,
      }),
      makeIssue({
        repoName: "zeta-repo",
        repoOwner: "acme",
        repoIsPrivate: true,
        repoGroups: ["backend"],
        number: 5,
        updatedAt: "2026-01-02T12:00:00.000Z",
        isUnread: true,
        orbitSession: sampleSession,
        localWorkspaceExists: true,
      }),
      makeIssue({
        repoName: "zeta-repo",
        repoOwner: "acme",
        repoIsPrivate: true,
        repoGroups: ["backend"],
        number: 1,
        updatedAt: "2026-01-01T08:00:00.000Z",
        isUnread: true,
        orbitSession: sampleSession,
        localWorkspaceExists: true,
      }),
      makeIssue({
        repoName: "alpha-repo",
        repoOwner: "octocat",
        repoIsPrivate: false,
        repoGroups: ["web"],
        number: 9,
        updatedAt: "2026-01-02T12:00:00.000Z",
        isUnread: false,
        orbitSession: null,
        localWorkspaceExists: false,
      }),
      makeIssue({
        repoName: "beta-repo",
        repoOwner: "octocat",
        repoIsPrivate: false,
        repoGroups: [],
        number: 3,
        updatedAt: "2026-01-05T12:00:00.000Z",
        isUnread: true,
      }),
      makeIssue({
        repoName: "invalid-date-z",
        number: 1,
        updatedAt: "not-a-date",
        isUnread: false,
      }),
      makeIssue({
        repoName: "invalid-date-a",
        number: 4,
        updatedAt: "still-invalid",
        isUnread: false,
      }),
    ]);

    expect(groups.map((g) => g.repoName)).toEqual([
      "beta-repo",
      "zeta-repo",
      "alpha-repo",
      "invalid-date-a",
      "invalid-date-z",
    ]);

    const zeta = groups[1]!;
    expect(zeta.repoOwner).toBe("acme");
    expect(zeta.repoFullName).toBe("acme/zeta-repo");
    expect(zeta.repoIsPrivate).toBe(true);
    expect(zeta.repoGroups).toEqual(["backend"]);
    expect(zeta.orbitSession).toEqual(sampleSession);
    expect(zeta.localWorkspaceExists).toBe(true);
    expect(zeta.issues.map((i) => i.number)).toEqual([5, 2, 1]);
    expect(zeta.unreadCount).toBe(2);
    expect(zeta.latestUpdatedAt).toBe("2026-01-02T12:00:00.000Z");

    const alpha = groups[2]!;
    expect(alpha.repoFullName).toBe("octocat/alpha-repo");
    expect(alpha.unreadCount).toBe(0);
    expect(alpha.orbitSession).toBeNull();
    expect(alpha.localWorkspaceExists).toBe(false);
    expect(alpha.latestUpdatedAt).toBe("2026-01-02T12:00:00.000Z");

    const beta = groups[0]!;
    expect(beta.unreadCount).toBe(1);
    expect(beta.latestUpdatedAt).toBe("2026-01-05T12:00:00.000Z");
  });

  it("resolves latest published releases, newer prereleases, and ISO dates", () => {
    const stableOlder = makeRelease({
      id: 1,
      tagName: "v1.0.0",
      publishedAt: "2026-01-01T12:00:00.000Z",
    });
    const stableNewer = makeRelease({
      id: 2,
      tagName: "v2.0.0",
      publishedAt: "2026-01-10T12:00:00.000Z",
    });
    const preOlder = makeRelease({
      id: 3,
      tagName: "v2.0.0-beta.1",
      isPrerelease: true,
      publishedAt: "2026-01-05T12:00:00.000Z",
    });
    const preNewer = makeRelease({
      id: 4,
      tagName: "v2.1.0-rc.1",
      isPrerelease: true,
      publishedAt: "2026-01-15T12:00:00.000Z",
    });

    const noneRepo = makeRepo({ latestRelease: null, latestPrerelease: null });
    expect(getLatestPublishedRelease(noneRepo)).toBeNull();
    expect(hasNewerPrerelease(noneRepo)).toBe(false);

    const stableOnly = makeRepo({ latestRelease: stableOlder, latestPrerelease: null });
    expect(getLatestPublishedRelease(stableOnly)?.tagName).toBe("v1.0.0");
    expect(hasNewerPrerelease(stableOnly)).toBe(false);

    const preOnly = makeRepo({ latestRelease: null, latestPrerelease: preOlder });
    expect(getLatestPublishedRelease(preOnly)?.tagName).toBe("v2.0.0-beta.1");
    expect(hasNewerPrerelease(preOnly)).toBe(false);

    const stableBeatsPre = makeRepo({
      latestRelease: stableNewer,
      latestPrerelease: preOlder,
    });
    expect(getLatestPublishedRelease(stableBeatsPre)?.tagName).toBe("v2.0.0");
    expect(hasNewerPrerelease(stableBeatsPre)).toBe(false);

    const preBeatsStable = makeRepo({
      latestRelease: stableNewer,
      latestPrerelease: preNewer,
    });
    expect(getLatestPublishedRelease(preBeatsStable)?.tagName).toBe("v2.1.0-rc.1");
    expect(hasNewerPrerelease(preBeatsStable)).toBe(true);

    expect(formatIsoDate("2026-01-15T12:34:56.000Z")).toBe("2026-01-15");
    expect(formatIsoDate(null)).toBe("");
    expect(formatIsoDate(undefined)).toBe("");
    expect(formatIsoDate("not-a-date")).toBe("");
  });

  it("filters and sorts repository releases across all modes", () => {
    const repos = [
      makeRepo({
        name: "repo-draft",
        releaseStatus: "draft_stable",
        unreleasedCommitCount: 2,
        latestRelease: makeRelease({ tagName: "v1.0.0", publishedAt: "2026-01-05T00:00:00.000Z" }),
      }),
      makeRepo({
        name: "repo-pre-pending",
        releaseStatus: "prerelease_pending_stable",
        unreleasedCommitCount: 0,
        latestPrerelease: makeRelease({
          tagName: "v2.0.0-rc.1",
          isPrerelease: true,
          publishedAt: "2026-01-20T00:00:00.000Z",
        }),
      }),
      makeRepo({
        name: "repo-release-pr",
        releaseStatus: "release_pr_open",
        unreleasedCommitCount: 1,
        releasePrs: [
          makePr({
            number: 88,
            title: "chore(main): release 1.5.0",
            isReleasePr: true,
            releaseAutomationTool: "release-please",
          }),
        ],
        latestRelease: makeRelease({ tagName: "v1.4.0", publishedAt: "2026-01-12T00:00:00.000Z" }),
      }),
      makeRepo({
        name: "repo-unreleased",
        releaseStatus: "unreleased_commits",
        unreleasedCommitCount: 9,
        latestRelease: makeRelease({ tagName: "v0.9.0", publishedAt: "2026-01-10T00:00:00.000Z" }),
      }),
      makeRepo({
        name: "repo-current",
        releaseStatus: "up_to_date",
        unreleasedCommitCount: 0,
        latestRelease: makeRelease({ tagName: "v3.0.0", publishedAt: "2026-01-15T00:00:00.000Z" }),
      }),
      makeRepo({
        name: "repo-empty",
        releaseStatus: "no_releases",
        unreleasedCommitCount: 5,
        latestRelease: null,
        latestPrerelease: null,
      }),
    ];

    expect(
      filterAndSortRepoReleases(repos, { statusFilter: "all", sortBy: "published" }).map(
        (r) => r.name,
      ),
    ).toEqual([
      "repo-pre-pending",
      "repo-current",
      "repo-release-pr",
      "repo-unreleased",
      "repo-draft",
      "repo-empty",
    ]);

    expect(
      filterAndSortRepoReleases(repos, { statusFilter: "released", sortBy: "name" }).map(
        (r) => r.name,
      ),
    ).toEqual([
      "repo-current",
      "repo-draft",
      "repo-pre-pending",
      "repo-release-pr",
      "repo-unreleased",
    ]);

    expect(
      filterAndSortRepoReleases(repos, { statusFilter: "actionable", sortBy: "status" }).map(
        (r) => r.name,
      ),
    ).toEqual(["repo-draft", "repo-pre-pending", "repo-release-pr", "repo-unreleased"]);

    expect(
      filterAndSortRepoReleases(repos, { statusFilter: "no_releases", sortBy: "name" }).map(
        (r) => r.name,
      ),
    ).toEqual(["repo-empty"]);

    expect(
      filterAndSortRepoReleases(repos, { statusFilter: "all", sortBy: "unreleased" }).map(
        (r) => r.name,
      ),
    ).toEqual([
      "repo-unreleased",
      "repo-empty",
      "repo-draft",
      "repo-release-pr",
      "repo-current",
      "repo-pre-pending",
    ]);

    // Tie-break multiple no_releases repos alphabetically without NaN comparator
    const tiedEmpty = [
      makeRepo({
        name: "repo-z-empty",
        releaseStatus: "no_releases",
        latestRelease: null,
        latestPrerelease: null,
      }),
      makeRepo({
        name: "repo-a-empty",
        releaseStatus: "no_releases",
        latestRelease: null,
        latestPrerelease: null,
      }),
    ];
    expect(
      filterAndSortRepoReleases(tiedEmpty, { statusFilter: "all", sortBy: "status" }).map(
        (r) => r.name,
      ),
    ).toEqual(["repo-a-empty", "repo-z-empty"]);
  });

  it("matches release names, prerelease tags, and draft tags in filterRepos search", () => {
    const repos = [
      makeRepo({
        name: "alpha-release",
        latestRelease: makeRelease({ tagName: "v1.2.3", name: "Winter Refresh" }),
      }),
      makeRepo({
        name: "beta-prerelease",
        latestPrerelease: makeRelease({
          tagName: "v4.0.0-alpha.7",
          isPrerelease: true,
          name: "Preview Build",
        }),
      }),
      makeRepo({
        name: "gamma-draft",
        draftReleases: [makeRelease({ tagName: "v2.5.0-draft", isDraft: true })],
      }),
      makeRepo({
        name: "delta-release-pr",
        releaseStatus: "release_pr_open",
        releasePrs: [
          makePr({
            number: 91,
            title: "Version Packages",
            isReleasePr: true,
            releaseAutomationTool: "changesets",
            headRefName: "changeset-release/main",
          }),
        ],
      }),
    ];

    const baseOpts = {
      groupId: null,
      visibility: "all" as const,
      showSnoozed: true,
      showMuted: true,
    };

    expect(filterRepos(repos, { ...baseOpts, search: "winter refresh" }).map((r) => r.name)).toEqual(
      ["alpha-release"],
    );
    expect(filterRepos(repos, { ...baseOpts, search: "v4.0.0-alpha.7" }).map((r) => r.name)).toEqual(
      ["beta-prerelease"],
    );
    expect(filterRepos(repos, { ...baseOpts, search: "v2.5.0-draft" }).map((r) => r.name)).toEqual([
      "gamma-draft",
    ]);
    expect(
      filterRepos(repos, { ...baseOpts, search: "version packages" }).map((r) => r.name),
    ).toEqual(["delta-release-pr"]);
    expect(filterRepos(repos, { ...baseOpts, search: "changesets" }).map((r) => r.name)).toEqual([
      "delta-release-pr",
    ]);
  });

  it("sanitizes Orbit workspace IDs strictly", () => {
    expect(sanitizeOrbitWorkspaceId("ha")).toBe("ha");
    expect(sanitizeOrbitWorkspaceId("  sample-web-app  ")).toBe("sample-web-app");
    expect(sanitizeOrbitWorkspaceId(null)).toBeNull();
    expect(sanitizeOrbitWorkspaceId(undefined)).toBeNull();
    expect(sanitizeOrbitWorkspaceId("")).toBeNull();
    expect(sanitizeOrbitWorkspaceId("   ")).toBeNull();
    expect(sanitizeOrbitWorkspaceId(".")).toBeNull();
    expect(sanitizeOrbitWorkspaceId("..")).toBeNull();
    expect(sanitizeOrbitWorkspaceId("a/b")).toBeNull();
    expect(sanitizeOrbitWorkspaceId("a\\b")).toBeNull();
    expect(sanitizeOrbitWorkspaceId("bad\u0000id")).toBeNull();
    expect(sanitizeOrbitWorkspaceId("bad\nid")).toBeNull();
    expect(sanitizeOrbitWorkspaceId("bad\u007fid")).toBeNull();
    expect(sanitizeOrbitWorkspaceId("a".repeat(129))).toBeNull();
    expect(sanitizeOrbitWorkspaceId("a".repeat(128))).toBe("a".repeat(128));
  });

  it("builds safe Orbit web URLs with optional workspace query parameter", () => {
    expect(buildOrbitWorkspaceUrl(null, "ha")).toBeNull();
    expect(buildOrbitWorkspaceUrl("javascript:alert(1)", "ha")).toBeNull();
    expect(buildOrbitWorkspaceUrl("https://orbit.example.com", null)).toBe(
      "https://orbit.example.com",
    );
    expect(buildOrbitWorkspaceUrl("https://orbit.example.com", "../escape")).toBe(
      "https://orbit.example.com",
    );
    expect(buildOrbitWorkspaceUrl("https://orbit.example.com", "ha")).toBe(
      "https://orbit.example.com/?workspace=ha",
    );
    expect(buildOrbitWorkspaceUrl("https://orbit.example.com/ui?theme=dark", "my repo")).toBe(
      "https://orbit.example.com/ui?theme=dark&workspace=my+repo",
    );
  });

  it("builds Orbit Android app deep links for Chromium, Firefox, missing, and invalid workspaces", () => {
    const androidChrome =
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
    const androidFirefox =
      "Mozilla/5.0 (Android 15; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0";

    const fallback = "https://orbit.example.com/?workspace=ha";
    expect(buildOrbitAndroidAppUrl("ha", fallback, androidChrome)).toBe(
      `intent://open?workspace=ha#Intent;scheme=orbit;package=com.johnan.orbit;S.browser_fallback_url=${encodeURIComponent(fallback)};end`,
    );
    expect(buildOrbitAndroidAppUrl("ha", fallback, androidFirefox)).toBe(
      "orbit://open?workspace=ha",
    );
    expect(buildOrbitAndroidAppUrl(null, "https://orbit.example.com", androidChrome)).toBe(
      `intent://open#Intent;scheme=orbit;package=com.johnan.orbit;S.browser_fallback_url=${encodeURIComponent("https://orbit.example.com")};end`,
    );
    expect(buildOrbitAndroidAppUrl(null, null, androidFirefox)).toBe("orbit://open");
    expect(buildOrbitAndroidAppUrl("../bad", "https://orbit.example.com", androidFirefox)).toBe(
      "orbit://open",
    );
    expect(buildOrbitAndroidAppUrl("ha", "javascript:alert(1)", androidChrome)).toBe(
      "orbit://open?workspace=ha",
    );
  });

  it("extracts and sanitizes Orbit workspace IDs from URLs", () => {
    expect(extractOrbitWorkspaceFromUrl("https://orbit.example.com/?workspace=ha")).toBe("ha");
    expect(extractOrbitWorkspaceFromUrl("https://orbit.example.com/?workspace=..%2Fsecret")).toBeNull();
    expect(extractOrbitWorkspaceFromUrl("https://orbit.example.com/")).toBeNull();
    expect(extractOrbitWorkspaceFromUrl("not-a-url")).toBeNull();
    expect(extractOrbitWorkspaceFromUrl(null)).toBeNull();
  });

  it("computes Orbit launch targets for Android and Desktop", () => {
    const androidChrome =
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
    const desktopChrome =
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    const androidTarget = getOrbitLaunchTarget({
      orbitPublicUrl: "https://orbit.example.com",
      workspaceId: "ha",
      userAgent: androidChrome,
    });
    expect(androidTarget.isAndroid).toBe(true);
    expect(androidTarget.webHref).toBe("https://orbit.example.com/?workspace=ha");
    expect(androidTarget.appHref).toBe(
      `intent://open?workspace=ha#Intent;scheme=orbit;package=com.johnan.orbit;S.browser_fallback_url=${encodeURIComponent("https://orbit.example.com/?workspace=ha")};end`,
    );
    expect(androidTarget.href).toBe(androidTarget.appHref);

    const desktopTarget = getOrbitLaunchTarget({
      orbitPublicUrl: "https://orbit.example.com",
      workspaceId: "ha",
      userAgent: desktopChrome,
    });
    expect(desktopTarget.isAndroid).toBe(false);
    expect(desktopTarget.webHref).toBe("https://orbit.example.com/?workspace=ha");
    expect(desktopTarget.appHref).toBe("orbit://open?workspace=ha");
    expect(desktopTarget.href).toBe(desktopTarget.webHref);

    const desktopNoUrl = getOrbitLaunchTarget({
      orbitPublicUrl: null,
      workspaceId: "ha",
      userAgent: desktopChrome,
    });
    expect(desktopNoUrl.href).toBeNull();
    expect(desktopNoUrl.webHref).toBeNull();
    expect(desktopNoUrl.appHref).toBe("orbit://open?workspace=ha");
  });

  it("filters PRs, issues, and repos by owner and tracks owner in hasActiveFilters", () => {
    const baseFilters = {
      groupId: null,
      visibility: "all" as const,
      search: "",
      showSnoozed: true,
    };

    expect(hasActiveFilters({ ...baseFilters, showSnoozed: false, owner: null })).toBe(false);
    expect(hasActiveFilters({ ...baseFilters, showSnoozed: false, owner: undefined })).toBe(false);
    expect(hasActiveFilters({ ...baseFilters, showSnoozed: false, owner: "acme-org" })).toBe(true);

    const prs = [
      makePr({ repoOwner: "octocat", repoName: "shared-app", number: 1 }),
      makePr({ repoOwner: "acme-org", repoName: "shared-app", number: 2 }),
    ];
    expect(filterPullRequests(prs, { ...baseFilters, owner: "ACME-ORG" }).map((p) => p.number)).toEqual([2]);
    expect(filterPullRequests(prs, { ...baseFilters, owner: "octocat" }).map((p) => p.number)).toEqual([1]);
    expect(filterPullRequests(prs, { ...baseFilters, search: "acme-org" }).map((p) => p.number)).toEqual([2]);
    expect(filterPullRequests(prs, { ...baseFilters, search: "octocat/shared-app" }).map((p) => p.number)).toEqual([1]);

    const issues = [
      makeIssue({ repoOwner: "octocat", repoName: "shared-app", number: 10, author: "alice" }),
      makeIssue({ repoOwner: "acme-org", repoName: "shared-app", number: 20, author: "bob" }),
    ];
    expect(filterIssues(issues, { ...baseFilters, owner: "acme-org" }).map((i) => i.number)).toEqual([20]);
    expect(filterIssues(issues, { ...baseFilters, search: "acme-org/shared-app" }).map((i) => i.number)).toEqual([20]);
    expect(filterIssues(issues, { ...baseFilters, search: "OCTOCAT" }).map((i) => i.number)).toEqual([10]);

    const repos = [
      makeRepo({ owner: "octocat", name: "shared-app", fullName: "octocat/shared-app" }),
      makeRepo({ owner: "acme-org", name: "shared-app", fullName: "acme-org/shared-app" }),
    ];
    expect(filterRepos(repos, { ...baseFilters, owner: "Acme-Org", showMuted: true }).map((r) => r.fullName)).toEqual([
      "acme-org/shared-app",
    ]);
    expect(filterRepos(repos, { ...baseFilters, search: "octocat/shared-app", showMuted: true }).map((r) => r.fullName)).toEqual([
      "octocat/shared-app",
    ]);
  });

  it("keeps same-named repos under different owners separate in dependabot and issue groups", () => {
    const depGroups = groupDependabotByRepo([
      makePr({
        repoOwner: "octocat",
        repoName: "shared-app",
        number: 1,
        isBot: true,
        isDependabot: true,
        ciState: "SUCCESS",
        mergeable: "MERGEABLE",
        updatedAt: "2026-01-02T12:00:00.000Z",
      }),
      makePr({
        repoOwner: "acme-org",
        repoName: "shared-app",
        number: 2,
        isBot: true,
        isDependabot: true,
        ciState: "SUCCESS",
        mergeable: "MERGEABLE",
        updatedAt: "2026-01-02T12:00:00.000Z",
      }),
      makePr({
        repoOwner: "Acme-Org",
        repoName: "Shared-App",
        number: 3,
        isBot: true,
        isDependabot: true,
        ciState: "FAILURE",
        mergeable: "MERGEABLE",
        updatedAt: "2026-01-01T12:00:00.000Z",
      }),
    ]);

    expect(depGroups.map((g) => g.repoFullName)).toEqual([
      "acme-org/shared-app",
      "octocat/shared-app",
    ]);
    expect(depGroups[0]!.prs.map((p) => p.number)).toEqual([2, 3]);
    expect(depGroups[0]!.greenPrs.map((p) => p.number)).toEqual([2]);
    expect(depGroups[0]!.failingCount).toBe(1);
    expect(depGroups[1]!.prs.map((p) => p.number)).toEqual([1]);

    const issueGroups = groupIssuesByRepo([
      makeIssue({
        repoOwner: "octocat",
        repoName: "shared-app",
        number: 11,
        updatedAt: "2026-01-02T12:00:00.000Z",
      }),
      makeIssue({
        repoOwner: "acme-org",
        repoName: "shared-app",
        number: 22,
        updatedAt: "2026-01-02T12:00:00.000Z",
      }),
      makeIssue({
        repoOwner: "ACME-ORG",
        repoName: "shared-app",
        number: 23,
        updatedAt: "2026-01-01T12:00:00.000Z",
      }),
    ]);

    expect(issueGroups.map((g) => g.repoFullName)).toEqual([
      "acme-org/shared-app",
      "octocat/shared-app",
    ]);
    expect(issueGroups[0]!.issues.map((i) => i.number)).toEqual([22, 23]);
    expect(issueGroups[1]!.issues.map((i) => i.number)).toEqual([11]);
  });

  it("tie-breaks same-named repo releases by owner", () => {
    const repos = [
      makeRepo({
        owner: "octocat",
        name: "shared-app",
        fullName: "octocat/shared-app",
        releaseStatus: "unreleased_commits",
        unreleasedCommitCount: 3,
        latestRelease: makeRelease({ publishedAt: "2026-01-10T00:00:00.000Z" }),
      }),
      makeRepo({
        owner: "acme-org",
        name: "shared-app",
        fullName: "acme-org/shared-app",
        releaseStatus: "unreleased_commits",
        unreleasedCommitCount: 3,
        latestRelease: makeRelease({ publishedAt: "2026-01-10T00:00:00.000Z" }),
      }),
    ];

    for (const sortBy of ["name", "status", "unreleased", "published"] as const) {
      expect(
        filterAndSortRepoReleases(repos, { statusFilter: "all", sortBy }).map((r) => r.fullName),
      ).toEqual(["acme-org/shared-app", "octocat/shared-app"]);
    }
  });
});
