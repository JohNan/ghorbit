import { z } from "zod";

export const REPO_OWNER_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
export const REPO_NAME_REGEX = /^[A-Za-z0-9._-]+$/;
export const WORKFLOW_FILE_REGEX = /^[A-Za-z0-9._-]+\.(ya?ml)$/;
export const GROUP_ID_REGEX = /^[a-z0-9][a-z0-9_-]{0,47}$/;

export const RepoOwnerSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(REPO_OWNER_REGEX, "Invalid repository owner")
  .refine((val) => val !== "." && val !== "..", "Invalid repository owner");

export const RepoNameSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(REPO_NAME_REGEX, "Invalid repository name");

export const WorkflowFileSchema = z
  .string()
  .min(1)
  .max(120)
  .regex(WORKFLOW_FILE_REGEX, "Invalid workflow filename");

export const GitRefNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .regex(/^[^\r\n\0]+$/, "Invalid branch reference");

export const MergeMethodSchema = z.enum(["squash", "merge", "rebase"]);
export type MergeMethod = z.infer<typeof MergeMethodSchema>;

export const CiStateSchema = z.enum([
  "SUCCESS",
  "FAILURE",
  "PENDING",
  "EXPECTED",
  "ERROR",
  "NONE",
]);
export type CiState = z.infer<typeof CiStateSchema>;

export const MergeableStateSchema = z.enum([
  "MERGEABLE",
  "CONFLICTING",
  "UNKNOWN",
]);
export type MergeableState = z.infer<typeof MergeableStateSchema>;

export const ReviewDecisionSchema = z.enum([
  "APPROVED",
  "CHANGES_REQUESTED",
  "REVIEW_REQUIRED",
  "NONE",
]);
export type ReviewDecision = z.infer<typeof ReviewDecisionSchema>;

export const ReleaseAutomationToolSchema = z.enum(["release-please", "changesets"]);
export type ReleaseAutomationTool = z.infer<typeof ReleaseAutomationToolSchema>;

export const ReleaseStatusTypeSchema = z.enum([
  "draft_stable",
  "draft_prerelease",
  "prerelease_pending_stable",
  "release_pr_open",
  "unreleased_commits",
  "up_to_date",
  "no_releases",
]);
export type ReleaseStatusType = z.infer<typeof ReleaseStatusTypeSchema>;

export const VisibilitySchema = z.enum(["public", "private"]);
export type Visibility = z.infer<typeof VisibilitySchema>;

export const CiCheckSchema = z.object({
  name: z.string(),
  status: z.string(),
  conclusion: z.string().nullable(),
  url: z.string().nullable(),
});
export type CiCheck = z.infer<typeof CiCheckSchema>;

export const CommitSummarySchema = z.object({
  sha: z.string(),
  shortSha: z.string(),
  message: z.string(),
  author: z.string(),
  date: z.string(),
  url: z.string(),
});
export type CommitSummary = z.infer<typeof CommitSummarySchema>;

export const ReleaseRecordSchema = z.object({
  id: z.number(),
  nodeId: z.string().nullable().optional(),
  repoName: z.string(),
  tagName: z.string(),
  targetCommitish: z.string().nullable(),
  name: z.string().nullable(),
  body: z.string(),
  isDraft: z.boolean(),
  isPrerelease: z.boolean(),
  url: z.string(),
  createdAt: z.string(),
  publishedAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type ReleaseRecord = z.infer<typeof ReleaseRecordSchema>;

export const WorkflowInputSchema = z.object({
  name: z.string(),
  description: z.string().default(""),
  required: z.boolean().default(false),
  type: z.enum(["string", "boolean", "choice", "environment", "number"]).default("string"),
  defaultValue: z.string().nullable().default(null),
  options: z.array(z.string()).default([]),
});
export type WorkflowInput = z.infer<typeof WorkflowInputSchema>;

export const ReleaseWorkflowSchema = z.object({
  repoName: z.string(),
  fileName: z.string(),
  path: z.string(),
  name: z.string(),
  url: z.string(),
  inputs: z.array(WorkflowInputSchema),
});
export type ReleaseWorkflow = z.infer<typeof ReleaseWorkflowSchema>;

export const WorkflowRunSummarySchema = z.object({
  id: z.number(),
  name: z.string(),
  status: z.string(),
  conclusion: z.string().nullable(),
  url: z.string(),
  headBranch: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type WorkflowRunSummary = z.infer<typeof WorkflowRunSummarySchema>;

export const LabelSchema = z.object({
  name: z.string(),
  color: z.string(),
});
export type Label = z.infer<typeof LabelSchema>;

export const OrbitSessionSchema = z.object({
  id: z.string(),
  running: z.boolean(),
  pid: z.number().nullable().optional(),
  cols: z.number().default(80),
  rows: z.number().default(24),
  attachedClients: z.number().default(0),
  title: z.string().nullable().optional(),
  agentState: z.string().nullable().optional(),
  waitingConfirmation: z.boolean().default(false),
  unreadAttention: z.boolean().default(false),
  lastActivityEpochMs: z.number().default(0),
  cwd: z.string().nullable().optional(),
  exitCode: z.number().nullable().optional(),
});
export type OrbitSession = z.infer<typeof OrbitSessionSchema>;

export const RepoGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string(),
  sortOrder: z.number(),
  repoCount: z.number().default(0),
});
export type RepoGroup = z.infer<typeof RepoGroupSchema>;

export const PullRequestSchema = z.object({
  repoOwner: z.string(),
  repoName: z.string(),
  repoIsPrivate: z.boolean(),
  repoGroups: z.array(z.string()),
  repoAllowedMergeMethods: z.array(MergeMethodSchema),
  repoDefaultMergeMethod: MergeMethodSchema,
  number: z.number(),
  title: z.string(),
  body: z.string(),
  url: z.string(),
  author: z.string(),
  isBot: z.boolean(),
  isDependabot: z.boolean(),
  isReleasePr: z.boolean().default(false),
  releaseAutomationTool: ReleaseAutomationToolSchema.nullable().default(null),
  isDraft: z.boolean(),
  headRefName: z.string(),
  headSha: z.string(),
  baseRefName: z.string(),
  mergeable: MergeableStateSchema,
  reviewDecision: ReviewDecisionSchema,
  ciState: CiStateSchema,
  ciChecks: z.array(CiCheckSchema),
  labels: z.array(LabelSchema),
  commentsCount: z.number(),
  additions: z.number(),
  deletions: z.number(),
  changedFiles: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  snoozedUntil: z.string().nullable(),
  snoozeUntilActivity: z.boolean(),
  isSnoozed: z.boolean(),
  isUnread: z.boolean(),
  orbitSession: OrbitSessionSchema.nullable(),
  localWorkspaceExists: z.boolean(),
});
export type PullRequest = z.infer<typeof PullRequestSchema>;

export const IssueSchema = z.object({
  repoOwner: z.string(),
  repoName: z.string(),
  repoIsPrivate: z.boolean(),
  repoGroups: z.array(z.string()),
  number: z.number(),
  title: z.string(),
  body: z.string(),
  url: z.string(),
  author: z.string(),
  labels: z.array(LabelSchema),
  commentsCount: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  snoozedUntil: z.string().nullable(),
  snoozeUntilActivity: z.boolean(),
  isSnoozed: z.boolean(),
  isUnread: z.boolean(),
  orbitSession: OrbitSessionSchema.nullable(),
  localWorkspaceExists: z.boolean(),
});
export type Issue = z.infer<typeof IssueSchema>;

export const RepoSummarySchema = z.object({
  owner: z.string(),
  name: z.string(),
  fullName: z.string(),
  description: z.string().nullable(),
  url: z.string(),
  isPrivate: z.boolean(),
  primaryLanguage: z.string().nullable(),
  topics: z.array(z.string()),
  defaultBranch: z.string(),
  defaultBranchSha: z.string().nullable(),
  defaultBranchCi: CiStateSchema,
  allowedMergeMethods: z.array(MergeMethodSchema),
  defaultMergeMethod: MergeMethodSchema,
  pushedAt: z.string().nullable(),
  updatedAt: z.string(),
  groups: z.array(z.string()),
  manualGroups: z.boolean(),
  muted: z.boolean(),
  pinned: z.boolean(),
  humanPrCount: z.number(),
  botPrCount: z.number(),
  openIssueCount: z.number(),
  releaseStatus: ReleaseStatusTypeSchema,
  unreleasedCommitCount: z.number(),
  unreleasedCommits: z.array(CommitSummarySchema),
  latestRelease: ReleaseRecordSchema.nullable(),
  latestPrerelease: ReleaseRecordSchema.nullable(),
  draftReleases: z.array(ReleaseRecordSchema),
  releasePrs: z.array(PullRequestSchema).default([]),
  releaseWorkflows: z.array(ReleaseWorkflowSchema),
  orbitSession: OrbitSessionSchema.nullable(),
  localWorkspaceExists: z.boolean(),
  snoozedUntil: z.string().nullable(),
  snoozeUntilActivity: z.boolean(),
  isSnoozed: z.boolean(),
  isUnread: z.boolean(),
});
export type RepoSummary = z.infer<typeof RepoSummarySchema>;

export const SyncStatusSchema = z.object({
  running: z.boolean(),
  lastRunAt: z.string().nullable(),
  lastSuccessAt: z.string().nullable(),
  lastDurationMs: z.number().nullable(),
  lastError: z.string().nullable(),
  rateLimitRemaining: z.number().nullable(),
  rateLimitResetAt: z.string().nullable(),
  githubConfigured: z.boolean(),
});
export type SyncStatus = z.infer<typeof SyncStatusSchema>;

export const ActionQueueCountsSchema = z.object({
  readyToMerge: z.number(),
  prsNeedingAttention: z.number(),
  readyToRelease: z.number(),
  openIssues: z.number(),
  dependabotPrs: z.number(),
  dependabotGreen: z.number(),
  unreadTotal: z.number(),
  totalRepos: z.number(),
  mutedRepos: z.number(),
});
export type ActionQueueCounts = z.infer<typeof ActionQueueCountsSchema>;

export const ActionQueueResponseSchema = z.object({
  readyToMerge: z.array(PullRequestSchema),
  prsNeedingAttention: z.array(PullRequestSchema),
  readyToRelease: z.array(RepoSummarySchema),
  openIssues: z.array(IssueSchema),
  dependabotPrs: z.array(PullRequestSchema),
  groups: z.array(RepoGroupSchema),
  owners: z.array(z.string()).default([]),
  counts: ActionQueueCountsSchema,
  syncStatus: SyncStatusSchema,
  orbitEnabled: z.boolean(),
  orbitConnected: z.boolean(),
  orbitPublicUrl: z.string().nullable(),
});
export type ActionQueueResponse = z.infer<typeof ActionQueueResponseSchema>;

export const RepoDetailResponseSchema = z.object({
  repo: RepoSummarySchema,
  pullRequests: z.array(PullRequestSchema),
  issues: z.array(IssueSchema),
  releases: z.array(ReleaseRecordSchema),
  orbitEnabled: z.boolean(),
  orbitConnected: z.boolean(),
  orbitPublicUrl: z.string().nullable(),
});
export type RepoDetailResponse = z.infer<typeof RepoDetailResponseSchema>;

export const HealthResponseSchema = z.object({
  ok: z.boolean(),
  version: z.string(),
  sync: SyncStatusSchema,
  orbitEnabled: z.boolean(),
  orbitConnected: z.boolean(),
  dbRepos: z.number(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const OrbitDispatchActionSchema = z.enum([
  "review_pr",
  "resolve_conflicts",
  "dependabot_pr",
  "fix_issue",
  "custom",
]);
export type OrbitDispatchAction = z.infer<typeof OrbitDispatchActionSchema>;

export const OrbitDispatchRecordSchema = z.object({
  id: z.number(),
  repoOwner: z.string().nullable().optional(),
  repoName: z.string(),
  targetType: z.string().nullable(),
  targetNumber: z.number().nullable(),
  action: OrbitDispatchActionSchema,
  prompt: z.string(),
  cloned: z.boolean(),
  status: z.enum(["sent", "failed"]),
  error: z.string().nullable(),
  orbitUrl: z.string().nullable(),
  createdAt: z.string(),
});
export type OrbitDispatchRecord = z.infer<typeof OrbitDispatchRecordSchema>;

// Mutation request schemas
export const MergePrRequestSchema = z.object({
  method: MergeMethodSchema.optional(),
  commitTitle: z.string().max(256).optional(),
  deleteBranch: z.boolean().optional(),
});
export type MergePrRequest = z.infer<typeof MergePrRequestSchema>;

export const BulkMergeDependabotRequestSchema = z.object({
  items: z
    .array(
      z.object({
        owner: RepoOwnerSchema.optional(),
        repo: RepoNameSchema,
        number: z.number().int().positive(),
        method: MergeMethodSchema.optional(),
      }),
    )
    .min(1)
    .max(100),
});
export type BulkMergeDependabotRequest = z.infer<typeof BulkMergeDependabotRequestSchema>;

export const BulkMergeResultItemSchema = z.object({
  owner: z.string().optional(),
  repo: z.string(),
  number: z.number(),
  ok: z.boolean(),
  method: MergeMethodSchema.optional(),
  error: z.string().optional(),
});
export type BulkMergeResultItem = z.infer<typeof BulkMergeResultItemSchema>;

export const CommentRequestSchema = z.object({
  body: z.string().trim().min(1).max(65536),
});
export type CommentRequest = z.infer<typeof CommentRequestSchema>;

export const IssueLabelsRequestSchema = z.object({
  labels: z.array(z.string().trim().min(1).max(50)).max(50),
});
export type IssueLabelsRequest = z.infer<typeof IssueLabelsRequestSchema>;

export const PublishReleaseRequestSchema = z.object({
  tagName: z.string().trim().min(1).max(128).optional(),
  targetCommitish: z.string().trim().min(1).max(128).optional(),
  name: z.string().trim().min(1).max(256).optional(),
  body: z.string().max(125000).optional(),
  draft: z.boolean().optional(),
  prerelease: z.boolean().optional(),
});
export type PublishReleaseRequest = z.infer<typeof PublishReleaseRequestSchema>;

export const CreateReleaseRequestSchema = z.object({
  tagName: z.string().trim().min(1).max(128),
  targetCommitish: z.string().trim().min(1).max(128).optional(),
  name: z.string().trim().min(1).max(256).optional(),
  body: z.string().max(125000).default(""),
  draft: z.boolean().default(false),
  prerelease: z.boolean().default(false),
  generateReleaseNotes: z.boolean().default(false),
});
export type CreateReleaseRequest = z.infer<typeof CreateReleaseRequestSchema>;

export const DispatchWorkflowRequestSchema = z.object({
  ref: z.string().trim().min(1).max(128).default("main"),
  inputs: z.record(z.string(), z.union([z.string(), z.boolean(), z.number()])).default({}),
});
export type DispatchWorkflowRequest = z.infer<typeof DispatchWorkflowRequestSchema>;

export const OrbitDispatchRequestSchema = z.object({
  owner: RepoOwnerSchema.optional(),
  repo: RepoNameSchema,
  action: OrbitDispatchActionSchema,
  targetType: z.enum(["pr", "issue", "release"]).optional(),
  targetNumber: z.number().int().positive().optional(),
  targetTitle: z.string().max(512).optional(),
  targetUrl: z.string().max(1024).optional(),
  headRefName: GitRefNameSchema.optional(),
  baseRefName: GitRefNameSchema.optional(),
  prompt: z.string().trim().min(1).max(8000).optional(),
});
export type OrbitDispatchRequest = z.infer<typeof OrbitDispatchRequestSchema>;

export const SnoozeTargetTypeSchema = z.enum(["pr", "issue", "release"]);
export type SnoozeTargetType = z.infer<typeof SnoozeTargetTypeSchema>;

export const SnoozeRequestSchema = z.object({
  targetType: SnoozeTargetTypeSchema,
  targetKey: z.string().trim().min(1).max(200),
  until: z.string().datetime().nullable().optional(),
  untilActivity: z.boolean().optional(),
});
export type SnoozeRequest = z.infer<typeof SnoozeRequestSchema>;

export const UnsnoozeRequestSchema = z.object({
  targetType: SnoozeTargetTypeSchema,
  targetKey: z.string().trim().min(1).max(200),
});
export type UnsnoozeRequest = z.infer<typeof UnsnoozeRequestSchema>;

export const RepoSettingsPatchSchema = z.object({
  muted: z.boolean().optional(),
  pinned: z.boolean().optional(),
  groupIds: z.array(z.string().regex(GROUP_ID_REGEX)).max(20).optional(),
});
export type RepoSettingsPatch = z.infer<typeof RepoSettingsPatchSchema>;

export const CreateGroupRequestSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(GROUP_ID_REGEX, "Group ID must be lowercase alphanumeric with hyphens or underscores"),
  name: z.string().trim().min(1).max(60),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, "Color must be a 6-digit hex value")
    .default("#6366f1"),
  sortOrder: z.number().int().min(0).max(999).default(50),
});
export type CreateGroupRequest = z.infer<typeof CreateGroupRequestSchema>;

export const UpdateGroupRequestSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, "Color must be a 6-digit hex value")
    .optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});
export type UpdateGroupRequest = z.infer<typeof UpdateGroupRequestSchema>;

export function buildRepoFullName(owner: string, name: string): string {
  return `${owner}/${name}`;
}

export function parseRepoFullName(fullName: string): { owner: string; name: string } | null {
  const parts = fullName.split("/");
  if (parts.length !== 2) return null;
  const [owner, name] = parts;
  if (!owner || !name || name === "." || name === "..") return null;
  if (!RepoOwnerSchema.safeParse(owner).success || !RepoNameSchema.safeParse(name).success) {
    return null;
  }
  return { owner, name };
}

export function buildPrTargetKey(repoName: string, prNumber: number, repoOwner?: string): string {
  const repoKey = repoOwner ? `${repoOwner}/${repoName}` : repoName;
  return `${repoKey}#pr-${prNumber}`;
}

export function buildIssueTargetKey(
  repoName: string,
  issueNumber: number,
  repoOwner?: string,
): string {
  const repoKey = repoOwner ? `${repoOwner}/${repoName}` : repoName;
  return `${repoKey}#issue-${issueNumber}`;
}

export function buildReleaseTargetKey(repoName: string, repoOwner?: string): string {
  const repoKey = repoOwner ? `${repoOwner}/${repoName}` : repoName;
  return `${repoKey}#release`;
}

export function isBotLogin(login: string): boolean {
  const normalized = login.trim().toLowerCase();
  return (
    normalized === "dependabot" ||
    normalized === "app/dependabot" ||
    normalized === "dependabot[bot]" ||
    normalized === "renovate" ||
    normalized === "app/renovate" ||
    normalized === "renovate[bot]" ||
    normalized === "github-actions" ||
    normalized === "app/github-actions" ||
    normalized === "release-please" ||
    normalized === "app/release-please" ||
    normalized === "changeset-bot" ||
    normalized === "app/changeset-bot" ||
    normalized.endsWith("[bot]")
  );
}

export function isDependabotLogin(login: string): boolean {
  const normalized = login.toLowerCase();
  return (
    normalized === "dependabot" ||
    normalized === "app/dependabot" ||
    normalized === "dependabot[bot]"
  );
}

export function detectReleaseAutomationPr(input: {
  author: string;
  headRefName: string;
  title: string;
  labels: ReadonlyArray<{ name: string }>;
}): ReleaseAutomationTool | null {
  const authorLower = input.author.trim().toLowerCase();
  const branchLower = input.headRefName.trim().toLowerCase();
  const titleTrimmed = input.title.trim();
  const labelNames = input.labels.map((label) => label.name.trim().toLowerCase());

  if (
    authorLower === "release-please" ||
    authorLower === "app/release-please" ||
    authorLower === "release-please[bot]" ||
    branchLower.startsWith("release-please--") ||
    branchLower.startsWith("release-please/") ||
    labelNames.includes("autorelease: pending")
  ) {
    return "release-please";
  }

  if (
    branchLower.startsWith("changeset-release/") ||
    (isBotLogin(authorLower) && /^version packages(?:\b|\s|\(|$)/i.test(titleTrimmed))
  ) {
    return "changesets";
  }

  return null;
}
