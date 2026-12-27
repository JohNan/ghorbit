import { type FormEvent, useCallback, useEffect, useState } from "react";
import type {
  CreateReleaseRequest,
  PublishReleaseRequest,
  ReleaseRecord,
  RepoSummary,
  WorkflowRunSummary,
} from "@ghorbit/shared";
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  FilePenLine,
  Play,
  RefreshCw,
  Rocket,
  Tag,
  X,
  XCircle,
  Clock,
} from "lucide-react";
import { apiClient } from "../api/client";
import { formatRelativeTime, getSafeLinkUrl } from "../utils/filters";
import { ReleaseStatusBadge } from "./Badges";
import { SafeMarkdown } from "./SafeMarkdown";

export type ReleaseDrawerTab = "editor" | "workflow";

interface ReleaseDrawerProps {
  repo: RepoSummary | null;
  initialTab?: ReleaseDrawerTab;
  onClose: () => void;
  onUpdateRelease: (repo: string, releaseId: number, body: PublishReleaseRequest) => Promise<unknown>;
  onCreateRelease: (repo: string, body: CreateReleaseRequest) => Promise<unknown>;
  onDispatchWorkflow: (
    repo: string,
    fileName: string,
    body: { ref: string; inputs: Record<string, string | boolean | number> },
  ) => Promise<unknown>;
}

function getRunIcon(status: string, conclusion: string | null) {
  if (status !== "completed") {
    return <Clock className="h-3.5 w-3.5 text-amber-400" />;
  }
  if (conclusion === "success") {
    return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />;
  }
  return <XCircle className="h-3.5 w-3.5 text-rose-400" />;
}

export function ReleaseDrawer({
  repo,
  initialTab = "editor",
  onClose,
  onUpdateRelease,
  onCreateRelease,
  onDispatchWorkflow,
}: ReleaseDrawerProps) {
  const [tab, setTab] = useState<ReleaseDrawerTab>(initialTab);

  // Release editor state
  const [selectedReleaseId, setSelectedReleaseId] = useState<number | "new">("new");
  const [tagName, setTagName] = useState("");
  const [targetCommitish, setTargetCommitish] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [isPrerelease, setIsPrerelease] = useState(false);
  const [generateNotes, setGenerateNotes] = useState(true);
  const [previewMode, setPreviewMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);

  // Workflow dispatch state
  const [selectedWorkflowFile, setSelectedWorkflowFile] = useState<string>("");
  const [workflowRef, setWorkflowRef] = useState("main");
  const [workflowInputs, setWorkflowInputs] = useState<Record<string, string | boolean | number>>({});
  const [dispatching, setDispatching] = useState(false);
  const [workflowError, setWorkflowError] = useState<string | null>(null);
  const [runs, setRuns] = useState<WorkflowRunSummary[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(false);

  const editableReleases: ReleaseRecord[] = repo
    ? [
        ...repo.draftReleases,
        ...(repo.releaseStatus === "prerelease_pending_stable" && repo.latestPrerelease
          ? [repo.latestPrerelease]
          : []),
      ]
    : [];

  const hydrateFromRelease = useCallback((release: ReleaseRecord | "new", currentRepo: RepoSummary) => {
    setSelectedReleaseId(release === "new" ? "new" : release.id);
    setPreviewMode(false);
    setEditorError(null);
    if (release === "new") {
      setTagName("");
      setTargetCommitish(currentRepo.defaultBranch);
      setTitle("");
      setBody("");
      setIsPrerelease(false);
      setGenerateNotes(true);
    } else {
      setTagName(release.tagName);
      setTargetCommitish(release.targetCommitish ?? currentRepo.defaultBranch);
      setTitle(release.name ?? release.tagName);
      setBody(release.body);
      setIsPrerelease(release.isDraft ? release.isPrerelease : false);
      setGenerateNotes(false);
    }
  }, []);

  useEffect(() => {
    if (!repo) return;
    setTab(initialTab);
    const firstDraft = repo.draftReleases[0];
    if (firstDraft) {
      hydrateFromRelease(firstDraft, repo);
    } else if (repo.releaseStatus === "prerelease_pending_stable" && repo.latestPrerelease) {
      hydrateFromRelease(repo.latestPrerelease, repo);
    } else {
      hydrateFromRelease("new", repo);
    }

    const firstWf = repo.releaseWorkflows[0];
    setSelectedWorkflowFile(firstWf?.fileName ?? "");
    setWorkflowRef(repo.defaultBranch);
    setWorkflowError(null);
  }, [repo, initialTab, hydrateFromRelease]);

  const activeWorkflow = repo?.releaseWorkflows.find(
    (wf) => wf.fileName === selectedWorkflowFile,
  );

  useEffect(() => {
    if (!activeWorkflow) {
      setWorkflowInputs({});
      return;
    }
    const defaults: Record<string, string | boolean | number> = {};
    for (const input of activeWorkflow.inputs) {
      if (input.type === "boolean") {
        defaults[input.name] = input.defaultValue === "true";
      } else if (input.type === "number") {
        defaults[input.name] = input.defaultValue ?? "";
      } else if (input.type === "choice") {
        defaults[input.name] = input.defaultValue ?? input.options[0] ?? "";
      } else {
        defaults[input.name] = input.defaultValue ?? "";
      }
    }
    setWorkflowInputs(defaults);
  }, [activeWorkflow]);

  const fetchRuns = useCallback(async () => {
    if (!repo || !selectedWorkflowFile) {
      setRuns([]);
      return;
    }
    setLoadingRuns(true);
    try {
      const data = await apiClient.getWorkflowRuns(repo.name, selectedWorkflowFile);
      setRuns(data.runs);
    } catch {
      setRuns([]);
    } finally {
      setLoadingRuns(false);
    }
  }, [repo, selectedWorkflowFile]);

  useEffect(() => {
    if (repo && tab === "workflow" && selectedWorkflowFile) {
      void fetchRuns();
    }
  }, [repo, tab, selectedWorkflowFile, fetchRuns]);

  useEffect(() => {
    if (!repo) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [repo, onClose]);

  if (!repo) return null;

  const selectedRelease =
    selectedReleaseId === "new"
      ? null
      : editableReleases.find((r) => r.id === selectedReleaseId) ?? null;

  const submitRelease = async (publish: boolean) => {
    setEditorError(null);
    const trimmedTag = tagName.trim();
    if (!trimmedTag) {
      setEditorError("Tag name is required.");
      return;
    }

    setSaving(true);
    try {
      if (selectedRelease) {
        await onUpdateRelease(repo.name, selectedRelease.id, {
          tagName: trimmedTag,
          targetCommitish: targetCommitish.trim() || undefined,
          name: title.trim() || trimmedTag,
          body,
          draft: !publish,
          prerelease: isPrerelease,
        });
      } else {
        await onCreateRelease(repo.name, {
          tagName: trimmedTag,
          targetCommitish: targetCommitish.trim() || undefined,
          name: title.trim() || trimmedTag,
          body,
          draft: !publish,
          prerelease: isPrerelease,
          generateReleaseNotes: generateNotes,
        });
      }
      onClose();
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : "Failed to save release.");
    } finally {
      setSaving(false);
    }
  };

  const handleDispatchSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!activeWorkflow) return;
    setWorkflowError(null);

    const coerced: Record<string, string | boolean | number> = {};
    for (const input of activeWorkflow.inputs) {
      const value = workflowInputs[input.name];
      if (input.type === "boolean") {
        coerced[input.name] = Boolean(value);
      } else if (input.type === "number") {
        const str = String(value ?? "").trim();
        if (input.required && !str) {
          setWorkflowError(`Input "${input.name}" is required.`);
          return;
        }
        if (str) {
          const parsed = Number(str);
          if (Number.isNaN(parsed)) {
            setWorkflowError(`Input "${input.name}" must be a valid number.`);
            return;
          }
          coerced[input.name] = parsed;
        }
      } else {
        const str = String(value ?? "").trim();
        if (input.required && !str) {
          setWorkflowError(`Input "${input.name}" is required.`);
          return;
        }
        coerced[input.name] = str;
      }
    }

    setDispatching(true);
    try {
      await onDispatchWorkflow(repo.name, activeWorkflow.fileName, {
        ref: workflowRef.trim() || repo.defaultBranch,
        inputs: coerced,
      });
      await fetchRuns();
    } catch (err) {
      setWorkflowError(err instanceof Error ? err.message : "Failed to dispatch workflow.");
    } finally {
      setDispatching(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="flex h-full w-full max-w-2xl flex-col border-l border-slate-700 bg-[#0d131f] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Rocket className="h-4 w-4 text-indigo-400" />
              <h2 className="truncate text-sm font-semibold text-slate-100">
                {repo.name} — Releases
              </h2>
              <ReleaseStatusBadge
                status={repo.releaseStatus}
                unreleasedCount={repo.unreleasedCommitCount}
              />
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Default branch: <span className="gho-mono text-slate-300">{repo.defaultBranch}</span>
              {repo.latestRelease ? (
                <>
                  {" · "}Latest: <span className="gho-mono text-slate-300">{repo.latestRelease.tagName}</span>
                </>
              ) : null}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            aria-label="Close drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-1 border-b border-slate-800 px-5 pt-2">
          <button
            type="button"
            onClick={() => setTab("editor")}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition ${
              tab === "editor"
                ? "border-indigo-500 text-indigo-200"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Tag className="h-3.5 w-3.5" />
            <span>Release Editor</span>
          </button>
          <button
            type="button"
            onClick={() => setTab("workflow")}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition ${
              tab === "workflow"
                ? "border-indigo-500 text-indigo-200"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Play className="h-3.5 w-3.5" />
            <span>Workflow Dispatch</span>
            <span className="gho-mono rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
              {repo.releaseWorkflows.length}
            </span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {tab === "editor" ? (
            <div className="space-y-4">
              {editableReleases.length > 0 && (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    Release Target
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {editableReleases.map((rel) => (
                      <button
                        key={rel.id}
                        type="button"
                        onClick={() => hydrateFromRelease(rel, repo)}
                        className={`rounded-md border px-2.5 py-1 text-xs transition ${
                          selectedReleaseId === rel.id
                            ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-200"
                            : "border-slate-700 bg-slate-800/70 text-slate-300 hover:border-slate-600"
                        }`}
                      >
                        <span className="gho-mono">{rel.tagName}</span>
                        <span className="ml-1.5 text-[10px] opacity-75">
                          {rel.isDraft
                            ? rel.isPrerelease
                              ? "(draft pre)"
                              : "(draft)"
                            : "(promote pre)"}
                        </span>
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => hydrateFromRelease("new", repo)}
                      className={`rounded-md border px-2.5 py-1 text-xs transition ${
                        selectedReleaseId === "new"
                          ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-200"
                          : "border-slate-700 bg-slate-800/70 text-slate-300 hover:border-slate-600"
                      }`}
                    >
                      + Create New Release
                    </button>
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="gho-rel-tag"
                    className="mb-1 block text-xs font-medium text-slate-300"
                  >
                    Tag Name <span className="text-rose-400">*</span>
                  </label>
                  <input
                    id="gho-rel-tag"
                    type="text"
                    value={tagName}
                    onChange={(e) => setTagName(e.target.value)}
                    placeholder="v1.2.0"
                    className="gho-mono w-full rounded-lg border border-slate-700 bg-[#090d14] px-3 py-1.5 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="gho-rel-target"
                    className="mb-1 block text-xs font-medium text-slate-300"
                  >
                    Target Branch / Commit
                  </label>
                  <input
                    id="gho-rel-target"
                    type="text"
                    value={targetCommitish}
                    onChange={(e) => setTargetCommitish(e.target.value)}
                    placeholder={repo.defaultBranch}
                    className="gho-mono w-full rounded-lg border border-slate-700 bg-[#090d14] px-3 py-1.5 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="gho-rel-title"
                  className="mb-1 block text-xs font-medium text-slate-300"
                >
                  Release Title
                </label>
                <input
                  id="gho-rel-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="v1.2.0"
                  className="w-full rounded-lg border border-slate-700 bg-[#090d14] px-3 py-1.5 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label
                    htmlFor="gho-rel-body"
                    className="text-xs font-medium text-slate-300"
                  >
                    Release Notes (Markdown)
                  </label>
                  <div className="inline-flex rounded-md border border-slate-700 bg-slate-900 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setPreviewMode(false)}
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 ${
                        !previewMode
                          ? "bg-slate-700 text-slate-100"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      <FilePenLine className="h-3 w-3" />
                      <span>Write</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewMode(true)}
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 ${
                        previewMode
                          ? "bg-slate-700 text-slate-100"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      <Eye className="h-3 w-3" />
                      <span>Preview</span>
                    </button>
                  </div>
                </div>
                {previewMode ? (
                  <div className="min-h-[200px] rounded-lg border border-slate-700 bg-[#090d14] p-4">
                    <SafeMarkdown content={body} />
                  </div>
                ) : (
                  <textarea
                    id="gho-rel-body"
                    rows={10}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    placeholder="## What's Changed&#10;- ..."
                    className="gho-mono w-full rounded-lg border border-slate-700 bg-[#090d14] px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={isPrerelease}
                    onChange={(e) => setIsPrerelease(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 accent-indigo-500"
                  />
                  <span>Mark as pre-release</span>
                </label>
                {selectedRelease === null && (
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={generateNotes}
                      onChange={(e) => setGenerateNotes(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 accent-indigo-500"
                    />
                    <span>Generate release notes automatically</span>
                  </label>
                )}
              </div>

              {editorError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {editorError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 pt-4">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void submitRelease(false)}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                >
                  Save as Draft
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void submitRelease(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  <Rocket className="h-3.5 w-3.5" />
                  <span>{saving ? "Publishing..." : "Publish Release"}</span>
                </button>
              </div>
            </div>
          ) : repo.releaseWorkflows.length === 0 ? (
            <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-6 text-center text-xs text-slate-400">
              No <span className="gho-mono">workflow_dispatch</span> release workflows were
              discovered in <span className="gho-mono">{repo.name}</span>.
            </div>
          ) : (
            <div className="space-y-5">
              <form onSubmit={(e) => void handleDispatchSubmit(e)} className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="gho-wf-select"
                      className="mb-1 block text-xs font-medium text-slate-300"
                    >
                      Workflow
                    </label>
                    <select
                      id="gho-wf-select"
                      value={selectedWorkflowFile}
                      onChange={(e) => setSelectedWorkflowFile(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-[#090d14] px-3 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    >
                      {repo.releaseWorkflows.map((wf) => (
                        <option key={wf.fileName} value={wf.fileName}>
                          {wf.name} ({wf.fileName})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="gho-wf-ref"
                      className="mb-1 block text-xs font-medium text-slate-300"
                    >
                      Git Ref (branch / tag)
                    </label>
                    <input
                      id="gho-wf-ref"
                      type="text"
                      value={workflowRef}
                      onChange={(e) => setWorkflowRef(e.target.value)}
                      className="gho-mono w-full rounded-lg border border-slate-700 bg-[#090d14] px-3 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    />
                  </div>
                </div>

                {activeWorkflow && activeWorkflow.inputs.length > 0 && (
                  <div className="space-y-3 rounded-lg border border-slate-800 bg-[#090d14]/70 p-4">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Workflow Inputs
                    </div>
                    {activeWorkflow.inputs.map((input) => {
                      const val = workflowInputs[input.name];
                      const inputId = `gho-wf-input-${input.name}`;
                      return (
                        <div key={input.name} className="space-y-1">
                          <div className="flex items-center gap-2">
                            <label
                              htmlFor={inputId}
                              className="gho-mono text-xs font-medium text-slate-200"
                            >
                              {input.name}
                            </label>
                            {input.required && (
                              <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-300">
                                required
                              </span>
                            )}
                            <span className="text-[10px] text-slate-500">{input.type}</span>
                          </div>
                          {input.description && (
                            <p className="text-[11px] text-slate-400">{input.description}</p>
                          )}

                          {input.type === "boolean" ? (
                            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                              <input
                                id={inputId}
                                type="checkbox"
                                checked={Boolean(val)}
                                onChange={(e) =>
                                  setWorkflowInputs((prev) => ({
                                    ...prev,
                                    [input.name]: e.target.checked,
                                  }))
                                }
                                className="h-3.5 w-3.5 accent-indigo-500"
                              />
                              <span>Enabled</span>
                            </label>
                          ) : input.type === "choice" ? (
                            <select
                              id={inputId}
                              value={String(val ?? "")}
                              onChange={(e) =>
                                setWorkflowInputs((prev) => ({
                                  ...prev,
                                  [input.name]: e.target.value,
                                }))
                              }
                              className="w-full rounded-lg border border-slate-700 bg-[#0b0f17] px-3 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                            >
                              {input.options.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              id={inputId}
                              type={input.type === "number" ? "number" : "text"}
                              value={String(val ?? "")}
                              onChange={(e) =>
                                setWorkflowInputs((prev) => ({
                                  ...prev,
                                  [input.name]: e.target.value,
                                }))
                              }
                              placeholder={input.defaultValue ?? ""}
                              className="gho-mono w-full rounded-lg border border-slate-700 bg-[#0b0f17] px-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {workflowError && (
                  <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                    {workflowError}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2">
                  {activeWorkflow && getSafeLinkUrl(activeWorkflow.url) ? (
                    <a
                      href={getSafeLinkUrl(activeWorkflow.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>View YAML on GitHub</span>
                    </a>
                  ) : (
                    <span />
                  )}
                  <button
                    type="submit"
                    disabled={dispatching || !activeWorkflow}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>{dispatching ? "Dispatching..." : "Run Workflow"}</span>
                  </button>
                </div>
              </form>

              <div className="border-t border-slate-800 pt-4">
                <div className="mb-2.5 flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Recent Runs
                  </h3>
                  <button
                    type="button"
                    onClick={() => void fetchRuns()}
                    disabled={loadingRuns}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                  >
                    <RefreshCw className={`h-3 w-3 ${loadingRuns ? "animate-spin" : ""}`} />
                    <span>Refresh</span>
                  </button>
                </div>
                {runs.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    {loadingRuns ? "Loading runs..." : "No recent runs found."}
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {runs.map((run) => {
                      const safeRunUrl = getSafeLinkUrl(run.url);
                      return (
                        <li
                          key={run.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {getRunIcon(run.status, run.conclusion)}
                            <span className="truncate font-medium text-slate-200">{run.name}</span>
                            {run.headBranch && (
                              <span className="gho-mono rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                                {run.headBranch}
                              </span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-2 text-[11px] text-slate-400">
                            <span>{run.conclusion ?? run.status}</span>
                            <span>{formatRelativeTime(run.createdAt)}</span>
                            {safeRunUrl && (
                              <a
                                href={safeRunUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-slate-400 hover:text-indigo-300"
                                aria-label="Open run on GitHub"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
