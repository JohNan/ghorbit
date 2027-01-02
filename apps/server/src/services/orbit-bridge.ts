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
  RepoOwnerSchema,
} from "@ghorbit/shared";
import {
  type AppConfig,
  collectConfigSecrets,
  resolveGitHubToken,
} from "../config.js";
import type { GhorbitRepository } from "../db/repository.js";
import { HttpError, redactSecrets } from "../middleware/security.js";

const execFileAsync = promisify(execFile);

const WORKSPACE_INDEX_TTL_MS = 10_000;
const BOOTING_AGENT_STATES = new Set(["starting", "initializing", "authenticating"]);
const OUTPUT_TAIL_MAX_CHARS = 4096;

function stripAnsiSequences(input: string): string {
  let out = "";
  let i = 0;
  while (i < input.length) {
    if (input.charCodeAt(i) === 0x1b && i + 1 < input.length) {
      const next = input[i + 1];
      if (next === "[") {
        i += 2;
        while (i < input.length) {
          const ch = input.charCodeAt(i);
          i += 1;
          if ((ch >= 0x41 && ch <= 0x5a) || (ch >= 0x61 && ch <= 0x7a)) {
            break;
          }
        }
        continue;
      }
      if (next === "]") {
        i += 2;
        while (i < input.length) {
          const ch = input.charCodeAt(i);
          if (ch === 0x07) {
            i += 1;
            break;
          }
          if (ch === 0x1b && input[i + 1] === "\\") {
            i += 2;
            break;
          }
          i += 1;
        }
        continue;
      }
    }
    out += input[i] ?? "";
    i += 1;
  }
  return out;
}

export interface ParsedGitHubRemote {
  owner: string;
  repo: string;
  ownerLower: string;
  repoLower: string;
}

export interface OrbitBridgeTimings {
  warmSettleMs?: number;
  coldSettleMs?: number;
  warmFallbackMs?: number;
  coldFallbackMs?: number;
  enterDelayMs?: number;
  closeDelayMs?: number;
}

interface WorkspaceIndex {
  scannedAtMs: number;
  byOwnerRepo: Map<string, string>;
  byRepoName: Map<string, string>;
  dirToRepo: Map<string, string>;
  dirToOwnerRepo: Map<string, ParsedGitHubRemote>;
}

const DEFAULT_TIMINGS: Required<OrbitBridgeTimings> = {
  warmSettleMs: 150,
  coldSettleMs: 300,
  warmFallbackMs: 1500,
  coldFallbackMs: 8000,
  enterDelayMs: 150,
  closeDelayMs: 300,
};

export function parseGitHubRepoFromRemoteUrl(rawUrl: string): ParsedGitHubRemote | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  let owner: string | undefined;
  let repo: string | undefined;

  const scpMatch = /^git@github\.com:([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(trimmed);
  if (scpMatch) {
    owner = scpMatch[1];
    repo = scpMatch[2];
  } else {
    try {
      const parsed = new URL(trimmed);
      if (parsed.hostname.toLowerCase() !== "github.com") {
        return null;
      }
      const segments = parsed.pathname
        .replace(/\/+$/, "")
        .split("/")
        .filter((s) => s.length > 0);
      if (segments.length !== 2) {
        return null;
      }
      const rawOwner = segments[0];
      const rawRepo = segments[1];
      if (!rawOwner || !rawRepo) {
        return null;
      }
      owner = rawOwner;
      repo = rawRepo.replace(/\.git$/i, "");
    } catch {
      return null;
    }
  }

  if (
    !owner ||
    !repo ||
    !REPO_NAME_REGEX.test(owner) ||
    !REPO_NAME_REGEX.test(repo) ||
    owner === "." ||
    owner === ".." ||
    repo === "." ||
    repo === ".."
  ) {
    return null;
  }

  return {
    owner,
    repo,
    ownerLower: owner.toLowerCase(),
    repoLower: repo.toLowerCase(),
  };
}

function readOriginRemoteFromGitDir(repoDir: string): string | null {
  const gitConfigPath = path.join(repoDir, ".git", "config");
  let content: string;
  try {
    if (!fs.statSync(gitConfigPath).isFile()) {
      return null;
    }
    content = fs.readFileSync(gitConfigPath, "utf8");
  } catch {
    return null;
  }

  let inOriginSection = false;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) {
      continue;
    }
    if (line.startsWith("[")) {
      inOriginSection = /^\[remote\s+"origin"\]$/i.test(line);
      continue;
    }
    if (inOriginSection) {
      const urlMatch = /^url\s*=\s*(.+)$/i.exec(line);
      if (urlMatch?.[1]) {
        return urlMatch[1].trim();
      }
    }
  }
  return null;
}

function extractTitleAgentState(rawTitle: string): string | null {
  const trimmed = rawTitle.trim();
  if (!trimmed) {
    return null;
  }
  const pipeIndex = trimmed.indexOf("|");
  const prefix = (pipeIndex > 0 ? trimmed.slice(0, pipeIndex) : trimmed).trim();
  if (!prefix) {
    return null;
  }
  const parts = prefix.split(/\s+/);
  const token = parts[parts.length - 1]?.toLowerCase();
  return token || null;
}

function isOutputReadyForPrompt(text: string): boolean {
  return text.includes("Antigravity CLI") && /(?:^|[\r\n])>\s/.test(text);
}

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
  private readonly timings: Required<OrbitBridgeTimings>;
  private sessions = new Map<string, OrbitSession>();
  private connected = false;
  private timer: NodeJS.Timeout | null = null;
  private workspaceIndex: WorkspaceIndex = {
    scannedAtMs: 0,
    byOwnerRepo: new Map(),
    byRepoName: new Map(),
    dirToRepo: new Map(),
    dirToOwnerRepo: new Map(),
  };

  constructor(options: {
    config: AppConfig;
    repo: GhorbitRepository;
    timings?: OrbitBridgeTimings;
  }) {
    this.config = options.config;
    this.repo = options.repo;
    this.timings = {
      ...DEFAULT_TIMINGS,
      ...options.timings,
    };
  }

  public isEnabled(): boolean {
    return Boolean(this.config.orbitApiUrl);
  }

  public isConnected(): boolean {
    return this.connected;
  }

  private refreshWorkspaceIndex(force: boolean = false): WorkspaceIndex {
    const now = Date.now();
    if (!force && this.workspaceIndex.scannedAtMs > 0 && now - this.workspaceIndex.scannedAtMs < WORKSPACE_INDEX_TTL_MS) {
      return this.workspaceIndex;
    }

    const byOwnerRepo = new Map<string, string>();
    const byRepoName = new Map<string, string>();
    const dirToRepo = new Map<string, string>();
    const dirToOwnerRepo = new Map<string, ParsedGitHubRemote>();

    try {
      const entries = fs.readdirSync(path.resolve(this.config.workspaceDir), {
        withFileTypes: true,
      });
      for (const entry of entries) {
        if (!entry.isDirectory()) {
          continue;
        }
        const dirName = entry.name;
        if (!REPO_NAME_REGEX.test(dirName) || dirName === "." || dirName === "..") {
          continue;
        }
        const dirPath = path.resolve(this.config.workspaceDir, dirName);
        const remoteUrl = readOriginRemoteFromGitDir(dirPath);
        if (!remoteUrl) {
          continue;
        }
        const parsed = parseGitHubRepoFromRemoteUrl(remoteUrl);
        if (!parsed) {
          continue;
        }
        const ownerRepoKey = `${parsed.ownerLower}/${parsed.repoLower}`;
        const existingOwnerRepo = byOwnerRepo.get(ownerRepoKey);
        if (!existingOwnerRepo || dirName === parsed.repo) {
          byOwnerRepo.set(ownerRepoKey, dirName);
        }
        const existingRepoName = byRepoName.get(parsed.repoLower);
        if (!existingRepoName || dirName === parsed.repo) {
          byRepoName.set(parsed.repoLower, dirName);
        }
        dirToRepo.set(dirName, parsed.repo);
        dirToOwnerRepo.set(dirName, parsed);
      }
    } catch {
      // Leave index empty if workspace directory does not exist or cannot be read.
    }

    this.workspaceIndex = {
      scannedAtMs: now,
      byOwnerRepo,
      byRepoName,
      dirToRepo,
      dirToOwnerRepo,
    };
    return this.workspaceIndex;
  }

  public resolveWorkspaceName(
    repoName: string,
    owner?: string,
    forceRefresh: boolean = false,
  ): string | null {
    let directDir: string;
    try {
      directDir = resolveSafeWorkspacePath(this.config.workspaceDir, repoName);
    } catch {
      return null;
    }

    const index = this.refreshWorkspaceIndex(forceRefresh);
    const repoLower = repoName.toLowerCase();
    const ownerLower = owner?.toLowerCase();

    if (ownerLower) {
      const ownerMatch = index.byOwnerRepo.get(`${ownerLower}/${repoLower}`);
      if (ownerMatch) {
        try {
          const candidatePath = resolveSafeWorkspacePath(this.config.workspaceDir, ownerMatch);
          if (fs.existsSync(candidatePath) && fs.statSync(candidatePath).isDirectory()) {
            return ownerMatch;
          }
        } catch {
          // Fall through to direct path check.
        }
      }
    }

    try {
      if (fs.existsSync(directDir) && fs.statSync(directDir).isDirectory()) {
        if (ownerLower) {
          let remote = index.dirToOwnerRepo.get(repoName);
          if (!remote) {
            const rawRemote = readOriginRemoteFromGitDir(directDir);
            remote = rawRemote ? parseGitHubRepoFromRemoteUrl(rawRemote) ?? undefined : undefined;
          }
          if (remote) {
            if (remote.ownerLower === ownerLower && remote.repoLower === repoLower) {
              return repoName;
            }
            return null;
          }
        }
        return repoName;
      }
    } catch {
      // Continue to repo-name fallback when owner is unset.
    }

    if (!ownerLower) {
      const matchedDir = index.byRepoName.get(repoLower);
      if (matchedDir) {
        try {
          const candidatePath = resolveSafeWorkspacePath(this.config.workspaceDir, matchedDir);
          if (fs.existsSync(candidatePath) && fs.statSync(candidatePath).isDirectory()) {
            return matchedDir;
          }
        } catch {
          return null;
        }
      }
    }

    return null;
  }

  public getSessionForRepo(owner: string, repoName: string): OrbitSession | null {
    const wsName = this.resolveWorkspaceName(repoName, owner, false);
    if (wsName) {
      return this.sessions.get(wsName) ?? null;
    }

    const directSession = this.sessions.get(repoName);
    if (directSession) {
      const index = this.refreshWorkspaceIndex(false);
      const remote = index.dirToOwnerRepo.get(repoName);
      if (
        !remote ||
        (remote.ownerLower === owner.toLowerCase() &&
          remote.repoLower === repoName.toLowerCase())
      ) {
        return directSession;
      }
    }

    return null;
  }

  public getSessionsMap(): Map<string, OrbitSession> {
    const index = this.refreshWorkspaceIndex(false);
    const mapped = new Map<string, OrbitSession>();
    for (const [sessionId, session] of this.sessions) {
      mapped.set(sessionId, session);
    }
    for (const [sessionId, session] of this.sessions) {
      const remote = index.dirToOwnerRepo.get(sessionId);
      if (remote) {
        const ownerRepoKey = `${remote.ownerLower}/${remote.repoLower}`;
        if (!mapped.has(ownerRepoKey)) {
          mapped.set(ownerRepoKey, session);
        }
      }
      const repoName = index.dirToRepo.get(sessionId);
      if (repoName && !mapped.has(repoName)) {
        mapped.set(repoName, session);
      }
    }
    return mapped;
  }

  public listSessions(): OrbitSession[] {
    return Array.from(this.sessions.values());
  }

  public buildOrbitPublicUrl(workspaceName?: string): string | null {
    if (!this.config.orbitPublicUrl) {
      return null;
    }
    const base = this.config.orbitPublicUrl.replace(/\/+$/, "");
    const cleanWorkspace = workspaceName?.trim();
    if (!cleanWorkspace) {
      return base;
    }
    try {
      const url = new URL(base);
      url.searchParams.set("workspace", cleanWorkspace);
      return url.toString();
    } catch {
      return base;
    }
  }

  public workspaceExists(repoName: string, owner?: string): boolean {
    return this.resolveWorkspaceName(repoName, owner) !== null;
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

  public async ensureWorkspaceCloned(
    owner: string,
    repoName: string,
    targetWorkspaceName?: string,
  ): Promise<boolean> {
    const parsedOwner = RepoOwnerSchema.safeParse(owner);
    if (!parsedOwner.success) {
      throw new HttpError(400, "Invalid repository owner");
    }

    const dirName = targetWorkspaceName ?? repoName;
    const targetDir = resolveSafeWorkspacePath(this.config.workspaceDir, dirName);
    if (fs.existsSync(targetDir) && fs.statSync(targetDir).isDirectory()) {
      const existingRemoteRaw = readOriginRemoteFromGitDir(targetDir);
      const existingRemote = existingRemoteRaw
        ? parseGitHubRepoFromRemoteUrl(existingRemoteRaw)
        : null;
      if (
        existingRemote &&
        (existingRemote.ownerLower !== parsedOwner.data.toLowerCase() ||
          existingRemote.repoLower !== repoName.toLowerCase())
      ) {
        throw new HttpError(
          409,
          `Workspace directory '${dirName}' belongs to a different repository (${existingRemote.owner}/${existingRemote.repo})`,
        );
      }
      return false;
    }

    const token = resolveGitHubToken(this.config, parsedOwner.data, repoName);
    if (!token) {
      throw new HttpError(
        503,
        `Cannot clone missing workspace without GitHub token configured for '${parsedOwner.data}/${repoName}'`,
      );
    }

    fs.mkdirSync(path.resolve(this.config.workspaceDir), { recursive: true });
    const basicAuth = Buffer.from(`x-access-token:${token}`, "utf8").toString("base64");
    const cloneUrl = `https://github.com/${parsedOwner.data}/${repoName}.git`;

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
        collectConfigSecrets(this.config),
      );
      throw new HttpError(502, `Git clone failed: ${scrubbed}`);
    }
  }

  public async sendPromptToOrbit(workspaceName: string, prompt: string): Promise<void> {
    if (!this.config.orbitApiUrl) {
      throw new HttpError(503, "Orbit integration is not configured");
    }

    const alreadyRunning = this.sessions.get(workspaceName)?.running === true;
    const settleDelayMs = alreadyRunning
      ? this.timings.warmSettleMs
      : this.timings.coldSettleMs;
    const fallbackDelayMs = alreadyRunning
      ? this.timings.warmFallbackMs
      : this.timings.coldFallbackMs;

    const baseUrl = new URL(this.config.orbitApiUrl);
    baseUrl.protocol = baseUrl.protocol === "https:" ? "wss:" : "ws:";
    const basePath = baseUrl.pathname.replace(/\/+$/, "");
    baseUrl.pathname = `${basePath}/ws`;
    baseUrl.searchParams.set("arg", workspaceName);
    baseUrl.searchParams.append("arg", "agy");
    baseUrl.searchParams.set("sync", "1");

    const wsUrl = baseUrl.toString();
    const headers = this.buildHeaders();

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let promptSent = false;
      let outputTail = "";
      let settleTimer: NodeJS.Timeout | undefined;
      let fallbackTimer: NodeJS.Timeout | undefined;
      let enterTimer: NodeJS.Timeout | undefined;
      let closeTimer: NodeJS.Timeout | undefined;

      const cleanupTimers = () => {
        if (settleTimer) {
          clearTimeout(settleTimer);
          settleTimer = undefined;
        }
        if (fallbackTimer) {
          clearTimeout(fallbackTimer);
          fallbackTimer = undefined;
        }
        if (enterTimer) {
          clearTimeout(enterTimer);
          enterTimer = undefined;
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
        const textFrame = Buffer.concat([
          Buffer.from("0", "utf8"),
          Buffer.from(prompt, "utf8"),
        ]);
        ws.send(textFrame, (sendErr) => {
          if (sendErr) {
            fail(sendErr);
            return;
          }
          enterTimer = setTimeout(() => {
            if (settled) {
              return;
            }
            ws.send(Buffer.from("0\r", "utf8"), (enterErr) => {
              if (enterErr) {
                fail(enterErr);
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
              }, this.timings.closeDelayMs);
            });
          }, this.timings.enterDelayMs);
        });
      };

      const scheduleReadySend = () => {
        if (promptSent || settled || settleTimer) {
          return;
        }
        settleTimer = setTimeout(() => {
          sendPrompt();
        }, settleDelayMs);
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
            fallbackTimer = setTimeout(() => {
              sendPrompt();
            }, fallbackDelayMs);
          },
        );
      });

      ws.on("message", (data) => {
        if (promptSent || settled) {
          return;
        }
        const buf = Buffer.isBuffer(data)
          ? data
          : Array.isArray(data)
            ? Buffer.concat(data)
            : Buffer.from(data);
        if (buf.length === 0) {
          return;
        }

        const cmd = buf[0];
        // Ignore prefs ('2') and sync-meta ('3') frames: they arrive before agy finishes booting.
        if (cmd === 0x32 || cmd === 0x33) {
          return;
        }

        if (cmd === 0x31) {
          const title = buf.subarray(1).toString("utf8");
          const state = extractTitleAgentState(title);
          if (state && !BOOTING_AGENT_STATES.has(state)) {
            scheduleReadySend();
          }
          return;
        }

        if (cmd === 0x30 || (cmd === 0x34 && buf.length > 9)) {
          const payload = cmd === 0x30 ? buf.subarray(1) : buf.subarray(9);
          const cleaned = stripAnsiSequences(payload.toString("utf8"));
          if (!cleaned) {
            return;
          }
          outputTail = (outputTail + cleaned).slice(-OUTPUT_TAIL_MAX_CHARS);
          if (alreadyRunning || isOutputReadyForPrompt(outputTail)) {
            scheduleReadySend();
          }
        }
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

    const directDir = resolveSafeWorkspacePath(this.config.workspaceDir, req.repo);
    const prompt = buildOrbitPrompt(req);
    let orbitUrl = this.buildOrbitPublicUrl(req.repo);
    let cloned = false;

    try {
      const existingWorkspace = this.resolveWorkspaceName(req.repo, owner, true);
      let workspaceName: string;
      if (existingWorkspace) {
        workspaceName = existingWorkspace;
        cloned = false;
      } else {
        workspaceName = fs.existsSync(directDir) ? `${owner}-${req.repo}` : req.repo;
        resolveSafeWorkspacePath(this.config.workspaceDir, workspaceName);
        orbitUrl = this.buildOrbitPublicUrl(workspaceName);
        cloned = await this.ensureWorkspaceCloned(owner, req.repo, workspaceName);
        this.refreshWorkspaceIndex(true);
      }
      orbitUrl = this.buildOrbitPublicUrl(workspaceName);

      await this.sendPromptToOrbit(workspaceName, prompt);
      const record = this.repo.recordOrbitDispatch({
        repoName: req.repo,
        repoOwner: owner,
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
        collectConfigSecrets(this.config),
      );
      this.repo.recordOrbitDispatch({
        repoName: req.repo,
        repoOwner: owner,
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
