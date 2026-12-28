import os from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Octokit } from "@octokit/rest";
import type { AppConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { GhorbitRepository } from "../src/db/repository.js";
import { GitHubSyncService } from "../src/services/github-sync.js";

function makeRepoNode(name: string) {
  return {
    name,
    owner: { login: "octocat" },
    description: "Test repo",
    url: `https://github.com/octocat/${name}`,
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
    expect(service.getStatus().lastError).toBe("Forbidden");
  });
});
