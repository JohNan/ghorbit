import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import WebSocket from "ws";
import {
  type OrbitDispatchRecord,
  type OrbitDispatchRequest,
  type OrbitSession,
  OrbitSessionSchema,
  REPO_NAME_REGEX,
} from "@ghorbit/shared";
import type { AppConfig } from "../config.js";
import type { GhorbitRepository } from "../db/repository.js";
import { HttpError, redactSecrets } from "../middleware/security.js";

const execFileAsync = promisify(execFile);

export function resolveSafeWorkspacePath(workspaceDir: string, repoName: string): string {
  if (
    !REPO_NAME_REGEX.test(repoName) ||
    repoName === "." ||
    repoName === ".." ||
    repoName.includes("/") ||
    repoName.includes("\\") ||
    repoName.includes("\0")
  ) {
    throw new HttpError(400, "Invalid repository name");
  }

  const root = path.resolve(workspaceDir);
  const resolved = path.resolve(root, repoName);
  if (!resolved.startsWith(root + path.sep)) {
    throw new HttpError(400, "Repository path escapes workspace root");
  }
  return resolved;
}

export function buildOrbitPrompt(req: OrbitDispatchRequest): string {
  const customPrompt = req.prompt?.trim();
  if (customPrompt) {
    return customPrompt;
  }

  switch (req.action) {
    case "review_pr": {
      if (!req.targetNumber) {
        throw new HttpError(400, "targetNumber is required for review_pr");
      }
      const urlPart = req.targetUrl ? ` (${req.targetUrl})` : "";
      const titlePart = req.targetTitle ? ` — ${req.targetTitle}` : "";
      return `/review PR #${req.targetNumber}${urlPart}${titlePart}`;
    }
    case "resolve_conflicts": {
      if (!req.targetNumber) {
        throw new HttpError(400, "targetNumber is required for resolve_conflicts");
      }
      const branchPart =
        req.headRefName && req.baseRefName
          ? ` (\`${req.headRefName}\` -> \`${req.baseRefName}\`)`
          : req.headRefName
            ? ` (branch \`${req.headRefName}\`)`
            : "";
      const titlePart = req.targetTitle ? ` — ${req.targetTitle}` : "";
      const urlPart = req.targetUrl ? ` (${req.targetUrl})` : "";
      return `Resolve merge conflicts on PR #${req.targetNumber}${branchPart}${titlePart}${urlPart}. Fetch the latest base and PR branches, resolve all merge conflicts cleanly while preserving both the PR's intent and upstream changes, verify with the repository's lint/typecheck/tests, and push the updated branch to update the PR.`;
    }
    case "dependabot_pr": {
      if (!req.targetNumber) {
        throw new HttpError(400, "targetNumber is required for dependabot_pr");
      }
      return `/dependabot ${req.targetNumber}`;
    }
    case "fix_issue": {
      if (!req.targetNumber) {
        throw new HttpError(400, "targetNumber is required for fix_issue");
      }
      const titlePart = req.targetTitle ? `: ${req.targetTitle}` : "";
      const urlPart = req.targetUrl ? `\nReference: ${req.targetUrl}` : "";
      return `Investigate GitHub issue #${req.targetNumber}${titlePart}.${urlPart}\nFormulate a minimal technical plan, implement the fix, and verify with the repository's tests.`;
    }
    case "custom": {
      throw new HttpError(400, "prompt is required for custom Orbit action");
    }
  }
}

export class OrbitBridge {
  private readonly config: AppConfig;
  private readonly repo: GhorbitRepository;
  private sessions = new Map<string, OrbitSession>();
  private connected = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(options: { config: AppConfig; repo: GhorbitRepository }) {
    this.config = options.config;
    this.repo = options.repo;
  }

  public isEnabled(): boolean {
    return Boolean(this.config.orbitApiUrl);
  }

  public isConnected(): boolean {
    return this.connected;
  }

  public getSessionsMap(): Map<string, OrbitSession> {
    return this.sessions;
  }

  public listSessions(): OrbitSession[] {
    return Array.from(this.sessions.values());
  }

  public buildOrbitPublicUrl(_repoName: string): string | null {
    if (!this.config.orbitPublicUrl) {
      return null;
    }
    return this.config.orbitPublicUrl.replace(/\/+$/, "");
  }

  public workspaceExists(repoName: string): boolean {
    try {
      const targetDir = resolveSafeWorkspacePath(this.config.workspaceDir, repoName);
      return fs.existsSync(targetDir) && fs.statSync(targetDir).isDirectory();
    } catch {
      return false;
    }
  }

  public start(): void {
    if (!this.isEnabled()) {
      return;
    }
    if (this.timer) {
      return;
    }
    void this.pollSessions();
    this.timer = setInterval(() => {
      void this.pollSessions();
    }, this.config.orbitPollIntervalMs);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {};
    if (this.config.orbitAuthToken) {
      headers.Authorization = `Bearer ${this.config.orbitAuthToken}`;
    }
    return headers;
  }

  public async pollSessions(): Promise<void> {
    if (!this.config.orbitApiUrl) {
      this.connected = false;
      this.sessions = new Map();
      return;
    }

    try {
      const response = await fetch(`${this.config.orbitApiUrl}/api/sessions`, {
        headers: this.buildHeaders(),
        signal: AbortSignal.timeout(3000),
      });

      if (!response.ok) {
        this.connected = false;
        return;
      }

      const payload: unknown = await response.json();
      const rawList = Array.isArray(payload)
        ? payload
        : typeof payload === "object" &&
            payload !== null &&
            "sessions" in payload &&
            Array.isArray((payload as { sessions: unknown }).sessions)
          ? (payload as { sessions: unknown[] }).sessions
          : [];

      const nextMap = new Map<string, OrbitSession>();
      for (const entry of rawList) {
        const parsed = OrbitSessionSchema.safeParse(entry);
        if (parsed.success) {
          nextMap.set(parsed.data.id, parsed.data);
        }
      }

      this.sessions = nextMap;
      this.connected = true;
    } catch {
      this.connected = false;
    }
  }

  public async ensureWorkspaceCloned(owner: string, repoName: string): Promise<boolean> {
    const targetDir = resolveSafeWorkspacePath(this.config.workspaceDir, repoName);
    if (fs.existsSync(targetDir) && fs.statSync(targetDir).isDirectory()) {
      return false;
    }

    if (!this.config.ghToken) {
      throw new HttpError(
        503,
        "Cannot clone missing workspace without GH_TOKEN configured",
      );
    }

    if (!REPO_NAME_REGEX.test(owner) || owner === "." || owner === "..") {
      throw new HttpError(400, "Invalid repository owner");
    }

    fs.mkdirSync(path.resolve(this.config.workspaceDir), { recursive: true });
    const basicAuth = Buffer.from(`x-access-token:${this.config.ghToken}`, "utf8").toString(
      "base64",
    );
    const cloneUrl = `https://github.com/${owner}/${repoName}.git`;

    try {
      await execFileAsync("git", ["clone", "--", cloneUrl, targetDir], {
        shell: false,
        timeout: 120_000,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: "0",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_COUNT: "1",
          GIT_CONFIG_KEY_0: "http.extraheader",
          GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basicAuth}`,
        },
      });
      return true;
    } catch (error) {
      const scrubbed = redactSecrets(
        error instanceof Error ? error.message : String(error),
        [this.config.ghToken, this.config.orbitAuthToken, this.config.ghorbitAuthToken],
      );
      throw new HttpError(502, `Git clone failed: ${scrubbed}`);
    }
  }

  public async sendPromptToOrbit(repoName: string, prompt: string): Promise<void> {
    if (!this.config.orbitApiUrl) {
      throw new HttpError(503, "Orbit integration is not configured");
    }

    const baseUrl = new URL(this.config.orbitApiUrl);
    baseUrl.protocol = baseUrl.protocol === "https:" ? "wss:" : "ws:";
    const basePath = baseUrl.pathname.replace(/\/+$/, "");
    baseUrl.pathname = `${basePath}/ws`;
    baseUrl.searchParams.set("arg", repoName);
    baseUrl.searchParams.append("arg", "agy");
    baseUrl.searchParams.set("sync", "1");

    const wsUrl = baseUrl.toString();
    const headers = this.buildHeaders();

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let promptSent = false;
      let settleTimer: NodeJS.Timeout | undefined;
      let closeTimer: NodeJS.Timeout | undefined;

      const cleanupTimers = () => {
        if (settleTimer) {
          clearTimeout(settleTimer);
          settleTimer = undefined;
        }
        if (closeTimer) {
          clearTimeout(closeTimer);
          closeTimer = undefined;
        }
      };

      const fail = (err: Error) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanupTimers();
        try {
          ws.terminate();
        } catch {
          // Ignore close errors during failure path.
        }
        reject(err);
      };

      const ws = new WebSocket(wsUrl, "tty", {
        headers,
        handshakeTimeout: 5000,
      });

      const sendPrompt = () => {
        if (promptSent || settled) {
          return;
        }
        promptSent = true;
        cleanupTimers();
        const frame = Buffer.concat([
          Buffer.from("0", "utf8"),
          Buffer.from(`${prompt}\r`, "utf8"),
        ]);
        ws.send(frame, (sendErr) => {
          if (sendErr) {
            fail(sendErr);
            return;
          }
          closeTimer = setTimeout(() => {
            if (settled) {
              return;
            }
            settled = true;
            cleanupTimers();
            try {
              ws.close(1000);
            } catch {
              // Ignore errors on final clean close.
            }
            resolve();
          }, 300);
        });
      };

      ws.once("error", (err) => {
        fail(err instanceof Error ? err : new Error(String(err)));
      });

      ws.once("open", () => {
        ws.send(
          JSON.stringify({ columns: 120, rows: 40, sync: true }),
          (resizeErr) => {
            if (resizeErr) {
              fail(resizeErr);
              return;
            }
            settleTimer = setTimeout(() => {
              sendPrompt();
            }, 1500);
          },
        );
      });

      ws.once("message", () => {
        sendPrompt();
      });

      ws.once("close", (code) => {
        if (!settled && !promptSent) {
          fail(new Error(`Orbit WebSocket closed before prompt was sent (code ${code})`));
        }
      });
    });
  }

  public async dispatch(
    req: OrbitDispatchRequest,
    owner: string,
  ): Promise<{ dispatch: OrbitDispatchRecord; cloned: boolean; orbitUrl: string | null }> {
    if (!this.isEnabled()) {
      throw new HttpError(503, "Orbit integration is disabled (ORBIT_API_URL not set)");
    }

    resolveSafeWorkspacePath(this.config.workspaceDir, req.repo);
    const prompt = buildOrbitPrompt(req);
    const orbitUrl = this.buildOrbitPublicUrl(req.repo);
    let cloned = false;

    try {
      cloned = await this.ensureWorkspaceCloned(owner, req.repo);
      await this.sendPromptToOrbit(req.repo, prompt);
      const record = this.repo.recordOrbitDispatch({
        repoName: req.repo,
        targetType: req.targetType ?? null,
        targetNumber: req.targetNumber ?? null,
        action: req.action,
        prompt,
        cloned,
        status: "sent",
        error: null,
        orbitUrl,
      });
      void this.pollSessions();
      return { dispatch: record, cloned, orbitUrl };
    } catch (error) {
      const message = redactSecrets(
        error instanceof Error ? error.message : String(error),
        [this.config.ghToken, this.config.orbitAuthToken, this.config.ghorbitAuthToken],
      );
      this.repo.recordOrbitDispatch({
        repoName: req.repo,
        targetType: req.targetType ?? null,
        targetNumber: req.targetNumber ?? null,
        action: req.action,
        prompt,
        cloned,
        status: "failed",
        error: message,
        orbitUrl,
      });
      if (error instanceof HttpError) {
        throw error;
      }
      throw new HttpError(502, `Orbit dispatch failed: ${message}`);
    }
  }
}
