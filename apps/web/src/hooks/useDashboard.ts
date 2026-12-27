import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ActionQueueResponse,
  BulkMergeDependabotRequest,
  BulkMergeResultItem,
  CreateGroupRequest,
  CreateReleaseRequest,
  DispatchWorkflowRequest,
  MergeMethod,
  OrbitDispatchRequest,
  PublishReleaseRequest,
  RepoGroup,
  RepoSettingsPatch,
  RepoSummary,
  SnoozeTargetType,
  UpdateGroupRequest,
} from "@ghorbit/shared";
import { ApiError, apiClient, type OrbitDispatchResponse, setAuthToken } from "../api/client";
import type { DashboardFilters } from "../utils/filters";

export type ToastKind = "success" | "error" | "info";

export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

const REFRESH_INTERVAL_MS = 60_000;

export function useDashboard() {
  const [queue, setQueue] = useState<ActionQueueResponse | null>(null);
  const [repos, setRepos] = useState<RepoSummary[]>([]);
  const [groups, setGroups] = useState<RepoGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [showMuted, setShowMuted] = useState(false);
  const [filters, setFilters] = useState<DashboardFilters>({
    groupId: null,
    visibility: "all",
    search: "",
    showSnoozed: false,
  });

  const toastSeq = useRef(1);
  const lastFetchAt = useRef(0);
  const hasLoadedRef = useRef(false);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (kind: ToastKind, message: string) => {
      const id = toastSeq.current++;
      setToasts((prev) => [...prev.slice(-3), { id, kind, message }]);
      window.setTimeout(() => {
        dismissToast(id);
      }, 4500);
    },
    [dismissToast],
  );

  const loadAll = useCallback(async (opts?: { background?: boolean }) => {
    if (opts?.background) {
      setRefreshing(true);
    } else if (!hasLoadedRef.current) {
      setLoading(true);
    }
    try {
      const [queueData, reposData] = await Promise.all([
        apiClient.getQueue({ includeSnoozed: true }),
        apiClient.getRepos({ includeMuted: true }),
      ]);
      setQueue(queueData);
      setRepos(reposData.repos);
      setGroups(reposData.groups.length > 0 ? reposData.groups : queueData.groups);
      setAuthRequired(false);
      setError(null);
      hasLoadedRef.current = true;
      lastFetchAt.current = Date.now();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthRequired(true);
        setError("Authentication required. Provide your GHORBIT_AUTH_TOKEN.");
      } else {
        const message = err instanceof Error ? err.message : "Failed to load dashboard data.";
        setError(message);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (authRequired) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadAll({ background: true });
      }
    }, REFRESH_INTERVAL_MS);

    const onVisibilityChange = () => {
      if (
        document.visibilityState === "visible" &&
        Date.now() - lastFetchAt.current > REFRESH_INTERVAL_MS / 2
      ) {
        void loadAll({ background: true });
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [authRequired, loadAll]);

  const submitAuthToken = useCallback(
    async (token: string) => {
      setAuthToken(token);
      setAuthRequired(false);
      setError(null);
      setLoading(true);
      await loadAll();
    },
    [loadAll],
  );

  const runMutation = useCallback(
    async <T,>(
      fn: () => Promise<T>,
      successMessage: string,
      opts?: { reload?: boolean },
    ): Promise<T> => {
      try {
        const result = await fn();
        pushToast("success", successMessage);
        if (opts?.reload !== false) {
          await loadAll({ background: true });
        }
        return result;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setAuthRequired(true);
        }
        const message = err instanceof Error ? err.message : "Action failed.";
        pushToast("error", message);
        throw err;
      }
    },
    [loadAll, pushToast],
  );

  const actions = {
    syncNow: async () => {
      setSyncing(true);
      try {
        await apiClient.syncAll();
        pushToast("success", "Sync completed.");
        await loadAll({ background: true });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) setAuthRequired(true);
        pushToast("error", err instanceof Error ? err.message : "Sync failed.");
      } finally {
        setSyncing(false);
      }
    },

    syncRepo: (repo: string) =>
      runMutation(() => apiClient.syncRepo(repo), `Synced ${repo}.`),

    markSeen: () =>
      runMutation(() => apiClient.markSeen(), "Marked all items as seen."),

    mergePr: (repo: string, number: number, method: MergeMethod) =>
      runMutation(() => apiClient.mergePr(repo, number, method), `Merged ${repo}#${number} (${method}).`),

    updatePrBranch: (repo: string, number: number) =>
      runMutation(() => apiClient.updatePrBranch(repo, number), `Updated branch for ${repo}#${number}.`),

    rerunPrCi: (repo: string, number: number) =>
      runMutation(() => apiClient.rerunPrCi(repo, number), `Re-triggered failed CI for ${repo}#${number}.`),

    closePr: (repo: string, number: number) =>
      runMutation(() => apiClient.closePr(repo, number), `Closed PR ${repo}#${number}.`),

    commentPr: (repo: string, number: number, body: string) =>
      runMutation(() => apiClient.commentPr(repo, number, body), `Commented on ${repo}#${number}.`),

    approvePr: (repo: string, number: number) =>
      runMutation(() => apiClient.approvePr(repo, number), `Approved ${repo}#${number}.`),

    bulkMergeDependabot: async (
      payload: BulkMergeDependabotRequest,
    ): Promise<BulkMergeResultItem[]> => {
      try {
        const res = await apiClient.bulkMergeDependabot(payload);
        const okCount = res.results.filter((r) => r.ok).length;
        const failCount = res.results.length - okCount;
        if (failCount === 0) {
          pushToast("success", `Merged ${okCount} Dependabot PR${okCount === 1 ? "" : "s"}.`);
        } else {
          pushToast("info", `Bulk merge finished: ${okCount} merged, ${failCount} failed.`);
        }
        await loadAll({ background: true });
        return res.results;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) setAuthRequired(true);
        pushToast("error", err instanceof Error ? err.message : "Bulk merge failed.");
        throw err;
      }
    },

    closeIssue: (repo: string, number: number) =>
      runMutation(() => apiClient.closeIssue(repo, number), `Closed issue ${repo}#${number}.`),

    commentIssue: (repo: string, number: number, body: string) =>
      runMutation(() => apiClient.commentIssue(repo, number, body), `Commented on ${repo}#${number}.`),

    setIssueLabels: (repo: string, number: number, labels: string[]) =>
      runMutation(() => apiClient.setIssueLabels(repo, number, labels), `Updated labels on ${repo}#${number}.`),

    updateRelease: (repo: string, releaseId: number, body: PublishReleaseRequest) =>
      runMutation(
        () => apiClient.updateRelease(repo, releaseId, body),
        body.draft === false ? `Published release in ${repo}.` : `Saved release draft in ${repo}.`,
      ),

    createRelease: (repo: string, body: CreateReleaseRequest) =>
      runMutation(
        () => apiClient.createRelease(repo, body),
        body.draft ? `Created draft ${body.tagName} in ${repo}.` : `Published ${body.tagName} in ${repo}.`,
      ),

    dispatchWorkflow: (repo: string, fileName: string, body: DispatchWorkflowRequest) =>
      runMutation(
        () => apiClient.dispatchWorkflow(repo, fileName, body),
        `Dispatched ${fileName} in ${repo}.`,
        { reload: false },
      ),

    snooze: (
      targetType: SnoozeTargetType,
      targetKey: string,
      opts: { until?: string | null; untilActivity?: boolean },
    ) =>
      runMutation(
        () => apiClient.snooze({ targetType, targetKey, ...opts }),
        opts.untilActivity ? "Snoozed until next remote update." : "Item snoozed.",
      ),

    unsnooze: (targetType: SnoozeTargetType, targetKey: string) =>
      runMutation(() => apiClient.unsnooze({ targetType, targetKey }), "Item unsnoozed."),

    updateRepoSettings: (repo: string, patch: RepoSettingsPatch) =>
      runMutation(() => apiClient.updateRepoSettings(repo, patch), `Updated ${repo} settings.`),

    createGroup: (body: CreateGroupRequest) =>
      runMutation(() => apiClient.createGroup(body), `Created group "${body.name}".`),

    updateGroup: (id: string, body: UpdateGroupRequest) =>
      runMutation(() => apiClient.updateGroup(id, body), "Updated group."),

    deleteGroup: (id: string) =>
      runMutation(() => apiClient.deleteGroup(id), "Deleted group."),

    dispatchOrbit: (body: OrbitDispatchRequest): Promise<OrbitDispatchResponse> =>
      runMutation(() => apiClient.dispatchOrbit(body), `Dispatched Orbit task for ${body.repo}.`),
  };

  return {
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
    reload: () => loadAll({ background: true }),
    submitAuthToken,
    dismissToast,
    pushToast,
    actions,
  };
}
