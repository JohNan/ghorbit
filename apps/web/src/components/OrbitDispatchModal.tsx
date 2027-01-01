import { type FormEvent, useEffect, useState } from "react";
import type { OrbitDispatchAction, OrbitDispatchRequest } from "@ghorbit/shared";
import { CheckCircle2, ExternalLink, FolderCheck, FolderPlus, Orbit, X } from "lucide-react";
import type { OrbitDispatchResponse } from "../api/client";
import {
  buildDefaultOrbitPrompt,
  extractOrbitWorkspaceFromUrl,
  getOrbitLaunchTarget,
} from "../utils/filters";

export interface OrbitDispatchTarget {
  repoOwner: string;
  repoName: string;
  action: OrbitDispatchAction;
  targetType?: "pr" | "issue" | "release";
  targetNumber?: number;
  targetTitle?: string;
  targetUrl?: string;
  headRefName?: string;
  baseRefName?: string;
  localWorkspaceExists: boolean;
}

interface OrbitDispatchModalProps {
  target: OrbitDispatchTarget | null;
  orbitPublicUrl: string | null;
  onClose: () => void;
  onDispatch: (payload: OrbitDispatchRequest) => Promise<OrbitDispatchResponse>;
}

const ACTION_LABELS: Record<OrbitDispatchAction, string> = {
  review_pr: "Review PR (/review)",
  resolve_conflicts: "Resolve Conflicts",
  dependabot_pr: "Dependabot (/dependabot)",
  fix_issue: "Fix Issue",
  custom: "Custom Prompt",
};

export function OrbitDispatchModal({
  target,
  orbitPublicUrl,
  onClose,
  onDispatch,
}: OrbitDispatchModalProps) {
  const [action, setAction] = useState<OrbitDispatchAction>("custom");
  const [prompt, setPrompt] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<OrbitDispatchResponse | null>(null);

  useEffect(() => {
    if (!target) return;
    setAction(target.action);
    setPrompt(
      buildDefaultOrbitPrompt({
        action: target.action,
        repoName: target.repoName,
        targetNumber: target.targetNumber,
        targetTitle: target.targetTitle,
        targetUrl: target.targetUrl,
        headRefName: target.headRefName?.trim() || undefined,
        baseRefName: target.baseRefName?.trim() || undefined,
      }),
    );
    setError(null);
    setResult(null);
    setSubmitting(false);
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [target, onClose]);

  if (!target) return null;

  const handleActionChange = (nextAction: OrbitDispatchAction) => {
    setAction(nextAction);
    setPrompt(
      buildDefaultOrbitPrompt({
        action: nextAction,
        repoName: target.repoName,
        targetNumber: target.targetNumber,
        targetTitle: target.targetTitle,
        targetUrl: target.targetUrl,
        headRefName: target.headRefName?.trim() || undefined,
        baseRefName: target.baseRefName?.trim() || undefined,
      }),
    );
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed) {
      setError("Prompt cannot be empty.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const response = await onDispatch({
        owner: target.repoOwner,
        repo: target.repoName,
        action,
        targetType: target.targetType,
        targetNumber: target.targetNumber,
        targetTitle: target.targetTitle,
        targetUrl: target.targetUrl,
        headRefName: target.headRefName?.trim() || undefined,
        baseRefName: target.baseRefName?.trim() || undefined,
        prompt: trimmed,
      });
      setResult(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to dispatch task to Orbit.");
    } finally {
      setSubmitting(false);
    }
  };

  const targetWorkspaceId = extractOrbitWorkspaceFromUrl(result?.orbitUrl) ?? target.repoName;
  const launch = getOrbitLaunchTarget({
    orbitPublicUrl: result?.orbitUrl ?? orbitPublicUrl,
    workspaceId: targetWorkspaceId,
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-xl rounded-xl border border-slate-700 bg-[#111827] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Orbit className="h-4 w-4 text-emerald-400" />
              <span>Dispatch to Orbit</span>
            </div>
            <p className="mt-0.5 truncate text-xs text-slate-400">
              {target.repoOwner}/{target.repoName}
              {target.targetNumber ? ` #${target.targetNumber}` : ""}
              {target.targetTitle ? ` — ${target.targetTitle}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
              target.localWorkspaceExists
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                : "border-sky-500/30 bg-sky-500/10 text-sky-200"
            }`}
          >
            {target.localWorkspaceExists ? (
              <>
                <FolderCheck className="h-4 w-4 shrink-0" />
                <span>
                  Workspace <span className="gho-mono font-medium">{target.repoName}</span> exists
                  locally — Orbit will reuse it.
                </span>
              </>
            ) : (
              <>
                <FolderPlus className="h-4 w-4 shrink-0" />
                <span>
                  Workspace <span className="gho-mono font-medium">{target.repoName}</span> will
                  auto-clone on dispatch.
                </span>
              </>
            )}
          </div>

          {result ? (
            <div className="space-y-4">
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm text-emerald-100">
                <div className="flex items-center gap-2 font-medium">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  <span>Dispatched successfully</span>
                </div>
                <p className="mt-1 text-xs text-emerald-200/80">
                  {result.cloned
                    ? "Repository was freshly cloned before sending the prompt."
                    : "Sent directly to the existing workspace session."}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {launch.isAndroid ? (
                  <>
                    <a
                      href={launch.appHref}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Open in Orbit App</span>
                    </a>
                    {launch.webHref && (
                      <a
                        href={launch.webHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>Web UI</span>
                      </a>
                    )}
                  </>
                ) : (
                  launch.webHref && (
                    <a
                      href={launch.webHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Open Orbit Web UI</span>
                    </a>
                  )
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Preset Action
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      "review_pr",
                      "resolve_conflicts",
                      "dependabot_pr",
                      "fix_issue",
                      "custom",
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleActionChange(preset)}
                      className={`rounded-md border px-2.5 py-1.5 text-[11px] font-medium transition ${
                        action === preset
                          ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-200"
                          : "border-slate-700 bg-slate-800/60 text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {ACTION_LABELS[preset]}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="gho-orbit-prompt"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Prompt Preview (editable)
                </label>
                <textarea
                  id="gho-orbit-prompt"
                  rows={5}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  className="gho-mono w-full rounded-lg border border-slate-700 bg-[#0b0f17] px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              {error && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {error}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div>
                  {launch.href && (
                    <a
                      href={launch.href}
                      target={launch.isAndroid ? undefined : "_blank"}
                      rel={launch.isAndroid ? undefined : "noopener noreferrer"}
                      className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>{launch.isAndroid ? "Open Orbit App" : "Orbit UI"}</span>
                    </a>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <Orbit className="h-3.5 w-3.5" />
                    <span>{submitting ? "Dispatching..." : "Dispatch"}</span>
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
