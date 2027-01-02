import type { DatabaseSync } from "node:sqlite";
import {
  type ActionQueueResponse,
  buildIssueTargetKey,
  buildPrTargetKey,
  buildReleaseTargetKey,
  buildRepoFullName,
  type CiCheck,
  type CiState,
  type CommitSummary,
  type CreateGroupRequest,
  type Issue,
  type Label,
  type MergeableState,
  type MergeMethod,
  type OrbitDispatchAction,
  type OrbitDispatchRecord,
  type OrbitSession,
  parseRepoFullName,
  type PullRequest,
  type ReleaseAutomationTool,
  type ReleaseRecord,
  type ReleaseStatusType,
  type ReleaseWorkflow,
  type RepoDetailResponse,
  type RepoGroup,
  type RepoSettingsPatch,
  type RepoSummary,
  type ReviewDecision,
  type SnoozeTargetType,
  type SyncStatus,
  type UpdateGroupRequest,
  type WorkflowInput,
} from "@ghorbit/shared";
import { HttpError } from "../middleware/security.js";

export interface StoredRepoMeta {
  fullName: string;
  name: string;
  owner: string;
  defaultBranch: string;
  allowedMergeMethods: MergeMethod[];
  muted: boolean;
  pinned: boolean;
}

export interface RepoSnapshotPr {
  number: number;
  title: string;
  body: string;
  url: string;
  author: string;
  isBot: boolean;
  isDependabot: boolean;
  isDraft: boolean;
  isReleasePr?: boolean;
  releaseAutomationTool?: ReleaseAutomationTool | null;
  headRefName: string;
  headSha: string;
  baseRefName: string;
  mergeable: MergeableState;
  reviewDecision: ReviewDecision;
  ciState: CiState;
  ciChecks: CiCheck[];
  labels: Label[];
  commentsCount: number;
  additions: number;
  deletions: number;
  changedFiles: number;
  createdAt: string;
  updatedAt: string;
}

export interface RepoSnapshotIssue {
  number: number;
  title: string;
  body: string;
  url: string;
  author: string;
  labels: Label[];
  commentsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface RepoSnapshotRelease {
  id: number;
  nodeId: string | null;
  tagName: string;
  targetCommitish: string | null;
  name: string | null;
  body: string;
  isDraft: boolean;
  isPrerelease: boolean;
  url: string;
  createdAt: string;
  publishedAt: string | null;
  updatedAt: string;
}

export interface RepoSnapshot {
  name: string;
  owner: string;
  description: string | null;
  url: string;
  isPrivate: boolean;
  primaryLanguage: string | null;
  topics: string[];
  defaultBranch: string;
  defaultBranchSha: string | null;
  defaultBranchCi: CiState;
  allowedMergeMethods: MergeMethod[];
  pushedAt: string | null;
  updatedAt: string;
  pullRequests: RepoSnapshotPr[];
  issues: RepoSnapshotIssue[];
  releases: RepoSnapshotRelease[];
}

export interface RepoEnrichmentUpdate {
  unreleasedCommitCount?: number;
  unreleasedCommits?: CommitSummary[];
  compareEtag?: string | null;
  comparedBaseRef?: string | null;
  comparedHeadSha?: string | null;
  workflows?: ReleaseWorkflow[];
  workflowsSha?: string | null;
}

export interface QueueFilters {
  group?: string;
  owner?: string;
  visibility?: "all" | "public" | "private";
  includeSnoozed?: boolean;
  search?: string;
  showMuted?: boolean;
}

export interface RepoListFilters {
  group?: string;
  owner?: string;
  visibility?: "all" | "public" | "private";
  search?: string;
  includeMuted?: boolean;
}

export interface LiveOrbitState {
  orbitSessions: Map<string, OrbitSession>;
  orbitEnabled: boolean;
  orbitConnected: boolean;
  orbitPublicUrl: string | null;
  localWorkspaceExists: (repoName: string, owner?: string) => boolean;
  resolveOrbitSession?: (owner: string, repoName: string) => OrbitSession | null;
}

export interface LiveState extends LiveOrbitState {
  syncStatus: SyncStatus;
}

interface RepoRow {
  full_name: string;
  owner: string;
  name: string;
  description: string | null;
  url: string;
  is_private: number;
  primary_language: string | null;
  topics_json: string;
  default_branch: string;
  default_branch_sha: string | null;
  default_branch_ci: string;
  allowed_merge_methods_json: string;
  pushed_at: string | null;
  updated_at: string;
  manual_groups: number;
  muted: number;
  pinned: number;
  unreleased_commit_count: number;
  unreleased_commits_json: string;
  compare_etag: string | null;
  compared_base_ref: string | null;
  compared_head_sha: string | null;
  workflows_sha: string | null;
}

interface StoredRepoMetaRow {
  full_name: string;
  name: string;
  owner: string;
  default_branch: string;
  allowed_merge_methods_json: string;
  muted: number;
  pinned: number;
}

interface GroupRow {
  id: string;
  name: string;
  color: string;
  sort_order: number;
  repo_count?: number;
}

interface AssignmentRow {
  repo_full_name: string;
  group_id: string;
}

interface PrRow {
  repo_full_name: string;
  number: number;
  title: string;
  body: string;
  url: string;
  author: string;
  is_bot: number;
  is_dependabot: number;
  is_draft: number;
  is_release_pr: number;
  release_automation_tool: string | null;
  head_ref_name: string;
  head_sha: string;
  base_ref_name: string;
  mergeable: string;
  review_decision: string;
  ci_state: string;
  ci_checks_json: string;
  labels_json: string;
  comments_count: number;
  additions: number;
  deletions: number;
  changed_files: number;
  created_at: string;
  updated_at: string;
}

interface IssueRow {
  repo_full_name: string;
  number: number;
  title: string;
  body: string;
  url: string;
  author: string;
  labels_json: string;
  comments_count: number;
  created_at: string;
  updated_at: string;
}

interface ReleaseRow {
  repo_full_name: string;
  id: number;
  node_id: string | null;
  tag_name: string;
  target_commitish: string | null;
  name: string | null;
  body: string;
  is_draft: number;
  is_prerelease: number;
  url: string;
  created_at: string;
  published_at: string | null;
  updated_at: string;
}

interface WorkflowRow {
  repo_full_name: string;
  file_name: string;
  path: string;
  name: string;
  url: string;
  inputs_json: string;
}

interface TriageRow {
  target_type: string;
  target_key: string;
  snoozed_until: string | null;
  snooze_until_activity: number;
  snoozed_remote_updated_at: string | null;
  updated_at: string;
}

interface OrbitDispatchRow {
  id: number;
  repo_name: string;
  repo_owner: string | null;
  target_type: string | null;
  target_number: number | null;
  action: string;
  prompt: string;
  cloned: number;
  status: string;
  error: string | null;
  orbit_url: string | null;
  created_at: string;
}

interface SyncRunRow {
  id: number;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  status: string;
  error: string | null;
  repos_synced: number;
  rate_limit_remaining: number | null;
  rate_limit_reset_at: string | null;
}

const RELEASE_STATUS_ACTIONABLE = new Set<ReleaseStatusType>([
  "draft_stable",
  "draft_prerelease",
  "prerelease_pending_stable",
  "release_pr_open",
  "unreleased_commits",
]);

const TARGET_KEY_REGEX = /^([^#]+)(#(?:pr-\d+|issue-\d+|release))$/;

function parseJsonArray<T>(raw: string): T[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function mapStoredRepoMeta(row: StoredRepoMetaRow): StoredRepoMeta {
  return {
    fullName: row.full_name,
    name: row.name,
    owner: row.owner,
    defaultBranch: row.default_branch,
    allowedMergeMethods: parseJsonArray<MergeMethod>(row.allowed_merge_methods_json),
    muted: row.muted === 1,
    pinned: row.pinned === 1,
  };
}

export function pickDefaultMergeMethod(allowed: MergeMethod[]): MergeMethod {
  if (allowed.includes("squash")) {
    return "squash";
  }
  if (allowed.includes("merge")) {
    return "merge";
  }
  if (allowed.includes("rebase")) {
    return "rebase";
  }
  return "squash";
}

export function inferRepoGroups(input: {
  name: string;
  primaryLanguage: string | null;
  topics: string[];
  isPrivate: boolean;
}): string[] {
  const lowerName = input.name.toLowerCase();
  const lowerLang = (input.primaryLanguage ?? "").toLowerCase();
  const lowerTopics = input.topics.map((topic) => topic.toLowerCase());
  const groups = new Set<string>();

  if (
    lowerName === "ha" ||
    lowerName.startsWith("ha-") ||
    lowerName.startsWith("homeassistant") ||
    lowerName.startsWith("home-assistant") ||
    lowerTopics.some((t) => t === "home-assistant" || t === "homeassistant" || t === "hacs")
  ) {
    groups.add("home-assistant");
  }

  if (
    lowerLang === "kotlin" ||
    lowerLang === "swift" ||
    lowerLang === "dart" ||
    lowerName.includes("android") ||
    lowerName.includes("ios") ||
    lowerName.includes("mobile") ||
    lowerName.endsWith("-app")
  ) {
    groups.add("mobile");
  }

  if (
    lowerName.includes("workflow") ||
    lowerName.includes("action") ||
    lowerName.includes("cli") ||
    lowerName.includes("infra") ||
    lowerName.includes("docker") ||
    lowerName.includes("orbit") ||
    lowerName.includes("terraform") ||
    lowerTopics.some(
      (t) => t === "github-actions" || t === "cli" || t === "devops" || t === "docker",
    )
  ) {
    groups.add("infra-tools");
  }

  if (
    lowerLang === "typescript" ||
    lowerLang === "javascript" ||
    lowerLang === "html" ||
    lowerLang === "css" ||
    lowerLang === "vue" ||
    lowerLang === "svelte" ||
    lowerName.endsWith("-site") ||
    lowerName.endsWith("-web")
  ) {
    groups.add("web");
  }

  if (groups.size === 0) {
    groups.add("other");
  }

  return Array.from(groups);
}

export function computeReleaseStatus(input: {
  draftReleases: ReleaseRecord[];
  latestRelease: ReleaseRecord | null;
  latestPrerelease: ReleaseRecord | null;
  unreleasedCommitCount: number;
  releasePrs?: ReadonlyArray<unknown>;
}): ReleaseStatusType {
  if (input.draftReleases.some((release) => !release.isPrerelease)) {
    return "draft_stable";
  }
  if (input.draftReleases.some((release) => release.isPrerelease)) {
    return "draft_prerelease";
  }

  const latestStableTime = input.latestRelease
    ? Date.parse(input.latestRelease.publishedAt ?? input.latestRelease.createdAt)
    : Number.NEGATIVE_INFINITY;
  const latestPreTime = input.latestPrerelease
    ? Date.parse(input.latestPrerelease.publishedAt ?? input.latestPrerelease.createdAt)
    : Number.NEGATIVE_INFINITY;

  if (input.latestPrerelease && latestPreTime >= latestStableTime) {
    return "prerelease_pending_stable";
  }

  if ((input.releasePrs?.length ?? 0) > 0) {
    return "release_pr_open";
  }

  if (input.unreleasedCommitCount > 0) {
    return "unreleased_commits";
  }

  if (input.latestRelease) {
    return "up_to_date";
  }

  return "no_releases";
}

function triageMapKey(targetType: string, targetKey: string): string {
  return `${targetType}::${targetKey.toLowerCase()}`;
}

function matchesSearch(haystacks: Array<string | number | null | undefined>, search?: string): boolean {
  if (!search) {
    return true;
  }
  const needle = search.trim().toLowerCase();
  if (!needle) {
    return true;
  }
  return haystacks.some((value) => {
    if (value === null || value === undefined) {
      return false;
    }
    return String(value).toLowerCase().includes(needle);
  });
}

function matchesVisibility(isPrivate: boolean, visibility?: "all" | "public" | "private"): boolean {
  if (!visibility || visibility === "all") {
    return true;
  }
  return visibility === "private" ? isPrivate : !isPrivate;
}

function matchesGroup(repoGroups: string[], group?: string): boolean {
  if (!group || group === "all") {
    return true;
  }
  return repoGroups.includes(group);
}

function matchesOwner(repoOwner: string, filterOwner?: string): boolean {
  if (!filterOwner) {
    return true;
  }
  const trimmed = filterOwner.trim();
  if (!trimmed || trimmed.toLowerCase() === "all") {
    return true;
  }
  return repoOwner.toLowerCase() === trimmed.toLowerCase();
}

export class GhorbitRepository {
  private readonly db: DatabaseSync;
  private readonly detectReleasePrs: boolean;

  constructor(db: DatabaseSync, options?: { detectReleasePrs?: boolean }) {
    this.db = db;
    this.detectReleasePrs = options?.detectReleasePrs ?? true;
  }

  private withTransaction<T>(fn: () => T): T {
    this.db.exec("BEGIN");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private getMeta(key: string): string | null {
    const row = this.db
      .prepare("SELECT value FROM meta WHERE key = ?")
      .get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  private setMeta(key: string, value: string): void {
    this.db
      .prepare(
        "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(key, value);
  }

  public getLastSeenAt(): string | null {
    return this.getMeta("last_seen_at");
  }

  public markAllSeen(atIso: string = new Date().toISOString()): string {
    this.setMeta("last_seen_at", atIso);
    return atIso;
  }

  public listOwners(): string[] {
    const rows = this.db
      .prepare("SELECT DISTINCT owner FROM repos ORDER BY owner COLLATE NOCASE ASC")
      .all() as unknown as Array<{ owner: string }>;
    return rows.map((row) => row.owner);
  }

  public upsertRepoSnapshot(snapshot: RepoSnapshot): void {
    this.withTransaction(() => {
      const fullName = buildRepoFullName(snapshot.owner, snapshot.name);
      const existing = this.db
        .prepare("SELECT full_name, manual_groups FROM repos WHERE full_name = ?")
        .get(fullName) as { full_name: string; manual_groups: number } | undefined;

      const canonicalFullName = existing?.full_name ?? fullName;

      const allowedMethods: MergeMethod[] =
        snapshot.allowedMergeMethods.length > 0
          ? snapshot.allowedMergeMethods
          : ["squash", "merge", "rebase"];

      this.db
        .prepare(
          `INSERT INTO repos (
            full_name, owner, name, description, url, is_private, primary_language, topics_json,
            default_branch, default_branch_sha, default_branch_ci, allowed_merge_methods_json,
            pushed_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(full_name) DO UPDATE SET
            owner = excluded.owner,
            name = excluded.name,
            description = excluded.description,
            url = excluded.url,
            is_private = excluded.is_private,
            primary_language = excluded.primary_language,
            topics_json = excluded.topics_json,
            default_branch = excluded.default_branch,
            default_branch_sha = excluded.default_branch_sha,
            default_branch_ci = excluded.default_branch_ci,
            allowed_merge_methods_json = excluded.allowed_merge_methods_json,
            pushed_at = excluded.pushed_at,
            updated_at = excluded.updated_at`,
        )
        .run(
          fullName,
          snapshot.owner,
          snapshot.name,
          snapshot.description,
          snapshot.url,
          snapshot.isPrivate ? 1 : 0,
          snapshot.primaryLanguage,
          JSON.stringify(snapshot.topics),
          snapshot.defaultBranch,
          snapshot.defaultBranchSha,
          snapshot.defaultBranchCi,
          JSON.stringify(allowedMethods),
          snapshot.pushedAt,
          snapshot.updatedAt,
        );

      if ((existing?.manual_groups ?? 0) === 0) {
        const inferred = inferRepoGroups({
          name: snapshot.name,
          primaryLanguage: snapshot.primaryLanguage,
          topics: snapshot.topics,
          isPrivate: snapshot.isPrivate,
        });
        const existingGroupIds = new Set(
          (this.db.prepare("SELECT id FROM repo_groups").all() as unknown as Array<{ id: string }>).map(
            (row) => row.id,
          ),
        );
        this.db
          .prepare("DELETE FROM repo_group_assignments WHERE repo_full_name = ?")
          .run(canonicalFullName);
        const insertAssignment = this.db.prepare(
          "INSERT OR IGNORE INTO repo_group_assignments (repo_full_name, group_id) VALUES (?, ?)",
        );
        for (const groupId of inferred) {
          if (existingGroupIds.has(groupId)) {
            insertAssignment.run(canonicalFullName, groupId);
          }
        }
      }

      this.db
        .prepare("DELETE FROM pull_requests WHERE repo_full_name = ?")
        .run(canonicalFullName);
      const insertPr = this.db.prepare(
        `INSERT INTO pull_requests (
          repo_full_name, number, title, body, url, author, is_bot, is_dependabot, is_draft,
          is_release_pr, release_automation_tool,
          head_ref_name, head_sha, base_ref_name, mergeable, review_decision, ci_state,
          ci_checks_json, labels_json, comments_count, additions, deletions, changed_files,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const pr of snapshot.pullRequests) {
        insertPr.run(
          canonicalFullName,
          pr.number,
          pr.title,
          pr.body,
          pr.url,
          pr.author,
          pr.isBot ? 1 : 0,
          pr.isDependabot ? 1 : 0,
          pr.isDraft ? 1 : 0,
          pr.isReleasePr ? 1 : 0,
          pr.releaseAutomationTool ?? null,
          pr.headRefName,
          pr.headSha,
          pr.baseRefName,
          pr.mergeable,
          pr.reviewDecision,
          pr.ciState,
          JSON.stringify(pr.ciChecks),
          JSON.stringify(pr.labels),
          pr.commentsCount,
          pr.additions,
          pr.deletions,
          pr.changedFiles,
          pr.createdAt,
          pr.updatedAt,
        );
      }

      this.db.prepare("DELETE FROM issues WHERE repo_full_name = ?").run(canonicalFullName);
      const insertIssue = this.db.prepare(
        `INSERT INTO issues (
          repo_full_name, number, title, body, url, author, labels_json, comments_count,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const issue of snapshot.issues) {
        insertIssue.run(
          canonicalFullName,
          issue.number,
          issue.title,
          issue.body,
          issue.url,
          issue.author,
          JSON.stringify(issue.labels),
          issue.commentsCount,
          issue.createdAt,
          issue.updatedAt,
        );
      }

      this.db.prepare("DELETE FROM releases WHERE repo_full_name = ?").run(canonicalFullName);
      const insertRelease = this.db.prepare(
        `INSERT INTO releases (
          repo_full_name, id, node_id, tag_name, target_commitish, name, body,
          is_draft, is_prerelease, url, created_at, published_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const release of snapshot.releases) {
        insertRelease.run(
          canonicalFullName,
          release.id,
          release.nodeId,
          release.tagName,
          release.targetCommitish,
          release.name,
          release.body,
          release.isDraft ? 1 : 0,
          release.isPrerelease ? 1 : 0,
          release.url,
          release.createdAt,
          release.publishedAt,
          release.updatedAt,
        );
      }
    });
  }

  public pruneMissingRepos(
    activeFullNames: string[],
    scopedOwners?: Set<string>,
    scopedFullNames?: Set<string>,
    preserveFullNames?: Set<string>,
  ): number {
    return this.withTransaction(() => {
      const existingRows = this.db
        .prepare("SELECT full_name, owner FROM repos")
        .all() as unknown as Array<{ full_name: string; owner: string }>;
      const activeSet = new Set(activeFullNames.map((name) => name.toLowerCase()));
      const scopedOwnerSet = scopedOwners
        ? new Set(Array.from(scopedOwners, (owner) => owner.toLowerCase()))
        : null;
      const scopedFullNameSet = scopedFullNames
        ? new Set(Array.from(scopedFullNames, (name) => name.toLowerCase()))
        : null;
      const preserveFullNameSet = preserveFullNames
        ? new Set(Array.from(preserveFullNames, (name) => name.toLowerCase()))
        : null;
      const hasScope = scopedOwnerSet !== null || scopedFullNameSet !== null;
      const deleteStmt = this.db.prepare("DELETE FROM repos WHERE full_name = ?");
      let deleted = 0;
      for (const row of existingRows) {
        const rowFullNameLower = row.full_name.toLowerCase();
        if (preserveFullNameSet?.has(rowFullNameLower)) {
          continue;
        }
        if (hasScope) {
          const ownerMatch = scopedOwnerSet?.has(row.owner.toLowerCase()) ?? false;
          const fullNameMatch = scopedFullNameSet?.has(rowFullNameLower) ?? false;
          if (!ownerMatch && !fullNameMatch) {
            continue;
          }
        }
        if (!activeSet.has(rowFullNameLower)) {
          deleteStmt.run(row.full_name);
          deleted += 1;
        }
      }
      return deleted;
    });
  }

  public getRepoByFullName(owner: string, repoName: string): StoredRepoMeta | null {
    const fullName = buildRepoFullName(owner, repoName);
    const row = this.db
      .prepare(
        `SELECT full_name, name, owner, default_branch, allowed_merge_methods_json, muted, pinned
         FROM repos WHERE full_name = ?`,
      )
      .get(fullName) as StoredRepoMetaRow | undefined;
    if (!row) {
      return null;
    }
    return mapStoredRepoMeta(row);
  }

  public resolveRepo(repoName: string, owner?: string): StoredRepoMeta | null {
    if (owner) {
      return this.getRepoByFullName(owner, repoName);
    }

    if (repoName.includes("/")) {
      const parsed = parseRepoFullName(repoName);
      if (!parsed) {
        return null;
      }
      return this.getRepoByFullName(parsed.owner, parsed.name);
    }

    const rows = this.db
      .prepare(
        `SELECT full_name, name, owner, default_branch, allowed_merge_methods_json, muted, pinned
         FROM repos WHERE name = ? COLLATE NOCASE ORDER BY owner COLLATE NOCASE ASC`,
      )
      .all(repoName) as unknown as StoredRepoMetaRow[];

    if (rows.length === 0) {
      return null;
    }
    if (rows.length === 1) {
      return mapStoredRepoMeta(rows[0]!);
    }
    throw new HttpError(
      409,
      `Repository name '${repoName}' exists under multiple owners (${rows.map((r) => r.owner).join(", ")}); specify owner/repo`,
    );
  }

  public getRepoByName(repoName: string): StoredRepoMeta | null {
    return this.resolveRepo(repoName);
  }

  public updateRepoEnrichment(
    repoIdentifier: string,
    update: RepoEnrichmentUpdate,
    owner?: string,
  ): void {
    this.withTransaction(() => {
      const resolved = this.resolveRepo(repoIdentifier, owner);
      if (!resolved) {
        return;
      }
      const fullName = resolved.fullName;

      if (
        update.unreleasedCommitCount !== undefined ||
        update.unreleasedCommits !== undefined ||
        update.compareEtag !== undefined ||
        update.comparedBaseRef !== undefined ||
        update.comparedHeadSha !== undefined
      ) {
        const current = this.db
          .prepare(
            `SELECT unreleased_commit_count, unreleased_commits_json, compare_etag,
                    compared_base_ref, compared_head_sha
             FROM repos WHERE full_name = ?`,
          )
          .get(fullName) as
          | {
              unreleased_commit_count: number;
              unreleased_commits_json: string;
              compare_etag: string | null;
              compared_base_ref: string | null;
              compared_head_sha: string | null;
            }
          | undefined;
        if (!current) {
          return;
        }
        this.db
          .prepare(
            `UPDATE repos SET
              unreleased_commit_count = ?,
              unreleased_commits_json = ?,
              compare_etag = ?,
              compared_base_ref = ?,
              compared_head_sha = ?
             WHERE full_name = ?`,
          )
          .run(
            update.unreleasedCommitCount ?? current.unreleased_commit_count,
            update.unreleasedCommits !== undefined
              ? JSON.stringify(update.unreleasedCommits)
              : current.unreleased_commits_json,
            update.compareEtag !== undefined ? update.compareEtag : current.compare_etag,
            update.comparedBaseRef !== undefined
              ? update.comparedBaseRef
              : current.compared_base_ref,
            update.comparedHeadSha !== undefined
              ? update.comparedHeadSha
              : current.compared_head_sha,
            fullName,
          );
      }

      if (update.workflows !== undefined) {
        this.db.prepare("DELETE FROM release_workflows WHERE repo_full_name = ?").run(fullName);
        const insertWorkflow = this.db.prepare(
          `INSERT INTO release_workflows (repo_full_name, file_name, path, name, url, inputs_json)
           VALUES (?, ?, ?, ?, ?, ?)`,
        );
        for (const workflow of update.workflows) {
          insertWorkflow.run(
            fullName,
            workflow.fileName,
            workflow.path,
            workflow.name,
            workflow.url,
            JSON.stringify(workflow.inputs),
          );
        }
      }

      if (update.workflowsSha !== undefined) {
        this.db
          .prepare("UPDATE repos SET workflows_sha = ? WHERE full_name = ?")
          .run(update.workflowsSha, fullName);
      }
    });
  }

  public getRepoCompareCache(
    repoIdentifier: string,
    owner?: string,
  ): {
    etag: string | null;
    baseRef: string | null;
    headSha: string | null;
    unreleasedCommitCount: number;
    unreleasedCommits: CommitSummary[];
  } | null {
    const resolved = this.resolveRepo(repoIdentifier, owner);
    if (!resolved) {
      return null;
    }
    const row = this.db
      .prepare(
        `SELECT compare_etag, compared_base_ref, compared_head_sha,
                unreleased_commit_count, unreleased_commits_json
         FROM repos WHERE full_name = ?`,
      )
      .get(resolved.fullName) as
      | {
          compare_etag: string | null;
          compared_base_ref: string | null;
          compared_head_sha: string | null;
          unreleased_commit_count: number;
          unreleased_commits_json: string;
        }
      | undefined;
    if (!row) {
      return null;
    }
    return {
      etag: row.compare_etag,
      baseRef: row.compared_base_ref,
      headSha: row.compared_head_sha,
      unreleasedCommitCount: row.unreleased_commit_count,
      unreleasedCommits: parseJsonArray<CommitSummary>(row.unreleased_commits_json),
    };
  }

  public getRepoWorkflowsCache(
    repoIdentifier: string,
    owner?: string,
  ): {
    workflowsSha: string | null;
    workflows: ReleaseWorkflow[];
  } | null {
    const resolved = this.resolveRepo(repoIdentifier, owner);
    if (!resolved) {
      return null;
    }
    const row = this.db
      .prepare("SELECT workflows_sha FROM repos WHERE full_name = ?")
      .get(resolved.fullName) as { workflows_sha: string | null } | undefined;
    if (!row) {
      return null;
    }
    const wfRows = this.db
      .prepare(
        `SELECT repo_full_name, file_name, path, name, url, inputs_json
         FROM release_workflows WHERE repo_full_name = ? ORDER BY file_name ASC`,
      )
      .all(resolved.fullName) as unknown as WorkflowRow[];
    return {
      workflowsSha: row.workflows_sha,
      workflows: wfRows.map((wf) => ({
        repoName: resolved.name,
        fileName: wf.file_name,
        path: wf.path,
        name: wf.name,
        url: wf.url,
        inputs: parseJsonArray<WorkflowInput>(wf.inputs_json),
      })),
    };
  }

  public getPullRequest(
    repoIdentifier: string,
    prNumber: number,
    owner?: string,
  ): {
    isBot: boolean;
    isDependabot: boolean;
    isDraft: boolean;
    isReleasePr: boolean;
    releaseAutomationTool: ReleaseAutomationTool | null;
    ciState: CiState;
    mergeable: MergeableState;
  } | null {
    const resolved = this.resolveRepo(repoIdentifier, owner);
    if (!resolved) {
      return null;
    }
    const row = this.db
      .prepare(
        `SELECT is_bot, is_dependabot, is_draft, is_release_pr, release_automation_tool,
                ci_state, mergeable
         FROM pull_requests WHERE repo_full_name = ? AND number = ?`,
      )
      .get(resolved.fullName, prNumber) as
      | {
          is_bot: number;
          is_dependabot: number;
          is_draft: number;
          is_release_pr: number;
          release_automation_tool: string | null;
          ci_state: string;
          mergeable: string;
        }
      | undefined;
    if (!row) {
      return null;
    }
    const isReleasePr = this.detectReleasePrs && row.is_release_pr === 1;
    return {
      isBot: row.is_bot === 1,
      isDependabot: row.is_dependabot === 1,
      isDraft: row.is_draft === 1,
      isReleasePr,
      releaseAutomationTool: isReleasePr
        ? (row.release_automation_tool as ReleaseAutomationTool | null)
        : null,
      ciState: row.ci_state as CiState,
      mergeable: row.mergeable as MergeableState,
    };
  }

  public countRepos(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM repos")
      .get() as { count: number } | undefined;
    return row?.count ?? 0;
  }

  private loadTriageMap(): Map<string, TriageRow> {
    const rows = this.db
      .prepare(
        `SELECT target_type, target_key, snoozed_until, snooze_until_activity,
                snoozed_remote_updated_at, updated_at
         FROM triage_state`,
      )
      .all() as unknown as TriageRow[];
    const map = new Map<string, TriageRow>();
    for (const row of rows) {
      map.set(triageMapKey(row.target_type, row.target_key), row);
    }
    return map;
  }

  private evaluateSnooze(
    triageMap: Map<string, TriageRow>,
    targetType: SnoozeTargetType,
    targetKey: string,
    remoteUpdatedAt: string,
    nowMs: number,
  ): {
    snoozedUntil: string | null;
    snoozeUntilActivity: boolean;
    isSnoozed: boolean;
  } {
    const mapKey = triageMapKey(targetType, targetKey);
    const row = triageMap.get(mapKey);
    if (!row) {
      return { snoozedUntil: null, snoozeUntilActivity: false, isSnoozed: false };
    }

    if (row.snooze_until_activity === 1) {
      if (
        row.snoozed_remote_updated_at &&
        Date.parse(remoteUpdatedAt) > Date.parse(row.snoozed_remote_updated_at)
      ) {
        this.db
          .prepare("DELETE FROM triage_state WHERE target_type = ? AND target_key = ? COLLATE NOCASE")
          .run(targetType, row.target_key);
        triageMap.delete(mapKey);
        return { snoozedUntil: null, snoozeUntilActivity: false, isSnoozed: false };
      }
      return {
        snoozedUntil: row.snoozed_until,
        snoozeUntilActivity: true,
        isSnoozed: true,
      };
    }

    if (row.snoozed_until) {
      const untilMs = Date.parse(row.snoozed_until);
      if (Number.isFinite(untilMs) && untilMs > nowMs) {
        return {
          snoozedUntil: row.snoozed_until,
          snoozeUntilActivity: false,
          isSnoozed: true,
        };
      }
      return {
        snoozedUntil: null,
        snoozeUntilActivity: false,
        isSnoozed: false,
      };
    }

    return { snoozedUntil: null, snoozeUntilActivity: false, isSnoozed: false };
  }

  private isItemUnread(updatedAt: string, lastSeenAt: string | null): boolean {
    if (!lastSeenAt) {
      return true;
    }
    return Date.parse(updatedAt) > Date.parse(lastSeenAt);
  }

  private resolveOrbitSessionForRepo(
    live: LiveOrbitState,
    repoRow: RepoRow,
  ): OrbitSession | null {
    if (live.resolveOrbitSession) {
      return live.resolveOrbitSession(repoRow.owner, repoRow.name);
    }
    return (
      live.orbitSessions.get(repoRow.full_name) ??
      live.orbitSessions.get(repoRow.full_name.toLowerCase()) ??
      live.orbitSessions.get(repoRow.name) ??
      null
    );
  }

  private loadAllRepoBundles(live: LiveOrbitState): {
    repos: RepoSummary[];
    repoMap: Map<string, RepoSummary>;
    prs: PullRequest[];
    issues: Issue[];
    releasesByRepo: Map<string, ReleaseRecord[]>;
  } {
    const nowMs = Date.now();
    const lastSeenAt = this.getLastSeenAt();
    const triageMap = this.loadTriageMap();

    const repoRows = this.db
      .prepare(
        "SELECT * FROM repos ORDER BY pinned DESC, pushed_at DESC, owner COLLATE NOCASE ASC, name COLLATE NOCASE ASC",
      )
      .all() as unknown as RepoRow[];

    const repoRowMap = new Map<string, RepoRow>();
    for (const row of repoRows) {
      repoRowMap.set(row.full_name.toLowerCase(), row);
    }

    const assignmentRows = this.db
      .prepare("SELECT repo_full_name, group_id FROM repo_group_assignments")
      .all() as unknown as AssignmentRow[];
    const groupsByRepo = new Map<string, string[]>();
    for (const row of assignmentRows) {
      const key = row.repo_full_name.toLowerCase();
      const list = groupsByRepo.get(key) ?? [];
      list.push(row.group_id);
      groupsByRepo.set(key, list);
    }

    const workflowRows = this.db
      .prepare("SELECT * FROM release_workflows ORDER BY file_name ASC")
      .all() as unknown as WorkflowRow[];
    const workflowsByRepo = new Map<string, ReleaseWorkflow[]>();
    for (const row of workflowRows) {
      const key = row.repo_full_name.toLowerCase();
      const repoRow = repoRowMap.get(key);
      if (!repoRow) {
        continue;
      }
      const list = workflowsByRepo.get(key) ?? [];
      list.push({
        repoName: repoRow.name,
        fileName: row.file_name,
        path: row.path,
        name: row.name,
        url: row.url,
        inputs: parseJsonArray<WorkflowInput>(row.inputs_json),
      });
      workflowsByRepo.set(key, list);
    }

    const releaseRows = this.db
      .prepare("SELECT * FROM releases ORDER BY COALESCE(published_at, created_at) DESC, id DESC")
      .all() as unknown as ReleaseRow[];
    const releasesByRepo = new Map<string, ReleaseRecord[]>();
    for (const row of releaseRows) {
      const key = row.repo_full_name.toLowerCase();
      const repoRow = repoRowMap.get(key);
      if (!repoRow) {
        continue;
      }
      const list = releasesByRepo.get(key) ?? [];
      list.push({
        id: row.id,
        nodeId: row.node_id,
        repoName: repoRow.name,
        tagName: row.tag_name,
        targetCommitish: row.target_commitish,
        name: row.name,
        body: row.body,
        isDraft: row.is_draft === 1,
        isPrerelease: row.is_prerelease === 1,
        url: row.url,
        createdAt: row.created_at,
        publishedAt: row.published_at,
        updatedAt: row.updated_at,
      });
      releasesByRepo.set(key, list);
    }

    const prRows = this.db
      .prepare("SELECT * FROM pull_requests ORDER BY updated_at DESC")
      .all() as unknown as PrRow[];

    const issueRows = this.db
      .prepare("SELECT * FROM issues ORDER BY updated_at DESC")
      .all() as unknown as IssueRow[];

    const humanPrCountByRepo = new Map<string, number>();
    const botPrCountByRepo = new Map<string, number>();
    const openIssueCountByRepo = new Map<string, number>();
    const releasePrsByRepo = new Map<string, PullRequest[]>();

    const prs: PullRequest[] = [];
    for (const row of prRows) {
      const repoKey = row.repo_full_name.toLowerCase();
      const repoRow = repoRowMap.get(repoKey);
      if (!repoRow) {
        continue;
      }
      const isBot = row.is_bot === 1;
      if (isBot) {
        botPrCountByRepo.set(repoKey, (botPrCountByRepo.get(repoKey) ?? 0) + 1);
      } else {
        humanPrCountByRepo.set(repoKey, (humanPrCountByRepo.get(repoKey) ?? 0) + 1);
      }

      const isReleasePr = this.detectReleasePrs && row.is_release_pr === 1;
      const releaseAutomationTool = isReleasePr
        ? (row.release_automation_tool as ReleaseAutomationTool | null)
        : null;

      const allowedMethods = parseJsonArray<MergeMethod>(repoRow.allowed_merge_methods_json);
      const safeAllowed: MergeMethod[] =
        allowedMethods.length > 0 ? allowedMethods : ["squash", "merge", "rebase"];
      const snooze = this.evaluateSnooze(
        triageMap,
        "pr",
        buildPrTargetKey(repoRow.name, row.number, repoRow.owner),
        row.updated_at,
        nowMs,
      );

      const mappedPr: PullRequest = {
        repoOwner: repoRow.owner,
        repoName: repoRow.name,
        repoIsPrivate: repoRow.is_private === 1,
        repoGroups: groupsByRepo.get(repoKey) ?? [],
        repoAllowedMergeMethods: safeAllowed,
        repoDefaultMergeMethod: pickDefaultMergeMethod(safeAllowed),
        number: row.number,
        title: row.title,
        body: row.body,
        url: row.url,
        author: row.author,
        isBot,
        isDependabot: row.is_dependabot === 1,
        isDraft: row.is_draft === 1,
        isReleasePr,
        releaseAutomationTool,
        headRefName: row.head_ref_name,
        headSha: row.head_sha,
        baseRefName: row.base_ref_name,
        mergeable: row.mergeable as MergeableState,
        reviewDecision: row.review_decision as ReviewDecision,
        ciState: row.ci_state as CiState,
        ciChecks: parseJsonArray<CiCheck>(row.ci_checks_json),
        labels: parseJsonArray<Label>(row.labels_json),
        commentsCount: row.comments_count,
        additions: row.additions,
        deletions: row.deletions,
        changedFiles: row.changed_files,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        snoozedUntil: snooze.snoozedUntil,
        snoozeUntilActivity: snooze.snoozeUntilActivity,
        isSnoozed: snooze.isSnoozed,
        isUnread: this.isItemUnread(row.updated_at, lastSeenAt),
        orbitSession: this.resolveOrbitSessionForRepo(live, repoRow),
        localWorkspaceExists: live.localWorkspaceExists(repoRow.name, repoRow.owner),
      };
      prs.push(mappedPr);
      if (isReleasePr) {
        const list = releasePrsByRepo.get(repoKey) ?? [];
        list.push(mappedPr);
        releasePrsByRepo.set(repoKey, list);
      }
    }

    const issues: Issue[] = [];
    for (const row of issueRows) {
      const repoKey = row.repo_full_name.toLowerCase();
      const repoRow = repoRowMap.get(repoKey);
      if (!repoRow) {
        continue;
      }
      openIssueCountByRepo.set(repoKey, (openIssueCountByRepo.get(repoKey) ?? 0) + 1);
      const snooze = this.evaluateSnooze(
        triageMap,
        "issue",
        buildIssueTargetKey(repoRow.name, row.number, repoRow.owner),
        row.updated_at,
        nowMs,
      );

      issues.push({
        repoOwner: repoRow.owner,
        repoName: repoRow.name,
        repoIsPrivate: repoRow.is_private === 1,
        repoGroups: groupsByRepo.get(repoKey) ?? [],
        number: row.number,
        title: row.title,
        body: row.body,
        url: row.url,
        author: row.author,
        labels: parseJsonArray<Label>(row.labels_json),
        commentsCount: row.comments_count,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        snoozedUntil: snooze.snoozedUntil,
        snoozeUntilActivity: snooze.snoozeUntilActivity,
        isSnoozed: snooze.isSnoozed,
        isUnread: this.isItemUnread(row.updated_at, lastSeenAt),
        orbitSession: this.resolveOrbitSessionForRepo(live, repoRow),
        localWorkspaceExists: live.localWorkspaceExists(repoRow.name, repoRow.owner),
      });
    }

    const repos: RepoSummary[] = [];
    const repoMap = new Map<string, RepoSummary>();
    for (const row of repoRows) {
      const repoKey = row.full_name.toLowerCase();
      const allowedMethods = parseJsonArray<MergeMethod>(row.allowed_merge_methods_json);
      const safeAllowed: MergeMethod[] =
        allowedMethods.length > 0 ? allowedMethods : ["squash", "merge", "rebase"];
      const repoReleases = releasesByRepo.get(repoKey) ?? [];
      const draftReleases = repoReleases.filter((r) => r.isDraft);
      const latestRelease = repoReleases.find((r) => !r.isDraft && !r.isPrerelease) ?? null;
      const latestPrerelease = repoReleases.find((r) => !r.isDraft && r.isPrerelease) ?? null;
      const repoReleasePrs = releasePrsByRepo.get(repoKey) ?? [];
      const releaseStatus = computeReleaseStatus({
        draftReleases,
        latestRelease,
        latestPrerelease,
        unreleasedCommitCount: row.unreleased_commit_count,
        releasePrs: repoReleasePrs,
      });

      const releaseRemoteUpdatedAt = [
        row.pushed_at ?? row.updated_at,
        ...repoReleases.map((r) => r.updatedAt),
        ...repoReleasePrs.map((p) => p.updatedAt),
      ].reduce((latest, current) => (Date.parse(current) > Date.parse(latest) ? current : latest));

      const snooze = this.evaluateSnooze(
        triageMap,
        "release",
        buildReleaseTargetKey(row.name, row.owner),
        releaseRemoteUpdatedAt,
        nowMs,
      );

      const summary: RepoSummary = {
        owner: row.owner,
        name: row.name,
        fullName: buildRepoFullName(row.owner, row.name),
        description: row.description,
        url: row.url,
        isPrivate: row.is_private === 1,
        primaryLanguage: row.primary_language,
        topics: parseJsonArray<string>(row.topics_json),
        defaultBranch: row.default_branch,
        defaultBranchSha: row.default_branch_sha,
        defaultBranchCi: row.default_branch_ci as CiState,
        allowedMergeMethods: safeAllowed,
        defaultMergeMethod: pickDefaultMergeMethod(safeAllowed),
        pushedAt: row.pushed_at,
        updatedAt: row.updated_at,
        groups: groupsByRepo.get(repoKey) ?? [],
        manualGroups: row.manual_groups === 1,
        muted: row.muted === 1,
        pinned: row.pinned === 1,
        humanPrCount: humanPrCountByRepo.get(repoKey) ?? 0,
        botPrCount: botPrCountByRepo.get(repoKey) ?? 0,
        openIssueCount: openIssueCountByRepo.get(repoKey) ?? 0,
        releaseStatus,
        unreleasedCommitCount: row.unreleased_commit_count,
        unreleasedCommits: parseJsonArray<CommitSummary>(row.unreleased_commits_json),
        latestRelease,
        latestPrerelease,
        draftReleases,
        releasePrs: repoReleasePrs,
        releaseWorkflows: workflowsByRepo.get(repoKey) ?? [],
        orbitSession: this.resolveOrbitSessionForRepo(live, row),
        localWorkspaceExists: live.localWorkspaceExists(row.name, row.owner),
        snoozedUntil: snooze.snoozedUntil,
        snoozeUntilActivity: snooze.snoozeUntilActivity,
        isSnoozed: snooze.isSnoozed,
        isUnread: this.isItemUnread(releaseRemoteUpdatedAt, lastSeenAt),
      };

      repos.push(summary);
      repoMap.set(repoKey, summary);
    }

    return { repos, repoMap, prs, issues, releasesByRepo };
  }

  public listRepos(filters: RepoListFilters, live: LiveOrbitState): RepoSummary[] {
    const { repos } = this.loadAllRepoBundles(live);
    return repos.filter((repo) => {
      if (!filters.includeMuted && repo.muted) {
        return false;
      }
      if (!matchesOwner(repo.owner, filters.owner)) {
        return false;
      }
      if (!matchesGroup(repo.groups, filters.group)) {
        return false;
      }
      if (!matchesVisibility(repo.isPrivate, filters.visibility)) {
        return false;
      }
      return matchesSearch(
        [
          repo.owner,
          repo.name,
          repo.fullName,
          repo.description,
          repo.primaryLanguage,
          ...repo.topics,
        ],
        filters.search,
      );
    });
  }

  public getRepoDetail(
    repoIdentifier: string,
    live: LiveOrbitState,
    owner?: string,
  ): RepoDetailResponse | null {
    const resolved = this.resolveRepo(repoIdentifier, owner);
    if (!resolved) {
      return null;
    }
    const repoKey = resolved.fullName.toLowerCase();
    const { repoMap, prs, issues, releasesByRepo } = this.loadAllRepoBundles(live);
    const repo = repoMap.get(repoKey);
    if (!repo) {
      return null;
    }

    return {
      repo,
      pullRequests: prs.filter(
        (pr) => buildRepoFullName(pr.repoOwner, pr.repoName).toLowerCase() === repoKey,
      ),
      issues: issues.filter(
        (issue) => buildRepoFullName(issue.repoOwner, issue.repoName).toLowerCase() === repoKey,
      ),
      releases: releasesByRepo.get(repoKey) ?? [],
      orbitEnabled: live.orbitEnabled,
      orbitConnected: live.orbitConnected,
      orbitPublicUrl: live.orbitPublicUrl,
    };
  }

  public getActionQueue(filters: QueueFilters, live: LiveState): ActionQueueResponse {
    const { repos, repoMap, prs, issues } = this.loadAllRepoBundles(live);
    const groups = this.listGroups();
    const owners = this.listOwners();

    const includeSnoozed = filters.includeSnoozed === true;
    const showMuted = filters.showMuted === true;

    const repoAllowed = (repo: RepoSummary | undefined): boolean => {
      if (!repo) {
        return false;
      }
      if (!showMuted && repo.muted) {
        return false;
      }
      if (!matchesOwner(repo.owner, filters.owner)) {
        return false;
      }
      if (!matchesGroup(repo.groups, filters.group)) {
        return false;
      }
      return matchesVisibility(repo.isPrivate, filters.visibility);
    };

    const readyToMerge: PullRequest[] = [];
    const prsNeedingAttention: PullRequest[] = [];
    const dependabotPrs: PullRequest[] = [];

    for (const pr of prs) {
      if (pr.isReleasePr) {
        continue;
      }
      const repoKey = buildRepoFullName(pr.repoOwner, pr.repoName).toLowerCase();
      if (!repoAllowed(repoMap.get(repoKey))) {
        continue;
      }
      if (!includeSnoozed && pr.isSnoozed) {
        continue;
      }
      if (
        !matchesSearch(
          [
            pr.repoOwner,
            pr.repoName,
            `${pr.repoOwner}/${pr.repoName}`,
            pr.number,
            pr.title,
            pr.author,
            pr.headRefName,
            pr.body,
          ],
          filters.search,
        )
      ) {
        continue;
      }

      if (pr.isBot) {
        dependabotPrs.push(pr);
      } else if (!pr.isDraft && pr.ciState === "SUCCESS" && pr.mergeable === "MERGEABLE") {
        readyToMerge.push(pr);
      } else {
        prsNeedingAttention.push(pr);
      }
    }

    dependabotPrs.sort((a, b) => {
      const aGreen = a.ciState === "SUCCESS" && a.mergeable === "MERGEABLE" ? 1 : 0;
      const bGreen = b.ciState === "SUCCESS" && b.mergeable === "MERGEABLE" ? 1 : 0;
      if (aGreen !== bGreen) {
        return bGreen - aGreen;
      }
      return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    });

    const releasePriority: Record<ReleaseStatusType, number> = {
      draft_stable: 1,
      prerelease_pending_stable: 2,
      release_pr_open: 3,
      draft_prerelease: 4,
      unreleased_commits: 5,
      up_to_date: 6,
      no_releases: 7,
    };

    const readyToRelease = repos
      .filter((repo) => {
        if (!repoAllowed(repo)) {
          return false;
        }
        if (!RELEASE_STATUS_ACTIONABLE.has(repo.releaseStatus)) {
          return false;
        }
        if (!includeSnoozed && repo.isSnoozed) {
          return false;
        }
        return matchesSearch(
          [
            repo.owner,
            repo.name,
            repo.fullName,
            repo.description,
            repo.latestRelease?.tagName,
            repo.latestPrerelease?.tagName,
            ...repo.draftReleases.map((r) => r.tagName),
            ...repo.releasePrs.flatMap((p) => [
              p.title,
              `#${p.number}`,
              p.releaseAutomationTool,
              p.headRefName,
            ]),
          ],
          filters.search,
        );
      })
      .sort((a, b) => {
        const rankDiff = releasePriority[a.releaseStatus] - releasePriority[b.releaseStatus];
        if (rankDiff !== 0) {
          return rankDiff;
        }
        return Date.parse(b.pushedAt ?? b.updatedAt) - Date.parse(a.pushedAt ?? a.updatedAt);
      });

    const openIssues = issues
      .filter((issue) => {
        const repoKey = buildRepoFullName(issue.repoOwner, issue.repoName).toLowerCase();
        if (!repoAllowed(repoMap.get(repoKey))) {
          return false;
        }
        if (!includeSnoozed && issue.isSnoozed) {
          return false;
        }
        return matchesSearch(
          [
            issue.repoOwner,
            issue.repoName,
            `${issue.repoOwner}/${issue.repoName}`,
            issue.number,
            issue.title,
            issue.author,
            issue.body,
          ],
          filters.search,
        );
      })
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

    const dependabotGreen = dependabotPrs.filter(
      (pr) => !pr.isDraft && pr.ciState === "SUCCESS" && pr.mergeable === "MERGEABLE",
    ).length;

    const unreadTotal =
      readyToMerge.filter((p) => p.isUnread).length +
      prsNeedingAttention.filter((p) => p.isUnread).length +
      dependabotPrs.filter((p) => p.isUnread).length +
      readyToRelease.filter((r) => r.isUnread).length +
      openIssues.filter((i) => i.isUnread).length;

    const mutedRepos = repos.filter((r) => r.muted).length;

    return {
      readyToMerge,
      prsNeedingAttention,
      readyToRelease,
      openIssues,
      dependabotPrs,
      groups,
      owners,
      counts: {
        readyToMerge: readyToMerge.length,
        prsNeedingAttention: prsNeedingAttention.length,
        readyToRelease: readyToRelease.length,
        openIssues: openIssues.length,
        dependabotPrs: dependabotPrs.length,
        dependabotGreen,
        unreadTotal,
        totalRepos: repos.length,
        mutedRepos,
      },
      syncStatus: live.syncStatus,
      orbitEnabled: live.orbitEnabled,
      orbitConnected: live.orbitConnected,
      orbitPublicUrl: live.orbitPublicUrl,
    };
  }

  public listGroups(): RepoGroup[] {
    const rows = this.db
      .prepare(
        `SELECT g.id, g.name, g.color, g.sort_order,
                COUNT(a.repo_full_name) AS repo_count
         FROM repo_groups g
         LEFT JOIN repo_group_assignments a ON a.group_id = g.id
         GROUP BY g.id
         ORDER BY g.sort_order ASC, g.name ASC`,
      )
      .all() as unknown as GroupRow[];

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      color: row.color,
      sortOrder: row.sort_order,
      repoCount: row.repo_count ?? 0,
    }));
  }

  public createGroup(input: CreateGroupRequest): RepoGroup {
    const existing = this.db
      .prepare("SELECT id FROM repo_groups WHERE id = ?")
      .get(input.id);
    if (existing) {
      throw new HttpError(409, `Group '${input.id}' already exists`);
    }
    this.db
      .prepare("INSERT INTO repo_groups (id, name, color, sort_order) VALUES (?, ?, ?, ?)")
      .run(input.id, input.name, input.color, input.sortOrder);

    return {
      id: input.id,
      name: input.name,
      color: input.color,
      sortOrder: input.sortOrder,
      repoCount: 0,
    };
  }

  public updateGroup(id: string, patch: UpdateGroupRequest): RepoGroup {
    const existing = this.db
      .prepare("SELECT id, name, color, sort_order FROM repo_groups WHERE id = ?")
      .get(id) as GroupRow | undefined;
    if (!existing) {
      throw new HttpError(404, `Group '${id}' not found`);
    }

    const name = patch.name ?? existing.name;
    const color = patch.color ?? existing.color;
    const sortOrder = patch.sortOrder ?? existing.sort_order;

    this.db
      .prepare("UPDATE repo_groups SET name = ?, color = ?, sort_order = ? WHERE id = ?")
      .run(name, color, sortOrder, id);

    const countRow = this.db
      .prepare("SELECT COUNT(*) AS count FROM repo_group_assignments WHERE group_id = ?")
      .get(id) as { count: number } | undefined;

    return {
      id,
      name,
      color,
      sortOrder,
      repoCount: countRow?.count ?? 0,
    };
  }

  public deleteGroup(id: string): void {
    const result = this.db.prepare("DELETE FROM repo_groups WHERE id = ?").run(id);
    if (result.changes === 0) {
      throw new HttpError(404, `Group '${id}' not found`);
    }
  }

  public updateRepoSettings(
    repoIdentifier: string,
    patch: RepoSettingsPatch,
    owner?: string,
  ): void {
    this.withTransaction(() => {
      const resolved = this.resolveRepo(repoIdentifier, owner);
      if (!resolved) {
        const label = owner ? `${owner}/${repoIdentifier}` : repoIdentifier;
        throw new HttpError(404, `Repository '${label}' not found`);
      }
      const fullName = resolved.fullName;

      if (patch.muted !== undefined || patch.pinned !== undefined) {
        this.db
          .prepare("UPDATE repos SET muted = ?, pinned = ? WHERE full_name = ?")
          .run(
            patch.muted !== undefined ? (patch.muted ? 1 : 0) : resolved.muted ? 1 : 0,
            patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : resolved.pinned ? 1 : 0,
            fullName,
          );
      }

      if (patch.groupIds !== undefined) {
        const validGroups = new Set(
          (this.db.prepare("SELECT id FROM repo_groups").all() as unknown as Array<{ id: string }>).map(
            (row) => row.id,
          ),
        );
        for (const groupId of patch.groupIds) {
          if (!validGroups.has(groupId)) {
            throw new HttpError(400, `Unknown group '${groupId}'`);
          }
        }
        this.db
          .prepare("UPDATE repos SET manual_groups = 1 WHERE full_name = ?")
          .run(fullName);
        this.db
          .prepare("DELETE FROM repo_group_assignments WHERE repo_full_name = ?")
          .run(fullName);
        const insertAssignment = this.db.prepare(
          "INSERT OR IGNORE INTO repo_group_assignments (repo_full_name, group_id) VALUES (?, ?)",
        );
        for (const groupId of patch.groupIds) {
          insertAssignment.run(fullName, groupId);
        }
      }
    });
  }

  private normalizeTargetKey(targetKey: string, allowAmbiguous: boolean): string {
    const match = TARGET_KEY_REGEX.exec(targetKey);
    if (!match?.[1] || !match[2]) {
      return targetKey;
    }
    const repoPart = match[1];
    const suffix = match[2];

    if (repoPart.includes("/")) {
      const resolved = this.resolveRepo(repoPart);
      return resolved ? `${resolved.fullName}${suffix}` : targetKey;
    }

    try {
      const resolved = this.resolveRepo(repoPart);
      return resolved ? `${resolved.fullName}${suffix}` : targetKey;
    } catch (error) {
      if (allowAmbiguous) {
        return targetKey;
      }
      throw error;
    }
  }

  private lookupTargetRemoteUpdatedAt(targetType: SnoozeTargetType, targetKey: string): string {
    const match = TARGET_KEY_REGEX.exec(targetKey);
    if (match?.[1] && match[2]) {
      const repoPart = match[1];
      const suffix = match[2];
      const resolved = this.resolveRepo(repoPart);
      const repoFullName = resolved?.fullName ?? (repoPart.includes("/") ? repoPart : null);

      if (repoFullName) {
        if (targetType === "pr") {
          const numMatch = /^#pr-(\d+)$/.exec(suffix);
          if (numMatch?.[1]) {
            const row = this.db
              .prepare(
                "SELECT updated_at FROM pull_requests WHERE repo_full_name = ? AND number = ?",
              )
              .get(repoFullName, Number(numMatch[1])) as { updated_at: string } | undefined;
            if (row) {
              return row.updated_at;
            }
          }
        } else if (targetType === "issue") {
          const numMatch = /^#issue-(\d+)$/.exec(suffix);
          if (numMatch?.[1]) {
            const row = this.db
              .prepare("SELECT updated_at FROM issues WHERE repo_full_name = ? AND number = ?")
              .get(repoFullName, Number(numMatch[1])) as { updated_at: string } | undefined;
            if (row) {
              return row.updated_at;
            }
          }
        } else if (targetType === "release" && suffix === "#release") {
          const row = this.db
            .prepare("SELECT COALESCE(pushed_at, updated_at) AS ts FROM repos WHERE full_name = ?")
            .get(repoFullName) as { ts: string } | undefined;
          if (row) {
            return row.ts;
          }
        }
      }
    }
    return new Date().toISOString();
  }

  public setSnooze(input: {
    targetType: SnoozeTargetType;
    targetKey: string;
    until?: string | null;
    untilActivity?: boolean;
    remoteUpdatedAt?: string;
  }): void {
    const normalizedKey = this.normalizeTargetKey(input.targetKey, false);
    const now = new Date().toISOString();
    const untilActivity = input.untilActivity === true;
    const remoteUpdatedAt = untilActivity
      ? input.remoteUpdatedAt ?? this.lookupTargetRemoteUpdatedAt(input.targetType, normalizedKey)
      : null;

    this.withTransaction(() => {
      this.db
        .prepare(
          "DELETE FROM triage_state WHERE target_type = ? AND target_key = ? COLLATE NOCASE",
        )
        .run(input.targetType, normalizedKey);
      this.db
        .prepare(
          `INSERT INTO triage_state (
            target_type, target_key, snoozed_until, snooze_until_activity,
            snoozed_remote_updated_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(target_type, target_key) DO UPDATE SET
            snoozed_until = excluded.snoozed_until,
            snooze_until_activity = excluded.snooze_until_activity,
            snoozed_remote_updated_at = excluded.snoozed_remote_updated_at,
            updated_at = excluded.updated_at`,
        )
        .run(
          input.targetType,
          normalizedKey,
          input.until ?? null,
          untilActivity ? 1 : 0,
          remoteUpdatedAt,
          now,
        );
    });
  }

  public clearSnooze(targetType: SnoozeTargetType, targetKey: string): void {
    const normalizedKey = this.normalizeTargetKey(targetKey, true);
    const deleteStmt = this.db.prepare(
      "DELETE FROM triage_state WHERE target_type = ? AND target_key = ? COLLATE NOCASE",
    );
    deleteStmt.run(targetType, targetKey);
    if (normalizedKey.toLowerCase() !== targetKey.toLowerCase()) {
      deleteStmt.run(targetType, normalizedKey);
    }
  }

  public recordOrbitDispatch(input: {
    repoName: string;
    repoOwner?: string | null;
    targetType: string | null;
    targetNumber: number | null;
    action: OrbitDispatchAction;
    prompt: string;
    cloned: boolean;
    status: "sent" | "failed";
    error: string | null;
    orbitUrl: string | null;
  }): OrbitDispatchRecord {
    const createdAt = new Date().toISOString();
    const repoOwner = input.repoOwner ?? null;
    const result = this.db
      .prepare(
        `INSERT INTO orbit_dispatches (
          repo_name, repo_owner, target_type, target_number, action, prompt,
          cloned, status, error, orbit_url, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.repoName,
        repoOwner,
        input.targetType,
        input.targetNumber,
        input.action,
        input.prompt,
        input.cloned ? 1 : 0,
        input.status,
        input.error,
        input.orbitUrl,
        createdAt,
      );

    return {
      id: Number(result.lastInsertRowid),
      repoName: input.repoName,
      repoOwner,
      targetType: input.targetType,
      targetNumber: input.targetNumber,
      action: input.action,
      prompt: input.prompt,
      cloned: input.cloned,
      status: input.status,
      error: input.error,
      orbitUrl: input.orbitUrl,
      createdAt,
    };
  }

  public listOrbitDispatches(limit: number = 30): OrbitDispatchRecord[] {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const rows = this.db
      .prepare("SELECT * FROM orbit_dispatches ORDER BY id DESC LIMIT ?")
      .all(safeLimit) as unknown as OrbitDispatchRow[];

    return rows.map((row) => ({
      id: row.id,
      repoName: row.repo_name,
      repoOwner: row.repo_owner,
      targetType: row.target_type,
      targetNumber: row.target_number,
      action: row.action as OrbitDispatchAction,
      prompt: row.prompt,
      cloned: row.cloned === 1,
      status: row.status === "sent" ? "sent" : "failed",
      error: row.error,
      orbitUrl: row.orbit_url,
      createdAt: row.created_at,
    }));
  }

  public recordSyncRun(input: {
    startedAt: string;
    finishedAt: string;
    durationMs: number;
    status: "success" | "partial" | "error";
    error: string | null;
    reposSynced: number;
    rateLimitRemaining: number | null;
    rateLimitResetAt: string | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO sync_runs (
          started_at, finished_at, duration_ms, status, error,
          repos_synced, rate_limit_remaining, rate_limit_reset_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.startedAt,
        input.finishedAt,
        input.durationMs,
        input.status,
        input.error,
        input.reposSynced,
        input.rateLimitRemaining,
        input.rateLimitResetAt,
      );

    // Keep sync_runs bounded to the most recent 200 records.
    this.db.exec(
      "DELETE FROM sync_runs WHERE id NOT IN (SELECT id FROM sync_runs ORDER BY id DESC LIMIT 200)",
    );
  }

  public getLatestSyncStatus(githubConfigured: boolean, running: boolean): SyncStatus {
    const latest = this.db
      .prepare("SELECT * FROM sync_runs ORDER BY id DESC LIMIT 1")
      .get() as SyncRunRow | undefined;

    const lastSuccess = this.db
      .prepare(
        "SELECT finished_at FROM sync_runs WHERE status IN ('success', 'partial') ORDER BY id DESC LIMIT 1",
      )
      .get() as { finished_at: string | null } | undefined;

    return {
      running,
      lastRunAt: latest?.started_at ?? null,
      lastSuccessAt: lastSuccess?.finished_at ?? null,
      lastDurationMs: latest?.duration_ms ?? null,
      lastError: latest?.error ?? null,
      rateLimitRemaining: latest?.rate_limit_remaining ?? null,
      rateLimitResetAt: latest?.rate_limit_reset_at ?? null,
      githubConfigured,
    };
  }
}
