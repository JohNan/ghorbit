import { graphql as defaultGraphql } from "@octokit/graphql";
import { Octokit } from "@octokit/rest";
import {
  type CiCheck,
  type CiState,
  type CommitSummary,
  isBotLogin,
  isDependabotLogin,
  type Label,
  type MergeableState,
  type MergeMethod,
  type ReleaseWorkflow,
  type ReviewDecision,
  WORKFLOW_FILE_REGEX,
} from "@ghorbit/shared";
import type { AppConfig } from "../config.js";
import type {
  GhorbitRepository,
  RepoSnapshot,
  RepoSnapshotIssue,
  RepoSnapshotPr,
  RepoSnapshotRelease,
} from "../db/repository.js";
import { redactSecrets } from "../middleware/security.js";
import {
  isCandidateReleaseWorkflow,
  parseReleaseWorkflowYaml,
} from "./workflow-parser.js";

export type GraphqlClient = (
  query: string,
  parameters?: Record<string, unknown>,
) => Promise<unknown>;

interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

const defaultLogger: Logger = {
  info: (msg) => console.log(`[sync] ${msg}`),
  warn: (msg) => console.warn(`[sync] ${msg}`),
  error: (msg) => console.error(`[sync] ${msg}`),
};

const REPO_SELECTION_FIELDS = `
  name
  owner { login }
  description
  url
  isPrivate
  primaryLanguage { name }
  repositoryTopics(first: 15) {
    nodes {
      topic { name }
    }
  }
  defaultBranchRef {
    name
    target {
      ... on Commit {
        oid
        statusCheckRollup {
          state
        }
      }
    }
  }
  pushedAt
  updatedAt
  squashMergeAllowed
  mergeCommitAllowed
  rebaseMergeAllowed
  pullRequests(states: OPEN, first: 50, orderBy: { field: UPDATED_AT, direction: DESC }) {
    nodes {
      number
      title
      body
      url
      author { login }
      isDraft
      headRefName
      headRefOid
      baseRefName
      mergeable
      reviewDecision
      additions
      deletions
      changedFiles
      createdAt
      updatedAt
      comments { totalCount }
      labels(first: 20) {
        nodes { name color }
      }
      commits(last: 1) {
        nodes {
          commit {
            statusCheckRollup {
              state
              contexts(first: 30) {
                nodes {
                  ... on CheckRun {
                    name
                    status
                    conclusion
                    detailsUrl
                  }
                  ... on StatusContext {
                    context
                    state
                    targetUrl
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  issues(states: OPEN, first: 50, orderBy: { field: UPDATED_AT, direction: DESC }) {
    nodes {
      number
      title
      body
      url
      author { login }
      labels(first: 20) {
        nodes { name color }
      }
      comments { totalCount }
      createdAt
      updatedAt
    }
  }
  releases(first: 10, orderBy: { field: CREATED_AT, direction: DESC }) {
    nodes {
      databaseId
      id
      tagName
      tagCommit { oid }
      name
      description
      isDraft
      isPrerelease
      url
      createdAt
      publishedAt
      updatedAt
    }
  }
`;

const LIST_REPOS_QUERY = `
query ListOwnedRepos($cursor: String) {
  viewer {
    login
    repositories(
      first: 8
      ownerAffiliations: OWNER
      isFork: false
      isArchived: false
      orderBy: { field: PUSHED_AT, direction: DESC }
      after: $cursor
    ) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        ${REPO_SELECTION_FIELDS}
      }
    }
  }
  rateLimit {
    remaining
    resetAt
    cost
  }
}
`;

const SINGLE_REPO_QUERY = `
query SingleRepo($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    ${REPO_SELECTION_FIELDS}
  }
  rateLimit {
    remaining
    resetAt
    cost
  }
}
`;

interface GqlStatusContextNode {
  name?: string;
  status?: string;
  conclusion?: string | null;
  detailsUrl?: string | null;
  context?: string;
  state?: string;
  targetUrl?: string | null;
}

interface GqlRepoNode {
  name: string;
  owner: { login: string };
  description: string | null;
  url: string;
  isPrivate: boolean;
  primaryLanguage: { name: string } | null;
  repositoryTopics: { nodes: Array<{ topic: { name: string } } | null> | null };
  defaultBranchRef: {
    name: string;
    target: {
      oid?: string;
      statusCheckRollup?: { state?: string } | null;
    } | null;
  } | null;
  pushedAt: string | null;
  updatedAt: string;
  squashMergeAllowed: boolean;
  mergeCommitAllowed: boolean;
  rebaseMergeAllowed: boolean;
  pullRequests: {
    nodes: Array<{
      number: number;
      title: string;
      body: string | null;
      url: string;
      author: { login: string } | null;
      isDraft: boolean;
      headRefName: string;
      headRefOid: string;
      baseRefName: string;
      mergeable: string | null;
      reviewDecision: string | null;
      additions: number;
      deletions: number;
      changedFiles: number;
      createdAt: string;
      updatedAt: string;
      comments: { totalCount: number };
      labels: { nodes: Array<{ name: string; color: string } | null> | null };
      commits: {
        nodes: Array<{
          commit: {
            statusCheckRollup: {
              state: string;
              contexts: { nodes: Array<GqlStatusContextNode | null> | null };
            } | null;
          };
        } | null> | null;
      };
    } | null> | null;
  };
  issues: {
    nodes: Array<{
      number: number;
      title: string;
      body: string | null;
      url: string;
      author: { login: string } | null;
      labels: { nodes: Array<{ name: string; color: string } | null> | null };
      comments: { totalCount: number };
      createdAt: string;
      updatedAt: string;
    } | null> | null;
  };
  releases: {
    nodes: Array<{
      databaseId: number | null;
      id: string;
      tagName: string;
      tagCommit: { oid: string } | null;
      name: string | null;
      description: string | null;
      isDraft: boolean;
      isPrerelease: boolean;
      url: string;
      createdAt: string;
      publishedAt: string | null;
      updatedAt: string;
    } | null> | null;
  };
}

interface ListReposResponse {
  viewer: {
    login: string;
    repositories: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: Array<GqlRepoNode | null> | null;
    };
  };
  rateLimit?: { remaining: number; resetAt: string; cost: number } | null;
}

interface SingleRepoResponse {
  repository: GqlRepoNode | null;
  rateLimit?: { remaining: number; resetAt: string; cost: number } | null;
}

interface GraphqlPartialErrorShape {
  data?: unknown;
  errors?: unknown;
}

function extractRecoverablePartialData<T>(error: unknown): T | null {
  if (typeof error !== "object" || error === null) {
    return null;
  }
  const candidate = error as GraphqlPartialErrorShape;
  if (typeof candidate.data !== "object" || candidate.data === null) {
    return null;
  }
  if (!Array.isArray(candidate.errors) || candidate.errors.length === 0) {
    return null;
  }

  const allRecoverable = candidate.errors.every((entry) => {
    if (typeof entry !== "object" || entry === null) {
      return false;
    }
    const err = entry as { type?: unknown; path?: unknown };
    return (
      err.type === "FORBIDDEN" &&
      Array.isArray(err.path) &&
      err.path.length > 0 &&
      err.path[err.path.length - 1] === "statusCheckRollup"
    );
  });

  return allRecoverable ? (candidate.data as T) : null;
}

function normalizeCiState(raw: string | null | undefined): CiState {
  switch (raw?.toUpperCase()) {
    case "SUCCESS":
      return "SUCCESS";
    case "FAILURE":
      return "FAILURE";
    case "PENDING":
      return "PENDING";
    case "EXPECTED":
      return "EXPECTED";
    case "ERROR":
      return "ERROR";
    default:
      return "NONE";
  }
}

function normalizeMergeable(raw: string | null | undefined): MergeableState {
  switch (raw?.toUpperCase()) {
    case "MERGEABLE":
      return "MERGEABLE";
    case "CONFLICTING":
      return "CONFLICTING";
    default:
      return "UNKNOWN";
  }
}

function normalizeReviewDecision(raw: string | null | undefined): ReviewDecision {
  switch (raw?.toUpperCase()) {
    case "APPROVED":
      return "APPROVED";
    case "CHANGES_REQUESTED":
      return "CHANGES_REQUESTED";
    case "REVIEW_REQUIRED":
      return "REVIEW_REQUIRED";
    default:
      return "NONE";
  }
}

function extractErrorStatus(error: unknown): number | null {
  if (typeof error === "object" && error !== null && "status" in error) {
    const status = (error as { status: unknown }).status;
    return typeof status === "number" ? status : null;
  }
  return null;
}

function mapRepoNode(node: GqlRepoNode): RepoSnapshot {
  const allowedMergeMethods: MergeMethod[] = [];
  if (node.squashMergeAllowed) {
    allowedMergeMethods.push("squash");
  }
  if (node.mergeCommitAllowed) {
    allowedMergeMethods.push("merge");
  }
  if (node.rebaseMergeAllowed) {
    allowedMergeMethods.push("rebase");
  }
  if (allowedMergeMethods.length === 0) {
    allowedMergeMethods.push("squash");
  }

  const topics = (node.repositoryTopics.nodes ?? [])
    .filter((entry): entry is { topic: { name: string } } => entry !== null)
    .map((entry) => entry.topic.name);

  const pullRequests: RepoSnapshotPr[] = (node.pullRequests.nodes ?? [])
    .filter((pr): pr is NonNullable<typeof pr> => pr !== null)
    .map((pr) => {
      const author = pr.author?.login ?? "ghost";
      const rollup = pr.commits.nodes?.[0]?.commit.statusCheckRollup ?? null;
      const ciChecks: CiCheck[] = (rollup?.contexts.nodes ?? [])
        .filter((ctx): ctx is GqlStatusContextNode => ctx !== null)
        .map((ctx) => {
          if (ctx.context !== undefined) {
            return {
              name: ctx.context,
              status: "COMPLETED",
              conclusion: ctx.state ?? null,
              url: ctx.targetUrl ?? null,
            };
          }
          return {
            name: ctx.name ?? "check",
            status: ctx.status ?? "COMPLETED",
            conclusion: ctx.conclusion ?? null,
            url: ctx.detailsUrl ?? null,
          };
        });

      const labels: Label[] = (pr.labels.nodes ?? [])
        .filter((label): label is Label => label !== null)
        .map((label) => ({ name: label.name, color: label.color }));

      return {
        number: pr.number,
        title: pr.title,
        body: pr.body ?? "",
        url: pr.url,
        author,
        isBot: isBotLogin(author),
        isDependabot: isDependabotLogin(author),
        isDraft: pr.isDraft,
        headRefName: pr.headRefName,
        headSha: pr.headRefOid,
        baseRefName: pr.baseRefName,
        mergeable: normalizeMergeable(pr.mergeable),
        reviewDecision: normalizeReviewDecision(pr.reviewDecision),
        ciState: normalizeCiState(rollup?.state),
        ciChecks,
        labels,
        commentsCount: pr.comments.totalCount,
        additions: pr.additions,
        deletions: pr.deletions,
        changedFiles: pr.changedFiles,
        createdAt: pr.createdAt,
        updatedAt: pr.updatedAt,
      };
    });

  const issues: RepoSnapshotIssue[] = (node.issues.nodes ?? [])
    .filter((issue): issue is NonNullable<typeof issue> => issue !== null)
    .map((issue) => ({
      number: issue.number,
      title: issue.title,
      body: issue.body ?? "",
      url: issue.url,
      author: issue.author?.login ?? "ghost",
      labels: (issue.labels.nodes ?? [])
        .filter((label): label is Label => label !== null)
        .map((label) => ({ name: label.name, color: label.color })),
      commentsCount: issue.comments.totalCount,
      createdAt: issue.createdAt,
      updatedAt: issue.updatedAt,
    }));

  const releases: RepoSnapshotRelease[] = (node.releases.nodes ?? [])
    .filter(
      (rel): rel is NonNullable<typeof rel> & { databaseId: number } =>
        rel !== null && typeof rel.databaseId === "number",
    )
    .map((rel) => ({
      id: rel.databaseId,
      nodeId: rel.id,
      tagName: rel.tagName,
      targetCommitish: rel.tagCommit?.oid ?? null,
      name: rel.name,
      body: rel.description ?? "",
      isDraft: rel.isDraft,
      isPrerelease: rel.isPrerelease,
      url: rel.url,
      createdAt: rel.createdAt,
      publishedAt: rel.publishedAt,
      updatedAt: rel.updatedAt,
    }));

  return {
    name: node.name,
    owner: node.owner.login,
    description: node.description,
    url: node.url,
    isPrivate: node.isPrivate,
    primaryLanguage: node.primaryLanguage?.name ?? null,
    topics,
    defaultBranch: node.defaultBranchRef?.name ?? "main",
    defaultBranchSha: node.defaultBranchRef?.target?.oid ?? null,
    defaultBranchCi: normalizeCiState(
      node.defaultBranchRef?.target?.statusCheckRollup?.state,
    ),
    allowedMergeMethods,
    pushedAt: node.pushedAt,
    updatedAt: node.updatedAt,
    pullRequests,
    issues,
    releases,
  };
}

function selectCompareTag(releases: RepoSnapshotRelease[]): string | null {
  const published = releases
    .filter((release) => !release.isDraft)
    .sort((a, b) => {
      const aTime = Date.parse(a.publishedAt ?? a.createdAt);
      const bTime = Date.parse(b.publishedAt ?? b.createdAt);
      return bTime - aTime;
    });

  if (published.length === 0) {
    return null;
  }

  const latest = published[0];
  if (!latest) {
    return null;
  }

  if (latest.isPrerelease) {
    const latestStable = published.find((release) => !release.isPrerelease);
    return latestStable?.tagName ?? latest.tagName;
  }

  return latest.tagName;
}

export class GitHubSyncService {
  private readonly config: AppConfig;
  private readonly repo: GhorbitRepository;
  private readonly logger: Logger;
  private readonly graphqlClient: GraphqlClient | null;
  private readonly restClient: Octokit | null;
  private viewerLogin: string | null;
  private activeSync: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private warnedStatusCheckPermission = false;

  constructor(options: {
    config: AppConfig;
    repo: GhorbitRepository;
    logger?: Logger;
    graphqlClient?: GraphqlClient;
    restClient?: Octokit;
  }) {
    this.config = options.config;
    this.repo = options.repo;
    this.logger = options.logger ?? defaultLogger;
    this.viewerLogin = options.config.ghOwner ?? null;

    if (options.graphqlClient) {
      this.graphqlClient = options.graphqlClient;
    } else if (options.config.ghToken) {
      this.graphqlClient = defaultGraphql.defaults({
        headers: { authorization: `token ${options.config.ghToken}` },
      });
    } else {
      this.graphqlClient = null;
    }

    if (options.restClient) {
      this.restClient = options.restClient;
    } else if (options.config.ghToken) {
      this.restClient = new Octokit({ auth: options.config.ghToken });
    } else {
      this.restClient = null;
    }
  }

  public isConfigured(): boolean {
    return this.graphqlClient !== null && this.restClient !== null;
  }

  public isRunning(): boolean {
    return this.activeSync !== null;
  }

  public getStatus() {
    return this.repo.getLatestSyncStatus(this.isConfigured(), this.isRunning());
  }

  public getOwner(): string | null {
    return this.viewerLogin ?? this.config.ghOwner ?? null;
  }

  private redact(error: unknown): string {
    const raw = error instanceof Error ? error.message : String(error);
    return redactSecrets(raw, [
      this.config.ghToken,
      this.config.orbitAuthToken,
      this.config.ghorbitAuthToken,
    ]);
  }

  public start(): void {
    if (!this.isConfigured()) {
      this.logger.warn("GH_TOKEN not configured; GitHub sync disabled");
      return;
    }
    if (this.timer) {
      return;
    }
    void this.syncAll();
    this.timer = setInterval(() => {
      void this.syncAll();
    }, this.config.syncIntervalMs);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async syncAll(): Promise<void> {
    if (!this.isConfigured() || !this.graphqlClient) {
      return;
    }
    if (this.activeSync) {
      return this.activeSync;
    }

    const run = this.runFullSync();
    this.activeSync = run;
    try {
      await run;
    } finally {
      this.activeSync = null;
    }
  }

  private async queryGraphql<T>(
    query: string,
    variables: Record<string, unknown>,
  ): Promise<T> {
    if (!this.graphqlClient) {
      throw new Error("GitHub GraphQL client is not configured");
    }
    try {
      return (await this.graphqlClient(query, variables)) as T;
    } catch (error) {
      const partial = extractRecoverablePartialData<T>(error);
      if (partial !== null) {
        if (!this.warnedStatusCheckPermission) {
          this.warnedStatusCheckPermission = true;
          this.logger.warn(
            "GitHub token lacks Checks/Commit statuses read permission for statusCheckRollup; continuing without CI rollups",
          );
        }
        return partial;
      }
      throw error;
    }
  }

  private async runFullSync(): Promise<void> {
    if (!this.graphqlClient) {
      return;
    }

    const startedAtMs = Date.now();
    const startedAt = new Date(startedAtMs).toISOString();
    let cursor: string | null = null;
    let hasNextPage = true;
    const snapshots: RepoSnapshot[] = [];
    let rateLimitRemaining: number | null = null;
    let rateLimitResetAt: string | null = null;
    const repoErrors: string[] = [];

    try {
      while (hasNextPage) {
        const response: ListReposResponse = await this.queryGraphql<ListReposResponse>(
          LIST_REPOS_QUERY,
          { cursor },
        );

        if (!this.viewerLogin && response.viewer.login) {
          this.viewerLogin = response.viewer.login;
        }

        if (response.rateLimit) {
          rateLimitRemaining = response.rateLimit.remaining;
          rateLimitResetAt = response.rateLimit.resetAt;
        }

        for (const node of response.viewer.repositories.nodes ?? []) {
          if (!node) {
            continue;
          }
          snapshots.push(mapRepoNode(node));
        }

        hasNextPage = response.viewer.repositories.pageInfo.hasNextPage;
        cursor = response.viewer.repositories.pageInfo.endCursor;
        if (hasNextPage && !cursor) {
          break;
        }
      }

      for (const snapshot of snapshots) {
        try {
          this.repo.upsertRepoSnapshot(snapshot);
        } catch (error) {
          const message = `${snapshot.name}: ${this.redact(error)}`;
          repoErrors.push(message);
          this.logger.warn(`Failed to upsert ${message}`);
        }
      }

      if (repoErrors.length === 0) {
        this.repo.pruneMissingRepos(snapshots.map((s) => s.name));
      }

      for (const snapshot of snapshots) {
        try {
          await this.enrichRepo(snapshot);
        } catch (error) {
          const message = `${snapshot.name}: ${this.redact(error)}`;
          repoErrors.push(message);
          this.logger.warn(`Failed to enrich ${message}`);
        }
      }

      const finishedAtMs = Date.now();
      this.repo.recordSyncRun({
        startedAt,
        finishedAt: new Date(finishedAtMs).toISOString(),
        durationMs: finishedAtMs - startedAtMs,
        status: repoErrors.length > 0 ? "partial" : "success",
        error: repoErrors.length > 0 ? repoErrors.slice(0, 5).join("; ") : null,
        reposSynced: snapshots.length,
        rateLimitRemaining,
        rateLimitResetAt,
      });
    } catch (error) {
      const finishedAtMs = Date.now();
      const message = this.redact(error);
      this.logger.error(`Full sync failed: ${message}`);
      this.repo.recordSyncRun({
        startedAt,
        finishedAt: new Date(finishedAtMs).toISOString(),
        durationMs: finishedAtMs - startedAtMs,
        status: "error",
        error: message,
        reposSynced: snapshots.length,
        rateLimitRemaining,
        rateLimitResetAt,
      });
    }
  }

  public async syncRepo(repoName: string): Promise<void> {
    if (!this.graphqlClient) {
      return;
    }
    const stored = this.repo.getRepoByName(repoName);
    const owner = stored?.owner ?? this.getOwner();
    if (!owner) {
      return;
    }

    const response = await this.queryGraphql<SingleRepoResponse>(SINGLE_REPO_QUERY, {
      owner,
      name: repoName,
    });

    if (!response.repository) {
      return;
    }

    const snapshot = mapRepoNode(response.repository);
    this.repo.upsertRepoSnapshot(snapshot);
    await this.enrichRepo(snapshot);
  }

  private async enrichRepo(snapshot: RepoSnapshot): Promise<void> {
    if (!this.restClient) {
      return;
    }

    await this.enrichCompare(snapshot);
    await this.enrichWorkflows(snapshot);
  }

  private async enrichCompare(snapshot: RepoSnapshot): Promise<void> {
    const rest = this.restClient;
    if (!rest) {
      return;
    }

    const compareTag = selectCompareTag(snapshot.releases);
    const cache = this.repo.getRepoCompareCache(snapshot.name);

    if (!compareTag) {
      if ((cache?.unreleasedCommitCount ?? 0) !== 0 || cache?.baseRef !== null) {
        this.repo.updateRepoEnrichment(snapshot.name, {
          unreleasedCommitCount: 0,
          unreleasedCommits: [],
          compareEtag: null,
          comparedBaseRef: null,
          comparedHeadSha: snapshot.defaultBranchSha,
        });
      }
      return;
    }

    if (
      cache &&
      cache.baseRef === compareTag &&
      snapshot.defaultBranchSha !== null &&
      cache.headSha === snapshot.defaultBranchSha
    ) {
      return;
    }

    const headers: Record<string, string> = {};
    if (cache?.etag && cache.baseRef === compareTag) {
      headers["If-None-Match"] = cache.etag;
    }

    try {
      const response = await rest.repos.compareCommitsWithBasehead({
        owner: snapshot.owner,
        repo: snapshot.name,
        basehead: `${compareTag}...${snapshot.defaultBranch}`,
        headers,
      });

      const commits: CommitSummary[] = [...response.data.commits]
        .reverse()
        .slice(0, 25)
        .map((commit) => {
          const messageLine = (commit.commit.message.split("\n")[0] ?? "").trim();
          const author =
            commit.author?.login ?? commit.commit.author?.name ?? "unknown";
          const date = commit.commit.author?.date ?? snapshot.updatedAt;
          return {
            sha: commit.sha,
            shortSha: commit.sha.slice(0, 7),
            message: messageLine,
            author,
            date,
            url: commit.html_url,
          };
        });

      const etag =
        typeof response.headers.etag === "string"
          ? response.headers.etag
          : cache?.etag ?? null;

      this.repo.updateRepoEnrichment(snapshot.name, {
        unreleasedCommitCount: response.data.ahead_by,
        unreleasedCommits: commits,
        compareEtag: etag,
        comparedBaseRef: compareTag,
        comparedHeadSha: snapshot.defaultBranchSha,
      });
    } catch (error) {
      const status = extractErrorStatus(error);
      if (status === 304) {
        this.repo.updateRepoEnrichment(snapshot.name, {
          comparedBaseRef: compareTag,
          comparedHeadSha: snapshot.defaultBranchSha,
        });
        return;
      }
      if (status === 404) {
        this.repo.updateRepoEnrichment(snapshot.name, {
          unreleasedCommitCount: 0,
          unreleasedCommits: [],
          compareEtag: null,
          comparedBaseRef: compareTag,
          comparedHeadSha: snapshot.defaultBranchSha,
        });
        return;
      }
      throw error;
    }
  }

  private async enrichWorkflows(snapshot: RepoSnapshot): Promise<void> {
    const rest = this.restClient;
    if (!rest) {
      return;
    }

    const cache = this.repo.getRepoWorkflowsCache(snapshot.name);
    if (
      cache &&
      snapshot.defaultBranchSha !== null &&
      cache.workflowsSha === snapshot.defaultBranchSha
    ) {
      return;
    }

    let entries: Array<{ name: string; path: string; html_url: string | null; type: string }>;
    try {
      const response = await rest.repos.getContent({
        owner: snapshot.owner,
        repo: snapshot.name,
        path: ".github/workflows",
        ref: snapshot.defaultBranch,
      });
      if (!Array.isArray(response.data)) {
        this.repo.updateRepoEnrichment(snapshot.name, {
          workflows: [],
          workflowsSha: snapshot.defaultBranchSha,
        });
        return;
      }
      entries = response.data
        .filter((item) => item.type === "file" && WORKFLOW_FILE_REGEX.test(item.name))
        .map((item) => ({
          name: item.name,
          path: item.path,
          html_url: item.html_url,
          type: item.type,
        }));
    } catch (error) {
      if (extractErrorStatus(error) === 404) {
        this.repo.updateRepoEnrichment(snapshot.name, {
          workflows: [],
          workflowsSha: snapshot.defaultBranchSha,
        });
        return;
      }
      throw error;
    }

    const prioritized = [
      ...entries.filter((entry) => isCandidateReleaseWorkflow(entry.name)),
      ...entries.filter((entry) => !isCandidateReleaseWorkflow(entry.name)),
    ].slice(0, 15);

    const workflows: ReleaseWorkflow[] = [];
    for (const file of prioritized) {
      try {
        const contentRes = await rest.repos.getContent({
          owner: snapshot.owner,
          repo: snapshot.name,
          path: file.path,
          ref: snapshot.defaultBranch,
        });
        if (
          Array.isArray(contentRes.data) ||
          contentRes.data.type !== "file" ||
          typeof contentRes.data.content !== "string"
        ) {
          continue;
        }
        const decoded = Buffer.from(
          contentRes.data.content.replace(/\s+/g, ""),
          "base64",
        ).toString("utf8");
        const htmlUrl =
          file.html_url ??
          `https://github.com/${snapshot.owner}/${snapshot.name}/blob/${snapshot.defaultBranch}/${file.path}`;
        const parsed = parseReleaseWorkflowYaml(
          snapshot.name,
          file.name,
          file.path,
          htmlUrl,
          decoded,
        );
        if (parsed) {
          workflows.push(parsed);
        }
      } catch (error) {
        if (extractErrorStatus(error) === 404) {
          continue;
        }
        this.logger.warn(
          `Skipping workflow ${snapshot.name}/${file.name}: ${this.redact(error)}`,
        );
      }
    }

    this.repo.updateRepoEnrichment(snapshot.name, {
      workflows,
      workflowsSha: snapshot.defaultBranchSha,
    });
  }
}
