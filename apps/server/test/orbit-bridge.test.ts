import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import type { AppConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { GhorbitRepository } from "../src/db/repository.js";
import {
  buildOrbitPrompt,
  OrbitBridge,
  resolveSafeWorkspacePath,
} from "../src/services/orbit-bridge.js";

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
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

  afterEach(async () => {
    for (const server of servers.splice(0)) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    for (const db of dbs.splice(0)) {
      db.close();
    }
  });

  function setupBridge(configOverrides: Partial<AppConfig> = {}) {
    const db = openDatabase(":memory:");
    dbs.push(db);
    const repo = new GhorbitRepository(db);
    const bridge = new OrbitBridge({ config: makeConfig(configOverrides), repo });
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
    expect(receivedFrames[1]).toBe("0/dependabot 9\r");

    expect(result.cloned).toBe(false);
    expect(result.orbitUrl).toBe("https://orbit.example.com");
    expect(result.dispatch.status).toBe("sent");
    expect(repo.listOrbitDispatches()).toHaveLength(1);
  });
});
