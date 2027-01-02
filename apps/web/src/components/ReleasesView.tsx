import { Fragment, useMemo, useState } from "react";
import { type RepoGroup, type RepoSummary } from "@ghorbit/shared";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Pin,
  Play,
  RefreshCw,
  Tag,
} from "lucide-react";
import {
  type ReleaseFilterMode,
  type ReleaseSortMode,
  filterAndSortRepoReleases,
  formatIsoDate,
  formatRelativeTime,
  getLatestPublishedRelease,
  getSafeLinkUrl,
  hasNewerPrerelease,
} from "../utils/filters";
import { GroupChips, ReleaseStatusBadge, VisibilityBadge } from "./Badges";
import { GitHubTitleLink } from "./GitHubLink";
import { type ReleaseDrawerTab } from "./ReleaseDrawer";
import { SafeMarkdown } from "./SafeMarkdown";

interface ReleasesViewProps {
  repos: RepoSummary[];
  groups: RepoGroup[];
  showOwner?: boolean;
  showMuted: boolean;
  onToggleShowMuted: () => void;
  onSyncRepo: (owner: string, repo: string) => Promise<unknown>;
  onOpenReleaseDrawer: (repo: RepoSummary, tab: ReleaseDrawerTab) => void;
}

type ExpandedPanelKind = "notes" | "commits";

const SORT_OPTIONS: ReadonlyArray<{ value: ReleaseSortMode; label: string }> = [
  { value: "published", label: "Latest release date" },
  { value: "name", label: "Repository name" },
  { value: "status", label: "Release status" },
  { value: "unreleased", label: "Unreleased commits" },
];

function isActionable(repo: RepoSummary): boolean {
  return (
    repo.releaseStatus === "draft_stable" ||
    repo.releaseStatus === "draft_prerelease" ||
    repo.releaseStatus === "prerelease_pending_stable" ||
    repo.releaseStatus === "release_pr_open" ||
    repo.releaseStatus === "unreleased_commits"
  );
}

function getPrimaryReleaseActionLabel(repo: RepoSummary): string {
  if (repo.releaseStatus === "draft_stable" || repo.releaseStatus === "draft_prerelease") {
    return "Edit Draft";
  }
  if (repo.releaseStatus === "prerelease_pending_stable") {
    return "Promote";
  }
  return "Release";
}

function getReleaseNotesHeading(repo: RepoSummary): {
  release: NonNullable<ReturnType<typeof getLatestPublishedRelease>>;
  distinctName: string | null;
} | null {
  const release = getLatestPublishedRelease(repo);
  if (!release) return null;
  const trimmedName = release.name?.trim() ?? "";
  const distinctName = trimmedName && trimmedName !== release.tagName ? trimmedName : null;
  return { release, distinctName };
}

export function ReleasesView({
  repos,
  groups,
  showOwner = false,
  showMuted,
  onToggleShowMuted,
  onSyncRepo,
  onOpenReleaseDrawer,
}: ReleasesViewProps) {
  const [statusFilter, setStatusFilter] = useState<ReleaseFilterMode>("all");
  const [sortBy, setSortBy] = useState<ReleaseSortMode>("published");
  const [syncingRepo, setSyncingRepo] = useState<string | null>(null);
  const [expandedPanel, setExpandedPanel] = useState<
    Record<string, ExpandedPanelKind | undefined>
  >({});

  const counts = useMemo(() => {
    let released = 0;
    let actionable = 0;
    let noReleases = 0;
    for (const repo of repos) {
      const hasPublished = repo.latestRelease !== null || repo.latestPrerelease !== null;
      if (hasPublished) {
        released += 1;
      } else {
        noReleases += 1;
      }
      if (isActionable(repo)) {
        actionable += 1;
      }
    }
    return {
      all: repos.length,
      released,
      actionable,
      no_releases: noReleases,
    };
  }, [repos]);

  const visibleRepos = useMemo(
    () => filterAndSortRepoReleases(repos, { statusFilter, sortBy }),
    [repos, statusFilter, sortBy],
  );

  const togglePanel = (repoKey: string, panel: ExpandedPanelKind) => {
    setExpandedPanel((prev) => ({
      ...prev,
      [repoKey]: prev[repoKey] === panel ? undefined : panel,
    }));
  };

  const handleSync = async (repo: RepoSummary) => {
    setSyncingRepo(repo.fullName);
    try {
      await onSyncRepo(repo.owner, repo.name);
    } finally {
      setSyncingRepo(null);
    }
  };

  const filterPills: ReadonlyArray<{ mode: ReleaseFilterMode; label: string; count: number }> = [
    { mode: "all", label: "All", count: counts.all },
    { mode: "released", label: "Released", count: counts.released },
    { mode: "actionable", label: "Needs Release", count: counts.actionable },
    { mode: "no_releases", label: "No Releases", count: counts.no_releases },
  ];

  return (
    <div className="space-y-3">
      {/* Top Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter releases">
          {filterPills.map((pill) => {
            const active = statusFilter === pill.mode;
            return (
              <button
                key={pill.mode}
                type="button"
                aria-pressed={active}
                onClick={() => setStatusFilter(pill.mode)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-100"
                    : "border-slate-700 bg-slate-900 text-slate-400 hover:border-slate-600 hover:text-slate-200"
                }`}
              >
                <span>{pill.label}</span>
                <span
                  className={`gho-mono rounded-full px-1.5 py-0.5 text-[10px] ${
                    active ? "bg-indigo-500/25 text-indigo-200" : "bg-slate-800 text-slate-400"
                  }`}
                >
                  {pill.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Sort releases"
            value={sortBy}
            onChange={(event) => {
              const matched = SORT_OPTIONS.find((opt) => opt.value === event.target.value);
              if (matched) setSortBy(matched.value);
            }}
            className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={showMuted}
              onChange={onToggleShowMuted}
              className="h-3.5 w-3.5 accent-indigo-500"
            />
            <span>Show muted repos</span>
          </label>
        </div>
      </div>

      {/* Desktop Table */}
      <div className="gho-surface hidden overflow-hidden rounded-xl md:block">
        <div
          tabIndex={0}
          role="region"
          aria-label="Latest releases per repository"
          className="overflow-x-auto"
        >
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-slate-800 bg-[#131b2b] text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <tr>
                <th scope="col" className="px-4 py-2.5">
                  Repository
                </th>
                <th scope="col" className="px-3 py-2.5">
                  Latest Release
                </th>
                <th scope="col" className="px-3 py-2.5">
                  Published
                </th>
                <th scope="col" className="px-3 py-2.5">
                  Status
                </th>
                <th scope="col" className="px-4 py-2.5 text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {visibleRepos.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-500">
                    No repositories match your current release filters.
                  </td>
                </tr>
              ) : (
                visibleRepos.map((repo) => {
                  const notesRelease = getLatestPublishedRelease(repo);
                  const publishedIso = notesRelease
                    ? (notesRelease.publishedAt ?? notesRelease.createdAt)
                    : null;
                  const activePanel = expandedPanel[repo.fullName];
                  const hasNotes = Boolean(notesRelease?.body.trim());
                  const repoLabelText = showOwner ? repo.fullName : repo.name;

                  return (
                    <Fragment key={repo.fullName}>
                      <tr
                        className={`transition hover:bg-[#151e2e] ${repo.muted ? "opacity-60" : ""}`}
                      >
                        <td className="px-4 py-3 align-top">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {repo.pinned && (
                              <Pin className="h-3 w-3 shrink-0 text-amber-400" aria-label="Pinned" />
                            )}
                            <GitHubTitleLink href={repo.url} className="gho-mono font-semibold">
                              {showOwner && <span className="text-slate-500">{repo.owner}/</span>}
                              {repo.name}
                            </GitHubTitleLink>
                            <VisibilityBadge isPrivate={repo.isPrivate} />
                          </div>
                          {(repo.primaryLanguage || repo.groups.length > 0) && (
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                              {repo.primaryLanguage && <span>{repo.primaryLanguage}</span>}
                              <GroupChips groupIds={repo.groups} groups={groups} />
                            </div>
                          )}
                        </td>

                        <td className="px-3 py-3 align-top">
                          <LatestReleaseCell
                            repo={repo}
                            onOpenDraft={() => onOpenReleaseDrawer(repo, "editor")}
                          />
                        </td>

                        <td className="px-3 py-3 align-top whitespace-nowrap">
                          {publishedIso ? (
                            <div className="flex flex-col">
                              <span className="text-slate-200" title={publishedIso}>
                                {formatRelativeTime(publishedIso)}
                              </span>
                              <span className="gho-mono text-[10px] text-slate-500">
                                {formatIsoDate(publishedIso)}
                              </span>
                            </div>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>

                        <td className="px-3 py-3 align-top whitespace-nowrap">
                          <ReleaseStatusBadge
                            status={repo.releaseStatus}
                            unreleasedCount={repo.unreleasedCommitCount}
                          />
                        </td>

                        <td className="px-4 py-3 align-top">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {hasNotes && (
                              <button
                                type="button"
                                aria-expanded={activePanel === "notes"}
                                onClick={() => togglePanel(repo.fullName, "notes")}
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition ${
                                  activePanel === "notes"
                                    ? "border-indigo-500/50 bg-indigo-500/15 text-indigo-200"
                                    : "border-slate-700 bg-slate-800/70 text-slate-300 hover:border-slate-600 hover:text-slate-100"
                                }`}
                              >
                                <FileText className="h-3.5 w-3.5" />
                                <span>Notes</span>
                              </button>
                            )}

                            {repo.unreleasedCommits.length > 0 && (
                              <button
                                type="button"
                                aria-expanded={activePanel === "commits"}
                                onClick={() => togglePanel(repo.fullName, "commits")}
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition ${
                                  activePanel === "commits"
                                    ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
                                    : "border-slate-700 bg-slate-800/70 text-slate-300 hover:border-slate-600 hover:text-slate-100"
                                }`}
                              >
                                {activePanel === "commits" ? (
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
                              <span>{getPrimaryReleaseActionLabel(repo)}</span>
                            </button>

                            {repo.releaseWorkflows.length > 0 && (
                              <button
                                type="button"
                                onClick={() => onOpenReleaseDrawer(repo, "workflow")}
                                className="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/12 px-2 py-1 text-xs font-medium text-sky-200 hover:bg-sky-500/20"
                              >
                                <Play className="h-3.5 w-3.5" />
                                <span>Workflow</span>
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={syncingRepo === repo.fullName}
                              onClick={() => void handleSync(repo)}
                              title={`Sync ${repoLabelText}`}
                              aria-label={`Sync ${repoLabelText}`}
                              className="rounded border border-slate-700 p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-50"
                            >
                              <RefreshCw
                                className={`h-3.5 w-3.5 ${
                                  syncingRepo === repo.fullName ? "animate-spin" : ""
                                }`}
                              />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {activePanel === "notes" && hasNotes && (
                        <tr className="bg-[#090d14]">
                          <td colSpan={5} className="px-5 py-4">
                            <ReleaseNotesPanel repo={repo} />
                          </td>
                        </tr>
                      )}

                      {activePanel === "commits" && repo.unreleasedCommits.length > 0 && (
                        <tr className="bg-[#090d14]">
                          <td colSpan={5} className="px-5 py-4">
                            <UnreleasedCommitsPanel repo={repo} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mobile Cards */}
      <div className="space-y-2.5 md:hidden">
        {visibleRepos.length === 0 ? (
          <div className="gho-surface rounded-xl p-6 text-center text-xs text-slate-500">
            No repositories match your current release filters.
          </div>
        ) : (
          visibleRepos.map((repo) => {
            const notesRelease = getLatestPublishedRelease(repo);
            const publishedIso = notesRelease
              ? (notesRelease.publishedAt ?? notesRelease.createdAt)
              : null;
            const activePanel = expandedPanel[repo.fullName];
            const hasNotes = Boolean(notesRelease?.body.trim());
            const repoLabelText = showOwner ? repo.fullName : repo.name;

            return (
              <div
                key={repo.fullName}
                className={`gho-surface space-y-2.5 rounded-xl p-3.5 ${repo.muted ? "opacity-60" : ""}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {repo.pinned && (
                        <Pin className="h-3 w-3 shrink-0 text-amber-400" aria-label="Pinned" />
                      )}
                      <GitHubTitleLink href={repo.url} className="gho-mono text-xs font-semibold">
                        {showOwner && <span className="text-slate-500">{repo.owner}/</span>}
                        {repo.name}
                      </GitHubTitleLink>
                      <VisibilityBadge isPrivate={repo.isPrivate} />
                    </div>
                    {repo.primaryLanguage && (
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {repo.primaryLanguage}
                      </div>
                    )}
                  </div>
                  <ReleaseStatusBadge
                    status={repo.releaseStatus}
                    unreleasedCount={repo.unreleasedCommitCount}
                    compact
                  />
                </div>

                <div className="flex flex-wrap items-start justify-between gap-2 text-xs">
                  <LatestReleaseCell
                    repo={repo}
                    onOpenDraft={() => onOpenReleaseDrawer(repo, "editor")}
                  />
                  {publishedIso && (
                    <div className="text-right text-[11px]">
                      <div className="text-slate-300" title={publishedIso}>
                        {formatRelativeTime(publishedIso)}
                      </div>
                      <div className="gho-mono text-[10px] text-slate-500">
                        {formatIsoDate(publishedIso)}
                      </div>
                    </div>
                  )}
                </div>

                {repo.groups.length > 0 && <GroupChips groupIds={repo.groups} groups={groups} />}

                <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-800 pt-2">
                  {hasNotes && (
                    <button
                      type="button"
                      aria-expanded={activePanel === "notes"}
                      onClick={() => togglePanel(repo.fullName, "notes")}
                      className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] ${
                        activePanel === "notes"
                          ? "border-indigo-500/50 bg-indigo-500/15 text-indigo-200"
                          : "border-slate-700 text-slate-300"
                      }`}
                    >
                      <FileText className="h-3 w-3" />
                      <span>Notes</span>
                    </button>
                  )}

                  {repo.unreleasedCommits.length > 0 && (
                    <button
                      type="button"
                      aria-expanded={activePanel === "commits"}
                      onClick={() => togglePanel(repo.fullName, "commits")}
                      className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] ${
                        activePanel === "commits"
                          ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
                          : "border-slate-700 text-slate-300"
                      }`}
                    >
                      {activePanel === "commits" ? (
                        <ChevronDown className="h-3 w-3" />
                      ) : (
                        <ChevronRight className="h-3 w-3" />
                      )}
                      <span>{repo.unreleasedCommits.length} commits</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onOpenReleaseDrawer(repo, "editor")}
                    className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500"
                  >
                    <Tag className="h-3 w-3" />
                    <span>{getPrimaryReleaseActionLabel(repo)}</span>
                  </button>

                  {repo.releaseWorkflows.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onOpenReleaseDrawer(repo, "workflow")}
                      className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/12 px-2 py-1 text-[11px] text-sky-200"
                    >
                      <Play className="h-3 w-3" />
                      <span>Workflow</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={syncingRepo === repo.fullName}
                    onClick={() => void handleSync(repo)}
                    title={`Sync ${repoLabelText}`}
                    aria-label={`Sync ${repoLabelText}`}
                    className="ml-auto rounded border border-slate-700 p-1 text-slate-400 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${
                        syncingRepo === repo.fullName ? "animate-spin" : ""
                      }`}
                    />
                  </button>
                </div>

                {activePanel === "notes" && hasNotes && (
                  <div className="rounded-lg border border-slate-800 bg-[#090d14] p-3">
                    <ReleaseNotesPanel repo={repo} />
                  </div>
                )}

                {activePanel === "commits" && repo.unreleasedCommits.length > 0 && (
                  <div className="rounded-lg border border-slate-800 bg-[#090d14] p-3">
                    <UnreleasedCommitsPanel repo={repo} />
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function LatestReleaseCell({
  repo,
  onOpenDraft,
}: {
  repo: RepoSummary;
  onOpenDraft: () => void;
}) {
  const primaryRelease = repo.latestRelease ?? repo.latestPrerelease;
  const newerPre = hasNewerPrerelease(repo) ? repo.latestPrerelease : null;
  const primaryDistinctName =
    primaryRelease?.name && primaryRelease.name.trim() !== primaryRelease.tagName
      ? primaryRelease.name.trim()
      : null;

  return (
    <div className="flex flex-col items-start gap-1">
      {primaryRelease ? (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <GitHubTitleLink
              href={primaryRelease.url}
              className="gho-mono font-semibold"
              colorClassName="text-indigo-300"
              iconClassName="h-3 w-3"
            >
              {primaryRelease.tagName}
            </GitHubTitleLink>
            {primaryRelease.isPrerelease && (
              <span className="rounded-full border border-amber-500/40 bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                Pre-release
              </span>
            )}
          </div>
          {primaryDistinctName && (
            <span className="max-w-[260px] truncate text-[11px] text-slate-400">
              {primaryDistinctName}
            </span>
          )}
        </>
      ) : (
        <span className="text-slate-500">No published release</span>
      )}

      {newerPre && (
        <GitHubTitleLink
          href={newerPre.url}
          className="gho-mono text-[11px]"
          colorClassName="text-amber-300"
          iconClassName="h-3 w-3"
        >
          Pre: {newerPre.tagName}
        </GitHubTitleLink>
      )}

      {repo.draftReleases.length > 0 && (
        <button
          type="button"
          onClick={onOpenDraft}
          className="gho-mono inline-flex items-center rounded border border-indigo-500/40 bg-indigo-500/12 px-1.5 py-0.5 text-[10px] font-medium text-indigo-200 hover:bg-indigo-500/20"
        >
          {repo.draftReleases.length > 1
            ? `${repo.draftReleases.length} drafts`
            : `Draft: ${repo.draftReleases[0]!.tagName}`}
        </button>
      )}

      {repo.releasePrs.map((pr) => (
        <span
          key={pr.number}
          className="gho-mono inline-flex items-center rounded-full border border-violet-500/30 bg-violet-500/12 px-2 py-0.5 text-[10px] font-medium text-violet-300"
        >
          <GitHubTitleLink
            href={pr.url}
            colorClassName="text-violet-300"
            iconClassName="h-2.5 w-2.5"
          >
            {pr.releaseAutomationTool
              ? `Release PR #${pr.number} · ${pr.releaseAutomationTool}`
              : `Release PR #${pr.number}`}
          </GitHubTitleLink>
        </span>
      ))}
    </div>
  );
}

function ReleaseNotesPanel({ repo }: { repo: RepoSummary }) {
  const heading = getReleaseNotesHeading(repo);
  if (!heading) return null;
  const { release, distinctName } = heading;
  const publishedIso = release.publishedAt ?? release.createdAt;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <GitHubTitleLink
            href={release.url}
            className="gho-mono text-xs font-semibold"
            colorClassName="text-indigo-300"
            iconClassName="h-3 w-3"
          >
            {release.tagName}
          </GitHubTitleLink>
          {distinctName && <span className="text-xs font-medium text-slate-200">{distinctName}</span>}
          {release.isPrerelease && (
            <span className="rounded-full border border-amber-500/40 bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
              Pre-release
            </span>
          )}
        </div>
        <span className="gho-mono text-[10px] text-slate-500" title={publishedIso}>
          {formatIsoDate(publishedIso)}
        </span>
      </div>
      <SafeMarkdown content={release.body} />
    </div>
  );
}

function UnreleasedCommitsPanel({ repo }: { repo: RepoSummary }) {
  return (
    <ul className="space-y-1.5">
      {repo.unreleasedCommits.map((commit) => {
        const commitUrl = getSafeLinkUrl(commit.url);
        const firstLine = commit.message.split("\n")[0] ?? commit.message;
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
              <span className="min-w-0 truncate text-slate-200">{firstLine}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2 text-[11px] text-slate-500">
              <span>{commit.author}</span>
              <span title={commit.date}>{formatRelativeTime(commit.date)}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
