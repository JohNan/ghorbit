import { type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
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
  type DependabotRepoGroup,
  type IssueRepoGroup,
  countGreenDependabot,
  formatRelativeTime,
  getSafeLinkUrl,
  groupDependabotByRepo,
  groupIssuesByRepo,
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
import { GitHubTitleLink } from "./GitHubLink";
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
  showOwner?: boolean;
  orbitEnabled: boolean;
  orbitPublicUrl?: string | null;
  searchQuery?: string;
  onMergePr: (owner: string, repo: string, number: number, method: MergeMethod) => Promise<unknown>;
  onBulkMergeDependabot: (
    items: Array<{ owner: string; repo: string; number: number; method?: MergeMethod }>,
  ) => Promise<BulkMergeResultItem[]>;
  onUpdateBranch: (owner: string, repo: string, number: number) => Promise<unknown>;
  onRerunCi: (owner: string, repo: string, number: number) => Promise<unknown>;
  onApprovePr: (owner: string, repo: string, number: number) => Promise<unknown>;
  onClosePr: (owner: string, repo: string, number: number) => Promise<unknown>;
  onCloseIssue: (owner: string, repo: string, number: number) => Promise<unknown>;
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

function RepoLabel({
  owner,
  name,
  showOwner,
}: {
  owner: string;
  name: string;
  showOwner: boolean;
}) {
  return (
    <>
      {showOwner && <span className="text-slate-500">{owner}/</span>}
      {name}
    </>
  );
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
  showOwner = false,
  orbitEnabled,
  orbitPublicUrl,
  searchQuery = "",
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
  const [mergingRepo, setMergingRepo] = useState<string | null>(null);
  const [bulkResults, setBulkResults] = useState<BulkMergeResultItem[] | null>(null);
  const [expandedDependabotRepos, setExpandedDependabotRepos] = useState<Record<string, boolean>>({});
  const [expandedIssueRepos, setExpandedIssueRepos] = useState<Record<string, boolean>>({});

  const dependabotRepoGroups = useMemo(
    () => groupDependabotByRepo(dependabotPrs),
    [dependabotPrs],
  );
  const issueRepoGroups = useMemo(
    () => groupIssuesByRepo(openIssues),
    [openIssues],
  );
  const hasSearch = searchQuery.trim().length > 0;
  const prevHasSearchRef = useRef(hasSearch);

  useEffect(() => {
    if (prevHasSearchRef.current && !hasSearch) {
      setExpandedDependabotRepos({});
      setExpandedIssueRepos({});
    }
    prevHasSearchRef.current = hasSearch;
  }, [hasSearch]);

  const isRepoExpanded = (repoKey: string) => expandedDependabotRepos[repoKey] ?? hasSearch;
  const allDependabotReposExpanded =
    dependabotRepoGroups.length > 0 &&
    dependabotRepoGroups.every((g) => isRepoExpanded(g.repoFullName));

  const handleToggleAllDependabotRepos = () => {
    const nextOpen = !allDependabotReposExpanded;
    const next: Record<string, boolean> = {};
    for (const g of dependabotRepoGroups) {
      next[g.repoFullName] = nextOpen;
    }
    setExpandedDependabotRepos(next);
  };

  const handleExpandDependabotRepo = useCallback((repoKey: string) => {
    setExpandedDependabotRepos((prev) => (prev[repoKey] ? prev : { ...prev, [repoKey]: true }));
  }, []);

  const isIssueRepoExpanded = (repoKey: string) => expandedIssueRepos[repoKey] ?? hasSearch;
  const allIssueReposExpanded =
    issueRepoGroups.length > 0 &&
    issueRepoGroups.every((g) => isIssueRepoExpanded(g.repoFullName));

  const handleToggleAllIssueRepos = () => {
    const nextOpen = !allIssueReposExpanded;
    const next: Record<string, boolean> = {};
    for (const g of issueRepoGroups) {
      next[g.repoFullName] = nextOpen;
    }
    setExpandedIssueRepos(next);
  };

  const handleExpandIssueRepo = useCallback((repoKey: string) => {
    setExpandedIssueRepos((prev) => (prev[repoKey] ? prev : { ...prev, [repoKey]: true }));
  }, []);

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
    const key = buildPrTargetKey(pr.repoName, pr.number, pr.repoOwner);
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
    if (greenDependabot.length === 0 || bulkMerging || mergingRepo !== null) return;
    setBulkMerging(true);
    setBulkResults(null);
    try {
      const results = await onBulkMergeDependabot(
        greenDependabot.map((pr) => ({
          owner: pr.repoOwner,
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

  const handleMergeRepoGreen = async (group: DependabotRepoGroup) => {
    if (group.greenPrs.length === 0 || bulkMerging || mergingRepo !== null) return;
    setMergingRepo(group.repoFullName);
    setBulkResults(null);
    try {
      const results = await onBulkMergeDependabot(
        group.greenPrs.map((pr) => ({
          owner: pr.repoOwner,
          repo: pr.repoName,
          number: pr.number,
          method: getSelectedMethod(pr),
        })),
      );
      setBulkResults(results);
    } finally {
      setMergingRepo(null);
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
          const key = buildPrTargetKey(pr.repoName, pr.number, pr.repoOwner);
          const method = getSelectedMethod(pr);
          const isBusy = Boolean(busyKeys[key]);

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
                    <RepoLabel owner={pr.repoOwner} name={pr.repoName} showOwner={showOwner} />#
                    {pr.number}
                  </span>
                  <VisibilityBadge isPrivate={pr.repoIsPrivate} />
                  <CiBadge state={pr.ciState} compact />
                  <ReviewBadge decision={pr.reviewDecision} />
                  {orbitEnabled && (
                    <OrbitSessionBadge session={pr.orbitSession} orbitPublicUrl={orbitPublicUrl} />
                  )}
                  <GroupChips groupIds={pr.repoGroups} groups={groups} />
                </div>
                <div>
                  <GitHubTitleLink href={pr.url} className="text-sm font-medium">
                    {pr.title}
                  </GitHubTitleLink>
                </div>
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
                      aria-label={`Merge method for ${showOwner ? `${pr.repoOwner}/` : ""}${pr.repoName}#${pr.number}`}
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
                    onClick={() =>
                      void withBusy(key, () => onMergePr(pr.repoOwner, pr.repoName, pr.number, method))
                    }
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
                        repoOwner: pr.repoOwner,
                        repoName: pr.repoName,
                        action: "review_pr",
                        targetType: "pr",
                        targetNumber: pr.number,
                        targetTitle: pr.title,
                        targetUrl: pr.url,
                        headRefName: pr.headRefName,
                        baseRefName: pr.baseRefName,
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
          const key = buildPrTargetKey(pr.repoName, pr.number, pr.repoOwner);
          const isBusy = Boolean(busyKeys[key]);
          const isFailing = pr.ciState === "FAILURE" || pr.ciState === "ERROR";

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
                    <RepoLabel owner={pr.repoOwner} name={pr.repoName} showOwner={showOwner} />#
                    {pr.number}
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
                  {orbitEnabled && (
                    <OrbitSessionBadge session={pr.orbitSession} orbitPublicUrl={orbitPublicUrl} />
                  )}
                  <GroupChips groupIds={pr.repoGroups} groups={groups} />
                </div>
                <div>
                  <GitHubTitleLink href={pr.url} className="text-sm font-medium">
                    {pr.title}
                  </GitHubTitleLink>
                </div>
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
                    onClick={() =>
                      void withBusy(key, () => onRerunCi(pr.repoOwner, pr.repoName, pr.number))
                    }
                  />
                )}
                {orbitEnabled && pr.mergeable === "CONFLICTING" && (
                  <ActionButton
                    tone="amber"
                    icon={<Orbit className="h-3.5 w-3.5" />}
                    label="Resolve Conflicts"
                    onClick={() =>
                      onOpenOrbitModal({
                        repoOwner: pr.repoOwner,
                        repoName: pr.repoName,
                        action: "resolve_conflicts",
                        targetType: "pr",
                        targetNumber: pr.number,
                        targetTitle: pr.title,
                        targetUrl: pr.url,
                        headRefName: pr.headRefName,
                        baseRefName: pr.baseRefName,
                        localWorkspaceExists: pr.localWorkspaceExists,
                      })
                    }
                  />
                )}
                <ActionButton
                  disabled={isBusy}
                  icon={<GitBranch className="h-3.5 w-3.5" />}
                  label="Update Branch"
                  onClick={() =>
                    void withBusy(key, () => onUpdateBranch(pr.repoOwner, pr.repoName, pr.number))
                  }
                />
                {!pr.isDraft && pr.reviewDecision !== "APPROVED" && (
                  <ActionButton
                    disabled={isBusy}
                    tone="emerald"
                    icon={<Check className="h-3.5 w-3.5" />}
                    label="Approve"
                    onClick={() =>
                      void withBusy(key, () => onApprovePr(pr.repoOwner, pr.repoName, pr.number))
                    }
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
                      repoOwner: pr.repoOwner,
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
                  onClick={() =>
                    void withBusy(key, () => onClosePr(pr.repoOwner, pr.repoName, pr.number))
                  }
                />
                {orbitEnabled && (
                  <ActionButton
                    tone="emerald"
                    icon={<Orbit className="h-3.5 w-3.5" />}
                    label="/review"
                    onClick={() =>
                      onOpenOrbitModal({
                        repoOwner: pr.repoOwner,
                        repoName: pr.repoName,
                        action: "review_pr",
                        targetType: "pr",
                        targetNumber: pr.number,
                        targetTitle: pr.title,
                        targetUrl: pr.url,
                        headRefName: pr.headRefName,
                        baseRefName: pr.baseRefName,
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
          const targetKey = buildReleaseTargetKey(repo.name, repo.owner);
          const isExpanded = Boolean(expandedCommits[repo.fullName]);
          const releaseUrl = repo.latestRelease ? getSafeLinkUrl(repo.latestRelease.url) : "";
          const primaryActionLabel =
            repo.releaseStatus === "draft_stable" || repo.releaseStatus === "draft_prerelease"
              ? "Edit / Publish Draft"
              : repo.releaseStatus === "prerelease_pending_stable"
                ? "Promote to Stable"
                : repo.releaseStatus === "release_pr_open"
                  ? "Manual Release"
                  : "Create Release";

          return (
            <div
              key={repo.fullName}
              className={`space-y-3 p-4 ${repo.isSnoozed ? "opacity-65" : ""}`}
            >
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {repo.isUnread && (
                      <span className="h-2 w-2 rounded-full bg-indigo-400" title="Updated since last seen" />
                    )}
                    <GitHubTitleLink
                      href={repo.url}
                      className="gho-mono text-sm font-semibold"
                      colorClassName="text-indigo-300"
                    >
                      <RepoLabel owner={repo.owner} name={repo.name} showOwner={showOwner} />
                    </GitHubTitleLink>
                    <VisibilityBadge isPrivate={repo.isPrivate} />
                    <ReleaseStatusBadge
                      status={repo.releaseStatus}
                      unreleasedCount={repo.unreleasedCommitCount}
                    />
                    {repo.latestRelease &&
                      (releaseUrl ? (
                        <a
                          href={releaseUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="gho-mono rounded border border-slate-700 bg-slate-800/70 px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-indigo-500/50 hover:text-indigo-200"
                        >
                          {repo.latestRelease.tagName}
                        </a>
                      ) : (
                        <span className="gho-mono rounded border border-slate-700 bg-slate-800/70 px-1.5 py-0.5 text-[10px] text-slate-300">
                          {repo.latestRelease.tagName}
                        </span>
                      ))}
                    {orbitEnabled && (
                      <OrbitSessionBadge
                        session={repo.orbitSession}
                        orbitPublicUrl={orbitPublicUrl}
                      />
                    )}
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
                        setExpandedCommits((prev) => ({
                          ...prev,
                          [repo.fullName]: !prev[repo.fullName],
                        }))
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
                </div>
              </div>

              {repo.releasePrs.length > 0 && (
                <div className="divide-y divide-slate-800/80 rounded-lg border border-violet-500/20 bg-[#090d14]">
                  {repo.releasePrs.map((pr) => {
                    const prKey = buildPrTargetKey(pr.repoName, pr.number, pr.repoOwner);
                    const mergeBusyKey = `${prKey}:merge`;
                    const method = getSelectedMethod(pr);
                    const isMergingPr = Boolean(busyKeys[mergeBusyKey]);
                    const isPrBusy = isMergingPr || Boolean(busyKeys[prKey]);
                    const isPrFailing = pr.ciState === "FAILURE" || pr.ciState === "ERROR";
                    const canMergeReleasePr =
                      !pr.isDraft &&
                      pr.ciState === "SUCCESS" &&
                      pr.mergeable === "MERGEABLE" &&
                      pr.reviewDecision !== "CHANGES_REQUESTED";

                    return (
                      <div
                        key={prKey}
                        className="flex flex-col gap-2.5 p-3 lg:flex-row lg:items-center lg:justify-between"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/30 bg-violet-500/12 px-2 py-0.5 text-[11px] font-medium text-violet-300">
                              <GitPullRequest className="h-3 w-3 shrink-0" />
                              <span>{pr.releaseAutomationTool ?? "release-pr"}</span>
                            </span>
                            <span className="gho-mono text-xs font-semibold text-violet-300">
                              #{pr.number}
                            </span>
                            <CiBadge state={pr.ciState} compact />
                            <ReviewBadge decision={pr.reviewDecision} />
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
                          </div>
                          <div>
                            <GitHubTitleLink href={pr.url} className="text-xs font-medium">
                              {pr.title}
                            </GitHubTitleLink>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {canMergeReleasePr && (
                            <div className="inline-flex overflow-hidden rounded-md border border-emerald-500/40 bg-emerald-600/90">
                              {pr.repoAllowedMergeMethods.length > 1 && (
                                <select
                                  value={method}
                                  aria-label={`Merge method for ${showOwner ? `${pr.repoOwner}/` : ""}${pr.repoName}#${pr.number}`}
                                  onChange={(e) =>
                                    setMergeMethods((prev) => ({
                                      ...prev,
                                      [prKey]: e.target.value as MergeMethod,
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
                                disabled={isPrBusy}
                                onClick={() =>
                                  void withBusy(mergeBusyKey, () =>
                                    onMergePr(pr.repoOwner, pr.repoName, pr.number, method),
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                              >
                                <GitMerge className="h-3.5 w-3.5" />
                                <span>{isMergingPr ? "Merging..." : "Merge Release PR"}</span>
                              </button>
                            </div>
                          )}

                          {isPrFailing && (
                            <ActionButton
                              disabled={isPrBusy}
                              tone="amber"
                              icon={<RefreshCw className="h-3.5 w-3.5" />}
                              label="Rerun CI"
                              onClick={() =>
                                void withBusy(prKey, () =>
                                  onRerunCi(pr.repoOwner, pr.repoName, pr.number),
                                )
                              }
                            />
                          )}

                          {!pr.isDraft && pr.mergeable !== "CONFLICTING" && (
                            <ActionButton
                              disabled={isPrBusy}
                              icon={<GitBranch className="h-3.5 w-3.5" />}
                              label="Update Branch"
                              onClick={() =>
                                void withBusy(prKey, () =>
                                  onUpdateBranch(pr.repoOwner, pr.repoName, pr.number),
                                )
                              }
                            />
                          )}

                          {orbitEnabled && pr.mergeable === "CONFLICTING" && (
                            <ActionButton
                              tone="amber"
                              icon={<Orbit className="h-3.5 w-3.5" />}
                              label="Resolve Conflicts"
                              onClick={() =>
                                onOpenOrbitModal({
                                  repoOwner: pr.repoOwner,
                                  repoName: pr.repoName,
                                  action: "resolve_conflicts",
                                  targetType: "pr",
                                  targetNumber: pr.number,
                                  targetTitle: pr.title,
                                  targetUrl: pr.url,
                                  headRefName: pr.headRefName,
                                  baseRefName: pr.baseRefName,
                                  localWorkspaceExists: pr.localWorkspaceExists,
                                })
                              }
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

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
        headerAction={
          issueRepoGroups.length > 0 ? (
            <button
              type="button"
              aria-expanded={allIssueReposExpanded}
              onClick={handleToggleAllIssueRepos}
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/70 px-2.5 py-1 text-xs font-medium text-slate-300 hover:border-slate-600 hover:text-slate-100"
            >
              {allIssueReposExpanded ? "Collapse all" : "Expand all"}
            </button>
          ) : null
        }
      >
        {issueRepoGroups.map((group) => (
          <IssueRepoGroupRow
            key={group.repoFullName}
            group={group}
            groups={groups}
            showOwner={showOwner}
            isExpanded={isIssueRepoExpanded(group.repoFullName)}
            onToggle={() =>
              setExpandedIssueRepos((prev) => ({
                ...prev,
                [group.repoFullName]: !(prev[group.repoFullName] ?? hasSearch),
              }))
            }
            onExpandFromSearch={handleExpandIssueRepo}
            busyKeys={busyKeys}
            expandedIssueBodies={expandedIssueBodies}
            onToggleIssueBody={(key) =>
              setExpandedIssueBodies((prev) => ({ ...prev, [key]: !prev[key] }))
            }
            orbitEnabled={orbitEnabled}
            orbitPublicUrl={orbitPublicUrl}
            withBusy={withBusy}
            onCloseIssue={onCloseIssue}
            onSnooze={onSnooze}
            onUnsnooze={onUnsnooze}
            onOpenCommentModal={onOpenCommentModal}
            onOpenOrbitModal={onOpenOrbitModal}
          />
        ))}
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
          dependabotRepoGroups.length > 0 || greenDependabotCount > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {dependabotRepoGroups.length > 0 && (
                <button
                  type="button"
                  aria-expanded={allDependabotReposExpanded}
                  onClick={handleToggleAllDependabotRepos}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/70 px-2.5 py-1 text-xs font-medium text-slate-300 hover:border-slate-600 hover:text-slate-100"
                >
                  {allDependabotReposExpanded ? "Collapse all" : "Expand all"}
                </button>
              )}
              {greenDependabotCount > 0 && (
                <button
                  type="button"
                  disabled={bulkMerging || mergingRepo !== null}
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
              )}
            </div>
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
                  key={`${res.owner ?? ""}/${res.repo}#${res.number}`}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="gho-mono text-slate-200">
                    {showOwner && res.owner && (
                      <span className="text-slate-500">{res.owner}/</span>
                    )}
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

        {dependabotRepoGroups.map((group) => (
          <DependabotRepoGroupRow
            key={group.repoFullName}
            group={group}
            groups={groups}
            showOwner={showOwner}
            isExpanded={isRepoExpanded(group.repoFullName)}
            onToggle={() =>
              setExpandedDependabotRepos((prev) => ({
                ...prev,
                [group.repoFullName]: !(prev[group.repoFullName] ?? hasSearch),
              }))
            }
            onExpandFromSearch={handleExpandDependabotRepo}
            onMergeRepoGreen={() => void handleMergeRepoGreen(group)}
            bulkMerging={bulkMerging}
            mergingRepo={mergingRepo}
            busyKeys={busyKeys}
            orbitEnabled={orbitEnabled}
            getSelectedMethod={getSelectedMethod}
            withBusy={withBusy}
            onMergePr={onMergePr}
            onRerunCi={onRerunCi}
            onClosePr={onClosePr}
            onSnooze={onSnooze}
            onUnsnooze={onUnsnooze}
            onOpenOrbitModal={onOpenOrbitModal}
          />
        ))}
      </QueueSection>
    </div>
  );
}

function RepoGroupDisclosure({
  repoKey,
  isExpanded,
  onToggle,
  onExpandFromSearch,
  headerContent,
  headerAction,
  children,
}: {
  repoKey: string;
  isExpanded: boolean;
  onToggle: () => void;
  onExpandFromSearch: (repoKey: string) => void;
  headerContent: ReactNode;
  headerAction?: ReactNode;
  children: ReactNode;
}) {
  const panelId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    if (isExpanded) {
      el.removeAttribute("hidden");
    } else {
      el.setAttribute("hidden", "until-found");
    }
  }, [isExpanded]);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const handleBeforeMatch = () => {
      onExpandFromSearch(repoKey);
    };
    el.addEventListener("beforematch", handleBeforeMatch);
    return () => el.removeEventListener("beforematch", handleBeforeMatch);
  }, [repoKey, onExpandFromSearch]);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-[#151e2e]/70">
        <button
          type="button"
          aria-expanded={isExpanded}
          aria-controls={panelId}
          onClick={onToggle}
          className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
        >
          <ChevronRight
            className={`h-4 w-4 shrink-0 text-slate-400 motion-safe:transition-transform ${
              isExpanded ? "rotate-90" : ""
            }`}
            aria-hidden="true"
          />
          {headerContent}
        </button>
        {headerAction}
      </div>

      <div id={panelId} ref={bodyRef}>
        <div className="divide-y divide-slate-800/70 border-t border-slate-800/70 bg-[#090d14]/60">
          {children}
        </div>
      </div>
    </div>
  );
}

function IssueRepoGroupRow({
  group,
  groups,
  showOwner,
  isExpanded,
  onToggle,
  onExpandFromSearch,
  busyKeys,
  expandedIssueBodies,
  onToggleIssueBody,
  orbitEnabled,
  orbitPublicUrl,
  withBusy,
  onCloseIssue,
  onSnooze,
  onUnsnooze,
  onOpenCommentModal,
  onOpenOrbitModal,
}: {
  group: IssueRepoGroup;
  groups: RepoGroup[];
  showOwner: boolean;
  isExpanded: boolean;
  onToggle: () => void;
  onExpandFromSearch: (repoKey: string) => void;
  busyKeys: Record<string, boolean>;
  expandedIssueBodies: Record<string, boolean>;
  onToggleIssueBody: (key: string) => void;
  orbitEnabled: boolean;
  orbitPublicUrl?: string | null;
  withBusy: (key: string, fn: () => Promise<unknown>) => Promise<void>;
  onCloseIssue: (owner: string, repo: string, number: number) => Promise<unknown>;
  onSnooze: (
    targetType: "pr" | "issue" | "release",
    targetKey: string,
    opts: { until?: string | null; untilActivity?: boolean },
  ) => Promise<unknown>;
  onUnsnooze: (targetType: "pr" | "issue" | "release", targetKey: string) => Promise<unknown>;
  onOpenCommentModal: (target: CommentModalTarget) => void;
  onOpenOrbitModal: (target: OrbitDispatchTarget) => void;
}) {
  return (
    <RepoGroupDisclosure
      repoKey={group.repoFullName}
      isExpanded={isExpanded}
      onToggle={onToggle}
      onExpandFromSearch={onExpandFromSearch}
      headerContent={
        <>
          {group.unreadCount > 0 && (
            <span
              className="h-2 w-2 rounded-full bg-indigo-400"
              title="Updated since last seen"
            />
          )}
          <span className="gho-mono text-sm font-semibold text-indigo-300">
            <RepoLabel owner={group.repoOwner} name={group.repoName} showOwner={showOwner} />
          </span>
          <VisibilityBadge isPrivate={group.repoIsPrivate} />
          <GroupChips groupIds={group.repoGroups} groups={groups} />
          {orbitEnabled && (
            <OrbitSessionBadge session={group.orbitSession} orbitPublicUrl={orbitPublicUrl} />
          )}
          <span className="gho-mono rounded-full border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] font-medium text-slate-300">
            {group.issues.length} issue{group.issues.length === 1 ? "" : "s"}
          </span>
          {group.unreadCount > 0 && (
            <span className="gho-mono rounded-full border border-indigo-500/30 bg-indigo-500/12 px-2 py-0.5 text-[11px] font-medium text-indigo-300">
              {group.unreadCount} unread
            </span>
          )}
          <span className="text-[11px] text-slate-500">
            updated {formatRelativeTime(group.latestUpdatedAt)}
          </span>
        </>
      }
    >
      {group.issues.map((issue) => {
        const key = buildIssueTargetKey(issue.repoName, issue.number, issue.repoOwner);
        const isBusy = Boolean(busyKeys[key]);
        const isBodyExpanded = Boolean(expandedIssueBodies[key]);

        return (
          <div
            key={key}
            className={`space-y-3 py-3 pl-8 pr-4 ${issue.isSnoozed ? "opacity-65" : ""}`}
          >
            <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {issue.isUnread && (
                    <span
                      className="h-2 w-2 rounded-full bg-indigo-400"
                      title="Updated since last seen"
                    />
                  )}
                  <span className="gho-mono text-xs font-semibold text-slate-300">
                    #{issue.number}
                  </span>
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
                <div>
                  <GitHubTitleLink href={issue.url} className="text-sm font-medium">
                    {issue.title}
                  </GitHubTitleLink>
                </div>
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
                    isBodyExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )
                  }
                  label={isBodyExpanded ? "Hide" : "Preview"}
                  onClick={() => onToggleIssueBody(key)}
                />
                <ActionButton
                  disabled={isBusy}
                  icon={<MessageSquare className="h-3.5 w-3.5" />}
                  label="Comment"
                  onClick={() =>
                    onOpenCommentModal({
                      mode: "comment",
                      kind: "issue",
                      repoOwner: issue.repoOwner,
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
                      repoOwner: issue.repoOwner,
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
                  onClick={() =>
                    void withBusy(key, () =>
                      onCloseIssue(issue.repoOwner, issue.repoName, issue.number),
                    )
                  }
                />
                {orbitEnabled && (
                  <ActionButton
                    tone="emerald"
                    icon={<Orbit className="h-3.5 w-3.5" />}
                    label="Fix"
                    onClick={() =>
                      onOpenOrbitModal({
                        repoOwner: issue.repoOwner,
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
              </div>
            </div>

            {isBodyExpanded && (
              <div className="rounded-lg border border-slate-800 bg-[#090d14] p-4">
                <SafeMarkdown content={issue.body} />
              </div>
            )}
          </div>
        );
      })}
    </RepoGroupDisclosure>
  );
}

function DependabotRepoGroupRow({
  group,
  groups,
  showOwner,
  isExpanded,
  onToggle,
  onExpandFromSearch,
  onMergeRepoGreen,
  bulkMerging,
  mergingRepo,
  busyKeys,
  orbitEnabled,
  getSelectedMethod,
  withBusy,
  onMergePr,
  onRerunCi,
  onClosePr,
  onSnooze,
  onUnsnooze,
  onOpenOrbitModal,
}: {
  group: DependabotRepoGroup;
  groups: RepoGroup[];
  showOwner: boolean;
  isExpanded: boolean;
  onToggle: () => void;
  onExpandFromSearch: (repoKey: string) => void;
  onMergeRepoGreen: () => void;
  bulkMerging: boolean;
  mergingRepo: string | null;
  busyKeys: Record<string, boolean>;
  orbitEnabled: boolean;
  getSelectedMethod: (pr: PullRequest) => MergeMethod;
  withBusy: (key: string, fn: () => Promise<unknown>) => Promise<void>;
  onMergePr: (owner: string, repo: string, number: number, method: MergeMethod) => Promise<unknown>;
  onRerunCi: (owner: string, repo: string, number: number) => Promise<unknown>;
  onClosePr: (owner: string, repo: string, number: number) => Promise<unknown>;
  onSnooze: (
    targetType: "pr" | "issue" | "release",
    targetKey: string,
    opts: { until?: string | null; untilActivity?: boolean },
  ) => Promise<unknown>;
  onUnsnooze: (targetType: "pr" | "issue" | "release", targetKey: string) => Promise<unknown>;
  onOpenOrbitModal: (target: OrbitDispatchTarget) => void;
}) {
  return (
    <RepoGroupDisclosure
      repoKey={group.repoFullName}
      isExpanded={isExpanded}
      onToggle={onToggle}
      onExpandFromSearch={onExpandFromSearch}
      headerContent={
        <>
          {group.unreadCount > 0 && (
            <span
              className="h-2 w-2 rounded-full bg-indigo-400"
              title="Updated since last seen"
            />
          )}
          <span className="gho-mono text-sm font-semibold text-indigo-300">
            <RepoLabel owner={group.repoOwner} name={group.repoName} showOwner={showOwner} />
          </span>
          <VisibilityBadge isPrivate={group.repoIsPrivate} />
          <GroupChips groupIds={group.repoGroups} groups={groups} />
          <span className="gho-mono rounded-full border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] font-medium text-slate-300">
            {group.prs.length} PR{group.prs.length === 1 ? "" : "s"}
          </span>
          {group.greenPrs.length > 0 && (
            <span className="gho-mono rounded-full border border-emerald-500/30 bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
              {group.greenPrs.length} green
            </span>
          )}
          {group.failingCount > 0 && (
            <span className="gho-mono rounded-full border border-rose-500/30 bg-rose-500/12 px-2 py-0.5 text-[11px] font-medium text-rose-300">
              {group.failingCount} failing
            </span>
          )}
          {group.conflictingCount > 0 && (
            <span className="gho-mono rounded-full border border-rose-500/30 bg-rose-500/12 px-2 py-0.5 text-[11px] font-medium text-rose-300">
              {group.conflictingCount} conflict{group.conflictingCount === 1 ? "" : "s"}
            </span>
          )}
          {group.pendingCount > 0 && (
            <span className="gho-mono rounded-full border border-amber-500/30 bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-300">
              {group.pendingCount} pending
            </span>
          )}
        </>
      }
      headerAction={
        group.greenPrs.length > 0 ? (
          <button
            type="button"
            disabled={bulkMerging || mergingRepo !== null}
            onClick={onMergeRepoGreen}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-600/90 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            <GitMerge className="h-3.5 w-3.5" />
            <span>
              {mergingRepo === group.repoFullName
                ? `Merging ${group.greenPrs.length}...`
                : `Merge Green (${group.greenPrs.length})`}
            </span>
          </button>
        ) : undefined
      }
    >
      {group.prs.map((pr) => {
        const key = buildPrTargetKey(pr.repoName, pr.number, pr.repoOwner);
        const method = getSelectedMethod(pr);
        const isBusy = Boolean(busyKeys[key]);
        const isGreen = isDependabotGreen(pr);
        const isFailing = pr.ciState === "FAILURE" || pr.ciState === "ERROR";

        return (
          <div
            key={key}
            className={`flex flex-col gap-2.5 py-3 pl-8 pr-4 lg:flex-row lg:items-center lg:justify-between ${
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
                <span className="gho-mono text-xs font-semibold text-slate-300">
                  #{pr.number}
                </span>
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
              </div>
              <div>
                <GitHubTitleLink href={pr.url} className="text-sm font-medium">
                  {pr.title}
                </GitHubTitleLink>
              </div>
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
                disabled={isBusy || bulkMerging || mergingRepo !== null}
                tone={isGreen ? "emerald" : "default"}
                icon={<GitMerge className="h-3.5 w-3.5" />}
                label={isBusy ? "Merging..." : "Merge"}
                onClick={() =>
                  void withBusy(key, () => onMergePr(pr.repoOwner, pr.repoName, pr.number, method))
                }
              />
              {isFailing && (
                <ActionButton
                  disabled={isBusy}
                  tone="amber"
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                  label="Rerun CI"
                  onClick={() =>
                    void withBusy(key, () => onRerunCi(pr.repoOwner, pr.repoName, pr.number))
                  }
                />
              )}
              {orbitEnabled && pr.mergeable === "CONFLICTING" && (
                <ActionButton
                  tone="amber"
                  icon={<Orbit className="h-3.5 w-3.5" />}
                  label="Resolve Conflicts"
                  onClick={() =>
                    onOpenOrbitModal({
                      repoOwner: pr.repoOwner,
                      repoName: pr.repoName,
                      action: "resolve_conflicts",
                      targetType: "pr",
                      targetNumber: pr.number,
                      targetTitle: pr.title,
                      targetUrl: pr.url,
                      headRefName: pr.headRefName,
                      baseRefName: pr.baseRefName,
                      localWorkspaceExists: pr.localWorkspaceExists,
                    })
                  }
                />
              )}
              {orbitEnabled && (
                <ActionButton
                  tone="emerald"
                  icon={<Orbit className="h-3.5 w-3.5" />}
                  label="/dependabot"
                  onClick={() =>
                    onOpenOrbitModal({
                      repoOwner: pr.repoOwner,
                      repoName: pr.repoName,
                      action: "dependabot_pr",
                      targetType: "pr",
                      targetNumber: pr.number,
                      targetTitle: pr.title,
                      targetUrl: pr.url,
                      headRefName: pr.headRefName,
                      baseRefName: pr.baseRefName,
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
                onClick={() =>
                  void withBusy(key, () => onClosePr(pr.repoOwner, pr.repoName, pr.number))
                }
              />
              <SnoozePopover
                isSnoozed={pr.isSnoozed}
                snoozedUntil={pr.snoozedUntil}
                snoozeUntilActivity={pr.snoozeUntilActivity}
                disabled={isBusy}
                onSnooze={(opts) => onSnooze("pr", key, opts)}
                onUnsnooze={() => onUnsnooze("pr", key)}
              />
            </div>
          </div>
        );
      })}
    </RepoGroupDisclosure>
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
