import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Octokit } from "@octokit/rest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { GhorbitRepository } from "../src/db/repository.js";
import { GitHubActionsService } from "../src/services/github-actions.js";
import { GitHubSyncService } from "../src/services/github-sync.js";
import { OrbitBridge } from "../src/services/orbit-bridge.js";

describe("createApp", () => {
  const dbs: Array<{ close: () => void }> = [];

  afterEach(() => {
    for (const db of dbs.splice(0)) {
      db.close();
    }
  });

  function setup(configOverrides: Partial<AppConfig> = {}) {
    const config: AppConfig = {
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
      ...configOverrides,
    };

    const db = openDatabase(":memory:");
    dbs.push(db);
    const repo = new GhorbitRepository(db);
    const syncService = new GitHubSyncService({ config, repo });
    vi.spyOn(syncService, "syncRepo").mockResolvedValue();
    const actionsService = new GitHubActionsService({ config, repo, syncService });
    const orbitBridge = new OrbitBridge({ config, repo });
    const app = createApp({ config, repo, syncService, actionsService, orbitBridge });

    repo.upsertRepoSnapshot({
      name: "sample-ha-integration",
      owner: "octocat",
      description: "Sample integration",
      url: "https://github.com/octocat/sample-ha-integration",
      isPrivate: false,
      primaryLanguage: "Python",
      topics: ["home-assistant"],
      defaultBranch: "main",
      defaultBranchSha: "head123",
      defaultBranchCi: "SUCCESS",
      allowedMergeMethods: ["squash"],
      pushedAt: "2026-01-10T00:00:00.000Z",
      updatedAt: "2026-01-10T00:00:00.000Z",
      pullRequests: [
        {
          number: 4,
          title: "Improve retries",
          body: "",
          url: "https://github.com/octocat/sample-ha-integration/pull/4",
          author: "octocat",
          isBot: false,
          isDependabot: false,
          isDraft: false,
          headRefName: "fix/retries",
          headSha: "prsha4",
          baseRefName: "main",
          mergeable: "MERGEABLE",
          reviewDecision: "NONE",
          ciState: "SUCCESS",
          ciChecks: [],
          labels: [],
          commentsCount: 0,
          additions: 12,
          deletions: 3,
          changedFiles: 1,
          createdAt: "2026-01-09T00:00:00.000Z",
          updatedAt: "2026-01-10T00:00:00.000Z",
        },
      ],
      issues: [],
      releases: [],
    });

    return { app, repo, orbitBridge };
  }

  it("serves health, queue, repos, and groups endpoints", async () => {
    const { app } = setup();

    const healthRes = await app.request("/api/health");
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; dbRepos: number; orbitEnabled: boolean };
    expect(health.ok).toBe(true);
    expect(health.dbRepos).toBe(1);
    expect(health.orbitEnabled).toBe(false);

    const queueRes = await app.request("/api/queue?groupId=home-assistant");
    expect(queueRes.status).toBe(200);
    const queue = (await queueRes.json()) as { readyToMerge: Array<{ number: number }> };
    expect(queue.readyToMerge.map((p) => p.number)).toEqual([4]);

    const reposRes = await app.request("/api/repos");
    expect(reposRes.status).toBe(200);
    const reposPayload = (await reposRes.json()) as { repos: Array<{ name: string }>; groups: unknown[] };
    expect(reposPayload.repos.map((r) => r.name)).toEqual(["sample-ha-integration"]);
    expect(reposPayload.groups.length).toBeGreaterThan(0);

    const groupsRes = await app.request("/api/groups");
    expect(groupsRes.status).toBe(200);
    const groupsPayload = (await groupsRes.json()) as { groups: Array<{ id: string }> };
    expect(groupsPayload.groups.some((g) => g.id === "home-assistant")).toBe(true);
  });

  it("handles snooze, unsnooze, and mark-seen endpoints", async () => {
    const { app } = setup();

    const snoozeRes = await app.request("/api/triage/snooze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetType: "pr",
        targetKey: "sample-ha-integration#pr-4",
        untilActivity: true,
      }),
    });
    expect(snoozeRes.status).toBe(200);

    let queue = (await (await app.request("/api/queue")).json()) as {
      readyToMerge: unknown[];
    };
    expect(queue.readyToMerge).toHaveLength(0);

    const unsnoozeRes = await app.request("/api/triage/snooze", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetType: "pr",
        targetKey: "sample-ha-integration#pr-4",
      }),
    });
    expect(unsnoozeRes.status).toBe(200);

    queue = (await (await app.request("/api/queue")).json()) as {
      readyToMerge: unknown[];
    };
    expect(queue.readyToMerge).toHaveLength(1);

    const seenRes = await app.request("/api/triage/mark-seen", { method: "POST" });
    expect(seenRes.status).toBe(200);
    const seen = (await seenRes.json()) as { ok: boolean; lastSeenAt: string };
    expect(seen.ok).toBe(true);
    expect(typeof seen.lastSeenAt).toBe("string");
  });

  it("returns 503 when Orbit dispatch is called while disabled", async () => {
    const { app } = setup();

    const res = await app.request("/api/orbit/dispatch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repo: "sample-ha-integration",
        action: "review_pr",
        targetType: "pr",
        targetNumber: 4,
      }),
    });
    expect(res.status).toBe(503);
  });

  it("validates branch refs and dispatches resolve_conflicts requests to OrbitBridge", async () => {
    const { app, orbitBridge } = setup({ orbitApiUrl: "http://127.0.0.1:7681" });
    const dispatchSpy = vi.spyOn(orbitBridge, "dispatch").mockResolvedValue({
      dispatch: {
        id: 1,
        repoName: "sample-ha-integration",
        targetType: "pr",
        targetNumber: 4,
        action: "resolve_conflicts",
        prompt: "Resolve merge conflicts on PR #4",
        cloned: false,
        status: "sent",
        error: null,
        orbitUrl: null,
        createdAt: "2026-01-10T00:00:00.000Z",
      },
      cloned: false,
      orbitUrl: null,
    });

    const okRes = await app.request("/api/orbit/dispatch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repo: "sample-ha-integration",
        action: "resolve_conflicts",
        targetType: "pr",
        targetNumber: 4,
        headRefName: "feat/fix",
        baseRefName: "main",
      }),
    });
    expect(okRes.status).toBe(200);
    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    expect(dispatchSpy).toHaveBeenCalledWith(
      {
        repo: "sample-ha-integration",
        action: "resolve_conflicts",
        targetType: "pr",
        targetNumber: 4,
        headRefName: "feat/fix",
        baseRefName: "main",
      },
      "octocat",
    );

    dispatchSpy.mockClear();

    const badRes = await app.request("/api/orbit/dispatch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repo: "sample-ha-integration",
        action: "resolve_conflicts",
        targetType: "pr",
        targetNumber: 4,
        headRefName: "feat/fix\nwhoami",
        baseRefName: "main",
      }),
    });
    expect(badRes.status).toBe(400);
    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  it("validates repo names and rejects unsafe input with 400", async () => {
    const { app } = setup();
    const res = await app.request("/api/repos/bad%20name!");
    expect(res.status).toBe(400);
  });

  it("enforces bearer auth and CSRF rejection", async () => {
    const { app } = setup({ ghorbitAuthToken: "server-token-123" });

    expect((await app.request("/api/health")).status).toBe(200);
    expect((await app.request("/api/queue")).status).toBe(401);
    expect(
      (
        await app.request("/api/queue", {
          headers: { Authorization: "Bearer server-token-123" },
        })
      ).status,
    ).toBe(200);

    const csrfBlocked = await app.request("http://localhost:3000/api/triage/mark-seen", {
      method: "POST",
      headers: { "Sec-Fetch-Site": "cross-site" },
    });
    expect(csrfBlocked.status).toBe(403);
  });

  it("skips human and failing bot PRs during bulk dependabot merge", async () => {
    const mergeSpy = vi.fn().mockResolvedValue({
      data: { merged: true, sha: "abc", message: "Merged" },
    });
    const fakeRest = {
      pulls: { merge: mergeSpy },
    } as unknown as Octokit;

    const config: AppConfig = {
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
    const syncService = new GitHubSyncService({ config, repo });
    vi.spyOn(syncService, "syncRepo").mockResolvedValue();
    const actionsService = new GitHubActionsService({
      config,
      repo,
      syncService,
      restClient: fakeRest,
    });
    const orbitBridge = new OrbitBridge({ config, repo });
    const app = createApp({ config, repo, syncService, actionsService, orbitBridge });

    repo.upsertRepoSnapshot({
      name: "sample-web-app",
      owner: "octocat",
      description: null,
      url: "https://github.com/octocat/sample-web-app",
      isPrivate: false,
      primaryLanguage: "TypeScript",
      topics: [],
      defaultBranch: "main",
      defaultBranchSha: "sha0",
      defaultBranchCi: "SUCCESS",
      allowedMergeMethods: ["squash"],
      pushedAt: "2026-01-10T00:00:00.000Z",
      updatedAt: "2026-01-10T00:00:00.000Z",
      pullRequests: [
        {
          number: 1,
          title: "Human PR",
          body: "",
          url: "https://github.com/octocat/sample-web-app/pull/1",
          author: "octocat",
          isBot: false,
          isDependabot: false,
          isDraft: false,
          headRefName: "feat/human",
          headSha: "s1",
          baseRefName: "main",
          mergeable: "MERGEABLE",
          reviewDecision: "NONE",
          ciState: "SUCCESS",
          ciChecks: [],
          labels: [],
          commentsCount: 0,
          additions: 1,
          deletions: 1,
          changedFiles: 1,
          createdAt: "2026-01-09T00:00:00.000Z",
          updatedAt: "2026-01-10T00:00:00.000Z",
        },
        {
          number: 2,
          title: "Failing bot PR",
          body: "",
          url: "https://github.com/octocat/sample-web-app/pull/2",
          author: "dependabot[bot]",
          isBot: true,
          isDependabot: true,
          isDraft: false,
          headRefName: "dep/fail",
          headSha: "s2",
          baseRefName: "main",
          mergeable: "MERGEABLE",
          reviewDecision: "NONE",
          ciState: "FAILURE",
          ciChecks: [],
          labels: [],
          commentsCount: 0,
          additions: 1,
          deletions: 1,
          changedFiles: 1,
          createdAt: "2026-01-09T00:00:00.000Z",
          updatedAt: "2026-01-10T00:00:00.000Z",
        },
        {
          number: 3,
          title: "Green bot PR",
          body: "",
          url: "https://github.com/octocat/sample-web-app/pull/3",
          author: "dependabot[bot]",
          isBot: true,
          isDependabot: true,
          isDraft: false,
          headRefName: "dep/ok",
          headSha: "s3",
          baseRefName: "main",
          mergeable: "MERGEABLE",
          reviewDecision: "NONE",
          ciState: "SUCCESS",
          ciChecks: [],
          labels: [],
          commentsCount: 0,
          additions: 1,
          deletions: 1,
          changedFiles: 1,
          createdAt: "2026-01-09T00:00:00.000Z",
          updatedAt: "2026-01-10T00:00:00.000Z",
        },
      ],
      issues: [],
      releases: [],
    });

    const res = await app.request("/api/dependabot/bulk-merge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [
          { repo: "sample-web-app", number: 1 },
          { repo: "sample-web-app", number: 2 },
          { repo: "sample-web-app", number: 3 },
        ],
      }),
    });

    expect(res.status).toBe(200);
    const payload = (await res.json()) as {
      results: Array<{ number: number; ok: boolean; error?: string }>;
    };
    expect(payload.results.map((r) => ({ number: r.number, ok: r.ok }))).toEqual([
      { number: 1, ok: false },
      { number: 2, ok: false },
      { number: 3, ok: true },
    ]);
    expect(mergeSpy).toHaveBeenCalledTimes(1);
    expect(mergeSpy).toHaveBeenCalledWith(
      expect.objectContaining({ pull_number: 3 }),
    );
  });

  it("maps upstream 4xx errors with secret redaction and validates approve body", async () => {
    const config: AppConfig = {
      ghOrgs: [],
      ghOrgTokens: {},
      ghRepos: [],
      ghRepoTokens: {},
      detectReleasePrs: true,
      port: 3000,
      host: "127.0.0.1",
      dataDir: ":memory:",
      workspaceDir: os.tmpdir(),
      ghToken: "ghp_super_secret_token_value",
      corsOrigins: [],
      syncIntervalMs: 180_000,
      orbitPollIntervalMs: 15_000,
    };
    const db = openDatabase(":memory:");
    dbs.push(db);
    const repo = new GhorbitRepository(db);
    const syncService = new GitHubSyncService({ config, repo });
    vi.spyOn(syncService, "syncRepo").mockResolvedValue();
    const actionsService = new GitHubActionsService({ config, repo, syncService });
    const orbitBridge = new OrbitBridge({ config, repo });
    vi.spyOn(actionsService, "closePr").mockRejectedValueOnce(
      Object.assign(new Error("Validation failed for ghp_super_secret_token_value"), {
        status: 422,
      }),
    );

    repo.upsertRepoSnapshot({
      name: "sample-web-app",
      owner: "octocat",
      description: null,
      url: "https://github.com/octocat/sample-web-app",
      isPrivate: false,
      primaryLanguage: "TypeScript",
      topics: [],
      defaultBranch: "main",
      defaultBranchSha: "sha0",
      defaultBranchCi: "SUCCESS",
      allowedMergeMethods: ["squash"],
      pushedAt: "2026-01-10T00:00:00.000Z",
      updatedAt: "2026-01-10T00:00:00.000Z",
      pullRequests: [],
      issues: [],
      releases: [],
    });

    const app = createApp({ config, repo, syncService, actionsService, orbitBridge });
    const errRes = await app.request("/api/repos/sample-web-app/prs/9/close", {
      method: "POST",
    });
    expect(errRes.status).toBe(422);
    const errBody = (await errRes.json()) as { error: string };
    expect(errBody.error).not.toContain("ghp_super_secret_token_value");
    expect(errBody.error).toContain("[REDACTED]");

    const badApprove = await app.request("/api/repos/sample-web-app/prs/9/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "x".repeat(70000) }),
    });
    expect(badApprove.status).toBe(400);
  });

  it("sets appropriate Cache-Control headers for static PWA assets", async () => {
    const tmpStatic = fs.mkdtempSync(path.join(os.tmpdir(), "ghorbit-static-"));
    try {
      fs.mkdirSync(path.join(tmpStatic, "assets"), { recursive: true });
      fs.writeFileSync(path.join(tmpStatic, "index.html"), "<html></html>");
      fs.writeFileSync(path.join(tmpStatic, "assets", "app-abc123.js"), "console.log(1);");
      fs.writeFileSync(path.join(tmpStatic, "sw.js"), "self.addEventListener('fetch',()=>{});");
      fs.writeFileSync(path.join(tmpStatic, "icon.svg"), "<svg></svg>");
      fs.writeFileSync(path.join(tmpStatic, "pwa-192x192.png"), "png");

      const { app } = setup({ staticDir: tmpStatic });

      const indexRes = await app.request("/");
      expect(indexRes.status).toBe(200);
      expect(indexRes.headers.get("cache-control")).toBe("no-cache");

      const swRes = await app.request("/sw.js");
      expect(swRes.status).toBe(200);
      expect(swRes.headers.get("cache-control")).toBe("no-cache");

      const iconRes = await app.request("/icon.svg");
      expect(iconRes.status).toBe(200);
      expect(iconRes.headers.get("cache-control")).toBe("no-cache");

      const pngRes = await app.request("/pwa-192x192.png");
      expect(pngRes.status).toBe(200);
      expect(pngRes.headers.get("cache-control")).toBe("no-cache");

      const assetRes = await app.request("/assets/app-abc123.js");
      expect(assetRes.status).toBe(200);
      expect(assetRes.headers.get("cache-control")).toBe(
        "public, max-age=31536000, immutable",
      );
    } finally {
      fs.rmSync(tmpStatic, { recursive: true, force: true });
    }
  });

  it("supports :owner/:repo routes, 409 ambiguity on legacy routes, owner filtering, and org token redaction", async () => {
    const orgSecret = "ghp_org_secret_never_leak_987";
    const mergeSpy = vi.fn().mockResolvedValue({
      data: { merged: true, sha: "m1", message: "Merged" },
    });
    const fakeRest = {
      pulls: {
        merge: mergeSpy,
        update: vi.fn().mockRejectedValue(
          Object.assign(new Error(`Failed with ${orgSecret}`), { status: 422 }),
        ),
      },
    } as unknown as Octokit;

    const config: AppConfig = {
      ghToken: "ghp_default_tok",
      ghOrgs: ["acme-org"],
      ghOrgTokens: { "acme-org": orgSecret },
      ghRepos: [],
      ghRepoTokens: {},
      detectReleasePrs: true,
      port: 3000,
      host: "127.0.0.1",
      dataDir: ":memory:",
      workspaceDir: os.tmpdir(),
      orbitApiUrl: "http://127.0.0.1:7681",
      corsOrigins: [],
      syncIntervalMs: 180_000,
      orbitPollIntervalMs: 15_000,
    };

    const db = openDatabase(":memory:");
    dbs.push(db);
    const repo = new GhorbitRepository(db);
    const syncService = new GitHubSyncService({ config, repo });
    vi.spyOn(syncService, "syncRepo").mockResolvedValue();
    const actionsService = new GitHubActionsService({
      config,
      repo,
      syncService,
      restClientFactory: () => fakeRest,
    });
    const orbitBridge = new OrbitBridge({ config, repo });
    const app = createApp({ config, repo, syncService, actionsService, orbitBridge });

    for (const owner of ["octocat", "acme-org"]) {
      repo.upsertRepoSnapshot({
        name: "shared-repo",
        owner,
        description: `${owner} repo`,
        url: `https://github.com/${owner}/shared-repo`,
        isPrivate: false,
        primaryLanguage: "TypeScript",
        topics: [],
        defaultBranch: "main",
        defaultBranchSha: "sha0",
        defaultBranchCi: "SUCCESS",
        allowedMergeMethods: ["squash"],
        pushedAt: "2026-01-10T00:00:00.000Z",
        updatedAt: "2026-01-10T00:00:00.000Z",
        pullRequests: [
          {
            number: 1,
            title: `Bump dep (${owner})`,
            body: "",
            url: `https://github.com/${owner}/shared-repo/pull/1`,
            author: "dependabot[bot]",
            isBot: true,
            isDependabot: true,
            isDraft: false,
            headRefName: "dependabot/npm/vite",
            headSha: "s1",
            baseRefName: "main",
            mergeable: "MERGEABLE",
            reviewDecision: "NONE",
            ciState: "SUCCESS",
            ciChecks: [],
            labels: [],
            commentsCount: 0,
            additions: 1,
            deletions: 1,
            changedFiles: 1,
            createdAt: "2026-01-09T00:00:00.000Z",
            updatedAt: "2026-01-10T00:00:00.000Z",
          },
        ],
        issues: [],
        releases: [],
      });
    }

    // Legacy route is ambiguous -> 409
    expect((await app.request("/api/repos/shared-repo")).status).toBe(409);

    // Canonical :owner/:repo routes succeed
    const acmeDetail = await app.request("/api/repos/acme-org/shared-repo");
    expect(acmeDetail.status).toBe(200);
    expect(((await acmeDetail.json()) as { repo: { fullName: string } }).repo.fullName).toBe(
      "acme-org/shared-repo",
    );

    const patchRes = await app.request("/api/repos/acme-org/shared-repo/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pinned: true }),
    });
    expect(patchRes.status).toBe(200);

    // Owner filtering & owners list
    const queueRes = await app.request("/api/queue?owner=acme-org");
    expect(queueRes.status).toBe(200);
    const queueBody = (await queueRes.json()) as {
      owners: string[];
      dependabotPrs: Array<{ repoOwner: string }>;
    };
    expect(queueBody.owners).toEqual(["acme-org", "octocat"]);
    expect(queueBody.dependabotPrs.map((p) => p.repoOwner)).toEqual(["acme-org"]);

    const reposRes = await app.request("/api/repos?owner=octocat");
    expect(reposRes.status).toBe(200);
    const reposBody = (await reposRes.json()) as {
      owners: string[];
      repos: Array<{ fullName: string }>;
    };
    expect(reposBody.owners).toEqual(["acme-org", "octocat"]);
    expect(reposBody.repos.map((r) => r.fullName)).toEqual(["octocat/shared-repo"]);

    // Org token redaction in upstream errors
    const errRes = await app.request("/api/repos/acme-org/shared-repo/prs/1/close", {
      method: "POST",
    });
    expect(errRes.status).toBe(422);
    const errJson = (await errRes.json()) as { error: string };
    expect(errJson.error).not.toContain(orgSecret);
    expect(errJson.error).toContain("[REDACTED]");

    // Bulk merge with mixed owners and an ambiguous item without owner
    const bulkRes = await app.request("/api/dependabot/bulk-merge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [
          { repo: "shared-repo", number: 1 },
          { owner: "octocat", repo: "shared-repo", number: 1 },
          { owner: "acme-org", repo: "shared-repo", number: 1 },
        ],
      }),
    });
    expect(bulkRes.status).toBe(200);
    const bulkJson = (await bulkRes.json()) as {
      results: Array<{ owner?: string; repo: string; ok: boolean }>;
    };
    expect(bulkJson.results).toEqual([
      expect.objectContaining({ repo: "shared-repo", ok: false }),
      expect.objectContaining({ owner: "octocat", repo: "shared-repo", ok: true }),
      expect.objectContaining({ owner: "acme-org", repo: "shared-repo", ok: true }),
    ]);
    expect(mergeSpy).toHaveBeenCalledTimes(2);

    // POST /api/orbit/dispatch honors explicit owner
    const dispatchSpy = vi.spyOn(orbitBridge, "dispatch").mockResolvedValue({
      dispatch: {
        id: 1,
        repoName: "shared-repo",
        repoOwner: "acme-org",
        targetType: "pr",
        targetNumber: 1,
        action: "review_pr",
        prompt: "/review PR #1",
        cloned: false,
        status: "sent",
        error: null,
        orbitUrl: null,
        createdAt: "2026-01-10T00:00:00.000Z",
      },
      cloned: false,
      orbitUrl: null,
    });
    const dispatchRes = await app.request("/api/orbit/dispatch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        owner: "acme-org",
        repo: "shared-repo",
        action: "review_pr",
        targetType: "pr",
        targetNumber: 1,
      }),
    });
    expect(dispatchRes.status).toBe(200);
    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ owner: "acme-org", repo: "shared-repo" }),
      "acme-org",
    );
  });

  it("rejects release-automation PRs in bulkMergeDependabot and selects repo-scoped tokens", async () => {
    const defaultMergeSpy = vi.fn().mockResolvedValue({
      data: { merged: true, sha: "d1", message: "Merged" },
    });
    const orgMergeSpy = vi.fn().mockResolvedValue({
      data: { merged: true, sha: "o1", message: "Merged" },
    });
    const repoMergeSpy = vi.fn().mockResolvedValue({
      data: { merged: true, sha: "r1", message: "Merged" },
    });

    const config: AppConfig = {
      ghToken: "ghp_default_tok",
      ghOrgs: ["ext-org"],
      ghOrgTokens: { "ext-org": "ghp_ext_org_tok" },
      ghRepos: [{ owner: "ext-org", name: "collab-lib" }],
      ghRepoTokens: { "ext-org/collab-lib": "ghp_ext_repo_tok" },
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
    const syncService = new GitHubSyncService({ config, repo });
    vi.spyOn(syncService, "syncRepo").mockResolvedValue();
    const actionsService = new GitHubActionsService({
      config,
      repo,
      syncService,
      restClientFactory: (token) =>
        ({
          pulls: {
            merge:
              token === "ghp_ext_repo_tok"
                ? repoMergeSpy
                : token === "ghp_ext_org_tok"
                  ? orgMergeSpy
                  : defaultMergeSpy,
          },
        }) as unknown as Octokit,
    });
    const orbitBridge = new OrbitBridge({ config, repo });
    const app = createApp({ config, repo, syncService, actionsService, orbitBridge });

    repo.upsertRepoSnapshot({
      name: "collab-lib",
      owner: "ext-org",
      description: null,
      url: "https://github.com/ext-org/collab-lib",
      isPrivate: false,
      primaryLanguage: "TypeScript",
      topics: [],
      defaultBranch: "main",
      defaultBranchSha: "sha0",
      defaultBranchCi: "SUCCESS",
      allowedMergeMethods: ["squash"],
      pushedAt: "2026-01-10T00:00:00.000Z",
      updatedAt: "2026-01-10T00:00:00.000Z",
      pullRequests: [
        {
          number: 10,
          title: "chore(main): release 1.4.0",
          body: "",
          url: "https://github.com/ext-org/collab-lib/pull/10",
          author: "release-please[bot]",
          isBot: true,
          isDependabot: false,
          isDraft: false,
          isReleasePr: true,
          releaseAutomationTool: "release-please",
          headRefName: "release-please--branches--main",
          headSha: "rp10",
          baseRefName: "main",
          mergeable: "MERGEABLE",
          reviewDecision: "NONE",
          ciState: "SUCCESS",
          ciChecks: [],
          labels: [],
          commentsCount: 0,
          additions: 5,
          deletions: 1,
          changedFiles: 2,
          createdAt: "2026-01-09T00:00:00.000Z",
          updatedAt: "2026-01-10T00:00:00.000Z",
        },
        {
          number: 11,
          title: "Bump dep",
          body: "",
          url: "https://github.com/ext-org/collab-lib/pull/11",
          author: "dependabot[bot]",
          isBot: true,
          isDependabot: true,
          isDraft: false,
          isReleasePr: false,
          releaseAutomationTool: null,
          headRefName: "dependabot/npm/zod",
          headSha: "dep11",
          baseRefName: "main",
          mergeable: "MERGEABLE",
          reviewDecision: "NONE",
          ciState: "SUCCESS",
          ciChecks: [],
          labels: [],
          commentsCount: 0,
          additions: 1,
          deletions: 1,
          changedFiles: 1,
          createdAt: "2026-01-09T00:00:00.000Z",
          updatedAt: "2026-01-10T00:00:00.000Z",
        },
      ],
      issues: [],
      releases: [],
    });

    const bulkRes = await app.request("/api/dependabot/bulk-merge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [
          { owner: "ext-org", repo: "collab-lib", number: 10 },
          { owner: "ext-org", repo: "collab-lib", number: 11 },
        ],
      }),
    });
    expect(bulkRes.status).toBe(200);
    const bulkBody = (await bulkRes.json()) as {
      results: Array<{ number: number; ok: boolean; error?: string }>;
    };
    expect(bulkBody.results).toEqual([
      {
        owner: "ext-org",
        repo: "collab-lib",
        number: 10,
        ok: false,
        error: "Skipped: PR is a release-automation PR",
      },
      {
        owner: "ext-org",
        repo: "collab-lib",
        number: 11,
        ok: true,
        method: "squash",
      },
    ]);
    expect(repoMergeSpy).toHaveBeenCalledTimes(1);
    expect(orgMergeSpy).not.toHaveBeenCalled();
    expect(defaultMergeSpy).not.toHaveBeenCalled();
  });
});
