import { type ReactNode, useState } from "react";
import {
  type BulkMergeResultItem,
  type Issue,
  type MergeMethod,
  type PullRequest,
  type RepoGroup,
  type RepoSummary,
  buildIssueTargetKey,
  buildPrTargetKey,
  buildReleaseTargetKey,
} from "@ghorbit/shared";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDot,
  ExternalLink,
  GitBranch,
  GitMerge,
  GitPullRequest,
  GitPullRequestDraft,
  MessageSquare,
  Orbit,
  Play,
  RefreshCw,
  Rocket,
  Tag,
  XCircle,
} from "lucide-react";
import {
  countGreenDependabot,
  formatRelativeTime,
  getSafeLinkUrl,
  isDependabotGreen,
} from "../utils/filters";
import {
  CiBadge,
  GroupChips,
  OrbitSessionBadge,
  ReleaseStatusBadge,
  ReviewBadge,
  VisibilityBadge,
} from "./Badges";
import type { CommentModalTarget } from "./CommentModal";
import type { OrbitDispatchTarget } from "./OrbitDispatchModal";
import type { ReleaseDrawerTab } from "./ReleaseDrawer";
import { SafeMarkdown } from "./SafeMarkdown";
import { SnoozePopover } from "./SnoozePopover";

type SectionKey = "ready" | "attention" | "release" | "issues" | "dependabot";

interface ActionQueueViewProps {
  readyToMerge: PullRequest[];
  prsNeedingAttention: PullRequest[];
  readyToRelease: RepoSummary[];
  openIssues: Issue[];
  dependabotPrs: PullRequest[];
  groups: RepoGroup[];
  orbitEnabled: boolean;
  onMergePr: (repo: string, number: number, method: MergeMethod) => Promise<unknown>;
  onBulkMergeDependabot: (
    items: Array<{ repo: string; number: number; method?: MergeMethod }>,
  ) => Promise<BulkMergeResultItem[]>;
  onUpdateBranch: (repo: string, number: number) => Promise<unknown>;
  onRerunCi: (repo: string, number: number) => Promise<unknown>;
  onApprovePr: (repo: string, number: number) => Promise<unknown>;
  onClosePr: (repo: string, number: number) => Promise<unknown>;
  onCloseIssue: (repo: string, number: number) => Promise<unknown>;
  onSnooze: (
    targetType: "pr" | "issue" | "release",
    targetKey: string,
    opts: { until?: string | null; untilActivity?: boolean },
  ) => Promise<unknown>;
  onUnsnooze: (targetType: "pr" | "issue" | "release", targetKey: string) => Promise<unknown>;
  onOpenCommentModal: (target: CommentModalTarget) => void;
  onOpenOrbitModal: (target: OrbitDispatchTarget) => void;
  onOpenReleaseDrawer: (repo: RepoSummary, tab: ReleaseDrawerTab) => void;
}

function getMergeMethodLabel(method: MergeMethod): string {
  switch (method) {
    case "squash":
      return "Squash";
    case "merge":
      return "Merge";
    case "rebase":
      return "Rebase";
  }
}

export function ActionQueueView({
  readyToMerge,
  prsNeedingAttention,
  readyToRelease,
  openIssues,
  dependabotPrs,
  groups,
  orbitEnabled,
  onMergePr,
  onBulkMergeDependabot,
  onUpdateBranch,
  onRerunCi,
  onApprovePr,
  onClosePr,
  onCloseIssue,
  onSnooze,
  onUnsnooze,
  onOpenCommentModal,
  onOpenOrbitModal,
  onOpenReleaseDrawer,
}: ActionQueueViewProps) {
  const [expandedSections, setExpandedSections] = useState<Record<SectionKey, boolean>>({
    ready: true,
    attention: true,
    release: true,
    issues: true,
    dependabot: true,
  });
  const [mergeMethods, setMergeMethods] = useState<Record<string, MergeMethod>>({});
  const [busyKeys, setBusyKeys] = useState<Record<string, boolean>>({});
  const [expandedCommits, setExpandedCommits] = useState<Record<string, boolean>>({});
  const [expandedIssueBodies, setExpandedIssueBodies] = useState<Record<string, boolean>>({});
  const [bulkMerging, setBulkMerging] = useState(false);
  const [bulkResults, setBulkResults] = useState<BulkMergeResultItem[] | null>(null);

  const greenDependabot = dependabotPrs.filter(isDependabotGreen);
  const greenDependabotCount = countGreenDependabot(dependabotPrs);

  const setBusy = (key: string, value: boolean) => {
    setBusyKeys((prev) => ({ ...prev, [key]: value }));
  };

  const withBusy = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key, true);
    try {
      await fn();
    } finally {
      setBusy(key, false);
    }
  };

  const getSelectedMethod = (pr: PullRequest): MergeMethod => {
    const key = buildPrTargetKey(pr.repoName, pr.number);
    const chosen = mergeMethods[key];
    if (chosen && pr.repoAllowedMergeMethods.includes(chosen)) {
      return chosen;
    }
    if (pr.repoAllowedMergeMethods.includes(pr.repoDefaultMergeMethod)) {
      return pr.repoDefaultMergeMethod;
    }
    return pr.repoAllowedMergeMethods[0] ?? "squash";
  };

  const jumpToSection = (section: SectionKey) => {
    setExpandedSections((prev) => ({ ...prev, [section]: true }));
    const el = document.getElementById(`gho-section-${section}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const handleBulkMerge = async () => {
    if (greenDependabot.length === 0 || bulkMerging) return;
    setBulkMerging(true);
    setBulkResults(null);
    try {
      const results = await onBulkMergeDependabot(
        greenDependabot.map((pr) => ({
          repo: pr.repoName,
          number: pr.number,
          method: getSelectedMethod(pr),
        })),
      );
      setBulkResults(results);
    } finally {
      setBulkMerging(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <KpiCard
          label="Ready to Merge"
          count={readyToMerge.length}
          accent="emerald"
          onClick={() => jumpToSection("ready")}
        />
        <KpiCard
          label="Needs Attention"
          count={prsNeedingAttention.length}
          accent="amber"
          onClick={() => jumpToSection("attention")}
        />
        <KpiCard
          label="Ready to Release"
          count={readyToRelease.length}
          accent="sky"
          onClick={() => jumpToSection("release")}
        />
        <KpiCard
          label="Open Issues"
          count={openIssues.length}
          accent="violet"
          onClick={() => jumpToSection("issues")}
        />
        <KpiCard
          label="Dependabot / Bot"
          count={dependabotPrs.length}
          accent="slate"
          onClick={() => jumpToSection("dependabot")}
        />
        <KpiCard
          label="Green Dependabot"
          count={greenDependabotCount}
          accent="emerald"
          onClick={() => jumpToSection("dependabot")}
        />
      </div>

      {/* 1. Ready to Merge */}
      <QueueSection
        id="gho-section-ready"
        title="Ready to Merge (Human PRs)"
        count={readyToMerge.length}
        icon={<GitMerge className="h-4 w-4 text-emerald-400" />}
        expanded={expandedSections.ready}
        onToggle={() => setExpandedSections((p) => ({ ...p, ready: !p.ready }))}
        emptyMessage="No human pull requests are waiting to merge."
      >
        {readyToMerge.map((pr) => {
          const key = buildPrTargetKey(pr.repoName, pr.number);
          const method = getSelectedMethod(pr);
          const isBusy = Boolean(busyKeys[key]);
          const safeUrl = getSafeLinkUrl(pr.url);

          return (
            <div
              key={key}
              className={`flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between ${
                pr.isSnoozed ? "opacity-65" : ""
              }`}
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {pr.isUnread && (
                    <span
                      className="h-2 w-2 rounded-full bg-indigo-400"
                      title="Updated since last seen"
                    />
                  )}
                  <span className="gho-mono text-xs font-semibold text-indigo-300">
                    {pr.repoName}#{pr.number}
                  </span>
                  <VisibilityBadge isPrivate={pr.repoIsPrivate} />
                  <CiBadge state={pr.ciState} compact />
                  <ReviewBadge decision={pr.reviewDecision} />
                  {orbitEnabled && <OrbitSessionBadge session={pr.orbitSession} />}
                  <GroupChips groupIds={pr.repoGroups} groups={groups} />
                </div>
                <div className="text-sm font-medium text-slate-100">{pr.title}</div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                  <span>@{pr.author}</span>
                  <span className="gho-mono text-slate-500">
                    {pr.headRefName} → {pr.baseRefName}
                  </span>
                  <span className="gho-mono">
                    <span className="text-emerald-400">+{pr.additions}</span>{" "}
                    <span className="text-rose-400">-{pr.deletions}</span> ({pr.changedFiles}f)
                  </span>
                  <span>{formatRelativeTime(pr.updatedAt)}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex overflow-hidden rounded-md border border-emerald-500/40 bg-emerald-600/90">
                  {pr.repoAllowedMergeMethods.length > 1 && (
                    <select
                      value={method}
                      aria-label={`Merge method for ${pr.repoName}#${pr.number}`}
                      onChange={(e) =>
                        setMergeMethods((prev) => ({
                          ...prev,
                          [key]: e.target.value as MergeMethod,
                        }))
                      }
                      className="border-r border-emerald-500/50 bg-emerald-700/90 px-2 py-1 text-xs font-medium text-white focus:outline-none"
                    >
                      {pr.repoAllowedMergeMethods.map((m) => (
                        <option key={m} value={m}>
                          {getMergeMethodLabel(m)}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void withBusy(key, () => onMergePr(pr.repoName, pr.number, method))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <GitMerge className="h-3.5 w-3.5" />
                    <span>{isBusy ? "Merging..." : pr.repoAllowedMergeMethods.length === 1 ? getMergeMethodLabel(method) : "Merge"}</span>
                  </button>
                </div>

                {orbitEnabled && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenOrbitModal({
                        repoName: pr.repoName,
                        action: "review_pr",
                        targetType: "pr",
                        targetNumber: pr.number,
                        targetTitle: pr.title,
                        targetUrl: pr.url,
                        localWorkspaceExists: pr.localWorkspaceExists,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-xs font-medium text-emerald-200 hover:bg-emerald-500/20"
                  >
                    <Orbit className="h-3.5 w-3.5" />
                    <span>/review</span>
                  </button>
                )}

                <SnoozePopover
                  isSnoozed={pr.isSnoozed}
                  snoozedUntil={pr.snoozedUntil}
                  snoozeUntilActivity={pr.snoozeUntilActivity}
                  disabled={isBusy}
                  onSnooze={(opts) => onSnooze("pr", key, opts)}
                  onUnsnooze={() => onUnsnooze("pr", key)}
                />

                {safeUrl && <ExternalIconLink href={safeUrl} label={`Open PR #${pr.number} on GitHub`} />}
              </div>
            </div>
          );
        })}
      </QueueSection>

      {/* 2. PRs Needing Attention */}
      <QueueSection
        id="gho-section-attention"
        title="PRs Needing Attention"
        count={prsNeedingAttention.length}
        icon={<AlertTriangle className="h-4 w-4 text-amber-400" />}
        expanded={expandedSections.attention}
        onToggle={() => setExpandedSections((p) => ({ ...p, attention: !p.attention }))}
        emptyMessage="No pull requests need attention right now."
      >
        {prsNeedingAttention.map((pr) => {
          const key = buildPrTargetKey(pr.repoName, pr.number);
          const isBusy = Boolean(busyKeys[key]);
          const isFailing = pr.ciState === "FAILURE" || pr.ciState === "ERROR";
          const safeUrl = getSafeLinkUrl(pr.url);

          return (
            <div
              key={key}
              className={`flex flex-col gap-3 p-4 ${pr.isSnoozed ? "opacity-65" : ""}`}
            >
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {pr.isUnread && (
                    <span className="h-2 w-2 rounded-full bg-indigo-400" title="Updated since last seen" />
                  )}
                  <span className="gho-mono text-xs font-semibold text-indigo-300">
                    {pr.repoName}#{pr.number}
                  </span>
                  <VisibilityBadge isPrivate={pr.repoIsPrivate} />
                  {pr.isDraft && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-slate-600 bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                      <GitPullRequestDraft className="h-3 w-3" />
                      <span>Draft</span>
                    </span>
                  )}
                  {pr.mergeable === "CONFLICTING" && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/12 px-2 py-0.5 text-[11px] font-medium text-rose-200">
                      <XCircle className="h-3 w-3" />
                      <span>Conflicts</span>
                    </span>
                  )}
                  <CiBadge state={pr.ciState} compact />
                  <ReviewBadge decision={pr.reviewDecision} />
                  {orbitEnabled && <OrbitSessionBadge session={pr.orbitSession} />}
                  <GroupChips groupIds={pr.repoGroups} groups={groups} />
                </div>
                <div className="text-sm font-medium text-slate-100">{pr.title}</div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                  <span>@{pr.author}</span>
                  <span className="gho-mono text-slate-500">
                    {pr.headRefName} → {pr.baseRefName}
                  </span>
                  <span>{pr.commentsCount} comment{pr.commentsCount === 1 ? "" : "s"}</span>
                  <span>{formatRelativeTime(pr.updatedAt)}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {isFailing && (
                  <ActionButton
                    disabled={isBusy}
                    tone="amber"
                    icon={<RefreshCw className="h-3.5 w-3.5" />}
                    label="Rerun Failed CI"
                    onClick={() => void withBusy(key, () => onRerunCi(pr.repoName, pr.number))}
                  />
                )}
                <ActionButton
                  disabled={isBusy}
                  icon={<GitBranch className="h-3.5 w-3.5" />}
                  label="Update Branch"
                  onClick={() => void withBusy(key, () => onUpdateBranch(pr.repoName, pr.number))}
                />
                {!pr.isDraft && pr.reviewDecision !== "APPROVED" && (
                  <ActionButton
                    disabled={isBusy}
                    tone="emerald"
                    icon={<Check className="h-3.5 w-3.5" />}
                    label="Approve"
                    onClick={() => void withBusy(key, () => onApprovePr(pr.repoName, pr.number))}
                  />
                )}
                <ActionButton
                  disabled={isBusy}
                  icon={<MessageSquare className="h-3.5 w-3.5" />}
                  label="Comment"
                  onClick={() =>
                    onOpenCommentModal({
                      mode: "comment",
                      kind: "pr",
                      repoName: pr.repoName,
                      number: pr.number,
                      title: pr.title,
                    })
                  }
                />
                <ActionButton
                  disabled={isBusy}
                  tone="rose"
                  icon={<XCircle className="h-3.5 w-3.5" />}
                  label="Close"
                  onClick={() => void withBusy(key, () => onClosePr(pr.repoName, pr.number))}
                />
                {orbitEnabled && (
                  <ActionButton
                    tone="emerald"
                    icon={<Orbit className="h-3.5 w-3.5" />}
                    label="/review"
                    onClick={() =>
                      onOpenOrbitModal({
                        repoName: pr.repoName,
                        action: "review_pr",
                        targetType: "pr",
                        targetNumber: pr.number,
                        targetTitle: pr.title,
                        targetUrl: pr.url,
                        localWorkspaceExists: pr.localWorkspaceExists,
                      })
                    }
                  />
                )}
                <SnoozePopover
                  isSnoozed={pr.isSnoozed}
                  snoozedUntil={pr.snoozedUntil}
                  snoozeUntilActivity={pr.snoozeUntilActivity}
                  disabled={isBusy}
                  onSnooze={(opts) => onSnooze("pr", key, opts)}
                  onUnsnooze={() => onUnsnooze("pr", key)}
                />
                {safeUrl && <ExternalIconLink href={safeUrl} label={`Open PR #${pr.number} on GitHub`} />}
              </div>
            </div>
          );
        })}
      </QueueSection>

      {/* 3. Ready to Release */}
      <QueueSection
        id="gho-section-release"
        title="Ready to Release"
        count={readyToRelease.length}
        icon={<Rocket className="h-4 w-4 text-sky-400" />}
        expanded={expandedSections.release}
        onToggle={() => setExpandedSections((p) => ({ ...p, release: !p.release }))}
        emptyMessage="All repositories are up to date with releases."
      >
        {readyToRelease.map((repo) => {
          const targetKey = buildReleaseTargetKey(repo.name);
          const isExpanded = Boolean(expandedCommits[repo.name]);
          const safeUrl = getSafeLinkUrl(repo.url);
          const primaryActionLabel =
            repo.releaseStatus === "draft_stable" || repo.releaseStatus === "draft_prerelease"
              ? "Edit / Publish Draft"
              : repo.releaseStatus === "prerelease_pending_stable"
                ? "Promote to Stable"
                : "Create Release";

          return (
            <div
              key={repo.name}
              className={`space-y-3 p-4 ${repo.isSnoozed ? "opacity-65" : ""}`}
            >
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {repo.isUnread && (
                      <span className="h-2 w-2 rounded-full bg-indigo-400" title="Updated since last seen" />
                    )}
                    <span className="gho-mono text-xs font-semibold text-indigo-300">
                      {repo.name}
                    </span>
                    <VisibilityBadge isPrivate={repo.isPrivate} />
                    <ReleaseStatusBadge
                      status={repo.releaseStatus}
                      unreleasedCount={repo.unreleasedCommitCount}
                    />
                    {repo.latestRelease && (
                      <span className="gho-mono rounded border border-slate-700 bg-slate-800/70 px-1.5 py-0.5 text-[10px] text-slate-300">
                        {repo.latestRelease.tagName}
                      </span>
                    )}
                    {orbitEnabled && <OrbitSessionBadge session={repo.orbitSession} />}
                    <GroupChips groupIds={repo.groups} groups={groups} />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                    <span>
                      Default branch: <span className="gho-mono text-slate-300">{repo.defaultBranch}</span>
                    </span>
                    {repo.draftReleases.length > 0 && (
                      <span className="text-indigo-300">
                        {repo.draftReleases.length} draft{repo.draftReleases.length === 1 ? "" : "s"}
                      </span>
                    )}
                    {repo.releaseWorkflows.length > 0 && (
                      <span className="text-sky-300">
                        {repo.releaseWorkflows.length} dispatch workflow{repo.releaseWorkflows.length === 1 ? "" : "s"}
                      </span>
                    )}
                    {repo.pushedAt && <span>pushed {formatRelativeTime(repo.pushedAt)}</span>}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {repo.unreleasedCommits.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedCommits((prev) => ({ ...prev, [repo.name]: !prev[repo.name] }))
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/70 px-2 py-1 text-xs text-slate-300 hover:border-slate-600 hover:text-slate-100"
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                      <span>{repo.unreleasedCommits.length} commits</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onOpenReleaseDrawer(repo, "editor")}
                    className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-500"
                  >
                    <Tag className="h-3.5 w-3.5" />
                    <span>{primaryActionLabel}</span>
                  </button>

                  {repo.releaseWorkflows.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onOpenReleaseDrawer(repo, "workflow")}
                      className="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/12 px-2.5 py-1 text-xs font-medium text-sky-200 hover:bg-sky-500/20"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>Run Workflow</span>
                    </button>
                  )}

                  <SnoozePopover
                    isSnoozed={repo.isSnoozed}
                    snoozedUntil={repo.snoozedUntil}
                    snoozeUntilActivity={repo.snoozeUntilActivity}
                    onSnooze={(opts) => onSnooze("release", targetKey, opts)}
                    onUnsnooze={() => onUnsnooze("release", targetKey)}
                  />

                  {safeUrl && <ExternalIconLink href={safeUrl} label={`Open ${repo.name} on GitHub`} />}
                </div>
              </div>

              {isExpanded && repo.unreleasedCommits.length > 0 && (
                <div className="rounded-lg border border-slate-800 bg-[#090d14] p-3">
                  <ul className="space-y-1.5">
                    {repo.unreleasedCommits.map((commit) => {
                      const commitUrl = getSafeLinkUrl(commit.url);
                      return (
                        <li
                          key={commit.sha}
                          className="flex flex-wrap items-baseline justify-between gap-2 text-xs"
                        >
                          <div className="flex min-w-0 flex-1 items-baseline gap-2">
                            {commitUrl ? (
                              <a
                                href={commitUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="gho-mono shrink-0 text-[11px] text-indigo-400 hover:underline"
                              >
                                {commit.shortSha}
                              </a>
                            ) : (
                              <span className="gho-mono shrink-0 text-[11px] text-slate-400">
                                {commit.shortSha}
                              </span>
                            )}
                            <span className="truncate text-slate-200">
                              {commit.message.split("\n")[0]}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-2 text-[11px] text-slate-500">
                            <span>{commit.author}</span>
                            <span>{formatRelativeTime(commit.date)}</span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          );
        })}
      </QueueSection>

      {/* 4. Open Issues */}
      <QueueSection
        id="gho-section-issues"
        title="Open Issues"
        count={openIssues.length}
        icon={<CircleDot className="h-4 w-4 text-violet-400" />}
        expanded={expandedSections.issues}
        onToggle={() => setExpandedSections((p) => ({ ...p, issues: !p.issues }))}
        emptyMessage="No open issues match your current filters."
      >
        {openIssues.map((issue) => {
          const key = buildIssueTargetKey(issue.repoName, issue.number);
          const isBusy = Boolean(busyKeys[key]);
          const isExpanded = Boolean(expandedIssueBodies[key]);
          const safeUrl = getSafeLinkUrl(issue.url);

          return (
            <div
              key={key}
              className={`space-y-3 p-4 ${issue.isSnoozed ? "opacity-65" : ""}`}
            >
              <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {issue.isUnread && (
                      <span className="h-2 w-2 rounded-full bg-indigo-400" title="Updated since last seen" />
                    )}
                    <span className="gho-mono text-xs font-semibold text-indigo-300">
                      {issue.repoName}#{issue.number}
                    </span>
                    <VisibilityBadge isPrivate={issue.repoIsPrivate} />
                    {orbitEnabled && <OrbitSessionBadge session={issue.orbitSession} />}
                    <GroupChips groupIds={issue.repoGroups} groups={groups} />
                    {issue.labels.map((label) => (
                      <span
                        key={label.name}
                        className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-200"
                      >
                        <span
                          className="mr-1 inline-block h-1.5 w-1.5 rounded-full"
                          style={{
                            backgroundColor: /^[0-9a-fA-F]{6}$/.test(label.color)
                              ? `#${label.color}`
                              : "#64748b",
                          }}
                        />
                        {label.name}
                      </span>
                    ))}
                  </div>
                  <div className="text-sm font-medium text-slate-100">{issue.title}</div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                    <span>@{issue.author}</span>
                    <span>
                      {issue.commentsCount} comment{issue.commentsCount === 1 ? "" : "s"}
                    </span>
                    <span>{formatRelativeTime(issue.updatedAt)}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <ActionButton
                    icon={
                      isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )
                    }
                    label={isExpanded ? "Hide" : "Preview"}
                    onClick={() =>
                      setExpandedIssueBodies((prev) => ({ ...prev, [key]: !prev[key] }))
                    }
                  />
                  <ActionButton
                    disabled={isBusy}
                    icon={<MessageSquare className="h-3.5 w-3.5" />}
                    label="Comment"
                    onClick={() =>
                      onOpenCommentModal({
                        mode: "comment",
                        kind: "issue",
                        repoName: issue.repoName,
                        number: issue.number,
                        title: issue.title,
                      })
                    }
                  />
                  <ActionButton
                    disabled={isBusy}
                    icon={<Tag className="h-3.5 w-3.5" />}
                    label="Labels"
                    onClick={() =>
                      onOpenCommentModal({
                        mode: "labels",
                        repoName: issue.repoName,
                        number: issue.number,
                        title: issue.title,
                        initialLabels: issue.labels.map((l) => l.name),
                      })
                    }
                  />
                  <ActionButton
                    disabled={isBusy}
                    tone="rose"
                    icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                    label="Close"
                    onClick={() => void withBusy(key, () => onCloseIssue(issue.repoName, issue.number))}
                  />
                  {orbitEnabled && (
                    <ActionButton
                      tone="emerald"
                      icon={<Orbit className="h-3.5 w-3.5" />}
                      label="Fix"
                      onClick={() =>
                        onOpenOrbitModal({
                          repoName: issue.repoName,
                          action: "fix_issue",
                          targetType: "issue",
                          targetNumber: issue.number,
                          targetTitle: issue.title,
                          targetUrl: issue.url,
                          localWorkspaceExists: issue.localWorkspaceExists,
                        })
                      }
                    />
                  )}
                  <SnoozePopover
                    isSnoozed={issue.isSnoozed}
                    snoozedUntil={issue.snoozedUntil}
                    snoozeUntilActivity={issue.snoozeUntilActivity}
                    disabled={isBusy}
                    onSnooze={(opts) => onSnooze("issue", key, opts)}
                    onUnsnooze={() => onUnsnooze("issue", key)}
                  />
                  {safeUrl && (
                    <ExternalIconLink href={safeUrl} label={`Open Issue #${issue.number} on GitHub`} />
                  )}
                </div>
              </div>

              {isExpanded && (
                <div className="rounded-lg border border-slate-800 bg-[#090d14] p-4">
                  <SafeMarkdown content={issue.body} />
                </div>
              )}
            </div>
          );
        })}
      </QueueSection>

      {/* 5. Dependabot / Bot PRs */}
      <QueueSection
        id="gho-section-dependabot"
        title="Dependabot / Bot PRs"
        count={dependabotPrs.length}
        icon={<Bot className="h-4 w-4 text-slate-300" />}
        expanded={expandedSections.dependabot}
        onToggle={() => setExpandedSections((p) => ({ ...p, dependabot: !p.dependabot }))}
        emptyMessage="No open bot or Dependabot pull requests."
        headerAction={
          greenDependabotCount > 0 ? (
            <button
              type="button"
              disabled={bulkMerging}
              onClick={() => void handleBulkMerge()}
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <GitPullRequest className="h-3.5 w-3.5" />
              <span>
                {bulkMerging
                  ? `Merging ${greenDependabotCount}...`
                  : `Merge All Green (${greenDependabotCount})`}
              </span>
            </button>
          ) : null
        }
      >
        {bulkResults && bulkResults.length > 0 && (
          <div className="bg-[#090d14] p-3">
            <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Bulk Merge Results</span>
              <button
                type="button"
                onClick={() => setBulkResults(null)}
                className="text-slate-500 hover:text-slate-200"
              >
                Dismiss
              </button>
            </div>
            <ul className="space-y-1 text-xs">
              {bulkResults.map((res) => (
                <li
                  key={`${res.repo}#${res.number}`}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="gho-mono text-slate-200">
                    {res.repo}#{res.number}
                  </span>
                  {res.ok ? (
                    <span className="text-emerald-400">Merged ({res.method ?? "default"})</span>
                  ) : (
                    <span className="truncate text-rose-400">{res.error ?? "Failed"}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {dependabotPrs.map((pr) => {
          const key = buildPrTargetKey(pr.repoName, pr.number);
          const method = getSelectedMethod(pr);
          const isBusy = Boolean(busyKeys[key]);
          const isGreen = isDependabotGreen(pr);
          const isFailing = pr.ciState === "FAILURE" || pr.ciState === "ERROR";
          const safeUrl = getSafeLinkUrl(pr.url);

          return (
            <div
              key={key}
              className={`flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between ${
                pr.isSnoozed ? "opacity-65" : ""
              }`}
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {pr.isUnread && (
                    <span className="h-2 w-2 rounded-full bg-indigo-400" title="Updated since last seen" />
                  )}
                  <span className="gho-mono text-xs font-semibold text-indigo-300">
                    {pr.repoName}#{pr.number}
                  </span>
                  <VisibilityBadge isPrivate={pr.repoIsPrivate} />
                  <CiBadge state={pr.ciState} compact />
                  {pr.mergeable === "CONFLICTING" && (
                    <span className="rounded-full border border-rose-500/40 bg-rose-500/12 px-2 py-0.5 text-[11px] font-medium text-rose-200">
                      Conflicts
                    </span>
                  )}
                  {isGreen && (
                    <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-300">
                      Safe
                    </span>
                  )}
                  <GroupChips groupIds={pr.repoGroups} groups={groups} />
                </div>
                <div className="text-sm font-medium text-slate-100">{pr.title}</div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                  <span>@{pr.author}</span>
                  <span className="gho-mono text-slate-500">
                    +{pr.additions}/-{pr.deletions}
                  </span>
                  <span>{formatRelativeTime(pr.updatedAt)}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <ActionButton
                  disabled={isBusy || bulkMerging}
                  tone={isGreen ? "emerald" : "default"}
                  icon={<GitMerge className="h-3.5 w-3.5" />}
                  label={isBusy ? "Merging..." : "Merge"}
                  onClick={() => void withBusy(key, () => onMergePr(pr.repoName, pr.number, method))}
                />
                {isFailing && (
                  <ActionButton
                    disabled={isBusy}
                    tone="amber"
                    icon={<RefreshCw className="h-3.5 w-3.5" />}
                    label="Rerun CI"
                    onClick={() => void withBusy(key, () => onRerunCi(pr.repoName, pr.number))}
                  />
                )}
                {orbitEnabled && (
                  <ActionButton
                    tone="emerald"
                    icon={<Orbit className="h-3.5 w-3.5" />}
                    label="/dependabot"
                    onClick={() =>
                      onOpenOrbitModal({
                        repoName: pr.repoName,
                        action: "dependabot_pr",
                        targetType: "pr",
                        targetNumber: pr.number,
                        targetTitle: pr.title,
                        targetUrl: pr.url,
                        localWorkspaceExists: pr.localWorkspaceExists,
                      })
                    }
                  />
                )}
                <ActionButton
                  disabled={isBusy}
                  tone="rose"
                  icon={<XCircle className="h-3.5 w-3.5" />}
                  label="Close"
                  onClick={() => void withBusy(key, () => onClosePr(pr.repoName, pr.number))}
                />
                <SnoozePopover
                  isSnoozed={pr.isSnoozed}
                  snoozedUntil={pr.snoozedUntil}
                  snoozeUntilActivity={pr.snoozeUntilActivity}
                  disabled={isBusy}
                  onSnooze={(opts) => onSnooze("pr", key, opts)}
                  onUnsnooze={() => onUnsnooze("pr", key)}
                />
                {safeUrl && <ExternalIconLink href={safeUrl} label={`Open PR #${pr.number} on GitHub`} />}
              </div>
            </div>
          );
        })}
      </QueueSection>
    </div>
  );
}

function KpiCard({
  label,
  count,
  accent,
  onClick,
}: {
  label: string;
  count: number;
  accent: "emerald" | "amber" | "sky" | "violet" | "slate";
  onClick: () => void;
}) {
  const accentClasses = {
    emerald: "text-emerald-300 border-emerald-500/20 hover:border-emerald-500/50",
    amber: "text-amber-300 border-amber-500/20 hover:border-amber-500/50",
    sky: "text-sky-300 border-sky-500/20 hover:border-sky-500/50",
    violet: "text-violet-300 border-violet-500/20 hover:border-violet-500/50",
    slate: "text-slate-200 border-slate-800 hover:border-slate-600",
  }[accent];

  return (
    <button
      type="button"
      onClick={onClick}
      className={`gho-surface rounded-xl border px-3.5 py-2.5 text-left transition hover:bg-[#161f30] ${accentClasses}`}
    >
      <div className="gho-mono text-2xl font-semibold leading-none">{count}</div>
      <div className="mt-1.5 truncate text-[11px] font-medium text-slate-400">{label}</div>
    </button>
  );
}

function QueueSection({
  id,
  title,
  count,
  icon,
  expanded,
  onToggle,
  emptyMessage,
  headerAction,
  children,
}: {
  id: string;
  title: string;
  count: number;
  icon: ReactNode;
  expanded: boolean;
  onToggle: () => void;
  emptyMessage: string;
  headerAction?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className="gho-surface scroll-mt-24 overflow-hidden rounded-xl">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#131b2b] px-4 py-2.5">
        <button
          type="button"
          onClick={onToggle}
          className="flex min-w-0 items-center gap-2 text-left text-sm font-semibold text-slate-100 hover:text-white"
        >
          {expanded ? (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronRight className="h-4 w-4 text-slate-400" />
          )}
          {icon}
          <span className="truncate">{title}</span>
          <span className="gho-mono rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-300">
            {count}
          </span>
        </button>
        {headerAction}
      </div>
      {expanded && (
        <div className="divide-y divide-slate-800/80">
          {count === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-slate-500">{emptyMessage}</div>
          ) : (
            children
          )}
        </div>
      )}
    </section>
  );
}

function ActionButton({
  icon,
  label,
  tone = "default",
  disabled = false,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  tone?: "default" | "emerald" | "amber" | "rose";
  disabled?: boolean;
  onClick: () => void;
}) {
  const classes = {
    default:
      "border-slate-700 bg-slate-800/70 text-slate-300 hover:border-slate-600 hover:text-slate-100",
    emerald:
      "border-emerald-500/35 bg-emerald-500/12 text-emerald-200 hover:bg-emerald-500/20",
    amber: "border-amber-500/35 bg-amber-500/12 text-amber-200 hover:bg-amber-500/20",
    rose: "border-rose-500/35 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20",
  }[tone];

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition disabled:opacity-50 ${classes}`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function ExternalIconLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      title={label}
      className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-700 bg-slate-800/70 text-slate-400 hover:border-slate-600 hover:text-slate-100"
    >
      <ExternalLink className="h-3.5 w-3.5" />
    </a>
  );
}
