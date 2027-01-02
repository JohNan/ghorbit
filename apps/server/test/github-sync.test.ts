import os from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Octokit } from "@octokit/rest";
import type { AppConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { GhorbitRepository } from "../src/db/repository.js";
import { GitHubSyncService } from "../src/services/github-sync.js";

function makeRepoNode(name: string, owner = "octocat") {
  return {
    name,
    owner: { login: owner },
    description: "Test repo",
    url: `https://github.com/${owner}/${name}`,
    isPrivate: false,
    primaryLanguage: { name: "TypeScript" },
    repositoryTopics: { nodes: [] },
    defaultBranchRef: {
      name: "main",
      target: {
        oid: "abc1234",
        statusCheckRollup: { state: "SUCCESS" },
      },
    },
    pushedAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    squashMergeAllowed: true,
    mergeCommitAllowed: false,
    rebaseMergeAllowed: false,
    pullRequests: { nodes: [] },
    issues: { nodes: [] },
    releases: { nodes: [] },
  };
}

describe("GitHubSyncService", () => {
  const dbs: Array<{ close: () => void }> = [];

  afterEach(() => {
    for (const db of dbs.splice(0)) {
      db.close();
    }
  });

  it("nests repositories under viewer and persists paginated results", async () => {
    const config: AppConfig = {
      ghToken: "ghp_test_token",
      ghOrgs: [],
      ghOrgTokens: {},
      ghRepos: [],
      ghRepoTokens: {},
      detectReleasePrs: true,
      port: 3000,
      host: "127.0.0.1",
      dataDir: ":memory:",
      workspaceDir: os.tmpdir(),
      corsOrigins: [],
      syncIntervalMs: 180_000,
      orbitPollIntervalMs: 15_000,
    };

    const db = openDatabase(":memory:");
    dbs.push(db);
    const repo = new GhorbitRepository(db);

    const graphqlClient = vi
      .fn()
      .mockResolvedValueOnce({
        viewer: {
          login: "octocat",
          repositories: {
            pageInfo: { hasNextPage: true, endCursor: "cursor-1" },
            nodes: [makeRepoNode("alpha")],
          },
        },
        rateLimit: { remaining: 4999, resetAt: "2026-12-01T01:00:00.000Z", cost: 1 },
      })
      .mockResolvedValueOnce({
        viewer: {
          login: "octocat",
          repositories: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [makeRepoNode("beta")],
          },
        },
        rateLimit: { remaining: 4998, resetAt: "2026-12-01T01:00:00.000Z", cost: 1 },
      });

    const restClient = {
      repos: {
        getContent: vi.fn().mockRejectedValue({ status: 404 }),
        compareCommitsWithBasehead: vi.fn(),
      },
    } as unknown as Octokit;

    const service = new GitHubSyncService({
      config,
      repo,
      graphqlClient,
      restClient,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });

    await service.syncAll();

    expect(graphqlClient).toHaveBeenCalledTimes(2);
    const [firstQuery, firstVars] = graphqlClient.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    const [, secondVars] = graphqlClient.mock.calls[1] as [
      string,
      Record<string, unknown>,
    ];

    expect(firstVars).toEqual({ cursor: null });
    expect(secondVars).toEqual({ cursor: "cursor-1" });
    expect(firstQuery).toMatch(/viewer\s*\{\s*login\s+repositories\s*\(/);
    expect(firstQuery).toMatch(/repositories\s*\(\s*first:\s*8\b/);
    expect(firstQuery).not.toMatch(/viewer\s*\{\s*login\s*\}\s*repositories\s*\(/);
    expect(firstQuery).toContain("statusCheckRollup");
    expect(firstQuery).toContain('HEAD:.github/workflows');
    expect(firstQuery).not.toContain("CheckRun");
    expect(firstQuery).not.toContain("contexts(");

    expect(service.getOwner()).toBe("octocat");
    expect(repo.countRepos()).toBe(2);
    expect(repo.getRepoByName("alpha")).not.toBeNull();
    expect(repo.getRepoByName("beta")).not.toBeNull();

    const status = service.getStatus();
    expect(status.lastError).toBeNull();
    expect(status.lastSuccessAt).not.toBeNull();
  });

  it("continues with partial data when only statusCheckRollup is forbidden", async () => {
    const config: AppConfig = {
      ghToken: "ghp_test_token",
      ghOrgs: [],
      ghOrgTokens: {},
      ghRepos: [],
      ghRepoTokens: {},
      detectReleasePrs: true,
      port: 3000,
      host: "127.0.0.1",
      dataDir: ":memory:",
      workspaceDir: os.tmpdir(),
      corsOrigins: [],
      syncIntervalMs: 180_000,
      orbitPollIntervalMs: 15_000,
    };

    const db = openDatabase(":memory:");
    dbs.push(db);
    const repo = new GhorbitRepository(db);
    const warn = vi.fn();

    const partialError = {
      message: "Request failed due to following response errors",
      data: {
        viewer: {
          login: "octocat",
          repositories: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [makeRepoNode("gamma")],
          },
        },
        rateLimit: { remaining: 4990, resetAt: "2026-12-01T01:00:00.000Z", cost: 1 },
      },
      errors: [
        {
          type: "FORBIDDEN",
          path: [
            "viewer",
            "repositories",
            "nodes",
            0,
            "defaultBranchRef",
            "target",
            "statusCheckRollup",
          ],
          message: "Resource not accessible by personal access token",
        },
      ],
    };

    const graphqlClient = vi.fn().mockRejectedValueOnce(partialError);
    const restClient = {
      repos: {
        getContent: vi.fn().mockRejectedValue({ status: 404 }),
        compareCommitsWithBasehead: vi.fn(),
      },
    } as unknown as Octokit;

    const service = new GitHubSyncService({
      config,
      repo,
      graphqlClient,
      restClient,
      logger: { info: vi.fn(), warn, error: vi.fn() },
    });

    await service.syncAll();

    expect(repo.countRepos()).toBe(1);
    expect(repo.getRepoByName("gamma")).not.toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(service.getStatus().lastError).toBeNull();
    expect(service.getStatus().lastSuccessAt).not.toBeNull();
  });

  it("continues with partial data when nested statusCheckRollup context nodes are forbidden", async () => {
    const config: AppConfig = {
      ghToken: "ghp_test_token",
      ghOrgs: [],
      ghOrgTokens: {},
      ghRepos: [],
      ghRepoTokens: {},
      detectReleasePrs: true,
      port: 3000,
      host: "127.0.0.1",
      dataDir: ":memory:",
      workspaceDir: os.tmpdir(),
      corsOrigins: [],
      syncIntervalMs: 180_000,
      orbitPollIntervalMs: 15_000,
    };

    const db = openDatabase(":memory:");
    dbs.push(db);
    const repo = new GhorbitRepository(db);
    const warn = vi.fn();

    const prRepo = {
      ...makeRepoNode("delta"),
      pullRequests: {
        nodes: [
          {
            number: 12,
            title: "Add feature",
            body: null,
            url: "https://github.com/octocat/delta/pull/12",
            author: { login: "octocat" },
            isDraft: false,
            headRefName: "feat/test",
            headRefOid: "def5678",
            baseRefName: "main",
            mergeable: "MERGEABLE",
            reviewDecision: "APPROVED",
            additions: 10,
            deletions: 2,
            changedFiles: 1,
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:00:00.000Z",
            comments: { totalCount: 0 },
            labels: { nodes: [] },
            commits: {
              nodes: [
                {
                  commit: {
                    statusCheckRollup: {
                      state: "SUCCESS",
                      contexts: { nodes: [null] },
                    },
                  },
                },
              ],
            },
          },
        ],
      },
    };

    const partialError = {
      message: "Request failed due to following response errors",
      data: {
        viewer: {
          login: "octocat",
          repositories: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [prRepo],
          },
        },
        rateLimit: { remaining: 4989, resetAt: "2026-12-01T01:00:00.000Z", cost: 1 },
      },
      errors: [
        {
          type: "FORBIDDEN",
          path: [
            "viewer",
            "repositories",
            "nodes",
            0,
            "pullRequests",
            "nodes",
            0,
            "commits",
            "nodes",
            0,
            "commit",
            "statusCheckRollup",
            "contexts",
            "nodes",
            0,
          ],
          message: "Resource not accessible by personal access token",
        },
      ],
    };

    const graphqlClient = vi.fn().mockRejectedValueOnce(partialError);
    const restClient = {
      repos: {
        getContent: vi.fn().mockRejectedValue({ status: 404 }),
        compareCommitsWithBasehead: vi.fn(),
      },
    } as unknown as Octokit;

    const service = new GitHubSyncService({
      config,
      repo,
      graphqlClient,
      restClient,
      logger: { info: vi.fn(), warn, error: vi.fn() },
    });

    await service.syncAll();

    expect(repo.countRepos()).toBe(1);
    expect(repo.getRepoByName("delta")).not.toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(service.getStatus().lastError).toBeNull();
    expect(service.getStatus().lastSuccessAt).not.toBeNull();
  });

  it("fails sync on non-statusCheckRollup GraphQL forbidden errors", async () => {
    const config: AppConfig = {
      ghToken: "ghp_test_token",
      ghOrgs: [],
      ghOrgTokens: {},
      ghRepos: [],
      ghRepoTokens: {},
      detectReleasePrs: true,
      port: 3000,
      host: "127.0.0.1",
      dataDir: ":memory:",
      workspaceDir: os.tmpdir(),
      corsOrigins: [],
      syncIntervalMs: 180_000,
      orbitPollIntervalMs: 15_000,
    };

    const db = openDatabase(":memory:");
    dbs.push(db);
    const repo = new GhorbitRepository(db);

    const fatalError = Object.assign(new Error("Forbidden"), {
      data: {
        viewer: {
          login: "octocat",
        },
      },
      errors: [
        {
          type: "FORBIDDEN",
          path: ["viewer", "repositories"],
          message: "Resource not accessible by personal access token",
        },
      ],
    });

    const graphqlClient = vi.fn().mockRejectedValueOnce(fatalError);
    const restClient = {
      repos: {
        getContent: vi.fn().mockRejectedValue({ status: 404 }),
        compareCommitsWithBasehead: vi.fn(),
      },
    } as unknown as Octokit;

    const service = new GitHubSyncService({
      config,
      repo,
      graphqlClient,
      restClient,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });

    await service.syncAll();

    expect(repo.countRepos()).toBe(0);
    expect(service.getStatus().lastError).toContain("Forbidden");
  });

  it("syncs viewer and org targets with per-owner tokens via factories", async () => {
    const config: AppConfig = {
      ghToken: "ghp_viewer_tok",
      ghOrgs: ["acme-org", "octocat"],
      ghOrgTokens: { "acme-org": "ghp_acme_tok" },
      ghRepos: [],
      ghRepoTokens: {},
      detectReleasePrs: true,
      port: 3000,
      host: "127.0.0.1",
      dataDir: ":memory:",
      workspaceDir: os.tmpdir(),
      corsOrigins: [],
      syncIntervalMs: 180_000,
      orbitPollIntervalMs: 15_000,
    };

    const db = openDatabase(":memory:");
    dbs.push(db);
    const repo = new GhorbitRepository(db);

    const viewerGql = vi.fn().mockResolvedValue({
      viewer: {
        login: "octocat",
        repositories: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [makeRepoNode("shared-repo", "octocat")],
        },
      },
      rateLimit: { remaining: 4900, resetAt: "2026-12-01T01:00:00.000Z", cost: 1 },
    });
    const acmeGql = vi.fn().mockResolvedValue({
      repositoryOwner: {
        login: "acme-org",
        repositories: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [makeRepoNode("shared-repo", "acme-org")],
        },
      },
      rateLimit: { remaining: 4800, resetAt: "2026-12-01T02:00:00.000Z", cost: 1 },
    });

    const viewerRest = {
      repos: { getContent: vi.fn().mockRejectedValue({ status: 404 }) },
    } as unknown as Octokit;
    const acmeRest = {
      repos: { getContent: vi.fn().mockRejectedValue({ status: 404 }) },
    } as unknown as Octokit;

    const graphqlClientFactory = vi.fn((token: string) =>
      token === "ghp_acme_tok" ? acmeGql : viewerGql,
    );
    const restClientFactory = vi.fn((token: string) =>
      token === "ghp_acme_tok" ? acmeRest : viewerRest,
    );

    const service = new GitHubSyncService({
      config,
      repo,
      graphqlClientFactory,
      restClientFactory,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });

    await service.syncAll();

    // octocat was already synced via viewer so repositoryOwner was skipped for octocat.
    expect(viewerGql).toHaveBeenCalledTimes(1);
    expect(acmeGql).toHaveBeenCalledTimes(1);
    expect(repo.countRepos()).toBe(2);
    expect(repo.listOwners()).toEqual(["acme-org", "octocat"]);
    expect(service.getStatus().rateLimitRemaining).toBe(4800);
    expect(service.getStatus().rateLimitResetAt).toBe("2026-12-01T02:00:00.000Z");

    // syncRepo routes to the matching owner's client.
    acmeGql.mockResolvedValueOnce({
      repository: makeRepoNode("shared-repo", "acme-org"),
    });
    await service.syncRepo("shared-repo", "acme-org");
    expect(acmeGql).toHaveBeenCalledTimes(2);
    expect(viewerGql).toHaveBeenCalledTimes(1);
  });

  it("supports GH_TOKEN + GH_ORGS shared token and GH_OWNER org-only sync", async () => {
    const sharedConfig: AppConfig = {
      ghToken: "ghp_shared_tok",
      ghOrgs: ["acme-org"],
      ghOrgTokens: {},
      ghRepos: [],
      ghRepoTokens: {},
      detectReleasePrs: true,
      port: 3000,
      host: "127.0.0.1",
      dataDir: ":memory:",
      workspaceDir: os.tmpdir(),
      corsOrigins: [],
      syncIntervalMs: 180_000,
      orbitPollIntervalMs: 15_000,
    };

    const db1 = openDatabase(":memory:");
    dbs.push(db1);
    const repo1 = new GhorbitRepository(db1);
    const sharedGql = vi
      .fn()
      .mockResolvedValueOnce({
        viewer: {
          login: "octocat",
          repositories: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [makeRepoNode("viewer-app", "octocat")],
          },
        },
      })
      .mockResolvedValueOnce({
        repositoryOwner: {
          login: "acme-org",
          repositories: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [makeRepoNode("org-app", "acme-org")],
          },
        },
      });
    const fakeRest = {
      repos: { getContent: vi.fn().mockRejectedValue({ status: 404 }) },
    } as unknown as Octokit;

    const sharedService = new GitHubSyncService({
      config: sharedConfig,
      repo: repo1,
      graphqlClient: sharedGql,
      restClient: fakeRest,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    await sharedService.syncAll();
    expect(sharedGql).toHaveBeenCalledTimes(2);
    expect(repo1.countRepos()).toBe(2);

    // GH_OWNER org-only skips viewer query
    const orgOnlyConfig: AppConfig = {
      ghOwner: "acme-org",
      ghOrgs: [],
      ghOrgTokens: { "acme-org": "ghp_acme_only" },
      ghRepos: [],
      ghRepoTokens: {},
      detectReleasePrs: true,
      port: 3000,
      host: "127.0.0.1",
      dataDir: ":memory:",
      workspaceDir: os.tmpdir(),
      corsOrigins: [],
      syncIntervalMs: 180_000,
      orbitPollIntervalMs: 15_000,
    };
    const db2 = openDatabase(":memory:");
    dbs.push(db2);
    const repo2 = new GhorbitRepository(db2);
    const orgOnlyGql = vi.fn().mockResolvedValueOnce({
      repositoryOwner: {
        login: "acme-org",
        repositories: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [makeRepoNode("only-org-app", "acme-org")],
        },
      },
    });
    const orgOnlyService = new GitHubSyncService({
      config: orgOnlyConfig,
      repo: repo2,
      graphqlClientFactory: () => orgOnlyGql,
      restClientFactory: () => fakeRest,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    await orgOnlyService.syncAll();
    expect(orgOnlyGql).toHaveBeenCalledTimes(1);
    expect(orgOnlyGql.mock.calls[0]?.[0]).toContain("repositoryOwner");
    expect(repo2.getRepoByFullName("acme-org", "only-org-app")).not.toBeNull();
  });

  it("preserves cached repos of failed orgs, prunes succeeded owners, and redacts org tokens", async () => {
    const orgSecret = "ghp_secret_acme_org_token_999";
    const config: AppConfig = {
      ghToken: "ghp_viewer_tok",
      ghOrgs: ["acme-org"],
      ghOrgTokens: { "acme-org": orgSecret },
      ghRepos: [],
      ghRepoTokens: {},
      detectReleasePrs: true,
      port: 3000,
      host: "127.0.0.1",
      dataDir: ":memory:",
      workspaceDir: os.tmpdir(),
      corsOrigins: [],
      syncIntervalMs: 180_000,
      orbitPollIntervalMs: 15_000,
    };

    const db = openDatabase(":memory:");
    dbs.push(db);
    const repo = new GhorbitRepository(db);

    // Seed stale viewer repo and cached acme-org repo
    repo.upsertRepoSnapshot({
      name: "stale-viewer-repo",
      owner: "octocat",
      description: null,
      url: "https://github.com/octocat/stale-viewer-repo",
      isPrivate: false,
      primaryLanguage: null,
      topics: [],
      defaultBranch: "main",
      defaultBranchSha: "s1",
      defaultBranchCi: "NONE",
      allowedMergeMethods: ["squash"],
      pushedAt: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
      pullRequests: [],
      issues: [],
      releases: [],
    });
    repo.upsertRepoSnapshot({
      name: "cached-acme-repo",
      owner: "acme-org",
      description: null,
      url: "https://github.com/acme-org/cached-acme-repo",
      isPrivate: false,
      primaryLanguage: null,
      topics: [],
      defaultBranch: "main",
      defaultBranchSha: "s2",
      defaultBranchCi: "NONE",
      allowedMergeMethods: ["squash"],
      pushedAt: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
      pullRequests: [],
      issues: [],
      releases: [],
    });

    const viewerGql = vi.fn().mockResolvedValue({
      viewer: {
        login: "octocat",
        repositories: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [makeRepoNode("kept-viewer-repo", "octocat")],
        },
      },
    });
    const acmeGql = vi.fn().mockRejectedValue(new Error(`Bad credentials ${orgSecret}`));
    const fakeRest = {
      repos: { getContent: vi.fn().mockRejectedValue({ status: 404 }) },
    } as unknown as Octokit;

    const service = new GitHubSyncService({
      config,
      repo,
      graphqlClientFactory: (token) => (token === orgSecret ? acmeGql : viewerGql),
      restClientFactory: () => fakeRest,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });

    await service.syncAll();

    // Viewer succeeded -> stale viewer repo pruned, kept viewer repo stored
    expect(repo.getRepoByFullName("octocat", "stale-viewer-repo")).toBeNull();
    expect(repo.getRepoByFullName("octocat", "kept-viewer-repo")).not.toBeNull();
    // acme-org failed -> cached acme-org repo preserved!
    expect(repo.getRepoByFullName("acme-org", "cached-acme-repo")).not.toBeNull();

    const status = service.getStatus();
    expect(status.lastError).toContain("[REDACTED]");
    expect(status.lastError).not.toContain(orgSecret);
    expect(status.lastSuccessAt).not.toBeNull();
  });

  it("throws 503 when syncRepo targets an owner without a configured token", async () => {
    const config: AppConfig = {
      ghOrgs: ["acme-org"],
      ghOrgTokens: { "acme-org": "ghp_acme_token" },
      ghRepos: [],
      ghRepoTokens: {},
      detectReleasePrs: true,
      port: 3000,
      host: "127.0.0.1",
      dataDir: ":memory:",
      workspaceDir: os.tmpdir(),
      corsOrigins: [],
      syncIntervalMs: 180_000,
      orbitPollIntervalMs: 15_000,
    };

    const db = openDatabase(":memory:");
    dbs.push(db);
    const repo = new GhorbitRepository(db);

    const service = new GitHubSyncService({
      config,
      repo,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });

    await expect(service.syncRepo("repo", "unconfigured-org")).rejects.toMatchObject({
      status: 503,
    });
  });

  it("skips REST directory listing and compare calls for empty repos and missing workflowsDir", async () => {
    const config: AppConfig = {
      ghToken: "ghp_test_token",
      ghOrgs: [],
      ghOrgTokens: {},
      ghRepos: [],
      ghRepoTokens: {},
      detectReleasePrs: true,
      port: 3000,
      host: "127.0.0.1",
      dataDir: ":memory:",
      workspaceDir: os.tmpdir(),
      corsOrigins: [],
      syncIntervalMs: 180_000,
      orbitPollIntervalMs: 15_000,
    };

    const db = openDatabase(":memory:");
    dbs.push(db);
    const repo = new GhorbitRepository(db);

    const emptyRepo = {
      ...makeRepoNode("empty-repo"),
      defaultBranchRef: null,
      workflowsDir: null,
      releases: {
        nodes: [
          {
            databaseId: 1,
            id: "rel-1",
            tagName: "v1.0.0",
            tagCommit: null,
            name: "v1.0.0",
            description: null,
            isDraft: false,
            isPrerelease: false,
            url: "https://github.com/octocat/empty-repo/releases/tag/v1.0.0",
            createdAt: "2026-12-01T00:00:00.000Z",
            publishedAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:00:00.000Z",
          },
        ],
      },
    };
    const noWfRepo = {
      ...makeRepoNode("no-wf-repo"),
      workflowsDir: null,
    };

    const graphqlClient = vi.fn().mockResolvedValueOnce({
      viewer: {
        login: "octocat",
        repositories: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [emptyRepo, noWfRepo],
        },
      },
    });
    const getContent = vi.fn();
    const compareCommitsWithBasehead = vi.fn();
    const restClient = {
      repos: {
        getContent,
        compareCommitsWithBasehead,
      },
    } as unknown as Octokit;

    const service = new GitHubSyncService({
      config,
      repo,
      graphqlClient,
      restClient,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });

    await service.syncAll();

    expect(getContent).not.toHaveBeenCalled();
    expect(compareCommitsWithBasehead).not.toHaveBeenCalled();
    expect(repo.getRepoWorkflowsCache("octocat/no-wf-repo")?.workflowsSha).toBe("abc1234");
    expect(repo.getRepoWorkflowsCache("octocat/no-wf-repo")?.workflows).toEqual([]);
  });

  it("uses GraphQL workflowsDir entries without calling REST directory listing", async () => {
    const config: AppConfig = {
      ghToken: "ghp_test_token",
      ghOrgs: [],
      ghOrgTokens: {},
      ghRepos: [],
      ghRepoTokens: {},
      detectReleasePrs: true,
      port: 3000,
      host: "127.0.0.1",
      dataDir: ":memory:",
      workspaceDir: os.tmpdir(),
      corsOrigins: [],
      syncIntervalMs: 180_000,
      orbitPollIntervalMs: 15_000,
    };

    const db = openDatabase(":memory:");
    dbs.push(db);
    const repo = new GhorbitRepository(db);

    const wfRepo = {
      ...makeRepoNode("wf-repo"),
      workflowsDir: {
        entries: [
          { name: "release.yml", type: "blob" },
          { name: "README.md", type: "blob" },
          { name: "nested", type: "tree" },
        ],
      },
    };

    const workflowYaml = [
      "name: Release",
      "on:",
      "  workflow_dispatch:",
      "    inputs:",
      "      version:",
      "        description: Version tag",
      "        required: true",
      "        type: string",
    ].join("\n");

    const graphqlClient = vi.fn().mockResolvedValueOnce({
      viewer: {
        login: "octocat",
        repositories: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [wfRepo],
        },
      },
    });
    const getContent = vi.fn().mockResolvedValueOnce({
      data: {
        type: "file",
        content: Buffer.from(workflowYaml, "utf8").toString("base64"),
        html_url: "https://github.com/octocat/wf-repo/blob/main/.github/workflows/release.yml",
      },
    });
    const restClient = {
      repos: {
        getContent,
        compareCommitsWithBasehead: vi.fn(),
      },
    } as unknown as Octokit;

    const service = new GitHubSyncService({
      config,
      repo,
      graphqlClient,
      restClient,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });

    await service.syncAll();

    expect(getContent).toHaveBeenCalledTimes(1);
    expect(getContent).toHaveBeenCalledWith({
      owner: "octocat",
      repo: "wf-repo",
      path: ".github/workflows/release.yml",
      ref: "main",
    });
    const cached = repo.getRepoWorkflowsCache("octocat/wf-repo");
    expect(cached?.workflowsSha).toBe("abc1234");
    expect(cached?.workflows).toHaveLength(1);
    expect(cached?.workflows[0]?.fileName).toBe("release.yml");
    expect(cached?.workflows[0]?.name).toBe("Release");
    expect(cached?.workflows[0]?.url).toBe(
      "https://github.com/octocat/wf-repo/blob/main/.github/workflows/release.yml",
    );
  });

  it("syncs explicit GH_REPOS and repo-scoped tokens, skips already-fetched owner repos, and preserves failed repo cache", async () => {
    const extSecret = "ghp_ext_repo_secret_value_111";
    const config: AppConfig = {
      ghToken: "ghp_viewer_tok",
      ghOrgs: [],
      ghOrgTokens: {},
      ghRepos: [
        { owner: "octocat", name: "already-owned" },
        { owner: "ext-org", name: "collab-lib" },
      ],
      ghRepoTokens: {
        "ext-org/collab-lib": extSecret,
        "ext-org/broken-lib": "ghp_broken_repo_tok",
      },
      detectReleasePrs: true,
      port: 3000,
      host: "127.0.0.1",
      dataDir: ":memory:",
      workspaceDir: os.tmpdir(),
      corsOrigins: [],
      syncIntervalMs: 180_000,
      orbitPollIntervalMs: 15_000,
    };

    const db = openDatabase(":memory:");
    dbs.push(db);
    const repo = new GhorbitRepository(db);

    // Seed cached broken-lib repo so failure preserves it
    repo.upsertRepoSnapshot({
      name: "broken-lib",
      owner: "ext-org",
      description: null,
      url: "https://github.com/ext-org/broken-lib",
      isPrivate: false,
      primaryLanguage: null,
      topics: [],
      defaultBranch: "main",
      defaultBranchSha: "b1",
      defaultBranchCi: "NONE",
      allowedMergeMethods: ["squash"],
      pushedAt: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
      pullRequests: [],
      issues: [],
      releases: [],
    });

    const viewerGql = vi.fn().mockResolvedValue({
      viewer: {
        login: "octocat",
        repositories: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [makeRepoNode("already-owned", "octocat")],
        },
      },
    });
    const extGql = vi.fn().mockResolvedValue({
      repository: makeRepoNode("collab-lib", "ext-org"),
    });
    const brokenGql = vi
      .fn()
      .mockRejectedValue(new Error(`Repository error ${extSecret}`));
    const fakeRest = {
      repos: { getContent: vi.fn().mockRejectedValue({ status: 404 }) },
    } as unknown as Octokit;

    const service = new GitHubSyncService({
      config,
      repo,
      graphqlClientFactory: (token) => {
        if (token === extSecret) {
          return extGql;
        }
        if (token === "ghp_broken_repo_tok") {
          return brokenGql;
        }
        return viewerGql;
      },
      restClientFactory: () => fakeRest,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });

    await service.syncAll();

    // already-owned was skipped because viewer already returned it
    expect(viewerGql).toHaveBeenCalledTimes(1);
    expect(extGql).toHaveBeenCalledTimes(1);
    expect(extGql.mock.calls[0]?.[1]).toEqual({ owner: "ext-org", name: "collab-lib" });
    expect(brokenGql).toHaveBeenCalledTimes(1);

    expect(repo.getRepoByFullName("octocat", "already-owned")).not.toBeNull();
    expect(repo.getRepoByFullName("ext-org", "collab-lib")).not.toBeNull();
    expect(repo.getRepoByFullName("ext-org", "broken-lib")).not.toBeNull();

    const status = service.getStatus();
    expect(status.lastError).toContain("[REDACTED]");
    expect(status.lastError).not.toContain(extSecret);
    expect(status.lastSuccessAt).not.toBeNull();
  });

  it("detects release-automation PRs during sync and respects detectReleasePrs: false", async () => {
    const repoNodeWithReleasePr = {
      ...makeRepoNode("rp-app", "octocat"),
      pullRequests: {
        nodes: [
          {
            number: 99,
            title: "chore(main): release 3.0.0",
            body: null,
            url: "https://github.com/octocat/rp-app/pull/99",
            author: { login: "release-please[bot]" },
            isDraft: false,
            headRefName: "release-please--branches--main",
            headRefOid: "rp99",
            baseRefName: "main",
            mergeable: "MERGEABLE",
            reviewDecision: "NONE",
            additions: 5,
            deletions: 1,
            changedFiles: 2,
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:00:00.000Z",
            comments: { totalCount: 0 },
            labels: { nodes: [] },
            commits: { nodes: [] },
          },
        ],
      },
    };
    const fakeRest = {
      repos: { getContent: vi.fn().mockRejectedValue({ status: 404 }) },
    } as unknown as Octokit;

    // Enabled (default)
    const dbEnabled = openDatabase(":memory:");
    dbs.push(dbEnabled);
    const repoEnabled = new GhorbitRepository(dbEnabled, { detectReleasePrs: true });
    const serviceEnabled = new GitHubSyncService({
      config: {
        ghToken: "ghp_tok",
        ghOrgs: [],
        ghOrgTokens: {},
        ghRepos: [],
        ghRepoTokens: {},
        detectReleasePrs: true,
        port: 3000,
        host: "127.0.0.1",
        dataDir: ":memory:",
        workspaceDir: os.tmpdir(),
        corsOrigins: [],
        syncIntervalMs: 180_000,
        orbitPollIntervalMs: 15_000,
      },
      repo: repoEnabled,
      graphqlClient: vi.fn().mockResolvedValue({
        viewer: {
          login: "octocat",
          repositories: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [repoNodeWithReleasePr],
          },
        },
      }),
      restClient: fakeRest,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    await serviceEnabled.syncAll();
    expect(repoEnabled.getPullRequest("octocat/rp-app", 99)).toMatchObject({
      isReleasePr: true,
      releaseAutomationTool: "release-please",
    });

    // Disabled
    const dbDisabled = openDatabase(":memory:");
    dbs.push(dbDisabled);
    const repoDisabled = new GhorbitRepository(dbDisabled, { detectReleasePrs: false });
    const serviceDisabled = new GitHubSyncService({
      config: {
        ghToken: "ghp_tok",
        ghOrgs: [],
        ghOrgTokens: {},
        ghRepos: [],
        ghRepoTokens: {},
        detectReleasePrs: false,
        port: 3000,
        host: "127.0.0.1",
        dataDir: ":memory:",
        workspaceDir: os.tmpdir(),
        corsOrigins: [],
        syncIntervalMs: 180_000,
        orbitPollIntervalMs: 15_000,
      },
      repo: repoDisabled,
      graphqlClient: vi.fn().mockResolvedValue({
        viewer: {
          login: "octocat",
          repositories: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [repoNodeWithReleasePr],
          },
        },
      }),
      restClient: fakeRest,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    await serviceDisabled.syncAll();
    expect(repoDisabled.getPullRequest("octocat/rp-app", 99)).toMatchObject({
      isReleasePr: false,
      releaseAutomationTool: null,
    });
  });

  it("preserves cached explicit repo under an org that succeeded when the explicit fetch fails", async () => {
    const config: AppConfig = {
      ghOwner: "acme-org",
      ghOrgs: [],
      ghOrgTokens: { "acme-org": "ghp_acme_org_tok" },
      ghRepos: [{ owner: "acme-org", name: "private-tool" }],
      ghRepoTokens: { "acme-org/private-tool": "ghp_private_tool_tok" },
      detectReleasePrs: true,
      port: 3000,
      host: "127.0.0.1",
      dataDir: ":memory:",
      workspaceDir: os.tmpdir(),
      corsOrigins: [],
      syncIntervalMs: 180_000,
      orbitPollIntervalMs: 15_000,
    };

    const db = openDatabase(":memory:");
    dbs.push(db);
    const repo = new GhorbitRepository(db);

    // Seed cached explicit repo and a truly stale org repo
    for (const name of ["private-tool", "deleted-app"]) {
      repo.upsertRepoSnapshot({
        name,
        owner: "acme-org",
        description: null,
        url: `https://github.com/acme-org/${name}`,
        isPrivate: true,
        primaryLanguage: null,
        topics: [],
        defaultBranch: "main",
        defaultBranchSha: "sha0",
        defaultBranchCi: "NONE",
        allowedMergeMethods: ["squash"],
        pushedAt: null,
        updatedAt: "2026-01-01T00:00:00.000Z",
        pullRequests: [],
        issues: [],
        releases: [],
      });
    }

    const orgGql = vi.fn().mockResolvedValue({
      repositoryOwner: {
        login: "acme-org",
        repositories: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [makeRepoNode("public-app", "acme-org")],
        },
      },
    });
    const privateToolGql = vi.fn().mockRejectedValue(new Error("Transient 502 error"));
    const fakeRest = {
      repos: { getContent: vi.fn().mockRejectedValue({ status: 404 }) },
    } as unknown as Octokit;

    const service = new GitHubSyncService({
      config,
      repo,
      graphqlClientFactory: (token) =>
        token === "ghp_private_tool_tok" ? privateToolGql : orgGql,
      restClientFactory: () => fakeRest,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });

    await service.syncAll();

    expect(repo.getRepoByFullName("acme-org", "public-app")).not.toBeNull();
    expect(repo.getRepoByFullName("acme-org", "private-tool")).not.toBeNull();
    expect(repo.getRepoByFullName("acme-org", "deleted-app")).toBeNull();

    const latestRun = db
      .prepare("SELECT status FROM sync_runs ORDER BY id DESC LIMIT 1")
      .get() as { status: string } | undefined;
    expect(latestRun?.status).toBe("partial");
  });
});
