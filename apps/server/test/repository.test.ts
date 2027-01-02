import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildIssueTargetKey,
  buildPrTargetKey,
  buildReleaseTargetKey,
  detectReleaseAutomationPr,
  isBotLogin,
  type ReleaseRecord,
} from "@ghorbit/shared";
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

  it("migrates a v1 SQLite database to v2 preserving data, snoozes, and orbit dispatches", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ghorbit-mig-"));
    const dbPath = path.join(tmpDir, "legacy.sqlite");
    try {
      const legacyDb = new DatabaseSync(dbPath);
      legacyDb.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
        INSERT INTO schema_migrations (version, applied_at) VALUES (1, '2026-01-01T00:00:00.000Z');
        CREATE TABLE repos (
          name TEXT PRIMARY KEY,
          owner TEXT NOT NULL,
          description TEXT,
          url TEXT NOT NULL,
          is_private INTEGER NOT NULL DEFAULT 0,
          primary_language TEXT,
          topics_json TEXT NOT NULL DEFAULT '[]',
          default_branch TEXT NOT NULL DEFAULT 'main',
          default_branch_sha TEXT,
          default_branch_ci TEXT NOT NULL DEFAULT 'NONE',
          allowed_merge_methods_json TEXT NOT NULL DEFAULT '["squash"]',
          pushed_at TEXT,
          updated_at TEXT NOT NULL,
          manual_groups INTEGER NOT NULL DEFAULT 0,
          muted INTEGER NOT NULL DEFAULT 0,
          pinned INTEGER NOT NULL DEFAULT 0,
          unreleased_commit_count INTEGER NOT NULL DEFAULT 0,
          unreleased_commits_json TEXT NOT NULL DEFAULT '[]',
          compare_etag TEXT,
          compared_base_ref TEXT,
          compared_head_sha TEXT,
          workflows_sha TEXT
        );
        CREATE TABLE repo_groups (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          color TEXT NOT NULL,
          sort_order INTEGER NOT NULL DEFAULT 50
        );
        CREATE TABLE repo_group_assignments (
          repo_name TEXT NOT NULL,
          group_id TEXT NOT NULL,
          PRIMARY KEY (repo_name, group_id),
          FOREIGN KEY (repo_name) REFERENCES repos(name) ON DELETE CASCADE,
          FOREIGN KEY (group_id) REFERENCES repo_groups(id) ON DELETE CASCADE
        );
        CREATE TABLE pull_requests (
          repo_name TEXT NOT NULL,
          number INTEGER NOT NULL,
          title TEXT NOT NULL,
          body TEXT NOT NULL DEFAULT '',
          url TEXT NOT NULL,
          author TEXT NOT NULL,
          is_bot INTEGER NOT NULL DEFAULT 0,
          is_dependabot INTEGER NOT NULL DEFAULT 0,
          is_draft INTEGER NOT NULL DEFAULT 0,
          head_ref_name TEXT NOT NULL,
          head_sha TEXT NOT NULL,
          base_ref_name TEXT NOT NULL,
          mergeable TEXT NOT NULL DEFAULT 'UNKNOWN',
          review_decision TEXT NOT NULL DEFAULT 'NONE',
          ci_state TEXT NOT NULL DEFAULT 'NONE',
          ci_checks_json TEXT NOT NULL DEFAULT '[]',
          labels_json TEXT NOT NULL DEFAULT '[]',
          comments_count INTEGER NOT NULL DEFAULT 0,
          additions INTEGER NOT NULL DEFAULT 0,
          deletions INTEGER NOT NULL DEFAULT 0,
          changed_files INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (repo_name, number),
          FOREIGN KEY (repo_name) REFERENCES repos(name) ON DELETE CASCADE
        );
        CREATE TABLE issues (
          repo_name TEXT NOT NULL,
          number INTEGER NOT NULL,
          title TEXT NOT NULL,
          body TEXT NOT NULL DEFAULT '',
          url TEXT NOT NULL,
          author TEXT NOT NULL,
          labels_json TEXT NOT NULL DEFAULT '[]',
          comments_count INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (repo_name, number),
          FOREIGN KEY (repo_name) REFERENCES repos(name) ON DELETE CASCADE
        );
        CREATE TABLE releases (
          repo_name TEXT NOT NULL,
          id INTEGER NOT NULL,
          node_id TEXT,
          tag_name TEXT NOT NULL,
          target_commitish TEXT,
          name TEXT,
          body TEXT NOT NULL DEFAULT '',
          is_draft INTEGER NOT NULL DEFAULT 0,
          is_prerelease INTEGER NOT NULL DEFAULT 0,
          url TEXT NOT NULL,
          created_at TEXT NOT NULL,
          published_at TEXT,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (repo_name, id),
          FOREIGN KEY (repo_name) REFERENCES repos(name) ON DELETE CASCADE
        );
        CREATE TABLE release_workflows (
          repo_name TEXT NOT NULL,
          file_name TEXT NOT NULL,
          path TEXT NOT NULL,
          name TEXT NOT NULL,
          url TEXT NOT NULL,
          inputs_json TEXT NOT NULL DEFAULT '[]',
          PRIMARY KEY (repo_name, file_name),
          FOREIGN KEY (repo_name) REFERENCES repos(name) ON DELETE CASCADE
        );
        CREATE TABLE triage_state (
          target_type TEXT NOT NULL,
          target_key TEXT NOT NULL,
          snoozed_until TEXT,
          snooze_until_activity INTEGER NOT NULL DEFAULT 0,
          snoozed_remote_updated_at TEXT,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (target_type, target_key)
        );
        CREATE TABLE orbit_dispatches (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          repo_name TEXT NOT NULL,
          target_type TEXT,
          target_number INTEGER,
          action TEXT NOT NULL,
          prompt TEXT NOT NULL,
          cloned INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL,
          error TEXT,
          orbit_url TEXT,
          created_at TEXT NOT NULL
        );
        CREATE TABLE sync_runs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          started_at TEXT NOT NULL,
          finished_at TEXT,
          duration_ms INTEGER,
          status TEXT NOT NULL,
          error TEXT,
          repos_synced INTEGER NOT NULL DEFAULT 0,
          rate_limit_remaining INTEGER,
          rate_limit_reset_at TEXT
        );
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

        INSERT INTO repo_groups (id, name, color, sort_order) VALUES ('web', 'Web', '#a855f7', 30);
        INSERT INTO repos (
          name, owner, description, url, is_private, primary_language, topics_json,
          default_branch, default_branch_sha, default_branch_ci, allowed_merge_methods_json,
          pushed_at, updated_at, manual_groups, muted, pinned, unreleased_commit_count,
          unreleased_commits_json
        ) VALUES (
          'legacy-app', 'octocat', 'Legacy desc', 'https://github.com/octocat/legacy-app',
          0, 'TypeScript', '[]', 'main', 'sha1', 'SUCCESS', '["squash"]',
          '2026-01-10T00:00:00.000Z', '2026-01-10T00:00:00.000Z', 1, 0, 1, 2, '[]'
        );
        INSERT INTO repo_group_assignments (repo_name, group_id) VALUES ('legacy-app', 'web');
        INSERT INTO pull_requests (
          repo_name, number, title, body, url, author, is_bot, is_dependabot, is_draft,
          head_ref_name, head_sha, base_ref_name, mergeable, review_decision, ci_state,
          created_at, updated_at
        ) VALUES (
          'legacy-app', 7, 'Legacy PR', '', 'https://github.com/octocat/legacy-app/pull/7',
          'octocat', 0, 0, 0, 'feat/legacy', 'h1', 'main', 'MERGEABLE', 'APPROVED', 'SUCCESS',
          '2026-01-09T00:00:00.000Z', '2026-01-10T00:00:00.000Z'
        );
        INSERT INTO issues (
          repo_name, number, title, body, url, author, created_at, updated_at
        ) VALUES (
          'legacy-app', 3, 'Legacy issue', '', 'https://github.com/octocat/legacy-app/issues/3',
          'octocat', '2026-01-09T00:00:00.000Z', '2026-01-10T00:00:00.000Z'
        );
        INSERT INTO releases (
          repo_name, id, node_id, tag_name, target_commitish, name, body,
          is_draft, is_prerelease, url, created_at, published_at, updated_at
        ) VALUES (
          'legacy-app', 101, 'RE_101', 'v1.0.0', 'main', 'v1.0.0', 'Notes',
          0, 0, 'https://github.com/octocat/legacy-app/releases/tag/v1.0.0',
          '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'
        );
        INSERT INTO release_workflows (
          repo_name, file_name, path, name, url, inputs_json
        ) VALUES (
          'legacy-app', 'release.yml', '.github/workflows/release.yml', 'Release',
          'https://github.com/octocat/legacy-app/blob/main/.github/workflows/release.yml', '[]'
        );
        INSERT INTO triage_state (
          target_type, target_key, snoozed_until, snooze_until_activity,
          snoozed_remote_updated_at, updated_at
        ) VALUES
          ('pr', 'legacy-app#pr-7', NULL, 1, '2026-01-10T00:00:00.000Z', '2026-01-10T00:00:00.000Z'),
          ('issue', 'legacy-app#issue-3', '2099-01-01T00:00:00.000Z', 0, NULL, '2026-01-10T00:00:00.000Z'),
          ('release', 'legacy-app#release', '2099-01-01T00:00:00.000Z', 0, NULL, '2026-01-10T00:00:00.000Z');
        INSERT INTO orbit_dispatches (
          repo_name, target_type, target_number, action, prompt, cloned, status, created_at
        ) VALUES (
          'legacy-app', 'pr', 7, 'review_pr', '/review PR #7', 0, 'sent', '2026-01-10T00:00:00.000Z'
        );
      `);
      legacyDb.close();

      const migratedDb = openDatabase(dbPath);
      openDbs.push(migratedDb);
      const repo = new GhorbitRepository(migratedDb);

      expect(migratedDb.prepare("PRAGMA foreign_key_check;").all()).toEqual([]);
      expect(
        migratedDb.prepare("SELECT version FROM schema_migrations WHERE version = 2").get(),
      ).toBeDefined();
      expect(
        migratedDb.prepare("SELECT version FROM schema_migrations WHERE version = 3").get(),
      ).toBeDefined();

      const detail = repo.getRepoDetail("legacy-app", makeLiveState(), "octocat");
      expect(detail?.repo.fullName).toBe("octocat/legacy-app");
      expect(detail?.repo.manualGroups).toBe(true);
      expect(detail?.repo.groups).toEqual(["web"]);
      expect(detail?.repo.releaseWorkflows).toHaveLength(1);
      expect(detail?.pullRequests).toHaveLength(1);
      expect(detail?.pullRequests[0]?.isSnoozed).toBe(true);
      expect(detail?.issues).toHaveLength(1);
      expect(detail?.issues[0]?.isSnoozed).toBe(true);
      expect(detail?.releases).toHaveLength(1);
      expect(detail?.repo.isSnoozed).toBe(true);

      const triageKeys = (
        migratedDb
          .prepare("SELECT target_key FROM triage_state ORDER BY target_key ASC")
          .all() as unknown as Array<{ target_key: string }>
      ).map((row) => row.target_key);
      expect(triageKeys).toEqual([
        "octocat/legacy-app#issue-3",
        "octocat/legacy-app#pr-7",
        "octocat/legacy-app#release",
      ]);

      const dispatches = repo.listOrbitDispatches();
      expect(dispatches).toHaveLength(1);
      expect(dispatches[0]?.repoOwner).toBe("octocat");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("supports same-named repositories across owners, ambiguity 409s, owner filtering, and scoped pruning", () => {
    const repo = setup();
    repo.upsertRepoSnapshot(
      makeSnapshot({
        name: "shared-repo",
        owner: "octocat",
        url: "https://github.com/octocat/shared-repo",
        pullRequests: [
          {
            number: 1,
            title: "Octocat PR",
            body: "",
            url: "https://github.com/octocat/shared-repo/pull/1",
            author: "octocat",
            isBot: false,
            isDependabot: false,
            isDraft: false,
            headRefName: "feat/octo",
            headSha: "sha-octo",
            baseRefName: "main",
            mergeable: "MERGEABLE",
            reviewDecision: "APPROVED",
            ciState: "SUCCESS",
            ciChecks: [],
            labels: [],
            commentsCount: 0,
            additions: 1,
            deletions: 0,
            changedFiles: 1,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-02T00:00:00.000Z",
          },
        ],
      }),
    );
    repo.upsertRepoSnapshot(
      makeSnapshot({
        name: "shared-repo",
        owner: "acme-org",
        url: "https://github.com/acme-org/shared-repo",
        pullRequests: [
          {
            number: 1,
            title: "Acme PR",
            body: "",
            url: "https://github.com/acme-org/shared-repo/pull/1",
            author: "acme-bot",
            isBot: false,
            isDependabot: false,
            isDraft: false,
            headRefName: "feat/acme",
            headSha: "sha-acme",
            baseRefName: "main",
            mergeable: "MERGEABLE",
            reviewDecision: "APPROVED",
            ciState: "SUCCESS",
            ciChecks: [],
            labels: [],
            commentsCount: 0,
            additions: 2,
            deletions: 1,
            changedFiles: 1,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-03T00:00:00.000Z",
          },
        ],
        issues: [
          {
            number: 5,
            title: "Acme issue",
            body: "",
            url: "https://github.com/acme-org/shared-repo/issues/5",
            author: "dev",
            labels: [],
            commentsCount: 0,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-03T00:00:00.000Z",
          },
        ],
      }),
    );

    expect(repo.countRepos()).toBe(2);
    expect(repo.listOwners()).toEqual(["acme-org", "octocat"]);
    expect(repo.getRepoByFullName("octocat", "shared-repo")?.owner).toBe("octocat");
    expect(repo.getRepoByFullName("acme-org", "shared-repo")?.owner).toBe("acme-org");

    expect(() => repo.resolveRepo("shared-repo")).toThrow(/multiple owners/);
    expect(() => repo.getRepoByName("shared-repo")).toThrow(/multiple owners/);
    expect(() => repo.updateRepoSettings("shared-repo", { muted: true })).toThrow(/multiple owners/);
    expect(() =>
      repo.setSnooze({
        targetType: "pr",
        targetKey: "shared-repo#pr-1",
        untilActivity: true,
      }),
    ).toThrow(/multiple owners/);

    // Snoozing one owner's PR does not affect the other owner's PR
    repo.setSnooze({
      targetType: "pr",
      targetKey: buildPrTargetKey("shared-repo", 1, "octocat"),
      untilActivity: true,
    });
    repo.setSnooze({
      targetType: "issue",
      targetKey: buildIssueTargetKey("shared-repo", 5, "acme-org"),
      until: new Date(Date.now() + 60_000).toISOString(),
    });

    const allQueue = repo.getActionQueue({}, makeLiveState());
    expect(allQueue.owners).toEqual(["acme-org", "octocat"]);
    expect(allQueue.readyToMerge.map((p) => p.repoOwner)).toEqual(["acme-org"]);
    expect(allQueue.openIssues).toHaveLength(0);

    const acmeQueue = repo.getActionQueue({ owner: "ACME-ORG", includeSnoozed: true }, makeLiveState());
    expect(acmeQueue.readyToMerge).toHaveLength(1);
    expect(acmeQueue.readyToMerge[0]?.repoOwner).toBe("acme-org");
    expect(acmeQueue.openIssues).toHaveLength(1);
    expect(acmeQueue.openIssues[0]?.repoOwner).toBe("acme-org");

    const searchQueue = repo.getActionQueue(
      { search: "acme-org/shared-repo", includeSnoozed: true },
      makeLiveState(),
    );
    expect(searchQueue.readyToMerge).toHaveLength(1);
    expect(searchQueue.readyToMerge[0]?.repoOwner).toBe("acme-org");

    expect(repo.listRepos({ owner: "octocat" }, makeLiveState()).map((r) => r.fullName)).toEqual([
      "octocat/shared-repo",
    ]);

    // Scoped pruning only deletes repos belonging to scopedOwners
    const deleted = repo.pruneMissingRepos([], new Set(["acme-org"]));
    expect(deleted).toBe(1);
    expect(repo.getRepoByFullName("acme-org", "shared-repo")).toBeNull();
    expect(repo.getRepoByFullName("octocat", "shared-repo")).not.toBeNull();
  });

  it("deduplicates case-variant triage_state snooze keys and clears them on remote activity", () => {
    const db = openDatabase(":memory:");
    openDbs.push(db);
    const repo = new GhorbitRepository(db);

    repo.upsertRepoSnapshot(
      makeSnapshot({
        owner: "acme-org",
        name: "shared-app",
        pullRequests: [
          {
            number: 1,
            title: "Initial PR",
            body: "",
            url: "https://github.com/acme-org/shared-app/pull/1",
            author: "dev",
            isBot: false,
            isDependabot: false,
            isDraft: false,
            headRefName: "feat/one",
            headSha: "sha1",
            baseRefName: "main",
            mergeable: "MERGEABLE",
            reviewDecision: "NONE",
            ciState: "SUCCESS",
            ciChecks: [],
            labels: [],
            commentsCount: 0,
            additions: 1,
            deletions: 0,
            changedFiles: 1,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        ],
      }),
    );

    repo.setSnooze({
      targetType: "pr",
      targetKey: "ACME-ORG/shared-app#pr-1",
      untilActivity: true,
    });
    repo.setSnooze({
      targetType: "pr",
      targetKey: "acme-org/shared-app#pr-1",
      untilActivity: true,
    });

    const rowCount = db
      .prepare("SELECT COUNT(*) AS count FROM triage_state WHERE target_type = 'pr'")
      .get() as { count: number };
    expect(rowCount.count).toBe(1);

    repo.upsertRepoSnapshot(
      makeSnapshot({
        owner: "acme-org",
        name: "shared-app",
        pullRequests: [
          {
            number: 1,
            title: "Initial PR",
            body: "",
            url: "https://github.com/acme-org/shared-app/pull/1",
            author: "dev",
            isBot: false,
            isDependabot: false,
            isDraft: false,
            headRefName: "feat/one",
            headSha: "sha2",
            baseRefName: "main",
            mergeable: "MERGEABLE",
            reviewDecision: "NONE",
            ciState: "SUCCESS",
            ciChecks: [],
            labels: [],
            commentsCount: 1,
            additions: 1,
            deletions: 0,
            changedFiles: 1,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-02T00:00:00.000Z",
          },
        ],
      }),
    );

    const queue = repo.getActionQueue({}, makeLiveState());
    expect(queue.readyToMerge.map((p) => p.number)).toEqual([1]);

    const afterCount = db
      .prepare("SELECT COUNT(*) AS count FROM triage_state WHERE target_type = 'pr'")
      .get() as { count: number };
    expect(afterCount.count).toBe(0);
  });

  it("detects release-please and changesets PRs without false positives", () => {
    expect(
      detectReleaseAutomationPr({
        author: "release-please[bot]",
        headRefName: "release-please--branches--main",
        title: "chore(main): release 1.2.0",
        labels: [],
      }),
    ).toBe("release-please");

    expect(
      detectReleaseAutomationPr({
        author: "octocat",
        headRefName: "release-please--branches--main--components--app",
        title: "chore: release app",
        labels: [],
      }),
    ).toBe("release-please");

    expect(
      detectReleaseAutomationPr({
        author: "octocat",
        headRefName: "feat/custom-branch",
        title: "Release 2.0.0",
        labels: [{ name: "autorelease: pending" }],
      }),
    ).toBe("release-please");

    expect(
      detectReleaseAutomationPr({
        author: "github-actions[bot]",
        headRefName: "changeset-release/main",
        title: "Version Packages",
        labels: [],
      }),
    ).toBe("changesets");

    expect(
      detectReleaseAutomationPr({
        author: "changeset-bot[bot]",
        headRefName: "custom/release",
        title: "Version Packages",
        labels: [],
      }),
    ).toBe("changesets");

    // GraphQL Bot.login values omit the [bot] suffix
    expect(isBotLogin("github-actions")).toBe(true);
    expect(isBotLogin("release-please")).toBe(true);
    expect(isBotLogin("changeset-bot")).toBe(true);
    expect(
      detectReleaseAutomationPr({
        author: "github-actions",
        headRefName: "custom/release",
        title: "Version Packages",
        labels: [],
      }),
    ).toBe("changesets");

    // Negatives: dependabot, renovate, and human PRs
    expect(
      detectReleaseAutomationPr({
        author: "dependabot[bot]",
        headRefName: "dependabot/npm/vite-6.0.0",
        title: "Bump vite from 5.0.0 to 6.0.0",
        labels: [{ name: "dependencies" }],
      }),
    ).toBeNull();

    expect(
      detectReleaseAutomationPr({
        author: "renovate[bot]",
        headRefName: "renovate/eslint-9.x",
        title: "chore(deps): update dependency eslint to v9",
        labels: [],
      }),
    ).toBeNull();

    expect(
      detectReleaseAutomationPr({
        author: "octocat",
        headRefName: "feat/add-release-notes",
        title: "Improve release notes formatting",
        labels: [{ name: "enhancement" }],
      }),
    ).toBeNull();
  });

  it("migrates a v2 SQLite database to v3 and backfills release-automation PRs", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ghorbit-mig-v3-"));
    const dbPath = path.join(tmpDir, "v2.sqlite");
    try {
      const v2Db = new DatabaseSync(dbPath);
      v2Db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
        INSERT INTO schema_migrations (version, applied_at) VALUES (1, '2026-01-01T00:00:00.000Z');
        INSERT INTO schema_migrations (version, applied_at) VALUES (2, '2026-01-02T00:00:00.000Z');
        CREATE TABLE repos (
          full_name TEXT PRIMARY KEY COLLATE NOCASE,
          owner TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT,
          url TEXT NOT NULL,
          is_private INTEGER NOT NULL DEFAULT 0,
          primary_language TEXT,
          topics_json TEXT NOT NULL DEFAULT '[]',
          default_branch TEXT NOT NULL DEFAULT 'main',
          default_branch_sha TEXT,
          default_branch_ci TEXT NOT NULL DEFAULT 'NONE',
          allowed_merge_methods_json TEXT NOT NULL DEFAULT '["squash"]',
          pushed_at TEXT,
          updated_at TEXT NOT NULL,
          manual_groups INTEGER NOT NULL DEFAULT 0,
          muted INTEGER NOT NULL DEFAULT 0,
          pinned INTEGER NOT NULL DEFAULT 0,
          unreleased_commit_count INTEGER NOT NULL DEFAULT 0,
          unreleased_commits_json TEXT NOT NULL DEFAULT '[]',
          compare_etag TEXT,
          compared_base_ref TEXT,
          compared_head_sha TEXT,
          workflows_sha TEXT
        );
        CREATE TABLE repo_groups (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          color TEXT NOT NULL,
          sort_order INTEGER NOT NULL DEFAULT 50
        );
        CREATE TABLE repo_group_assignments (
          repo_full_name TEXT NOT NULL COLLATE NOCASE,
          group_id TEXT NOT NULL,
          PRIMARY KEY (repo_full_name, group_id),
          FOREIGN KEY (repo_full_name) REFERENCES repos(full_name) ON DELETE CASCADE ON UPDATE CASCADE,
          FOREIGN KEY (group_id) REFERENCES repo_groups(id) ON DELETE CASCADE
        );
        CREATE TABLE pull_requests (
          repo_full_name TEXT NOT NULL COLLATE NOCASE,
          number INTEGER NOT NULL,
          title TEXT NOT NULL,
          body TEXT NOT NULL DEFAULT '',
          url TEXT NOT NULL,
          author TEXT NOT NULL,
          is_bot INTEGER NOT NULL DEFAULT 0,
          is_dependabot INTEGER NOT NULL DEFAULT 0,
          is_draft INTEGER NOT NULL DEFAULT 0,
          head_ref_name TEXT NOT NULL,
          head_sha TEXT NOT NULL,
          base_ref_name TEXT NOT NULL,
          mergeable TEXT NOT NULL DEFAULT 'UNKNOWN',
          review_decision TEXT NOT NULL DEFAULT 'NONE',
          ci_state TEXT NOT NULL DEFAULT 'NONE',
          ci_checks_json TEXT NOT NULL DEFAULT '[]',
          labels_json TEXT NOT NULL DEFAULT '[]',
          comments_count INTEGER NOT NULL DEFAULT 0,
          additions INTEGER NOT NULL DEFAULT 0,
          deletions INTEGER NOT NULL DEFAULT 0,
          changed_files INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (repo_full_name, number),
          FOREIGN KEY (repo_full_name) REFERENCES repos(full_name) ON DELETE CASCADE ON UPDATE CASCADE
        );
        INSERT INTO repos (full_name, owner, name, url, updated_at)
        VALUES ('octocat/app', 'octocat', 'app', 'https://github.com/octocat/app', '2026-01-10T00:00:00.000Z');
        INSERT INTO pull_requests (
          repo_full_name, number, title, url, author, is_bot, is_dependabot, is_draft,
          head_ref_name, head_sha, base_ref_name, labels_json, created_at, updated_at
        ) VALUES
          ('octocat/app', 1, 'chore(main): release 1.0.0', 'https://github.com/octocat/app/pull/1',
           'release-please[bot]', 1, 0, 0, 'release-please--branches--main', 'sha1', 'main',
           '[{"name":"autorelease: pending","color":"ededed"}]', '2026-01-09T00:00:00.000Z', '2026-01-10T00:00:00.000Z'),
          ('octocat/app', 2, 'Version Packages', 'https://github.com/octocat/app/pull/2',
           'github-actions[bot]', 1, 0, 0, 'changeset-release/main', 'sha2', 'main',
           'not-valid-json', '2026-01-09T00:00:00.000Z', '2026-01-10T00:00:00.000Z'),
          ('octocat/app', 3, 'Add feature', 'https://github.com/octocat/app/pull/3',
           'octocat', 0, 0, 0, 'feat/add', 'sha3', 'main',
           '[]', '2026-01-09T00:00:00.000Z', '2026-01-10T00:00:00.000Z');
      `);
      v2Db.close();

      const migratedDb = openDatabase(dbPath);
      openDbs.push(migratedDb);
      const repo = new GhorbitRepository(migratedDb);

      expect(
        migratedDb.prepare("SELECT version FROM schema_migrations WHERE version = 3").get(),
      ).toBeDefined();

      expect(repo.getPullRequest("octocat/app", 1)).toMatchObject({
        isReleasePr: true,
        releaseAutomationTool: "release-please",
      });
      expect(repo.getPullRequest("octocat/app", 2)).toMatchObject({
        isReleasePr: true,
        releaseAutomationTool: "changesets",
      });
      expect(repo.getPullRequest("octocat/app", 3)).toMatchObject({
        isReleasePr: false,
        releaseAutomationTool: null,
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("computes release_pr_open, surfaces release PRs in readyToRelease, and honors detectReleasePrs: false", () => {
    const db = openDatabase(":memory:");
    openDbs.push(db);
    const repo = new GhorbitRepository(db);

    expect(
      computeReleaseStatus({
        draftReleases: [],
        latestRelease: makeRelease(),
        latestPrerelease: null,
        unreleasedCommitCount: 5,
        releasePrs: [{ number: 10 }],
      }),
    ).toBe("release_pr_open");

    expect(
      computeReleaseStatus({
        draftReleases: [makeRelease({ isDraft: true, isPrerelease: true })],
        latestRelease: makeRelease(),
        latestPrerelease: null,
        unreleasedCommitCount: 5,
        releasePrs: [{ number: 10 }],
      }),
    ).toBe("draft_prerelease");

    repo.upsertRepoSnapshot(
      makeSnapshot({
        name: "release-app",
        owner: "octocat",
        pullRequests: [
          {
            number: 42,
            title: "chore(main): release 2.1.0",
            body: "",
            url: "https://github.com/octocat/release-app/pull/42",
            author: "release-please[bot]",
            isBot: true,
            isDependabot: false,
            isDraft: false,
            isReleasePr: true,
            releaseAutomationTool: "release-please",
            headRefName: "release-please--branches--main",
            headSha: "rp1",
            baseRefName: "main",
            mergeable: "MERGEABLE",
            reviewDecision: "NONE",
            ciState: "SUCCESS",
            ciChecks: [],
            labels: [{ name: "autorelease: pending", color: "ededed" }],
            commentsCount: 0,
            additions: 10,
            deletions: 2,
            changedFiles: 2,
            createdAt: "2026-01-09T00:00:00.000Z",
            updatedAt: "2026-01-10T00:00:00.000Z",
          },
        ],
      }),
    );

    const queue = repo.getActionQueue({}, makeLiveState());
    expect(queue.dependabotPrs).toHaveLength(0);
    expect(queue.readyToMerge).toHaveLength(0);
    expect(queue.prsNeedingAttention).toHaveLength(0);
    expect(queue.readyToRelease).toHaveLength(1);
    expect(queue.readyToRelease[0]?.releaseStatus).toBe("release_pr_open");
    expect(queue.readyToRelease[0]?.releasePrs.map((p) => p.number)).toEqual([42]);

    const searched = repo.getActionQueue({ search: "release-please" }, makeLiveState());
    expect(searched.readyToRelease).toHaveLength(1);
    const searchedByNum = repo.getActionQueue({ search: "#42" }, makeLiveState());
    expect(searchedByNum.readyToRelease).toHaveLength(1);

    // Opt-out via detectReleasePrs: false
    const disabledRepo = new GhorbitRepository(db, { detectReleasePrs: false });
    expect(disabledRepo.getPullRequest("octocat/release-app", 42)).toMatchObject({
      isReleasePr: false,
      releaseAutomationTool: null,
    });
    const disabledQueue = disabledRepo.getActionQueue({}, makeLiveState());
    expect(disabledQueue.readyToRelease).toHaveLength(0);
    expect(disabledQueue.dependabotPrs.map((p) => p.number)).toEqual([42]);
  });

  it("supports pruneMissingRepos scoped by fullNames alongside scopedOwners", () => {
    const repo = setup();
    repo.upsertRepoSnapshot(makeSnapshot({ owner: "ext-org", name: "lib-a" }));
    repo.upsertRepoSnapshot(makeSnapshot({ owner: "ext-org", name: "lib-b" }));
    repo.upsertRepoSnapshot(makeSnapshot({ owner: "acme-org", name: "svc" }));
    repo.upsertRepoSnapshot(makeSnapshot({ owner: "acme-org", name: "failed-repo" }));
    repo.upsertRepoSnapshot(makeSnapshot({ owner: "acme-org", name: "stale-repo" }));

    const deleted = repo.pruneMissingRepos(
      ["acme-org/svc"],
      new Set(["acme-org"]),
      new Set(["ext-org/lib-a"]),
      new Set(["acme-org/failed-repo"]),
    );
    expect(deleted).toBe(2);
    expect(repo.getRepoByFullName("ext-org", "lib-a")).toBeNull();
    expect(repo.getRepoByFullName("ext-org", "lib-b")).not.toBeNull();
    expect(repo.getRepoByFullName("acme-org", "svc")).not.toBeNull();
    expect(repo.getRepoByFullName("acme-org", "failed-repo")).not.toBeNull();
    expect(repo.getRepoByFullName("acme-org", "stale-repo")).toBeNull();
  });
});
