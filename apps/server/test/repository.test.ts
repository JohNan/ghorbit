import { afterEach, describe, expect, it } from "vitest";
import { buildPrTargetKey, buildReleaseTargetKey, type ReleaseRecord } from "@ghorbit/shared";
import { openDatabase } from "../src/db/database.js";
import {
  computeReleaseStatus,
  GhorbitRepository,
  inferRepoGroups,
  type LiveState,
  type RepoSnapshot,
} from "../src/db/repository.js";

function makeLiveState(): LiveState {
  return {
    orbitSessions: new Map(),
    orbitEnabled: false,
    orbitConnected: false,
    orbitPublicUrl: null,
    localWorkspaceExists: () => false,
    syncStatus: {
      running: false,
      lastRunAt: null,
      lastSuccessAt: null,
      lastDurationMs: null,
      lastError: null,
      rateLimitRemaining: null,
      rateLimitResetAt: null,
      githubConfigured: false,
    },
  };
}

function makeSnapshot(overrides: Partial<RepoSnapshot> = {}): RepoSnapshot {
  return {
    name: "sample-web-app",
    owner: "octocat",
    description: "Sample web dashboard",
    url: "https://github.com/octocat/sample-web-app",
    isPrivate: false,
    primaryLanguage: "TypeScript",
    topics: ["web"],
    defaultBranch: "main",
    defaultBranchSha: "abc1234",
    defaultBranchCi: "SUCCESS",
    allowedMergeMethods: ["squash", "merge"],
    pushedAt: "2026-01-10T12:00:00.000Z",
    updatedAt: "2026-01-10T12:00:00.000Z",
    pullRequests: [],
    issues: [],
    releases: [],
    ...overrides,
  };
}

function makeRelease(overrides: Partial<ReleaseRecord> = {}): ReleaseRecord {
  return {
    id: 1,
    nodeId: "RE_1",
    repoName: "sample-web-app",
    tagName: "v1.0.0",
    targetCommitish: "main",
    name: "v1.0.0",
    body: "Release notes",
    isDraft: false,
    isPrerelease: false,
    url: "https://github.com/octocat/sample-web-app/releases/tag/v1.0.0",
    createdAt: "2026-01-01T00:00:00.000Z",
    publishedAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("GhorbitRepository", () => {
  const openDbs: Array<{ close: () => void }> = [];

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  function setup(): GhorbitRepository {
    const db = openDatabase(":memory:");
    openDbs.push(db);
    return new GhorbitRepository(db);
  }

  it("seeds default groups on initial database open", () => {
    const repo = setup();
    const groups = repo.listGroups();
    expect(groups.map((g) => g.id)).toEqual([
      "home-assistant",
      "mobile",
      "web",
      "infra-tools",
      "other",
    ]);
  });

  it("infers groups from repo name, language, and topics", () => {
    expect(
      inferRepoGroups({
        name: "sample-ha-integration",
        primaryLanguage: "Python",
        topics: ["home-assistant", "hacs"],
        isPrivate: false,
      }),
    ).toContain("home-assistant");

    expect(
      inferRepoGroups({
        name: "ha-sensor-hub",
        primaryLanguage: "Python",
        topics: [],
        isPrivate: false,
      }),
    ).toContain("home-assistant");

    expect(
      inferRepoGroups({
        name: "sample-android-app",
        primaryLanguage: "Kotlin",
        topics: [],
        isPrivate: false,
      }),
    ).toContain("mobile");

    expect(
      inferRepoGroups({
        name: "deploy-cli",
        primaryLanguage: "Go",
        topics: ["devops"],
        isPrivate: false,
      }),
    ).toContain("infra-tools");

    expect(
      inferRepoGroups({
        name: "sample-web-app",
        primaryLanguage: "TypeScript",
        topics: [],
        isPrivate: false,
      }),
    ).toEqual(["mobile", "web"]);

    expect(
      inferRepoGroups({
        name: "notes-archive",
        primaryLanguage: "Rust",
        topics: [],
        isPrivate: true,
      }),
    ).toEqual(["other"]);
  });

  it("preserves manual group assignments across sync snapshots", () => {
    const repo = setup();
    repo.upsertRepoSnapshot(
      makeSnapshot({ name: "sample-android-app", primaryLanguage: "Kotlin" }),
    );
    repo.updateRepoSettings("sample-android-app", { groupIds: ["infra-tools"] });

    repo.upsertRepoSnapshot(
      makeSnapshot({ name: "sample-android-app", primaryLanguage: "Kotlin" }),
    );

    const detail = repo.getRepoDetail("sample-android-app", makeLiveState());
    expect(detail?.repo.manualGroups).toBe(true);
    expect(detail?.repo.groups).toEqual(["infra-tools"]);
  });

  it("computes release status across all release states", () => {
    expect(
      computeReleaseStatus({
        draftReleases: [makeRelease({ isDraft: true, isPrerelease: false })],
        latestRelease: makeRelease(),
        latestPrerelease: null,
        unreleasedCommitCount: 5,
      }),
    ).toBe("draft_stable");

    expect(
      computeReleaseStatus({
        draftReleases: [makeRelease({ isDraft: true, isPrerelease: true })],
        latestRelease: makeRelease(),
        latestPrerelease: null,
        unreleasedCommitCount: 0,
      }),
    ).toBe("draft_prerelease");

    expect(
      computeReleaseStatus({
        draftReleases: [],
        latestRelease: makeRelease({ publishedAt: "2026-01-01T00:00:00.000Z" }),
        latestPrerelease: makeRelease({
          id: 2,
          tagName: "v1.1.0-beta.1",
          isPrerelease: true,
          publishedAt: "2026-01-05T00:00:00.000Z",
        }),
        unreleasedCommitCount: 0,
      }),
    ).toBe("prerelease_pending_stable");

    expect(
      computeReleaseStatus({
        draftReleases: [],
        latestRelease: makeRelease(),
        latestPrerelease: null,
        unreleasedCommitCount: 3,
      }),
    ).toBe("unreleased_commits");

    expect(
      computeReleaseStatus({
        draftReleases: [],
        latestRelease: makeRelease(),
        latestPrerelease: null,
        unreleasedCommitCount: 0,
      }),
    ).toBe("up_to_date");

    expect(
      computeReleaseStatus({
        draftReleases: [],
        latestRelease: null,
        latestPrerelease: null,
        unreleasedCommitCount: 0,
      }),
    ).toBe("no_releases");
  });

  it("evaluates snoozes by expiry timestamp and clears activity snoozes on update", () => {
    const repo = setup();
    repo.upsertRepoSnapshot(
      makeSnapshot({
        name: "sample-web-site",
        pullRequests: [
          {
            number: 12,
            title: "Add dark theme",
            body: "Improves contrast",
            url: "https://github.com/octocat/sample-web-site/pull/12",
            author: "octocat",
            isBot: false,
            isDependabot: false,
            isDraft: false,
            headRefName: "feat/theme",
            headSha: "sha1",
            baseRefName: "main",
            mergeable: "MERGEABLE",
            reviewDecision: "APPROVED",
            ciState: "SUCCESS",
            ciChecks: [],
            labels: [],
            commentsCount: 0,
            additions: 10,
            deletions: 2,
            changedFiles: 1,
            createdAt: "2026-01-05T00:00:00.000Z",
            updatedAt: "2026-01-05T00:00:00.000Z",
          },
          {
            number: 13,
            title: "Fix lint warning",
            body: "Cleanup",
            url: "https://github.com/octocat/sample-web-site/pull/13",
            author: "octocat",
            isBot: false,
            isDependabot: false,
            isDraft: false,
            headRefName: "fix/lint",
            headSha: "sha2",
            baseRefName: "main",
            mergeable: "MERGEABLE",
            reviewDecision: "NONE",
            ciState: "SUCCESS",
            ciChecks: [],
            labels: [],
            commentsCount: 0,
            additions: 2,
            deletions: 2,
            changedFiles: 1,
            createdAt: "2026-01-06T00:00:00.000Z",
            updatedAt: "2026-01-06T00:00:00.000Z",
          },
        ],
        releases: [makeRelease({ repoName: "sample-web-site", isDraft: true })],
      }),
    );

    const future = new Date(Date.now() + 3_600_000).toISOString();
    const past = new Date(Date.now() - 3_600_000).toISOString();

    repo.setSnooze({
      targetType: "pr",
      targetKey: buildPrTargetKey("sample-web-site", 12),
      until: future,
    });
    repo.setSnooze({
      targetType: "pr",
      targetKey: buildPrTargetKey("sample-web-site", 13),
      untilActivity: true,
    });
    repo.setSnooze({
      targetType: "release",
      targetKey: buildReleaseTargetKey("sample-web-site"),
      until: past,
    });

    let queue = repo.getActionQueue({}, makeLiveState());
    expect(queue.readyToMerge).toHaveLength(0);
    expect(queue.readyToRelease).toHaveLength(1);

    // includeSnoozed reveals active snoozed PRs
    queue = repo.getActionQueue({ includeSnoozed: true }, makeLiveState());
    expect(queue.readyToMerge).toHaveLength(2);

    // Advancing remote updatedAt clears activity snooze on PR #13
    repo.upsertRepoSnapshot(
      makeSnapshot({
        name: "sample-web-site",
        pullRequests: [
          {
            number: 13,
            title: "Fix lint warning",
            body: "Cleanup",
            url: "https://github.com/octocat/sample-web-site/pull/13",
            author: "octocat",
            isBot: false,
            isDependabot: false,
            isDraft: false,
            headRefName: "fix/lint",
            headSha: "sha2b",
            baseRefName: "main",
            mergeable: "MERGEABLE",
            reviewDecision: "NONE",
            ciState: "SUCCESS",
            ciChecks: [],
            labels: [],
            commentsCount: 1,
            additions: 2,
            deletions: 2,
            changedFiles: 1,
            createdAt: "2026-01-06T00:00:00.000Z",
            updatedAt: "2026-01-07T00:00:00.000Z",
          },
        ],
      }),
    );

    queue = repo.getActionQueue({}, makeLiveState());
    expect(queue.readyToMerge.map((p) => p.number)).toEqual([13]);
    expect(queue.readyToMerge[0]?.isSnoozed).toBe(false);
  });

  it("excludes muted repos and tracks unread status", () => {
    const repo = setup();
    repo.upsertRepoSnapshot(
      makeSnapshot({
        name: "sample-web-site",
        pullRequests: [
          {
            number: 5,
            title: "Bump deps",
            body: "",
            url: "https://github.com/octocat/sample-web-site/pull/5",
            author: "dependabot[bot]",
            isBot: true,
            isDependabot: true,
            isDraft: false,
            headRefName: "dependabot/npm/vite",
            headSha: "dep1",
            baseRefName: "main",
            mergeable: "MERGEABLE",
            reviewDecision: "NONE",
            ciState: "SUCCESS",
            ciChecks: [],
            labels: [],
            commentsCount: 0,
            additions: 5,
            deletions: 5,
            changedFiles: 2,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-02T00:00:00.000Z",
          },
        ],
      }),
    );

    let queue = repo.getActionQueue({}, makeLiveState());
    expect(queue.counts.dependabotPrs).toBe(1);
    expect(queue.counts.dependabotGreen).toBe(1);
    expect(queue.counts.unreadTotal).toBe(1);

    repo.markAllSeen("2026-01-03T00:00:00.000Z");
    queue = repo.getActionQueue({}, makeLiveState());
    expect(queue.counts.unreadTotal).toBe(0);

    repo.updateRepoSettings("sample-web-site", { muted: true });
    queue = repo.getActionQueue({}, makeLiveState());
    expect(queue.counts.dependabotPrs).toBe(0);
    expect(queue.counts.mutedRepos).toBe(1);
  });

  it("supports group CRUD with repo counts", () => {
    const repo = setup();
    const created = repo.createGroup({
      id: "experiments",
      name: "Experiments",
      color: "#ec4899",
      sortOrder: 60,
    });
    expect(created.id).toBe("experiments");

    repo.upsertRepoSnapshot(makeSnapshot({ name: "sample-web-site" }));
    repo.updateRepoSettings("sample-web-site", { groupIds: ["experiments"] });

    const updated = repo.updateGroup("experiments", { name: "Lab Projects" });
    expect(updated.name).toBe("Lab Projects");
    expect(updated.repoCount).toBe(1);

    repo.deleteGroup("experiments");
    expect(repo.listGroups().some((g) => g.id === "experiments")).toBe(false);
  });
});
