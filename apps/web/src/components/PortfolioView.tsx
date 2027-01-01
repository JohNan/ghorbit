import { useEffect, useRef, useState } from "react";
import type { RepoGroup, RepoSettingsPatch, RepoSummary } from "@ghorbit/shared";
import {
  EyeOff,
  FolderCog,
  Orbit,
  Pin,
  RefreshCw,
  Rocket,
} from "lucide-react";
import { formatRelativeTime, getSafeLinkUrl, normalizeHexColor } from "../utils/filters";
import {
  CiDot,
  GroupChips,
  OrbitSessionBadge,
  ReleaseStatusBadge,
  VisibilityBadge,
} from "./Badges";
import { GitHubTitleLink } from "./GitHubLink";
import type { OrbitDispatchTarget } from "./OrbitDispatchModal";
import type { ReleaseDrawerTab } from "./ReleaseDrawer";

interface PortfolioViewProps {
  repos: RepoSummary[];
  groups: RepoGroup[];
  showOwner?: boolean;
  showMuted: boolean;
  onToggleShowMuted: () => void;
  orbitEnabled: boolean;
  orbitPublicUrl?: string | null;
  onUpdateSettings: (owner: string, repo: string, patch: RepoSettingsPatch) => Promise<unknown>;
  onSyncRepo: (owner: string, repo: string) => Promise<unknown>;
  onOpenReleaseDrawer: (repo: RepoSummary, tab: ReleaseDrawerTab) => void;
  onOpenOrbitModal: (target: OrbitDispatchTarget) => void;
}

export function PortfolioView({
  repos,
  groups,
  showOwner = false,
  showMuted,
  onToggleShowMuted,
  orbitEnabled,
  orbitPublicUrl,
  onUpdateSettings,
  onSyncRepo,
  onOpenReleaseDrawer,
  onOpenOrbitModal,
}: PortfolioViewProps) {
  const [syncingRepo, setSyncingRepo] = useState<string | null>(null);

  const sorted = [...repos].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.muted !== b.muted) return a.muted ? 1 : -1;
    return a.name.localeCompare(b.name) || a.owner.localeCompare(b.owner);
  });

  const handleSync = async (repo: RepoSummary) => {
    setSyncingRepo(repo.fullName);
    try {
      await onSyncRepo(repo.owner, repo.name);
    } finally {
      setSyncingRepo(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-slate-400">
          Showing <span className="gho-mono font-medium text-slate-200">{sorted.length}</span>{" "}
          repositor{sorted.length === 1 ? "y" : "ies"}
        </div>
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

      {/* Desktop Table */}
      <div className="gho-surface hidden overflow-hidden rounded-xl md:block">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-[#131b2b] text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-4 py-2.5">Repository</th>
                <th className="px-3 py-2.5">Groups</th>
                <th className="px-3 py-2.5 text-center">CI</th>
                <th className="px-3 py-2.5 text-center">PRs (H/B)</th>
                <th className="px-3 py-2.5 text-center">Issues</th>
                <th className="px-3 py-2.5">Release</th>
                {orbitEnabled && <th className="px-3 py-2.5">Orbit</th>}
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {sorted.length === 0 ? (
                <tr>
                  <td
                    colSpan={orbitEnabled ? 8 : 7}
                    className="px-4 py-8 text-center text-xs text-slate-500"
                  >
                    No repositories match your current filters.
                  </td>
                </tr>
              ) : (
                sorted.map((repo) => {
                  const releaseUrl = repo.latestRelease
                    ? getSafeLinkUrl(repo.latestRelease.url)
                    : "";
                  return (
                    <tr
                      key={repo.fullName}
                      className={`transition hover:bg-[#151e2e] ${repo.muted ? "opacity-60" : ""}`}
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          {repo.pinned && <Pin className="h-3 w-3 text-amber-400" />}
                          <GitHubTitleLink href={repo.url} className="gho-mono font-semibold">
                            {showOwner && <span className="text-slate-500">{repo.owner}/</span>}
                            {repo.name}
                          </GitHubTitleLink>
                          <VisibilityBadge isPrivate={repo.isPrivate} />
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500">
                          {repo.primaryLanguage && <span>{repo.primaryLanguage}</span>}
                          {repo.pushedAt && <span>· pushed {formatRelativeTime(repo.pushedAt)}</span>}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <GroupEditorPopover
                          repo={repo}
                          groups={groups}
                          onSave={(groupIds) =>
                            onUpdateSettings(repo.owner, repo.name, { groupIds })
                          }
                        />
                      </td>
                      <td className="px-3 py-3 text-center">
                        <CiDot state={repo.defaultBranchCi} />
                      </td>
                      <td className="gho-mono px-3 py-3 text-center text-slate-200">
                        <span className={repo.humanPrCount > 0 ? "text-emerald-300" : "text-slate-500"}>
                          {repo.humanPrCount}
                        </span>
                        <span className="mx-0.5 text-slate-600">/</span>
                        <span className={repo.botPrCount > 0 ? "text-sky-300" : "text-slate-500"}>
                          {repo.botPrCount}
                        </span>
                      </td>
                      <td
                        className={`gho-mono px-3 py-3 text-center ${
                          repo.openIssueCount > 0 ? "text-violet-300" : "text-slate-500"
                        }`}
                      >
                        {repo.openIssueCount}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <ReleaseStatusBadge
                            status={repo.releaseStatus}
                            unreleasedCount={repo.unreleasedCommitCount}
                            compact
                          />
                          {repo.latestRelease &&
                            (releaseUrl ? (
                              <a
                                href={releaseUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="gho-mono text-[10px] text-slate-400 hover:text-indigo-300 hover:underline"
                              >
                                {repo.latestRelease.tagName}
                              </a>
                            ) : (
                              <span className="gho-mono text-[10px] text-slate-400">
                                {repo.latestRelease.tagName}
                              </span>
                            ))}
                        </div>
                      </td>
                      {orbitEnabled && (
                        <td className="px-3 py-3">
                          <OrbitSessionBadge
                            session={repo.orbitSession}
                            orbitPublicUrl={orbitPublicUrl}
                          />
                        </td>
                      )}
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              void onUpdateSettings(repo.owner, repo.name, { pinned: !repo.pinned })
                            }
                            title={repo.pinned ? "Unpin repo" : "Pin repo"}
                            className={`rounded border p-1 transition ${
                              repo.pinned
                                ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                                : "border-slate-700 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                            }`}
                          >
                            <Pin className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void onUpdateSettings(repo.owner, repo.name, { muted: !repo.muted })
                            }
                            title={repo.muted ? "Unmute repo" : "Mute repo"}
                            className={`rounded border p-1 transition ${
                              repo.muted
                                ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                                : "border-slate-700 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                            }`}
                          >
                            <EyeOff className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={syncingRepo === repo.fullName}
                            onClick={() => void handleSync(repo)}
                            title="Sync repository"
                            className="rounded border border-slate-700 p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 ${
                                syncingRepo === repo.fullName ? "animate-spin" : ""
                              }`}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenReleaseDrawer(repo, "editor")}
                            title="Open Release Drawer"
                            className="rounded border border-slate-700 p-1 text-slate-400 hover:border-indigo-500/40 hover:bg-indigo-500/10 hover:text-indigo-300"
                          >
                            <Rocket className="h-3.5 w-3.5" />
                          </button>
                          {orbitEnabled && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenOrbitModal({
                                  repoOwner: repo.owner,
                                  repoName: repo.name,
                                  action: "custom",
                                  localWorkspaceExists: repo.localWorkspaceExists,
                                })
                              }
                              title="Dispatch to Orbit"
                              className="rounded border border-emerald-500/30 bg-emerald-500/10 p-1 text-emerald-300 hover:bg-emerald-500/20"
                            >
                              <Orbit className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mobile Cards */}
      <div className="space-y-2.5 md:hidden">
        {sorted.length === 0 ? (
          <div className="gho-surface rounded-xl p-6 text-center text-xs text-slate-500">
            No repositories match your current filters.
          </div>
        ) : (
          sorted.map((repo) => (
              <div
                key={repo.fullName}
                className={`gho-surface space-y-2.5 rounded-xl p-3.5 ${repo.muted ? "opacity-60" : ""}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <CiDot state={repo.defaultBranchCi} />
                      <GitHubTitleLink href={repo.url} className="gho-mono text-xs font-semibold">
                        {showOwner && <span className="text-slate-500">{repo.owner}/</span>}
                        {repo.name}
                      </GitHubTitleLink>
                      <VisibilityBadge isPrivate={repo.isPrivate} />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                      {repo.primaryLanguage && <span>{repo.primaryLanguage}</span>}
                      <span className="gho-mono">
                        PR {repo.humanPrCount}/{repo.botPrCount} · ISS {repo.openIssueCount}
                      </span>
                    </div>
                  </div>
                  <ReleaseStatusBadge
                    status={repo.releaseStatus}
                    unreleasedCount={repo.unreleasedCommitCount}
                    compact
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <GroupChips groupIds={repo.groups} groups={groups} />
                  {orbitEnabled && (
                    <OrbitSessionBadge
                      session={repo.orbitSession}
                      orbitPublicUrl={orbitPublicUrl}
                    />
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-800 pt-2">
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateSettings(repo.owner, repo.name, { pinned: !repo.pinned })
                    }
                    className={`rounded border px-2 py-1 text-[11px] ${
                      repo.pinned
                        ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                        : "border-slate-700 text-slate-300"
                    }`}
                  >
                    {repo.pinned ? "Unpin" : "Pin"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateSettings(repo.owner, repo.name, { muted: !repo.muted })
                    }
                    className={`rounded border px-2 py-1 text-[11px] ${
                      repo.muted
                        ? "border-rose-500/40 bg-rose-500/15 text-rose-200"
                        : "border-slate-700 text-slate-300"
                    }`}
                  >
                    {repo.muted ? "Unmute" : "Mute"}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenReleaseDrawer(repo, "editor")}
                    className="rounded border border-indigo-500/40 bg-indigo-500/10 px-2 py-1 text-[11px] text-indigo-200"
                  >
                    Release
                  </button>
                  {orbitEnabled && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenOrbitModal({
                          repoOwner: repo.owner,
                          repoName: repo.name,
                          action: "custom",
                          localWorkspaceExists: repo.localWorkspaceExists,
                        })
                      }
                      className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-200"
                    >
                      Orbit
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={syncingRepo === repo.fullName}
                    onClick={() => void handleSync(repo)}
                    className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-300"
                  >
                    Sync
                  </button>
                </div>
              </div>
          ))
        )}
      </div>
    </div>
  );
}

function GroupEditorPopover({
  repo,
  groups,
  onSave,
}: {
  repo: RepoSummary;
  groups: RepoGroup[];
  onSave: (groupIds: string[]) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const toggleGroup = async (groupId: string) => {
    const next = repo.groups.includes(groupId)
      ? repo.groups.filter((id) => id !== groupId)
      : [...repo.groups, groupId];
    setBusy(true);
    try {
      await onSave(next);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex min-h-[24px] items-center gap-1 rounded px-1 py-0.5 hover:bg-slate-800"
        title="Edit groups"
      >
        {repo.groups.length > 0 ? (
          <GroupChips groupIds={repo.groups} groups={groups} />
        ) : (
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
            <FolderCog className="h-3 w-3" />
            <span>Assign</span>
          </span>
        )}
      </button>

      {open && (
        <div className="absolute left-0 z-40 mt-1 w-48 rounded-lg border border-slate-700 bg-[#111827] p-1.5 shadow-xl">
          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Assign Groups
          </div>
          {groups.length === 0 ? (
            <div className="px-2 py-1.5 text-[11px] text-slate-500">No groups yet.</div>
          ) : (
            groups.map((group) => {
              const checked = repo.groups.includes(group.id);
              return (
                <label
                  key={group.id}
                  className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={busy}
                    onChange={() => void toggleGroup(group.id)}
                    className="h-3.5 w-3.5 accent-indigo-500"
                  />
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: normalizeHexColor(group.color) }}
                  />
                  <span className="truncate">{group.name}</span>
                </label>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
