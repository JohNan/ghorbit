import type * as ChildProcess from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocketServer } from "ws";
import type { AppConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { GhorbitRepository } from "../src/db/repository.js";
import {
  buildOrbitPrompt,
  OrbitBridge,
  type OrbitBridgeTimings,
  parseGitHubRepoFromRemoteUrl,
  resolveSafeWorkspacePath,
} from "../src/services/orbit-bridge.js";

const execFileMock = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof ChildProcess>();
  return {
    ...actual,
    execFile: (...args: unknown[]) => {
      if (execFileMock.getMockImplementation()) {
        return execFileMock(...args);
      }
      return actual.execFile(...(args as Parameters<typeof actual.execFile>));
    },
  };
});

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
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
    ...overrides,
  };
}

describe("OrbitBridge", () => {
  const servers: WebSocketServer[] = [];
  const tempDirs: string[] = [];
  const dbs: Array<{ close: () => void }> = [];

  const httpServers: http.Server[] = [];

  afterEach(async () => {
    execFileMock.mockReset();
    for (const server of servers.splice(0)) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    for (const server of httpServers.splice(0)) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    for (const db of dbs.splice(0)) {
      db.close();
    }
  });

  function setupBridge(configOverrides: Partial<AppConfig> = {}, timings?: OrbitBridgeTimings) {
    const db = openDatabase(":memory:");
    dbs.push(db);
    const repo = new GhorbitRepository(db);
    const bridge = new OrbitBridge({ config: makeConfig(configOverrides), repo, timings });
    return { bridge, repo };
  }

  it("reports disabled cleanly when ORBIT_API_URL is unset", async () => {
    const { bridge } = setupBridge();
    expect(bridge.isEnabled()).toBe(false);
    expect(bridge.isConnected()).toBe(false);
    await bridge.pollSessions();
    expect(bridge.listSessions()).toEqual([]);

    await expect(
      bridge.dispatch(
        {
          repo: "sample-web-app",
          action: "dependabot_pr",
          targetType: "pr",
          targetNumber: 42,
        },
        "octocat",
      ),
    ).rejects.toMatchObject({ status: 503 });
  });

  it("rejects path traversal and unsafe repository names", () => {
    const root = path.join(os.tmpdir(), "ghorbit-ws-test");
    expect(resolveSafeWorkspacePath(root, "sample-web-app")).toBe(
      path.join(path.resolve(root), "sample-web-app"),
    );
    expect(() => resolveSafeWorkspacePath(root, "..")).toThrow();
    expect(() => resolveSafeWorkspacePath(root, ".")).toThrow();
    expect(() => resolveSafeWorkspacePath(root, "../escape")).toThrow();
    expect(() => resolveSafeWorkspacePath(root, "nested/repo")).toThrow();
    expect(() => resolveSafeWorkspacePath(root, "bad\\repo")).toThrow();
  });

  it("builds structured prompts for Orbit actions", () => {
    expect(
      buildOrbitPrompt({
        repo: "sample-web-app",
        action: "review_pr",
        targetType: "pr",
        targetNumber: 7,
        targetTitle: "Add caching",
        targetUrl: "https://github.com/octocat/sample-web-app/pull/7",
      }),
    ).toBe("/review PR #7 (https://github.com/octocat/sample-web-app/pull/7) — Add caching");

    expect(
      buildOrbitPrompt({
        repo: "sample-web-app",
        action: "dependabot_pr",
        targetType: "pr",
        targetNumber: 15,
      }),
    ).toBe("/dependabot 15");

    const issuePrompt = buildOrbitPrompt({
      repo: "sample-web-app",
      action: "fix_issue",
      targetType: "issue",
      targetNumber: 3,
      targetTitle: "Crash on empty config",
      targetUrl: "https://github.com/octocat/sample-web-app/issues/3",
    });
    expect(issuePrompt).toContain("#3");
    expect(issuePrompt).toContain("Crash on empty config");

    expect(
      buildOrbitPrompt({
        repo: "sample-web-app",
        action: "custom",
        prompt: "Run audit checks",
      }),
    ).toBe("Run audit checks");

    expect(
      buildOrbitPrompt({
        repo: "sample-web-app",
        action: "review_pr",
        targetType: "pr",
        targetNumber: 7,
        prompt: "Edited /review prompt with extra focus on security",
      }),
    ).toBe("Edited /review prompt with extra focus on security");
  });

  it("builds resolve_conflicts prompts with branches, fallbacks, validation, and override", () => {
    const fullPrompt = buildOrbitPrompt({
      repo: "sample-web-app",
      action: "resolve_conflicts",
      targetType: "pr",
      targetNumber: 14,
      headRefName: "feat/conflict",
      baseRefName: "main",
      targetTitle: "Refactor parser",
      targetUrl: "https://github.com/octocat/sample-web-app/pull/14",
    });
    expect(fullPrompt).toContain("PR #14");
    expect(fullPrompt).toContain("`feat/conflict` -> `main`");
    expect(fullPrompt).toContain("Refactor parser");
    expect(fullPrompt).toContain("(https://github.com/octocat/sample-web-app/pull/14)");
    expect(fullPrompt).toContain("resolve all merge conflicts cleanly");
    expect(fullPrompt).not.toContain("\n");

    const fallbackPrompt = buildOrbitPrompt({
      repo: "sample-web-app",
      action: "resolve_conflicts",
      targetType: "pr",
      targetNumber: 14,
    });
    expect(fallbackPrompt).toBe(
      "Resolve merge conflicts on PR #14. Fetch the latest base and PR branches, resolve all merge conflicts cleanly while preserving both the PR's intent and upstream changes, verify with the repository's lint/typecheck/tests, and push the updated branch to update the PR.",
    );
    expect(fallbackPrompt).not.toContain("\n");
    expect(fallbackPrompt).not.toContain("undefined");
    expect(fallbackPrompt).not.toContain("()");

    try {
      buildOrbitPrompt({
        repo: "sample-web-app",
        action: "resolve_conflicts",
        targetType: "pr",
      });
      expect.unreachable("Expected buildOrbitPrompt to throw for missing targetNumber");
    } catch (error) {
      expect(error).toMatchObject({ status: 400 });
    }

    expect(
      buildOrbitPrompt({
        repo: "sample-web-app",
        action: "resolve_conflicts",
        targetType: "pr",
        targetNumber: 14,
        prompt: "  Rebase onto main and keep parser API intact  ",
      }),
    ).toBe("Rebase onto main and keep parser API intact");
  });

  it("dispatches resolve_conflicts prompt over WebSocket and persists action record", async () => {
    const receivedFrames: string[] = [];

    const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    servers.push(wss);

    await new Promise<void>((resolve) => wss.once("listening", () => resolve()));
    const address = wss.address() as AddressInfo;

    wss.on("connection", (ws) => {
      ws.on("message", (data) => {
        receivedFrames.push(data.toString("utf8"));
        if (receivedFrames.length === 1) {
          ws.send("1ready");
        }
      });
    });

    const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "ghorbit-orbit-"));
    tempDirs.push(workspaceDir);
    fs.mkdirSync(path.join(workspaceDir, "sample-web-app"));

    const { bridge, repo } = setupBridge({
      orbitApiUrl: `http://127.0.0.1:${address.port}`,
      orbitPublicUrl: "https://orbit.example.com",
      workspaceDir,
    });

    const result = await bridge.dispatch(
      {
        repo: "sample-web-app",
        action: "resolve_conflicts",
        targetType: "pr",
        targetNumber: 14,
        headRefName: "feat/conflict",
        baseRefName: "main",
        targetTitle: "Refactor parser",
      },
      "octocat",
    );

    expect(receivedFrames[1]?.startsWith("0")).toBe(true);
    expect(receivedFrames[1]?.endsWith("\r")).toBe(false);
    expect(receivedFrames[1]).toContain("Resolve merge conflicts on PR #14");
    expect(receivedFrames[1]).toContain("`feat/conflict` -> `main`");
    expect(receivedFrames[1]).toContain("Refactor parser");
    expect(receivedFrames[2]).toBe("0\r");

    expect(result.dispatch.action).toBe("resolve_conflicts");
    const persisted = repo.listOrbitDispatches();
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toMatchObject({
      repoName: "sample-web-app",
      targetType: "pr",
      targetNumber: 14,
      action: "resolve_conflicts",
      status: "sent",
    });
  });

  it("sends tty subprotocol, handshake JSON, and '0'-prefixed prompt frame over WebSocket", async () => {
    const receivedFrames: string[] = [];
    let receivedProtocol: string | undefined;
    let receivedUrl: string | undefined;
    let receivedAuth: string | undefined;

    const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    servers.push(wss);

    await new Promise<void>((resolve) => wss.once("listening", () => resolve()));
    const address = wss.address() as AddressInfo;

    wss.on("connection", (ws, req) => {
      receivedProtocol = ws.protocol;
      receivedUrl = req.url;
      receivedAuth = req.headers.authorization;
      ws.on("message", (data) => {
        const text = data.toString("utf8");
        receivedFrames.push(text);
        if (receivedFrames.length === 1) {
          ws.send("1ready");
        }
      });
    });

    const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "ghorbit-orbit-"));
    tempDirs.push(workspaceDir);
    fs.mkdirSync(path.join(workspaceDir, "sample-web-app"));

    const { bridge, repo } = setupBridge({
      orbitApiUrl: `http://127.0.0.1:${address.port}`,
      orbitPublicUrl: "https://orbit.example.com",
      orbitAuthToken: "orbit-secret",
      workspaceDir,
    });

    const result = await bridge.dispatch(
      {
        repo: "sample-web-app",
        action: "dependabot_pr",
        targetType: "pr",
        targetNumber: 9,
      },
      "octocat",
    );

    expect(receivedProtocol).toBe("tty");
    expect(receivedUrl).toContain("/ws?arg=sample-web-app&arg=agy&sync=1");
    expect(receivedAuth).toBe("Bearer orbit-secret");
    expect(receivedFrames[0]).toBe(JSON.stringify({ columns: 120, rows: 40, sync: true }));
    expect(receivedFrames[1]).toBe("0/dependabot 9");
    expect(receivedFrames[2]).toBe("0\r");

    expect(result.cloned).toBe(false);
    expect(result.orbitUrl).toBe("https://orbit.example.com/?workspace=sample-web-app");
    expect(bridge.buildOrbitPublicUrl("")).toBe("https://orbit.example.com");
    expect(result.dispatch.status).toBe("sent");
    expect(repo.listOrbitDispatches()).toHaveLength(1);
  });

  it("parses GitHub owner and repo names from HTTPS and SSH remote URLs", () => {
    expect(
      parseGitHubRepoFromRemoteUrl("https://github.com/example-owner/example-automations.git"),
    ).toEqual({
      owner: "example-owner",
      repo: "example-automations",
      ownerLower: "example-owner",
      repoLower: "example-automations",
    });

    expect(
      parseGitHubRepoFromRemoteUrl("https://x-access-token:secret@github.com/OrgName/Repo-Name.git"),
    ).toEqual({
      owner: "OrgName",
      repo: "Repo-Name",
      ownerLower: "orgname",
      repoLower: "repo-name",
    });

    expect(
      parseGitHubRepoFromRemoteUrl("git@github.com:example-owner/terminal-app.git"),
    ).toEqual({
      owner: "example-owner",
      repo: "terminal-app",
      ownerLower: "example-owner",
      repoLower: "terminal-app",
    });

    expect(
      parseGitHubRepoFromRemoteUrl("ssh://git@github.com/example-owner/infra-cli"),
    ).toEqual({
      owner: "example-owner",
      repo: "infra-cli",
      ownerLower: "example-owner",
      repoLower: "infra-cli",
    });

    expect(parseGitHubRepoFromRemoteUrl("https://gitlab.com/org/repo.git")).toBeNull();
    expect(parseGitHubRepoFromRemoteUrl("not a url")).toBeNull();
  });

  it("resolves differently named local workspaces and active Orbit sessions by git remote", async () => {
    const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "ghorbit-remote-"));
    tempDirs.push(workspaceDir);

    const haGitDir = path.join(workspaceDir, "ha", ".git");
    fs.mkdirSync(haGitDir, { recursive: true });
    fs.writeFileSync(
      path.join(haGitDir, "config"),
      '[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = https://github.com/example-owner/example-automations.git\n',
      "utf8",
    );

    let receivedUrl: string | undefined;
    const receivedFrames: string[] = [];

    const httpServer = http.createServer((req, res) => {
      if (req.url === "/api/sessions") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            sessions: [
              {
                id: "ha",
                running: true,
                agentState: "idle",
              },
            ],
          }),
        );
        return;
      }
      res.writeHead(404).end();
    });
    httpServers.push(httpServer);

    const wss = new WebSocketServer({ server: httpServer });
    servers.push(wss);
    wss.on("connection", (ws, req) => {
      receivedUrl = req.url;
      ws.on("message", (data) => {
        const text = data.toString("utf8");
        receivedFrames.push(text);
        if (receivedFrames.length === 1) {
          ws.send("1● idle | ha");
        }
      });
    });

    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
    const address = httpServer.address() as AddressInfo;

    const { bridge, repo } = setupBridge(
      {
        orbitApiUrl: `http://127.0.0.1:${address.port}`,
        orbitPublicUrl: "https://orbit.example.com",
        workspaceDir,
      },
      { warmSettleMs: 10, enterDelayMs: 10, closeDelayMs: 10 },
    );

    await bridge.pollSessions();

    expect(bridge.workspaceExists("example-automations")).toBe(true);
    expect(bridge.getSessionsMap().get("example-automations")?.id).toBe("ha");

    const result = await bridge.dispatch(
      {
        repo: "example-automations",
        action: "custom",
        prompt: "Check automations",
      },
      "example-owner",
    );

    expect(receivedUrl).toContain("/ws?arg=ha&arg=agy&sync=1");
    expect(receivedFrames[1]).toBe("0Check automations");
    expect(receivedFrames[2]).toBe("0\r");
    expect(result.cloned).toBe(false);
    expect(result.orbitUrl).toBe("https://orbit.example.com/?workspace=ha");
    expect(repo.listOrbitDispatches()[0]?.repoName).toBe("example-automations");
  });

  it("waits for agy readiness on cold sessions before sending prompt and Enter separately", async () => {
    const events: string[] = [];
    const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    servers.push(wss);

    await new Promise<void>((resolve) => wss.once("listening", () => resolve()));
    const address = wss.address() as AddressInfo;

    wss.on("connection", (ws) => {
      ws.on("message", (data) => {
        const text = data.toString("utf8");
        events.push(`recv:${text}`);
        if (text.startsWith("{")) {
          // Simulate Orbit sending sync-meta, boot noise, and starting title before idle.
          ws.send('3{"epoch":"e1","seq":0,"mode":"sync"}');
          ws.send("0Starting agy...\r\n");
          ws.send("1starting | cold-repo");
          setTimeout(() => {
            events.push("send:idle");
            ws.send("1● idle | cold-repo");
          }, 80);
        }
      });
    });

    const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "ghorbit-cold-"));
    tempDirs.push(workspaceDir);
    fs.mkdirSync(path.join(workspaceDir, "cold-repo"));

    const { bridge } = setupBridge(
      {
        orbitApiUrl: `http://127.0.0.1:${address.port}`,
        workspaceDir,
      },
      {
        coldSettleMs: 15,
        coldFallbackMs: 2000,
        enterDelayMs: 15,
        closeDelayMs: 15,
      },
    );

    await bridge.dispatch(
      {
        repo: "cold-repo",
        action: "custom",
        prompt: "Resolve conflicts",
      },
      "octocat",
    );

    const idleIdx = events.indexOf("send:idle");
    const promptIdx = events.indexOf("recv:0Resolve conflicts");
    const enterIdx = events.indexOf("recv:0\r");

    expect(idleIdx).toBeGreaterThanOrEqual(0);
    expect(promptIdx).toBeGreaterThan(idleIdx);
    expect(enterIdx).toBe(promptIdx + 1);
  });

  it("verifies git remote owner to prevent cross-owner workspace and session bleed", async () => {
    const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "ghorbit-owner-bleed-"));
    tempDirs.push(workspaceDir);

    const octoDir = path.join(workspaceDir, "shared-repo", ".git");
    fs.mkdirSync(octoDir, { recursive: true });
    fs.writeFileSync(
      path.join(octoDir, "config"),
      '[remote "origin"]\n\turl = https://github.com/octocat/shared-repo.git\n',
      "utf8",
    );

    const acmeDir = path.join(workspaceDir, "acme-org-shared-repo", ".git");
    fs.mkdirSync(acmeDir, { recursive: true });
    fs.writeFileSync(
      path.join(acmeDir, "config"),
      '[remote "origin"]\n\turl = git@github.com:acme-org/shared-repo.git\n',
      "utf8",
    );

    const httpServer = http.createServer((req, res) => {
      if (req.url === "/api/sessions") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            sessions: [{ id: "shared-repo", running: true, agentState: "idle" }],
          }),
        );
        return;
      }
      res.writeHead(404).end();
    });
    httpServers.push(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
    const address = httpServer.address() as AddressInfo;

    const { bridge } = setupBridge({
      orbitApiUrl: `http://127.0.0.1:${address.port}`,
      workspaceDir,
    });
    await bridge.pollSessions();

    expect(bridge.resolveWorkspaceName("shared-repo", "octocat")).toBe("shared-repo");
    expect(bridge.resolveWorkspaceName("shared-repo", "acme-org")).toBe("acme-org-shared-repo");
    expect(bridge.resolveWorkspaceName("shared-repo", "other-org")).toBeNull();
    expect(bridge.workspaceExists("shared-repo", "other-org")).toBe(false);

    expect(bridge.getSessionForRepo("octocat", "shared-repo")?.id).toBe("shared-repo");
    expect(bridge.getSessionForRepo("acme-org", "shared-repo")).toBeNull();
    expect(bridge.getSessionForRepo("other-org", "shared-repo")).toBeNull();
  });

  it("uses a collision-safe clone directory when direct repo dir belongs to another owner", async () => {
    const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "ghorbit-collision-"));
    tempDirs.push(workspaceDir);

    const octoDir = path.join(workspaceDir, "shared-repo", ".git");
    fs.mkdirSync(octoDir, { recursive: true });
    fs.writeFileSync(
      path.join(octoDir, "config"),
      '[remote "origin"]\n\turl = https://github.com/octocat/shared-repo.git\n',
      "utf8",
    );

    const { bridge, repo } = setupBridge({
      orbitApiUrl: "http://127.0.0.1:7681",
      ghOrgTokens: { "acme-org": "ghp_acme_clone_token" },
      ghOrgs: ["acme-org"],
      workspaceDir,
    });

    const cloneSpy = vi.spyOn(bridge, "ensureWorkspaceCloned").mockResolvedValue(true);
    const sendSpy = vi.spyOn(bridge, "sendPromptToOrbit").mockResolvedValue();

    const result = await bridge.dispatch(
      {
        repo: "shared-repo",
        owner: "acme-org",
        action: "custom",
        prompt: "Inspect repo",
      },
      "acme-org",
    );

    expect(cloneSpy).toHaveBeenCalledWith("acme-org", "shared-repo", "acme-org-shared-repo");
    expect(sendSpy).toHaveBeenCalledWith("acme-org-shared-repo", "Inspect repo");
    expect(result.cloned).toBe(true);
    expect(result.dispatch.repoOwner).toBe("acme-org");
    expect(repo.listOrbitDispatches()[0]?.repoOwner).toBe("acme-org");
  });

  it("requires an owner-specific token when cloning without default GH_TOKEN", async () => {
    const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "ghorbit-token-"));
    tempDirs.push(workspaceDir);

    const { bridge } = setupBridge({
      ghOrgs: ["acme-org"],
      ghOrgTokens: { "acme-org": "ghp_acme_only_token" },
      workspaceDir,
    });

    await expect(bridge.ensureWorkspaceCloned("other-org", "missing-repo")).rejects.toMatchObject({
      status: 503,
    });
  });

  it("throws 409 when target clone directory belongs to a different repository", async () => {
    const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "ghorbit-conflict-dir-"));
    tempDirs.push(workspaceDir);

    const conflictGitDir = path.join(workspaceDir, "acme-org-shared-app", ".git");
    fs.mkdirSync(conflictGitDir, { recursive: true });
    fs.writeFileSync(
      path.join(conflictGitDir, "config"),
      '[remote "origin"]\n\turl = https://github.com/other-org/other-repo.git\n',
      "utf8",
    );

    const { bridge } = setupBridge({
      ghOrgs: ["acme-org"],
      ghOrgTokens: { "acme-org": "ghp_acme_only_token" },
      workspaceDir,
    });

    await expect(
      bridge.ensureWorkspaceCloned("acme-org", "shared-app", "acme-org-shared-app"),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("uses repo-scoped token from ghRepoTokens when cloning a workspace", async () => {
    const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "ghorbit-repo-tok-"));
    tempDirs.push(workspaceDir);

    const repoToken = "ghp_repo_specific_clone_token";
    const expectedAuth = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${repoToken}`, "utf8").toString("base64")}`;

    let capturedEnv: Record<string, string | undefined> | undefined;
    execFileMock.mockImplementationOnce(
      (
        _cmd: string,
        _args: string[],
        options: { env?: Record<string, string | undefined> },
        callback: (err: Error | null, stdout: string, stderr: string) => void,
      ) => {
        capturedEnv = options.env;
        callback(null, "", "");
      },
    );

    const { bridge } = setupBridge({
      ghToken: "ghp_default_tok",
      ghOrgTokens: { "ext-org": "ghp_org_tok" },
      ghRepoTokens: { "ext-org/collab-lib": repoToken },
      ghRepos: [{ owner: "ext-org", name: "collab-lib" }],
      workspaceDir,
    });

    const cloned = await bridge.ensureWorkspaceCloned("ext-org", "collab-lib");
    expect(cloned).toBe(true);
    expect(capturedEnv?.GIT_CONFIG_VALUE_0).toBe(expectedAuth);
  });
});
