import {
  type FormEvent,
  type ReactNode,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type RepoSummary } from "@ghorbit/shared";
import {
  AlertTriangle,
  CheckCheck,
  FolderGit2,
  KeyRound,
  LayoutGrid,
  ListTodo,
  RefreshCw,
  Search,
  Tag,
  X,
} from "lucide-react";
import { ActionQueueView } from "./components/ActionQueueView";
import type { CommentModalTarget } from "./components/CommentModal";
import type { OrbitDispatchTarget } from "./components/OrbitDispatchModal";
import type { ReleaseDrawerTab } from "./components/ReleaseDrawer";
import { useDashboard } from "./hooks/useDashboard";
import {
  type VisibilityFilter,
  filterIssues,
  filterPullRequests,
  filterRepos,
  formatRelativeTime,
  getOrbitLaunchTarget,
  normalizeHexColor,
} from "./utils/filters";
import { type ActiveView, getPathForView, parseViewFromPathname } from "./utils/routing";

const ReleasesView = lazy(() =>
  import("./components/ReleasesView").then((m) => ({ default: m.ReleasesView })),
);
const PortfolioView = lazy(() =>
  import("./components/PortfolioView").then((m) => ({ default: m.PortfolioView })),
);
const GroupManagerModal = lazy(() =>
  import("./components/GroupManagerModal").then((m) => ({ default: m.GroupManagerModal })),
);
const CommentModal = lazy(() =>
  import("./components/CommentModal").then((m) => ({ default: m.CommentModal })),
);
const OrbitDispatchModal = lazy(() =>
  import("./components/OrbitDispatchModal").then((m) => ({ default: m.OrbitDispatchModal })),
);
const ReleaseDrawer = lazy(() =>
  import("./components/ReleaseDrawer").then((m) => ({ default: m.ReleaseDrawer })),
);

export function App() {
  const {
    queue,
    repos,
    groups,
    loading,
    refreshing,
    syncing,
    error,
    authRequired,
    toasts,
    filters,
    setFilters,
    showMuted,
    setShowMuted,
    submitAuthToken,
    dismissToast,
    actions,
  } = useDashboard();

  const [view, setView] = useState<ActiveView>(() =>
    typeof window !== "undefined" ? parseViewFromPathname(window.location.pathname) : "queue",
  );
  const [commentTarget, setCommentTarget] = useState<CommentModalTarget | null>(null);
  const [orbitTarget, setOrbitTarget] = useState<OrbitDispatchTarget | null>(null);
  const [releaseTarget, setReleaseTarget] = useState<{
    repo: RepoSummary;
    tab: ReleaseDrawerTab;
  } | null>(null);
  const [tokenInput, setTokenInput] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const navigateView = useCallback((next: ActiveView) => {
    setView(next);
    if (typeof window !== "undefined") {
      const nextPath = getPathForView(next);
      if (window.location.pathname !== nextPath) {
        window.history.pushState(null, "", nextPath);
      }
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setView(parseViewFromPathname(window.location.pathname));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "/" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !(event.target instanceof HTMLInputElement) &&
        !(event.target instanceof HTMLTextAreaElement) &&
        !(event.target instanceof HTMLSelectElement)
      ) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Keep open ReleaseDrawer repo fresh after sync/mutations
  const activeReleaseRepo = useMemo(() => {
    if (!releaseTarget) return null;
    return (
      repos.find((r) => r.fullName === releaseTarget.repo.fullName) ??
      queue?.readyToRelease.find((r) => r.fullName === releaseTarget.repo.fullName) ??
      releaseTarget.repo
    );
  }, [releaseTarget, repos, queue]);

  const ownerSummaries = useMemo(() => {
    const counts = new Map<string, { owner: string; count: number }>();
    for (const repo of repos) {
      const key = repo.owner.toLowerCase();
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(key, { owner: repo.owner, count: 1 });
      }
    }
    return [...counts.values()].sort((a, b) =>
      a.owner.toLowerCase().localeCompare(b.owner.toLowerCase()),
    );
  }, [repos]);
  const showOwner = ownerSummaries.length > 1;

  useEffect(() => {
    if (!filters.owner || repos.length === 0) return;
    const exists = ownerSummaries.some(
      (entry) => entry.owner.toLowerCase() === filters.owner?.toLowerCase(),
    );
    if (!exists || ownerSummaries.length <= 1) {
      setFilters((prev) => (prev.owner ? { ...prev, owner: null } : prev));
    }
  }, [filters.owner, ownerSummaries, repos.length, setFilters]);

  const filteredReadyToMerge = useMemo(
    () => filterPullRequests(queue?.readyToMerge ?? [], filters),
    [queue, filters],
  );
  const filteredAttention = useMemo(
    () => filterPullRequests(queue?.prsNeedingAttention ?? [], filters),
    [queue, filters],
  );
  const filteredReadyToRelease = useMemo(
    () =>
      filterRepos(queue?.readyToRelease ?? [], {
        ...filters,
        showMuted: false,
        requireReleaseAction: true,
      }),
    [queue, filters],
  );
  const filteredIssues = useMemo(
    () => filterIssues(queue?.openIssues ?? [], filters),
    [queue, filters],
  );
  const filteredDependabot = useMemo(
    () => filterPullRequests(queue?.dependabotPrs ?? [], filters),
    [queue, filters],
  );
  const filteredPortfolio = useMemo(
    () => filterRepos(repos, { ...filters, showMuted }),
    [repos, filters, showMuted],
  );

  const orbitEnabled = queue?.orbitEnabled ?? false;
  const orbitConnected = queue?.orbitConnected ?? false;
  const orbitPublicUrl = queue?.orbitPublicUrl ?? null;
  const orbitHeaderLaunch = getOrbitLaunchTarget({ orbitPublicUrl });
  const syncStatus = queue?.syncStatus ?? null;
  const unreadTotal = queue?.counts.unreadTotal ?? 0;

  const handleAuthSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!tokenInput.trim()) return;
    void submitAuthToken(tokenInput.trim());
    setTokenInput("");
  };

  return (
    <div className="min-h-screen bg-[#0b0f17] pb-20 text-slate-100 md:pb-10">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#0b0f17]/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex items-center gap-2">
              <img src="/icon.svg?v=2" alt="" className="h-7 w-7 shrink-0 rounded-md" />
              <span className="text-base font-bold tracking-tight text-slate-100">ghOrbit</span>
            </div>

            {syncStatus && (
              <div className="hidden items-center gap-2 rounded-full border border-slate-800 bg-[#111827] px-2.5 py-1 text-[11px] text-slate-400 sm:inline-flex">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    syncStatus.running || syncing
                      ? "animate-pulse bg-amber-400"
                      : syncStatus.lastError
                        ? "bg-rose-400"
                        : syncStatus.githubConfigured
                          ? "bg-emerald-400"
                          : "bg-slate-500"
                  }`}
                />
                <span>
                  {syncStatus.running || syncing
                    ? "Syncing..."
                    : `Synced ${formatRelativeTime(syncStatus.lastSuccessAt)}`}
                </span>
                {syncStatus.rateLimitRemaining !== null && (
                  <>
                    <span className="text-slate-700">|</span>
                    <span className="gho-mono text-slate-300">
                      RL {syncStatus.rateLimitRemaining}
                    </span>
                  </>
                )}
                {orbitEnabled && (
                  <>
                    <span className="text-slate-700">|</span>
                    {orbitHeaderLaunch.href ? (
                      <a
                        href={orbitHeaderLaunch.href}
                        target={orbitHeaderLaunch.isAndroid ? undefined : "_blank"}
                        rel={orbitHeaderLaunch.isAndroid ? undefined : "noopener noreferrer"}
                        title="Open Orbit"
                        className="inline-flex items-center gap-1 transition hover:text-slate-200"
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            orbitConnected ? "bg-emerald-400" : "bg-rose-400"
                          }`}
                        />
                        <span>Orbit</span>
                      </a>
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            orbitConnected ? "bg-emerald-400" : "bg-rose-400"
                          }`}
                        />
                        <span>Orbit</span>
                      </span>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {/* Desktop View Switcher */}
          <nav className="hidden items-center rounded-lg border border-slate-800 bg-[#111827] p-0.5 md:flex">
            <NavTab
              href="/"
              active={view === "queue"}
              onClick={() => navigateView("queue")}
              icon={<ListTodo className="h-3.5 w-3.5" />}
              label="Action Queue"
            />
            <NavTab
              href="/releases"
              active={view === "releases"}
              onClick={() => navigateView("releases")}
              icon={<Tag className="h-3.5 w-3.5" />}
              label="Releases"
            />
            <NavTab
              href="/portfolio"
              active={view === "portfolio"}
              onClick={() => navigateView("portfolio")}
              icon={<LayoutGrid className="h-3.5 w-3.5" />}
              label="Repo Portfolio"
            />
            <NavTab
              href="/groups"
              active={view === "groups"}
              onClick={() => navigateView("groups")}
              icon={<FolderGit2 className="h-3.5 w-3.5" />}
              label="Groups"
            />
          </nav>

          {/* Header Actions */}
          <div className="flex items-center gap-1.5">
            {unreadTotal > 0 && (
              <button
                type="button"
                onClick={() => void actions.markSeen()}
                className="inline-flex items-center gap-1.5 rounded-md border border-indigo-500/40 bg-indigo-500/12 px-2.5 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/20"
                title="Mark all items as seen"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                <span className="gho-mono">{unreadTotal}</span>
                <span className="hidden sm:inline">Mark seen</span>
              </button>
            )}
            <button
              type="button"
              disabled={syncing || refreshing}
              onClick={() => void actions.syncNow()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600 hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${syncing || refreshing ? "animate-spin" : ""}`}
              />
              <span className="hidden sm:inline">Sync Now</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-4 px-4 pt-4">
        {/* Degraded-mode banner */}
        {syncStatus && !syncStatus.githubConfigured && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <span className="font-semibold">GitHub token not configured.</span> Set{" "}
              <code className="gho-mono rounded bg-amber-500/20 px-1 py-0.5 text-amber-200">
                GH_TOKEN
              </code>{" "}
              (or{" "}
              <code className="gho-mono rounded bg-amber-500/20 px-1 py-0.5 text-amber-200">
                GH_ORG_TOKENS
              </code>
              ) in the server environment and trigger a sync to populate repositories, pull requests,
              issues, and releases.
            </div>
          </div>
        )}

        {syncStatus?.lastError && syncStatus.githubConfigured && (
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>Last sync error: {syncStatus.lastError}</span>
          </div>
        )}

        {error && !authRequired && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {/* Filter Bar (for Queue & Portfolio) */}
        {view !== "groups" && (
          <div className="gho-surface space-y-2.5 rounded-xl p-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  ref={searchRef}
                  type="text"
                  value={filters.search}
                  onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
                  placeholder="Search repos, PRs, issues, releases, labels... (press /)"
                  className="w-full rounded-lg border border-slate-700 bg-[#0b0f17] py-1.5 pl-8 pr-7 text-xs text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
                {filters.search && (
                  <button
                    type="button"
                    onClick={() => setFilters((prev) => ({ ...prev, search: "" }))}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200"
                    aria-label="Clear search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Visibility segmented control */}
              <div className="inline-flex rounded-lg border border-slate-700 bg-[#0b0f17] p-0.5 text-xs">
                {(["all", "public", "private"] as VisibilityFilter[]).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setFilters((prev) => ({ ...prev, visibility: opt }))}
                    className={`rounded-md px-2.5 py-1 capitalize transition ${
                      filters.visibility === opt
                        ? "bg-slate-700 font-medium text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>

              {view === "queue" && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0b0f17] px-2.5 py-1.5 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={filters.showSnoozed}
                    onChange={(e) =>
                      setFilters((prev) => ({ ...prev, showSnoozed: e.target.checked }))
                    }
                    className="h-3.5 w-3.5 accent-indigo-500"
                  />
                  <span>Show Snoozed</span>
                </label>
              )}
            </div>

            {/* Owner Pills */}
            {showOwner && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setFilters((prev) => ({ ...prev, owner: null }))}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                    !filters.owner
                      ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-200"
                      : "border-slate-700 bg-slate-800/50 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  All owners
                </button>
                {ownerSummaries.map(({ owner, count }) => {
                  const active = filters.owner?.toLowerCase() === owner.toLowerCase();
                  return (
                    <button
                      key={owner.toLowerCase()}
                      type="button"
                      onClick={() =>
                        setFilters((prev) => ({
                          ...prev,
                          owner: active ? null : owner,
                        }))
                      }
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                        active
                          ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-100"
                          : "border-slate-700 bg-slate-800/50 text-slate-300 hover:border-slate-600"
                      }`}
                    >
                      <span>{owner}</span>
                      <span className="gho-mono text-[10px] text-slate-500">{count}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Group Pills */}
            {groups.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setFilters((prev) => ({ ...prev, groupId: null }))}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                    filters.groupId === null
                      ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-200"
                      : "border-slate-700 bg-slate-800/50 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  All groups
                </button>
                {groups.map((group) => {
                  const active = filters.groupId === group.id;
                  return (
                    <button
                      key={group.id}
                      type="button"
                      onClick={() =>
                        setFilters((prev) => ({
                          ...prev,
                          groupId: active ? null : group.id,
                        }))
                      }
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                        active
                          ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-100"
                          : "border-slate-700 bg-slate-800/50 text-slate-300 hover:border-slate-600"
                      }`}
                    >
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: normalizeHexColor(group.color) }}
                      />
                      <span>{group.name}</span>
                      <span className="gho-mono text-[10px] text-slate-500">{group.repoCount}</span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() =>
                    setFilters((prev) => ({
                      ...prev,
                      groupId: prev.groupId === "__ungrouped__" ? null : "__ungrouped__",
                    }))
                  }
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                    filters.groupId === "__ungrouped__"
                      ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-200"
                      : "border-slate-700 bg-slate-800/50 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Ungrouped
                </button>
              </div>
            )}
          </div>
        )}

        {/* Active View Content */}
        {loading && !queue ? (
          <div className="gho-surface rounded-xl p-12 text-center text-sm text-slate-400">
            Loading dashboard...
          </div>
        ) : view === "queue" ? (
          <ActionQueueView
            readyToMerge={filteredReadyToMerge}
            prsNeedingAttention={filteredAttention}
            readyToRelease={filteredReadyToRelease}
            openIssues={filteredIssues}
            dependabotPrs={filteredDependabot}
            groups={groups}
            showOwner={showOwner}
            orbitEnabled={orbitEnabled}
            orbitPublicUrl={orbitPublicUrl}
            searchQuery={filters.search}
            onMergePr={actions.mergePr}
            onBulkMergeDependabot={(items) => actions.bulkMergeDependabot({ items })}
            onUpdateBranch={actions.updatePrBranch}
            onRerunCi={actions.rerunPrCi}
            onApprovePr={actions.approvePr}
            onClosePr={actions.closePr}
            onCloseIssue={actions.closeIssue}
            onSnooze={actions.snooze}
            onUnsnooze={actions.unsnooze}
            onOpenCommentModal={setCommentTarget}
            onOpenOrbitModal={setOrbitTarget}
            onOpenReleaseDrawer={(repo, tab) => setReleaseTarget({ repo, tab })}
          />
        ) : (
          <Suspense
            fallback={
              <div className="gho-surface rounded-xl p-12 text-center text-sm text-slate-400">
                Loading view...
              </div>
            }
          >
            {view === "releases" ? (
              <ReleasesView
                repos={filteredPortfolio}
                groups={groups}
                showOwner={showOwner}
                showMuted={showMuted}
                onToggleShowMuted={() => setShowMuted((prev) => !prev)}
                onSyncRepo={actions.syncRepo}
                onOpenReleaseDrawer={(repo, tab) => setReleaseTarget({ repo, tab })}
              />
            ) : view === "portfolio" ? (
              <PortfolioView
                repos={filteredPortfolio}
                groups={groups}
                showOwner={showOwner}
                showMuted={showMuted}
                onToggleShowMuted={() => setShowMuted((prev) => !prev)}
                orbitEnabled={orbitEnabled}
                orbitPublicUrl={orbitPublicUrl}
                onUpdateSettings={actions.updateRepoSettings}
                onSyncRepo={actions.syncRepo}
                onOpenReleaseDrawer={(repo, tab) => setReleaseTarget({ repo, tab })}
                onOpenOrbitModal={setOrbitTarget}
              />
            ) : (
              <GroupManagerModal
                groups={groups}
                onCreate={actions.createGroup}
                onUpdate={actions.updateGroup}
                onDelete={actions.deleteGroup}
              />
            )}
          </Suspense>
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-slate-800 bg-[#0b0f17]/95 backdrop-blur md:hidden">
        <MobileNavButton
          href="/"
          active={view === "queue"}
          onClick={() => navigateView("queue")}
          icon={<ListTodo className="h-4 w-4" />}
          label="Queue"
        />
        <MobileNavButton
          href="/releases"
          active={view === "releases"}
          onClick={() => navigateView("releases")}
          icon={<Tag className="h-4 w-4" />}
          label="Releases"
        />
        <MobileNavButton
          href="/portfolio"
          active={view === "portfolio"}
          onClick={() => navigateView("portfolio")}
          icon={<LayoutGrid className="h-4 w-4" />}
          label="Repos"
        />
        <MobileNavButton
          href="/groups"
          active={view === "groups"}
          onClick={() => navigateView("groups")}
          icon={<FolderGit2 className="h-4 w-4" />}
          label="Groups"
        />
      </nav>

      {/* Modals & Drawers */}
      {commentTarget && (
        <Suspense fallback={null}>
          <CommentModal
            target={commentTarget}
            onClose={() => setCommentTarget(null)}
            onSubmitComment={(kind, owner, repo, number, body) =>
              kind === "pr"
                ? actions.commentPr(owner, repo, number, body)
                : actions.commentIssue(owner, repo, number, body)
            }
            onSubmitLabels={actions.setIssueLabels}
          />
        </Suspense>
      )}

      {orbitTarget && (
        <Suspense fallback={null}>
          <OrbitDispatchModal
            target={orbitTarget}
            orbitPublicUrl={orbitPublicUrl}
            onClose={() => setOrbitTarget(null)}
            onDispatch={actions.dispatchOrbit}
          />
        </Suspense>
      )}

      {activeReleaseRepo && (
        <Suspense fallback={null}>
          <ReleaseDrawer
            repo={activeReleaseRepo}
            initialTab={releaseTarget?.tab ?? "editor"}
            onClose={() => setReleaseTarget(null)}
            onUpdateRelease={actions.updateRelease}
            onCreateRelease={actions.createRelease}
            onDispatchWorkflow={actions.dispatchWorkflow}
          />
        </Suspense>
      )}

      {/* Auth Gate Modal */}
      {authRequired && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleAuthSubmit}
            className="w-full max-w-md space-y-4 rounded-xl border border-slate-700 bg-[#111827] p-6 shadow-2xl"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <KeyRound className="h-4 w-4 text-indigo-400" />
              <span>Authentication Required</span>
            </div>
            <p className="text-xs text-slate-400">
              This ghOrbit instance requires a Bearer token (<span className="gho-mono">GHORBIT_AUTH_TOKEN</span>).
              The token is stored in <span className="gho-mono">sessionStorage</span> for this tab only.
            </p>
            <input
              type="password"
              autoFocus
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Paste Bearer token"
              className="gho-mono w-full rounded-lg border border-slate-700 bg-[#0b0f17] px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
            <button
              type="submit"
              className="w-full rounded-lg bg-indigo-600 py-2 text-xs font-medium text-white hover:bg-indigo-500"
            >
              Unlock Dashboard
            </button>
          </form>
        </div>
      )}

      {/* Toasts */}
      {toasts.length > 0 && (
        <div className="fixed bottom-18 right-4 z-50 flex w-full max-w-sm flex-col gap-2 md:bottom-4">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`flex items-start justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs shadow-xl backdrop-blur ${
                toast.kind === "success"
                  ? "border-emerald-500/40 bg-[#0d1f18]/95 text-emerald-100"
                  : toast.kind === "error"
                    ? "border-rose-500/40 bg-[#231015]/95 text-rose-100"
                    : "border-slate-700 bg-[#111827]/95 text-slate-100"
              }`}
            >
              <span>{toast.message}</span>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                className="shrink-0 opacity-70 hover:opacity-100"
                aria-label="Dismiss notification"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function NavTab({
  href,
  active,
  onClick,
  icon,
  label,
}: {
  href: string;
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  label: string;
}) {
  return (
    <a
      href={href}
      aria-current={active ? "page" : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
          return;
        }
        event.preventDefault();
        onClick();
      }}
      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
        active
          ? "bg-slate-800 text-white shadow-xs"
          : "text-slate-400 hover:text-slate-200"
      }`}
    >
      {icon}
      <span>{label}</span>
    </a>
  );
}

function MobileNavButton({
  href,
  active,
  onClick,
  icon,
  label,
}: {
  href: string;
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  label: string;
}) {
  return (
    <a
      href={href}
      aria-current={active ? "page" : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
          return;
        }
        event.preventDefault();
        onClick();
      }}
      className={`flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium transition ${
        active ? "text-indigo-300" : "text-slate-400"
      }`}
    >
      {icon}
      <span>{label}</span>
    </a>
  );
}

export default App;
