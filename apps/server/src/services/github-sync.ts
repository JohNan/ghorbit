import { graphql as defaultGraphql } from "@octokit/graphql";
import { Octokit } from "@octokit/rest";
import {
  buildRepoFullName,
  type CiCheck,
  type CiState,
  type CommitSummary,
  detectReleaseAutomationPr,
  isBotLogin,
  isDependabotLogin,
  type Label,
  type MergeableState,
  type MergeMethod,
  parseRepoFullName,
  type ReleaseWorkflow,
  type ReviewDecision,
  WORKFLOW_FILE_REGEX,
} from "@ghorbit/shared";
import {
  type AppConfig,
  collectConfigSecrets,
  type ConfiguredRepoRef,
  hasAnyGitHubToken,
  resolveGitHubToken,
} from "../config.js";
import type {
  GhorbitRepository,
  RepoSnapshot,
  RepoSnapshotIssue,
  RepoSnapshotPr,
  RepoSnapshotRelease,
} from "../db/repository.js";
import { HttpError, redactSecrets } from "../middleware/security.js";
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
  workflowsDir: object(expression: "HEAD:.github/workflows") {
    ... on Tree {
      entries {
        name
        type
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

const LIST_OWNER_REPOS_QUERY = `
query ListOwnerRepos($login: String!, $cursor: String) {
  repositoryOwner(login: $login) {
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
  workflowsDir?: {
    entries?: Array<{ name: string; type: string } | null> | null;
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
              contexts?: { nodes: Array<GqlStatusContextNode | null> | null };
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

interface ListOwnerReposResponse {
  repositoryOwner: {
    login: string;
    repositories: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: Array<GqlRepoNode | null> | null;
    };
  } | null;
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
      err.path.includes("statusCheckRollup")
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

interface SyncedRepoSnapshot {
  snapshot: RepoSnapshot;
  workflowFileNames?: string[] | null;
}

function extractWorkflowFileNames(node: GqlRepoNode): string[] | null | undefined {
  if (node.workflowsDir === undefined) {
    return undefined;
  }
  if (node.workflowsDir === null) {
    return null;
  }
  return (node.workflowsDir.entries ?? [])
    .filter(
      (entry): entry is { name: string; type: string } =>
        entry !== null &&
        entry.type === "blob" &&
        WORKFLOW_FILE_REGEX.test(entry.name),
    )
    .map((entry) => entry.name);
}

function mapRepoNode(node: GqlRepoNode, detectReleasePrs: boolean = true): RepoSnapshot {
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
      const ciChecks: CiCheck[] = (rollup?.contexts?.nodes ?? [])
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

      const releaseAutomationTool = detectReleasePrs
        ? detectReleaseAutomationPr({
            author,
            headRefName: pr.headRefName,
            title: pr.title,
            labels,
          })
        : null;

      return {
        number: pr.number,
        title: pr.title,
        body: pr.body ?? "",
        url: pr.url,
        author,
        isBot: isBotLogin(author),
        isDependabot: isDependabotLogin(author),
        isDraft: pr.isDraft,
        isReleasePr: releaseAutomationTool !== null,
        releaseAutomationTool,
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

type SyncTarget = { kind: "viewer" } | { kind: "owner"; login: string };

export class GitHubSyncService {
  private readonly config: AppConfig;
  private readonly repo: GhorbitRepository;
  private readonly logger: Logger;
  private readonly graphqlClient: GraphqlClient | null;
  private readonly restClient: Octokit | null;
  private readonly graphqlClientFactory?: (token: string) => GraphqlClient;
  private readonly restClientFactory?: (token: string) => Octokit;
  private readonly graphqlClientsByToken = new Map<string, GraphqlClient>();
  private readonly restClientsByToken = new Map<string, Octokit>();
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
    graphqlClientFactory?: (token: string) => GraphqlClient;
    restClientFactory?: (token: string) => Octokit;
  }) {
    this.config = options.config;
    this.repo = options.repo;
    this.logger = options.logger ?? defaultLogger;
    this.viewerLogin = options.config.ghOwner ?? null;
    this.graphqlClient = options.graphqlClient ?? null;
    this.restClient = options.restClient ?? null;
    this.graphqlClientFactory = options.graphqlClientFactory;
    this.restClientFactory = options.restClientFactory;
  }

  private getGraphqlClientForOwner(owner?: string, repoName?: string): GraphqlClient | null {
    const token = resolveGitHubToken(this.config, owner, repoName);
    if (this.graphqlClientFactory && token) {
      let cached = this.graphqlClientsByToken.get(token);
      if (!cached) {
        cached = this.graphqlClientFactory(token);
        this.graphqlClientsByToken.set(token, cached);
      }
      return cached;
    }

    const hasScopedTokens =
      Object.keys(this.config.ghOrgTokens ?? {}).length > 0 ||
      Object.keys(this.config.ghRepoTokens ?? {}).length > 0;
    if (
      this.graphqlClient &&
      (!token || token === this.config.ghToken || !hasScopedTokens)
    ) {
      return this.graphqlClient;
    }

    if (token) {
      let cached = this.graphqlClientsByToken.get(token);
      if (!cached) {
        cached = defaultGraphql.defaults({
          headers: { authorization: `token ${token}` },
        });
        this.graphqlClientsByToken.set(token, cached);
      }
      return cached;
    }

    return this.graphqlClient;
  }

  private getRestClientForOwner(owner?: string, repoName?: string): Octokit | null {
    const token = resolveGitHubToken(this.config, owner, repoName);
    if (this.restClientFactory && token) {
      let cached = this.restClientsByToken.get(token);
      if (!cached) {
        cached = this.restClientFactory(token);
        this.restClientsByToken.set(token, cached);
      }
      return cached;
    }

    const hasScopedTokens =
      Object.keys(this.config.ghOrgTokens ?? {}).length > 0 ||
      Object.keys(this.config.ghRepoTokens ?? {}).length > 0;
    if (
      this.restClient &&
      (!token || token === this.config.ghToken || !hasScopedTokens)
    ) {
      return this.restClient;
    }

    if (token) {
      let cached = this.restClientsByToken.get(token);
      if (!cached) {
        cached = new Octokit({ auth: token });
        this.restClientsByToken.set(token, cached);
      }
      return cached;
    }

    return this.restClient;
  }

  public isConfigured(): boolean {
    return (
      hasAnyGitHubToken(this.config) ||
      (this.graphqlClient !== null && this.restClient !== null)
    );
  }

  public isRunning(): boolean {
    return this.activeSync !== null;
  }

  public getStatus() {
    return this.repo.getLatestSyncStatus(this.isConfigured(), this.isRunning());
  }

  public getOwner(): string | null {
    return (
      this.viewerLogin ??
      this.config.ghOwner ??
      this.config.ghOrgs[0] ??
      this.config.ghRepos[0]?.owner ??
      null
    );
  }

  private redact(error: unknown): string {
    const raw = error instanceof Error ? error.message : String(error);
    return redactSecrets(raw, collectConfigSecrets(this.config));
  }

  public start(): void {
    if (!this.isConfigured()) {
      this.logger.warn("No GitHub token configured; GitHub sync disabled");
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
    if (!this.isConfigured()) {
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
    client: GraphqlClient,
    query: string,
    variables: Record<string, unknown>,
  ): Promise<T> {
    try {
      return (await client(query, variables)) as T;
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
    const startedAtMs = Date.now();
    const startedAt = new Date(startedAtMs).toISOString();

    const targets: SyncTarget[] = [];
    const queuedOwners = new Set<string>();
    if (this.config.ghOwner) {
      targets.push({ kind: "owner", login: this.config.ghOwner });
      queuedOwners.add(this.config.ghOwner.toLowerCase());
    } else if (this.config.ghToken || this.graphqlClient) {
      targets.push({ kind: "viewer" });
    }
    for (const org of this.config.ghOrgs ?? []) {
      const lower = org.toLowerCase();
      if (queuedOwners.has(lower)) {
        continue;
      }
      queuedOwners.add(lower);
      targets.push({ kind: "owner", login: org });
    }
    for (const orgKey of Object.keys(this.config.ghOrgTokens ?? {})) {
      const lower = orgKey.toLowerCase();
      if (queuedOwners.has(lower)) {
        continue;
      }
      queuedOwners.add(lower);
      targets.push({ kind: "owner", login: orgKey });
    }

    const snapshotsByKey = new Map<string, SyncedRepoSnapshot>();
    const syncedOwners = new Set<string>();
    const succeededOwners = new Set<string>();
    const succeededFullNames = new Set<string>();
    const failedFullNames = new Set<string>();
    const listingErrors: string[] = [];
    const repoErrors: string[] = [];
    let upsertErrors = 0;
    let targetsSucceeded = 0;
    let rateLimitRemaining: number | null = null;
    let rateLimitResetAt: string | null = null;

    const trackRateLimit = (
      rateLimit: { remaining: number; resetAt: string; cost: number } | null | undefined,
    ) => {
      if (!rateLimit) {
        return;
      }
      if (rateLimitRemaining === null || rateLimit.remaining < rateLimitRemaining) {
        rateLimitRemaining = rateLimit.remaining;
        rateLimitResetAt = rateLimit.resetAt;
      }
    };

    try {
      for (const target of targets) {
        if (target.kind === "owner" && syncedOwners.has(target.login.toLowerCase())) {
          continue;
        }

        const label = target.kind === "viewer" ? "viewer" : target.login;
        try {
          const client =
            target.kind === "viewer"
              ? this.getGraphqlClientForOwner()
              : this.getGraphqlClientForOwner(target.login);
          if (!client) {
            throw new Error(`GitHub token is not configured for '${label}'`);
          }

          let cursor: string | null = null;
          let hasNextPage = true;
          const targetSnapshots: SyncedRepoSnapshot[] = [];
          let resolvedOwnerLogin: string | null =
            target.kind === "owner" ? target.login : null;

          while (hasNextPage) {
            if (target.kind === "viewer") {
              const response: ListReposResponse = await this.queryGraphql<ListReposResponse>(
                client,
                LIST_REPOS_QUERY,
                { cursor },
              );
              if (response.viewer.login) {
                this.viewerLogin = response.viewer.login;
                resolvedOwnerLogin = response.viewer.login;
              }
              trackRateLimit(response.rateLimit);
              for (const node of response.viewer.repositories.nodes ?? []) {
                if (node) {
                  targetSnapshots.push({
                    snapshot: mapRepoNode(node, this.config.detectReleasePrs),
                    workflowFileNames: extractWorkflowFileNames(node),
                  });
                }
              }
              hasNextPage = response.viewer.repositories.pageInfo.hasNextPage;
              cursor = response.viewer.repositories.pageInfo.endCursor;
            } else {
              const response: ListOwnerReposResponse =
                await this.queryGraphql<ListOwnerReposResponse>(
                  client,
                  LIST_OWNER_REPOS_QUERY,
                  { login: target.login, cursor },
                );
              if (!response.repositoryOwner) {
                throw new Error(
                  `GitHub owner '${target.login}' not found or not accessible`,
                );
              }
              if (response.repositoryOwner.login) {
                resolvedOwnerLogin = response.repositoryOwner.login;
              }
              trackRateLimit(response.rateLimit);
              for (const node of response.repositoryOwner.repositories.nodes ?? []) {
                if (node) {
                  targetSnapshots.push({
                    snapshot: mapRepoNode(node, this.config.detectReleasePrs),
                    workflowFileNames: extractWorkflowFileNames(node),
                  });
                }
              }
              hasNextPage = response.repositoryOwner.repositories.pageInfo.hasNextPage;
              cursor = response.repositoryOwner.repositories.pageInfo.endCursor;
            }

            if (hasNextPage && !cursor) {
              break;
            }
          }

          for (const entry of targetSnapshots) {
            const key = buildRepoFullName(entry.snapshot.owner, entry.snapshot.name).toLowerCase();
            snapshotsByKey.set(key, entry);
          }

          if (target.kind === "owner") {
            syncedOwners.add(target.login.toLowerCase());
            succeededOwners.add(target.login.toLowerCase());
          }
          if (resolvedOwnerLogin) {
            syncedOwners.add(resolvedOwnerLogin.toLowerCase());
            succeededOwners.add(resolvedOwnerLogin.toLowerCase());
          }
          targetsSucceeded += 1;
        } catch (error) {
          const message = `${label}: ${this.redact(error)}`;
          listingErrors.push(message);
          repoErrors.push(message);
          this.logger.warn(`Failed to list repos for ${message}`);
        }
      }

      const explicitRepoTargets: ConfiguredRepoRef[] = [];
      const queuedRepoKeys = new Set<string>();
      for (const repoRef of this.config.ghRepos ?? []) {
        const key = buildRepoFullName(repoRef.owner, repoRef.name).toLowerCase();
        if (!queuedRepoKeys.has(key)) {
          queuedRepoKeys.add(key);
          explicitRepoTargets.push(repoRef);
        }
      }
      for (const rawKey of Object.keys(this.config.ghRepoTokens ?? {})) {
        const parsed = parseRepoFullName(rawKey);
        if (!parsed) {
          continue;
        }
        const key = buildRepoFullName(parsed.owner, parsed.name).toLowerCase();
        if (!queuedRepoKeys.has(key)) {
          queuedRepoKeys.add(key);
          explicitRepoTargets.push(parsed);
        }
      }

      for (const repoTarget of explicitRepoTargets) {
        const fullName = buildRepoFullName(repoTarget.owner, repoTarget.name);
        const fullNameKey = fullName.toLowerCase();
        if (snapshotsByKey.has(fullNameKey)) {
          succeededFullNames.add(fullNameKey);
          continue;
        }
        try {
          const client = this.getGraphqlClientForOwner(repoTarget.owner, repoTarget.name);
          if (!client) {
            throw new Error(`GitHub token is not configured for '${fullName}'`);
          }
          const response = await this.queryGraphql<SingleRepoResponse>(
            client,
            SINGLE_REPO_QUERY,
            { owner: repoTarget.owner, name: repoTarget.name },
          );
          trackRateLimit(response.rateLimit);
          if (!response.repository) {
            const message = `${fullName}: Repository not found or not accessible`;
            failedFullNames.add(fullNameKey);
            listingErrors.push(message);
            repoErrors.push(message);
            this.logger.warn(`Failed to fetch repo ${message}`);
            continue;
          }
          const snapshot = mapRepoNode(response.repository, this.config.detectReleasePrs);
          const workflowFileNames = extractWorkflowFileNames(response.repository);
          const resolvedKey = buildRepoFullName(snapshot.owner, snapshot.name).toLowerCase();
          snapshotsByKey.set(resolvedKey, { snapshot, workflowFileNames });
          succeededFullNames.add(fullNameKey);
          succeededFullNames.add(resolvedKey);
          targetsSucceeded += 1;
        } catch (error) {
          const message = `${fullName}: ${this.redact(error)}`;
          failedFullNames.add(fullNameKey);
          listingErrors.push(message);
          repoErrors.push(message);
          this.logger.warn(`Failed to fetch repo ${message}`);
        }
      }

      const entries = Array.from(snapshotsByKey.values());
      for (const { snapshot } of entries) {
        const fullName = buildRepoFullName(snapshot.owner, snapshot.name);
        try {
          this.repo.upsertRepoSnapshot(snapshot);
        } catch (error) {
          upsertErrors += 1;
          const message = `${fullName}: ${this.redact(error)}`;
          repoErrors.push(message);
          this.logger.warn(`Failed to upsert ${message}`);
        }
      }

      const activeFullNames = entries.map(({ snapshot }) =>
        buildRepoFullName(snapshot.owner, snapshot.name),
      );
      if (listingErrors.length === 0 && upsertErrors === 0) {
        this.repo.pruneMissingRepos(activeFullNames);
      } else if ((succeededOwners.size > 0 || succeededFullNames.size > 0) && upsertErrors === 0) {
        this.repo.pruneMissingRepos(
          activeFullNames,
          succeededOwners,
          succeededFullNames,
          failedFullNames,
        );
      }

      for (const { snapshot, workflowFileNames } of entries) {
        const fullName = buildRepoFullName(snapshot.owner, snapshot.name);
        try {
          await this.enrichRepo(snapshot, workflowFileNames);
        } catch (error) {
          const message = `${fullName}: ${this.redact(error)}`;
          repoErrors.push(message);
          this.logger.warn(`Failed to enrich ${message}`);
        }
      }

      const status: "success" | "partial" | "error" =
        repoErrors.length === 0 ? "success" : targetsSucceeded > 0 ? "partial" : "error";
      const finishedAtMs = Date.now();
      this.repo.recordSyncRun({
        startedAt,
        finishedAt: new Date(finishedAtMs).toISOString(),
        durationMs: finishedAtMs - startedAtMs,
        status,
        error: repoErrors.length > 0 ? repoErrors.slice(0, 5).join("; ") : null,
        reposSynced: entries.length,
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
        reposSynced: snapshotsByKey.size,
        rateLimitRemaining,
        rateLimitResetAt,
      });
    }
  }

  public async syncRepo(repoName: string, owner?: string): Promise<void> {
    if (!this.isConfigured()) {
      return;
    }
    const stored = this.repo.resolveRepo(repoName, owner);
    const parsedFromFull =
      !stored && !owner && repoName.includes("/") ? parseRepoFullName(repoName) : null;
    const targetOwner = stored?.owner ?? owner ?? parsedFromFull?.owner ?? this.getOwner();
    const targetName = stored?.name ?? parsedFromFull?.name ?? repoName;
    if (!targetOwner) {
      return;
    }

    const client = this.getGraphqlClientForOwner(targetOwner, targetName);
    if (!client) {
      throw new HttpError(
        503,
        `GitHub token is not configured for '${targetOwner}/${targetName}'`,
      );
    }

    const response = await this.queryGraphql<SingleRepoResponse>(client, SINGLE_REPO_QUERY, {
      owner: targetOwner,
      name: targetName,
    });

    if (!response.repository) {
      return;
    }

    const snapshot = mapRepoNode(response.repository, this.config.detectReleasePrs);
    const workflowFileNames = extractWorkflowFileNames(response.repository);
    this.repo.upsertRepoSnapshot(snapshot);
    await this.enrichRepo(snapshot, workflowFileNames);
  }

  private async enrichRepo(
    snapshot: RepoSnapshot,
    workflowFileNames?: string[] | null,
  ): Promise<void> {
    const rest = this.getRestClientForOwner(snapshot.owner, snapshot.name);
    if (!rest) {
      return;
    }

    await this.enrichCompare(snapshot, rest);
    await this.enrichWorkflows(snapshot, rest, workflowFileNames);
  }

  private async enrichCompare(snapshot: RepoSnapshot, rest: Octokit): Promise<void> {
    const fullName = buildRepoFullName(snapshot.owner, snapshot.name);
    const compareTag = selectCompareTag(snapshot.releases);
    const cache = this.repo.getRepoCompareCache(fullName);

    if (!compareTag || snapshot.defaultBranchSha === null) {
      if ((cache?.unreleasedCommitCount ?? 0) !== 0 || cache?.baseRef !== null) {
        this.repo.updateRepoEnrichment(fullName, {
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

      this.repo.updateRepoEnrichment(fullName, {
        unreleasedCommitCount: response.data.ahead_by,
        unreleasedCommits: commits,
        compareEtag: etag,
        comparedBaseRef: compareTag,
        comparedHeadSha: snapshot.defaultBranchSha,
      });
    } catch (error) {
      const status = extractErrorStatus(error);
      if (status === 304) {
        this.repo.updateRepoEnrichment(fullName, {
          comparedBaseRef: compareTag,
          comparedHeadSha: snapshot.defaultBranchSha,
        });
        return;
      }
      if (status === 404) {
        this.repo.updateRepoEnrichment(fullName, {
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

  private async enrichWorkflows(
    snapshot: RepoSnapshot,
    rest: Octokit,
    workflowFileNames?: string[] | null,
  ): Promise<void> {
    const fullName = buildRepoFullName(snapshot.owner, snapshot.name);
    const cache = this.repo.getRepoWorkflowsCache(fullName);
    if (snapshot.defaultBranchSha === null) {
      if (cache && (cache.workflowsSha !== null || cache.workflows.length > 0)) {
        this.repo.updateRepoEnrichment(fullName, {
          workflows: [],
          workflowsSha: null,
        });
      }
      return;
    }
    if (cache && cache.workflowsSha === snapshot.defaultBranchSha) {
      return;
    }

    let entries: Array<{ name: string; path: string; html_url: string | null; type: string }>;
    if (workflowFileNames === null) {
      this.repo.updateRepoEnrichment(fullName, {
        workflows: [],
        workflowsSha: snapshot.defaultBranchSha,
      });
      return;
    } else if (workflowFileNames !== undefined) {
      entries = workflowFileNames.map((name) => ({
        name,
        path: `.github/workflows/${name}`,
        html_url: null,
        type: "file",
      }));
    } else {
      try {
        const response = await rest.repos.getContent({
          owner: snapshot.owner,
          repo: snapshot.name,
          path: ".github/workflows",
          ref: snapshot.defaultBranch,
        });
        if (!Array.isArray(response.data)) {
          this.repo.updateRepoEnrichment(fullName, {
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
          this.repo.updateRepoEnrichment(fullName, {
            workflows: [],
            workflowsSha: snapshot.defaultBranchSha,
          });
          return;
        }
        throw error;
      }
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
          contentRes.data.html_url ??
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
          `Skipping workflow ${fullName}/${file.name}: ${this.redact(error)}`,
        );
      }
    }

    this.repo.updateRepoEnrichment(fullName, {
      workflows,
      workflowsSha: snapshot.defaultBranchSha,
    });
  }
}
