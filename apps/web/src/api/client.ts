import type {
  ActionQueueResponse,
  BulkMergeDependabotRequest,
  BulkMergeResultItem,
  CreateGroupRequest,
  CreateReleaseRequest,
  DispatchWorkflowRequest,
  HealthResponse,
  MergeMethod,
  OrbitDispatchRecord,
  OrbitDispatchRequest,
  OrbitSession,
  PublishReleaseRequest,
  RepoDetailResponse,
  RepoGroup,
  RepoSettingsPatch,
  RepoSummary,
  SnoozeRequest,
  SyncStatus,
  UnsnoozeRequest,
  UpdateGroupRequest,
  WorkflowRunSummary,
} from "@ghorbit/shared";

const AUTH_STORAGE_KEY = "ghorbit_auth_token";

let memoryToken: string | null = (() => {
  try {
    return typeof window !== "undefined" ? window.sessionStorage.getItem(AUTH_STORAGE_KEY) : null;
  } catch {
    return null;
  }
})();

export function getAuthToken(): string | null {
  return memoryToken;
}

export function setAuthToken(token: string | null): void {
  const normalized = token?.trim() ? token.trim() : null;
  memoryToken = normalized;
  try {
    if (typeof window !== "undefined") {
      if (normalized) {
        window.sessionStorage.setItem(AUTH_STORAGE_KEY, normalized);
      } else {
        window.sessionStorage.removeItem(AUTH_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage quota/privacy mode failures.
  }
}

export function clearAuthToken(): void {
  setAuthToken(null);
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const token = getAuthToken();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(path, {
    ...init,
    headers,
    cache: "no-store",
  });

  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    try {
      const data = (await response.json()) as { error?: unknown; message?: unknown };
      if (typeof data.error === "string" && data.error.trim()) {
        message = data.error;
      } else if (typeof data.message === "string" && data.message.trim()) {
        message = data.message;
      }
    } catch {
      // Fallback to HTTP status line.
    }
    throw new ApiError(response.status, message);
  }

  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export interface ReposListResponse {
  repos: RepoSummary[];
  groups: RepoGroup[];
  orbitEnabled: boolean;
  orbitConnected: boolean;
  orbitPublicUrl: string | null;
}

export interface OrbitDispatchResponse {
  dispatch: OrbitDispatchRecord;
  cloned: boolean;
  orbitUrl: string | null;
}

export interface OrbitSessionsResponse {
  orbitEnabled: boolean;
  orbitConnected: boolean;
  sessions: OrbitSession[];
}

export const apiClient = {
  getHealth(): Promise<HealthResponse> {
    return requestJson<HealthResponse>("/api/health");
  },

  getQueue(params?: {
    groupId?: string | null;
    visibility?: string;
    search?: string;
    includeSnoozed?: boolean;
  }): Promise<ActionQueueResponse> {
    const query = new URLSearchParams();
    if (params?.groupId) query.set("groupId", params.groupId);
    if (params?.visibility && params.visibility !== "all") query.set("visibility", params.visibility);
    if (params?.search) query.set("search", params.search);
    if (params?.includeSnoozed !== undefined) {
      query.set("includeSnoozed", String(params.includeSnoozed));
    }
    const qs = query.toString();
    return requestJson<ActionQueueResponse>(qs ? `/api/queue?${qs}` : "/api/queue");
  },

  getRepos(params?: {
    groupId?: string | null;
    visibility?: string;
    search?: string;
    includeMuted?: boolean;
  }): Promise<ReposListResponse> {
    const query = new URLSearchParams();
    if (params?.groupId) query.set("groupId", params.groupId);
    if (params?.visibility && params.visibility !== "all") query.set("visibility", params.visibility);
    if (params?.search) query.set("search", params.search);
    if (params?.includeMuted !== undefined) {
      query.set("includeMuted", String(params.includeMuted));
    }
    const qs = query.toString();
    return requestJson<ReposListResponse>(qs ? `/api/repos?${qs}` : "/api/repos");
  },

  getRepoDetail(repo: string): Promise<RepoDetailResponse> {
    return requestJson<RepoDetailResponse>(`/api/repos/${encodeURIComponent(repo)}`);
  },

  updateRepoSettings(repo: string, patch: RepoSettingsPatch): Promise<{ repo: RepoSummary }> {
    return requestJson<{ repo: RepoSummary }>(
      `/api/repos/${encodeURIComponent(repo)}/settings`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
  },

  syncAll(): Promise<{ ok: true; sync: SyncStatus }> {
    return requestJson<{ ok: true; sync: SyncStatus }>("/api/sync", { method: "POST" });
  },

  syncRepo(repo: string): Promise<{ ok: true; sync: SyncStatus }> {
    return requestJson<{ ok: true; sync: SyncStatus }>(
      `/api/sync/${encodeURIComponent(repo)}`,
      { method: "POST" },
    );
  },

  markSeen(): Promise<{ ok: true; lastSeenAt: string }> {
    return requestJson<{ ok: true; lastSeenAt: string }>("/api/triage/mark-seen", {
      method: "POST",
    });
  },

  getGroups(): Promise<{ groups: RepoGroup[] }> {
    return requestJson<{ groups: RepoGroup[] }>("/api/groups");
  },

  createGroup(body: CreateGroupRequest): Promise<{ group: RepoGroup }> {
    return requestJson<{ group: RepoGroup }>("/api/groups", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  updateGroup(id: string, body: UpdateGroupRequest): Promise<{ group: RepoGroup }> {
    return requestJson<{ group: RepoGroup }>(`/api/groups/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  },

  deleteGroup(id: string): Promise<{ ok: true }> {
    return requestJson<{ ok: true }>(`/api/groups/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  mergePr(repo: string, number: number, method: MergeMethod): Promise<unknown> {
    return requestJson(`/api/repos/${encodeURIComponent(repo)}/prs/${number}/merge`, {
      method: "POST",
      body: JSON.stringify({ method }),
    });
  },

  updatePrBranch(repo: string, number: number): Promise<unknown> {
    return requestJson(`/api/repos/${encodeURIComponent(repo)}/prs/${number}/update-branch`, {
      method: "POST",
    });
  },

  rerunPrCi(repo: string, number: number): Promise<unknown> {
    return requestJson(`/api/repos/${encodeURIComponent(repo)}/prs/${number}/rerun-ci`, {
      method: "POST",
    });
  },

  closePr(repo: string, number: number): Promise<unknown> {
    return requestJson(`/api/repos/${encodeURIComponent(repo)}/prs/${number}/close`, {
      method: "POST",
    });
  },

  commentPr(repo: string, number: number, body: string): Promise<unknown> {
    return requestJson(`/api/repos/${encodeURIComponent(repo)}/prs/${number}/comment`, {
      method: "POST",
      body: JSON.stringify({ body }),
    });
  },

  approvePr(repo: string, number: number, body?: string): Promise<unknown> {
    return requestJson(`/api/repos/${encodeURIComponent(repo)}/prs/${number}/approve`, {
      method: "POST",
      body: JSON.stringify(body ? { body } : {}),
    });
  },

  bulkMergeDependabot(
    payload: BulkMergeDependabotRequest,
  ): Promise<{ results: BulkMergeResultItem[] }> {
    return requestJson<{ results: BulkMergeResultItem[] }>("/api/dependabot/bulk-merge", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  closeIssue(repo: string, number: number): Promise<unknown> {
    return requestJson(`/api/repos/${encodeURIComponent(repo)}/issues/${number}/close`, {
      method: "POST",
    });
  },

  reopenIssue(repo: string, number: number): Promise<unknown> {
    return requestJson(`/api/repos/${encodeURIComponent(repo)}/issues/${number}/reopen`, {
      method: "POST",
    });
  },

  commentIssue(repo: string, number: number, body: string): Promise<unknown> {
    return requestJson(`/api/repos/${encodeURIComponent(repo)}/issues/${number}/comment`, {
      method: "POST",
      body: JSON.stringify({ body }),
    });
  },

  setIssueLabels(repo: string, number: number, labels: string[]): Promise<unknown> {
    return requestJson(`/api/repos/${encodeURIComponent(repo)}/issues/${number}/labels`, {
      method: "PUT",
      body: JSON.stringify({ labels }),
    });
  },

  updateRelease(
    repo: string,
    releaseId: number,
    body: PublishReleaseRequest,
  ): Promise<unknown> {
    return requestJson(
      `/api/repos/${encodeURIComponent(repo)}/releases/${releaseId}`,
      {
        method: "PATCH",
        body: JSON.stringify(body),
      },
    );
  },

  createRelease(repo: string, body: CreateReleaseRequest): Promise<unknown> {
    return requestJson(`/api/repos/${encodeURIComponent(repo)}/releases`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  dispatchWorkflow(
    repo: string,
    fileName: string,
    body: DispatchWorkflowRequest,
  ): Promise<unknown> {
    return requestJson(
      `/api/repos/${encodeURIComponent(repo)}/workflows/${encodeURIComponent(fileName)}/dispatch`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
  },

  getWorkflowRuns(
    repo: string,
    fileName: string,
  ): Promise<{ runs: WorkflowRunSummary[] }> {
    return requestJson<{ runs: WorkflowRunSummary[] }>(
      `/api/repos/${encodeURIComponent(repo)}/workflows/${encodeURIComponent(fileName)}/runs`,
    );
  },

  snooze(body: SnoozeRequest): Promise<unknown> {
    return requestJson("/api/triage/snooze", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  unsnooze(body: UnsnoozeRequest): Promise<unknown> {
    return requestJson("/api/triage/snooze", {
      method: "DELETE",
      body: JSON.stringify(body),
    });
  },

  getOrbitSessions(): Promise<OrbitSessionsResponse> {
    return requestJson<OrbitSessionsResponse>("/api/orbit/sessions");
  },

  getOrbitDispatches(): Promise<{ dispatches: OrbitDispatchRecord[] }> {
    return requestJson<{ dispatches: OrbitDispatchRecord[] }>("/api/orbit/dispatches");
  },

  dispatchOrbit(body: OrbitDispatchRequest): Promise<OrbitDispatchResponse> {
    return requestJson<OrbitDispatchResponse>("/api/orbit/dispatch", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
};
