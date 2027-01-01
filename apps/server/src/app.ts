import fs from "node:fs";
import path from "node:path";
import { type Context, Hono } from "hono";
import { ZodError, z } from "zod";
import {
  BulkMergeDependabotRequestSchema,
  CommentRequestSchema,
  CreateGroupRequestSchema,
  CreateReleaseRequestSchema,
  DispatchWorkflowRequestSchema,
  GROUP_ID_REGEX,
  type HealthResponse,
  IssueLabelsRequestSchema,
  MergePrRequestSchema,
  OrbitDispatchRequestSchema,
  PublishReleaseRequestSchema,
  RepoNameSchema,
  RepoOwnerSchema,
  RepoSettingsPatchSchema,
  SnoozeRequestSchema,
  UnsnoozeRequestSchema,
  UpdateGroupRequestSchema,
  WorkflowFileSchema,
} from "@ghorbit/shared";
import { type AppConfig, collectConfigSecrets } from "./config.js";
import type { GhorbitRepository, LiveOrbitState } from "./db/repository.js";
import {
  bearerAuthMiddleware,
  corsMiddleware,
  csrfMiddleware,
  HttpError,
  redactSecrets,
  securityHeadersMiddleware,
} from "./middleware/security.js";
import type { GitHubActionsService } from "./services/github-actions.js";
import type { GitHubSyncService } from "./services/github-sync.js";
import type { OrbitBridge } from "./services/orbit-bridge.js";

export const APP_VERSION = "0.1.0";

export interface AppDependencies {
  config: AppConfig;
  repo: GhorbitRepository;
  syncService: GitHubSyncService;
  actionsService: GitHubActionsService;
  orbitBridge: OrbitBridge;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

function parseRepoName(raw: string): string {
  const result = RepoNameSchema.safeParse(raw);
  if (!result.success || raw === "." || raw === "..") {
    throw new HttpError(400, "Invalid repository name");
  }
  return result.data;
}

function parseRepoOwner(raw: string): string {
  const result = RepoOwnerSchema.safeParse(raw);
  if (!result.success) {
    throw new HttpError(400, "Invalid repository owner");
  }
  return result.data;
}

function parseWorkflowFile(raw: string | undefined): string {
  const result = WorkflowFileSchema.safeParse(raw);
  if (!result.success) {
    throw new HttpError(400, "Invalid workflow filename");
  }
  return result.data;
}

function parseGroupId(raw: string): string {
  if (!GROUP_ID_REGEX.test(raw)) {
    throw new HttpError(400, "Invalid group ID");
  }
  return raw;
}

function parsePositiveInt(raw: string | undefined, label: string): number {
  if (!raw || !/^\d+$/.test(raw)) {
    throw new HttpError(400, `Invalid ${label}`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new HttpError(400, `Invalid ${label}`);
  }
  return value;
}

function parseVisibility(raw: string | undefined): "all" | "public" | "private" {
  if (raw === "public" || raw === "private" || raw === "all") {
    return raw;
  }
  return "all";
}

async function readJsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new HttpError(400, "Invalid JSON request body");
  }
}

async function readOptionalJsonBody(c: Context): Promise<unknown> {
  const text = await c.req.text();
  if (!text.trim()) {
    return {};
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "Invalid JSON request body");
  }
}

function resolveStaticAsset(staticRoot: string, requestPath: string): string | null {
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(requestPath);
  } catch {
    return null;
  }
  if (decodedPath.includes("\0")) {
    return null;
  }

  const normalizedRel = path.posix.normalize(decodedPath).replace(/^\/+/, "");
  const root = path.resolve(staticRoot);
  const candidate = path.resolve(root, normalizedRel || "index.html");

  if (candidate !== root && !candidate.startsWith(root + path.sep)) {
    return null;
  }

  try {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  } catch {
    return null;
  }
  return null;
}

const ApprovePrRequestSchema = z.object({
  body: z.string().max(65536).optional(),
});

const CLIENT_ERROR_STATUSES = new Set([400, 401, 403, 404, 405, 409, 422]);

function getCacheControl(requestPath: string, filePath: string): string {
  const normalized = requestPath.replace(/\\/g, "/");
  if (normalized.startsWith("/assets/")) {
    return "public, max-age=31536000, immutable";
  }
  const baseName = path.basename(filePath).toLowerCase();
  if (
    baseName === "index.html" ||
    baseName === "sw.js" ||
    baseName === "registersw.js" ||
    baseName === "manifest.webmanifest" ||
    baseName === "icon.svg" ||
    baseName === "icon-maskable.svg" ||
    baseName === "apple-touch-icon.png" ||
    baseName.startsWith("pwa-")
  ) {
    return "no-cache";
  }
  return "public, max-age=3600";
}

function extractUpstreamStatus(error: unknown): number | null {
  if (typeof error !== "object" || error === null || !("status" in error)) {
    return null;
  }
  const status = (error as { status: unknown }).status;
  return typeof status === "number" && Number.isInteger(status) ? status : null;
}

export function createApp(deps: AppDependencies): Hono {
  const { config, repo, syncService, actionsService, orbitBridge } = deps;
  const app = new Hono();

  const secrets = collectConfigSecrets(config);

  const getLiveOrbitState = (): LiveOrbitState => ({
    orbitSessions: orbitBridge.getSessionsMap(),
    orbitEnabled: orbitBridge.isEnabled(),
    orbitConnected: orbitBridge.isConnected(),
    orbitPublicUrl: orbitBridge.buildOrbitPublicUrl(""),
    localWorkspaceExists: (repoName: string, owner?: string) =>
      orbitBridge.workspaceExists(repoName, owner),
    resolveOrbitSession: (owner: string, repoName: string) =>
      orbitBridge.getSessionForRepo(owner, repoName),
  });

  app.use("*", securityHeadersMiddleware());
  app.use("*", corsMiddleware(config.corsOrigins));
  app.use("*", csrfMiddleware(config.corsOrigins, config.ghorbitAuthToken));
  app.use("*", bearerAuthMiddleware(config.ghorbitAuthToken));

  app.onError((error, c) => {
    if (error instanceof ZodError) {
      const firstIssue = error.issues[0];
      const message = firstIssue
        ? `${firstIssue.path.join(".") || "input"}: ${firstIssue.message}`
        : "Validation failed";
      return c.json({ error: message }, 400);
    }

    if (error instanceof HttpError) {
      const status = error.status as 400 | 401 | 403 | 404 | 405 | 409 | 422 | 500 | 502 | 503;
      return c.json({ error: redactSecrets(error.message, secrets) }, status);
    }

    const upstreamStatus = extractUpstreamStatus(error);
    const safeMessage = redactSecrets(
      error instanceof Error ? error.message : String(error),
      secrets,
    );
    if (upstreamStatus !== null && CLIENT_ERROR_STATUSES.has(upstreamStatus)) {
      return c.json(
        { error: safeMessage },
        upstreamStatus as 400 | 401 | 403 | 404 | 405 | 409 | 422,
      );
    }
    if (upstreamStatus !== null && upstreamStatus >= 500) {
      console.error(`[server] Upstream error (${upstreamStatus}): ${safeMessage}`);
      return c.json({ error: safeMessage || "Upstream service error" }, 502);
    }

    console.error(`[server] Unhandled error: ${safeMessage}`);
    return c.json({ error: "Internal server error" }, 500);
  });

  app.get("/api/health", (c) => {
    const payload: HealthResponse = {
      ok: true,
      version: APP_VERSION,
      sync: syncService.getStatus(),
      orbitEnabled: orbitBridge.isEnabled(),
      orbitConnected: orbitBridge.isConnected(),
      dbRepos: repo.countRepos(),
    };
    return c.json(payload);
  });

  app.get("/api/queue", (c) => {
    const groupId = c.req.query("groupId");
    const owner = c.req.query("owner");
    const visibility = parseVisibility(c.req.query("visibility"));
    const search = c.req.query("search");
    const includeSnoozed = c.req.query("includeSnoozed") === "true";

    const response = repo.getActionQueue(
      {
        group: groupId,
        owner,
        visibility,
        search,
        includeSnoozed,
      },
      {
        ...getLiveOrbitState(),
        syncStatus: syncService.getStatus(),
      },
    );
    return c.json(response);
  });

  app.get("/api/repos", (c) => {
    const groupId = c.req.query("groupId");
    const owner = c.req.query("owner");
    const visibility = parseVisibility(c.req.query("visibility"));
    const search = c.req.query("search");
    const includeMuted = c.req.query("includeMuted") === "true";

    const live = getLiveOrbitState();
    const repos = repo.listRepos(
      {
        group: groupId,
        owner,
        visibility,
        search,
        includeMuted,
      },
      live,
    );
    const groups = repo.listGroups();

    return c.json({
      repos,
      groups,
      owners: repo.listOwners(),
      orbitEnabled: live.orbitEnabled,
      orbitConnected: live.orbitConnected,
      orbitPublicUrl: live.orbitPublicUrl,
    });
  });

  const handleGetRepo = (c: Context, repoName: string, owner?: string) => {
    const detail = repo.getRepoDetail(repoName, getLiveOrbitState(), owner);
    if (!detail) {
      const label = owner ? `${owner}/${repoName}` : repoName;
      throw new HttpError(404, `Repository '${label}' not found`);
    }
    return c.json(detail);
  };

  app.get("/api/repos/:owner/:repo", (c) =>
    handleGetRepo(c, parseRepoName(c.req.param("repo")), parseRepoOwner(c.req.param("owner"))),
  );
  app.get("/api/repos/:repo", (c) => handleGetRepo(c, parseRepoName(c.req.param("repo"))));

  app.get("/api/groups", (c) => {
    return c.json({ groups: repo.listGroups() });
  });

  app.post("/api/groups", async (c) => {
    const body = CreateGroupRequestSchema.parse(await readJsonBody(c));
    const group = repo.createGroup(body);
    return c.json({ group }, 201);
  });

  app.patch("/api/groups/:id", async (c) => {
    const id = parseGroupId(c.req.param("id"));
    const body = UpdateGroupRequestSchema.parse(await readJsonBody(c));
    const group = repo.updateGroup(id, body);
    return c.json({ group });
  });

  app.delete("/api/groups/:id", (c) => {
    const id = parseGroupId(c.req.param("id"));
    repo.deleteGroup(id);
    return c.json({ ok: true });
  });

  const handleUpdateRepoSettings = async (c: Context, repoName: string, owner?: string) => {
    const body = RepoSettingsPatchSchema.parse(await readJsonBody(c));
    repo.updateRepoSettings(repoName, body, owner);
    const detail = repo.getRepoDetail(repoName, getLiveOrbitState(), owner);
    if (!detail) {
      const label = owner ? `${owner}/${repoName}` : repoName;
      throw new HttpError(404, `Repository '${label}' not found`);
    }
    return c.json({ repo: detail.repo });
  };

  app.patch("/api/repos/:owner/:repo/settings", (c) =>
    handleUpdateRepoSettings(
      c,
      parseRepoName(c.req.param("repo")),
      parseRepoOwner(c.req.param("owner")),
    ),
  );
  app.patch("/api/repos/:repo/settings", (c) =>
    handleUpdateRepoSettings(c, parseRepoName(c.req.param("repo"))),
  );

  app.post("/api/sync", async (c) => {
    if (!syncService.isConfigured()) {
      throw new HttpError(503, "GitHub token is not configured");
    }
    await syncService.syncAll();
    return c.json({ ok: true, sync: syncService.getStatus() });
  });

  const handleSyncRepo = async (c: Context, repoName: string, owner?: string) => {
    if (!syncService.isConfigured()) {
      throw new HttpError(503, "GitHub token is not configured");
    }
    await syncService.syncRepo(repoName, owner);
    return c.json({ ok: true, sync: syncService.getStatus() });
  };

  app.post("/api/sync/:owner/:repo", (c) =>
    handleSyncRepo(c, parseRepoName(c.req.param("repo")), parseRepoOwner(c.req.param("owner"))),
  );
  app.post("/api/sync/:repo", (c) => handleSyncRepo(c, parseRepoName(c.req.param("repo"))));

  const handleMergePr = async (c: Context, repoName: string, owner?: string) => {
    const prNumber = parsePositiveInt(c.req.param("number"), "PR number");
    const body = MergePrRequestSchema.parse(await readOptionalJsonBody(c));
    const result = await actionsService.mergePr(repoName, prNumber, body, { owner });
    return c.json(result);
  };
  app.post("/api/repos/:owner/:repo/prs/:number/merge", (c) =>
    handleMergePr(c, parseRepoName(c.req.param("repo")), parseRepoOwner(c.req.param("owner"))),
  );
  app.post("/api/repos/:repo/prs/:number/merge", (c) =>
    handleMergePr(c, parseRepoName(c.req.param("repo"))),
  );

  const handleUpdatePrBranch = async (c: Context, repoName: string, owner?: string) => {
    const prNumber = parsePositiveInt(c.req.param("number"), "PR number");
    const result = await actionsService.updatePrBranch(repoName, prNumber, owner);
    return c.json({ ok: true, message: result.message });
  };
  app.post("/api/repos/:owner/:repo/prs/:number/update-branch", (c) =>
    handleUpdatePrBranch(
      c,
      parseRepoName(c.req.param("repo")),
      parseRepoOwner(c.req.param("owner")),
    ),
  );
  app.post("/api/repos/:repo/prs/:number/update-branch", (c) =>
    handleUpdatePrBranch(c, parseRepoName(c.req.param("repo"))),
  );

  const handleRerunCi = async (c: Context, repoName: string, owner?: string) => {
    const prNumber = parsePositiveInt(c.req.param("number"), "PR number");
    const result = await actionsService.rerunFailedCi(repoName, prNumber, owner);
    return c.json({ ok: true, rerunCount: result.rerunCount });
  };
  app.post("/api/repos/:owner/:repo/prs/:number/rerun-ci", (c) =>
    handleRerunCi(c, parseRepoName(c.req.param("repo")), parseRepoOwner(c.req.param("owner"))),
  );
  app.post("/api/repos/:repo/prs/:number/rerun-ci", (c) =>
    handleRerunCi(c, parseRepoName(c.req.param("repo"))),
  );

  const handleClosePr = async (c: Context, repoName: string, owner?: string) => {
    const prNumber = parsePositiveInt(c.req.param("number"), "PR number");
    await actionsService.closePr(repoName, prNumber, owner);
    return c.json({ ok: true });
  };
  app.post("/api/repos/:owner/:repo/prs/:number/close", (c) =>
    handleClosePr(c, parseRepoName(c.req.param("repo")), parseRepoOwner(c.req.param("owner"))),
  );
  app.post("/api/repos/:repo/prs/:number/close", (c) =>
    handleClosePr(c, parseRepoName(c.req.param("repo"))),
  );

  const handleCommentPr = async (c: Context, repoName: string, owner?: string) => {
    const prNumber = parsePositiveInt(c.req.param("number"), "PR number");
    const body = CommentRequestSchema.parse(await readJsonBody(c));
    await actionsService.commentPr(repoName, prNumber, body.body, owner);
    return c.json({ ok: true });
  };
  app.post("/api/repos/:owner/:repo/prs/:number/comment", (c) =>
    handleCommentPr(c, parseRepoName(c.req.param("repo")), parseRepoOwner(c.req.param("owner"))),
  );
  app.post("/api/repos/:repo/prs/:number/comment", (c) =>
    handleCommentPr(c, parseRepoName(c.req.param("repo"))),
  );

  const handleApprovePr = async (c: Context, repoName: string, owner?: string) => {
    const prNumber = parsePositiveInt(c.req.param("number"), "PR number");
    const parsed = ApprovePrRequestSchema.parse(await readOptionalJsonBody(c));
    await actionsService.approvePr(repoName, prNumber, parsed.body, owner);
    return c.json({ ok: true });
  };
  app.post("/api/repos/:owner/:repo/prs/:number/approve", (c) =>
    handleApprovePr(c, parseRepoName(c.req.param("repo")), parseRepoOwner(c.req.param("owner"))),
  );
  app.post("/api/repos/:repo/prs/:number/approve", (c) =>
    handleApprovePr(c, parseRepoName(c.req.param("repo"))),
  );

  app.post("/api/dependabot/bulk-merge", async (c) => {
    const body = BulkMergeDependabotRequestSchema.parse(await readJsonBody(c));
    const results = await actionsService.bulkMergeDependabot(body);
    return c.json({ results });
  });

  const handleCloseIssue = async (c: Context, repoName: string, owner?: string) => {
    const issueNumber = parsePositiveInt(c.req.param("number"), "issue number");
    await actionsService.closeIssue(repoName, issueNumber, owner);
    return c.json({ ok: true });
  };
  app.post("/api/repos/:owner/:repo/issues/:number/close", (c) =>
    handleCloseIssue(c, parseRepoName(c.req.param("repo")), parseRepoOwner(c.req.param("owner"))),
  );
  app.post("/api/repos/:repo/issues/:number/close", (c) =>
    handleCloseIssue(c, parseRepoName(c.req.param("repo"))),
  );

  const handleReopenIssue = async (c: Context, repoName: string, owner?: string) => {
    const issueNumber = parsePositiveInt(c.req.param("number"), "issue number");
    await actionsService.reopenIssue(repoName, issueNumber, owner);
    return c.json({ ok: true });
  };
  app.post("/api/repos/:owner/:repo/issues/:number/reopen", (c) =>
    handleReopenIssue(c, parseRepoName(c.req.param("repo")), parseRepoOwner(c.req.param("owner"))),
  );
  app.post("/api/repos/:repo/issues/:number/reopen", (c) =>
    handleReopenIssue(c, parseRepoName(c.req.param("repo"))),
  );

  const handleCommentIssue = async (c: Context, repoName: string, owner?: string) => {
    const issueNumber = parsePositiveInt(c.req.param("number"), "issue number");
    const body = CommentRequestSchema.parse(await readJsonBody(c));
    await actionsService.commentIssue(repoName, issueNumber, body.body, owner);
    return c.json({ ok: true });
  };
  app.post("/api/repos/:owner/:repo/issues/:number/comment", (c) =>
    handleCommentIssue(
      c,
      parseRepoName(c.req.param("repo")),
      parseRepoOwner(c.req.param("owner")),
    ),
  );
  app.post("/api/repos/:repo/issues/:number/comment", (c) =>
    handleCommentIssue(c, parseRepoName(c.req.param("repo"))),
  );

  const handleSetIssueLabels = async (c: Context, repoName: string, owner?: string) => {
    const issueNumber = parsePositiveInt(c.req.param("number"), "issue number");
    const body = IssueLabelsRequestSchema.parse(await readJsonBody(c));
    await actionsService.setIssueLabels(repoName, issueNumber, body.labels, owner);
    return c.json({ ok: true });
  };
  app.put("/api/repos/:owner/:repo/issues/:number/labels", (c) =>
    handleSetIssueLabels(
      c,
      parseRepoName(c.req.param("repo")),
      parseRepoOwner(c.req.param("owner")),
    ),
  );
  app.put("/api/repos/:repo/issues/:number/labels", (c) =>
    handleSetIssueLabels(c, parseRepoName(c.req.param("repo"))),
  );

  const handleUpdateRelease = async (c: Context, repoName: string, owner?: string) => {
    const releaseId = parsePositiveInt(c.req.param("id"), "release ID");
    const body = PublishReleaseRequestSchema.parse(await readJsonBody(c));
    const release = await actionsService.updateOrPublishRelease(repoName, releaseId, body, owner);
    return c.json({ ok: true, release });
  };
  app.patch("/api/repos/:owner/:repo/releases/:id", (c) =>
    handleUpdateRelease(
      c,
      parseRepoName(c.req.param("repo")),
      parseRepoOwner(c.req.param("owner")),
    ),
  );
  app.patch("/api/repos/:repo/releases/:id", (c) =>
    handleUpdateRelease(c, parseRepoName(c.req.param("repo"))),
  );

  const handleCreateRelease = async (c: Context, repoName: string, owner?: string) => {
    const body = CreateReleaseRequestSchema.parse(await readJsonBody(c));
    const release = await actionsService.createRelease(repoName, body, owner);
    return c.json({ ok: true, release }, 201);
  };
  app.post("/api/repos/:owner/:repo/releases", (c) =>
    handleCreateRelease(
      c,
      parseRepoName(c.req.param("repo")),
      parseRepoOwner(c.req.param("owner")),
    ),
  );
  app.post("/api/repos/:repo/releases", (c) =>
    handleCreateRelease(c, parseRepoName(c.req.param("repo"))),
  );

  const handleDispatchWorkflow = async (c: Context, repoName: string, owner?: string) => {
    const fileName = parseWorkflowFile(c.req.param("file"));
    const body = DispatchWorkflowRequestSchema.parse(await readOptionalJsonBody(c));
    await actionsService.dispatchWorkflow(repoName, fileName, body, owner);
    return c.json({ ok: true });
  };
  app.post("/api/repos/:owner/:repo/workflows/:file/dispatch", (c) =>
    handleDispatchWorkflow(
      c,
      parseRepoName(c.req.param("repo")),
      parseRepoOwner(c.req.param("owner")),
    ),
  );
  app.post("/api/repos/:repo/workflows/:file/dispatch", (c) =>
    handleDispatchWorkflow(c, parseRepoName(c.req.param("repo"))),
  );

  const handleListWorkflowRuns = async (c: Context, repoName: string, owner?: string) => {
    const fileName = parseWorkflowFile(c.req.param("file"));
    const runs = await actionsService.listWorkflowRuns(repoName, fileName, owner);
    return c.json({ runs });
  };
  app.get("/api/repos/:owner/:repo/workflows/:file/runs", (c) =>
    handleListWorkflowRuns(
      c,
      parseRepoName(c.req.param("repo")),
      parseRepoOwner(c.req.param("owner")),
    ),
  );
  app.get("/api/repos/:repo/workflows/:file/runs", (c) =>
    handleListWorkflowRuns(c, parseRepoName(c.req.param("repo"))),
  );

  app.get("/api/orbit/sessions", (c) => {
    return c.json({
      orbitEnabled: orbitBridge.isEnabled(),
      orbitConnected: orbitBridge.isConnected(),
      sessions: orbitBridge.listSessions(),
    });
  });

  app.get("/api/orbit/dispatches", (c) => {
    const rawLimit = c.req.query("limit");
    const limit = rawLimit && /^\d+$/.test(rawLimit) ? Number(rawLimit) : 30;
    return c.json({ dispatches: repo.listOrbitDispatches(limit) });
  });

  app.post("/api/orbit/dispatch", async (c) => {
    if (!orbitBridge.isEnabled()) {
      throw new HttpError(503, "Orbit integration is disabled (ORBIT_API_URL not set)");
    }
    const body = OrbitDispatchRequestSchema.parse(await readJsonBody(c));
    const stored = body.owner
      ? repo.getRepoByFullName(body.owner, body.repo)
      : repo.getRepoByName(body.repo);
    const owner = stored?.owner ?? body.owner ?? syncService.getOwner() ?? config.ghOwner;
    if (!owner) {
      throw new HttpError(404, `Repository '${body.repo}' not found and GH_OWNER not resolved`);
    }
    const result = await orbitBridge.dispatch(body, owner);
    return c.json(result);
  });

  app.post("/api/triage/snooze", async (c) => {
    const body = SnoozeRequestSchema.parse(await readJsonBody(c));
    if (!body.until && !body.untilActivity) {
      throw new HttpError(400, "Either 'until' or 'untilActivity' must be provided");
    }
    repo.setSnooze({
      targetType: body.targetType,
      targetKey: body.targetKey,
      until: body.until ?? null,
      untilActivity: body.untilActivity === true,
    });
    return c.json({ ok: true });
  });

  app.delete("/api/triage/snooze", async (c) => {
    const body = UnsnoozeRequestSchema.parse(await readJsonBody(c));
    repo.clearSnooze(body.targetType, body.targetKey);
    return c.json({ ok: true });
  });

  app.post("/api/triage/mark-seen", (c) => {
    const lastSeenAt = repo.markAllSeen();
    return c.json({ ok: true, lastSeenAt });
  });

  if (config.staticDir) {
    const staticRoot = path.resolve(config.staticDir);
    app.get("*", async (c) => {
      if (c.req.path.startsWith("/api/")) {
        return c.json({ error: "Not found" }, 404);
      }

      const assetPath = resolveStaticAsset(staticRoot, c.req.path);
      if (assetPath) {
        const ext = path.extname(assetPath).toLowerCase();
        const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
        const bytes = await fs.promises.readFile(assetPath);
        return c.body(new Uint8Array(bytes), 200, {
          "Content-Type": contentType,
          "Cache-Control": getCacheControl(c.req.path, assetPath),
        });
      }

      const indexPath = path.join(staticRoot, "index.html");
      try {
        const html = await fs.promises.readFile(indexPath);
        return c.body(new Uint8Array(html), 200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache",
        });
      } catch {
        return c.json({ error: "Not found" }, 404);
      }
    });
  }

  app.notFound((c) => {
    return c.json({ error: "Not found" }, 404);
  });

  return app;
}
