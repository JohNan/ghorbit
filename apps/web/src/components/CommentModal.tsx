import { type FormEvent, useEffect, useState } from "react";
import { MessageSquare, Tag, X } from "lucide-react";
import { parseLabelInput } from "../utils/filters";

export type CommentModalTarget =
  | {
      mode: "comment";
      kind: "pr" | "issue";
      repoOwner: string;
      repoName: string;
      number: number;
      title: string;
    }
  | {
      mode: "labels";
      repoOwner: string;
      repoName: string;
      number: number;
      title: string;
      initialLabels: string[];
    };

interface CommentModalProps {
  target: CommentModalTarget | null;
  onClose: () => void;
  onSubmitComment: (
    kind: "pr" | "issue",
    owner: string,
    repo: string,
    number: number,
    body: string,
  ) => Promise<unknown>;
  onSubmitLabels: (owner: string, repo: string, number: number, labels: string[]) => Promise<unknown>;
}

export function CommentModal({
  target,
  onClose,
  onSubmitComment,
  onSubmitLabels,
}: CommentModalProps) {
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    setError(null);
    setSubmitting(false);
    if (target.mode === "labels") {
      setText(target.initialLabels.join(", "));
    } else {
      setText("");
    }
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

  const parsedLabels = target.mode === "labels" ? parseLabelInput(text) : [];

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    if (target.mode === "comment") {
      const trimmed = text.trim();
      if (!trimmed) {
        setError("Comment body cannot be empty.");
        return;
      }
      setSubmitting(true);
      try {
        await onSubmitComment(target.kind, target.repoOwner, target.repoName, target.number, trimmed);
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to post comment.");
      } finally {
        setSubmitting(false);
      }
    } else {
      setSubmitting(true);
      try {
        await onSubmitLabels(target.repoOwner, target.repoName, target.number, parsedLabels);
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to update labels.");
      } finally {
        setSubmitting(false);
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-lg rounded-xl border border-slate-700 bg-[#111827] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              {target.mode === "comment" ? (
                <MessageSquare className="h-4 w-4 text-indigo-400" />
              ) : (
                <Tag className="h-4 w-4 text-indigo-400" />
              )}
              <span>
                {target.mode === "comment"
                  ? `Comment on ${target.kind === "pr" ? "PR" : "Issue"} #${target.number}`
                  : `Edit Labels on Issue #${target.number}`}
              </span>
            </div>
            <p className="mt-0.5 truncate text-xs text-slate-400">
              {target.repoOwner}/{target.repoName} — {target.title}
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

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 p-5">
          {target.mode === "comment" ? (
            <div>
              <label
                htmlFor="gho-comment-body"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Markdown comment
              </label>
              <textarea
                id="gho-comment-body"
                rows={6}
                autoFocus
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Write a concise technical comment..."
                className="w-full rounded-lg border border-slate-700 bg-[#0b0f17] px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="gho-labels-input"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Labels (comma-separated)
                </label>
                <input
                  id="gho-labels-input"
                  type="text"
                  autoFocus
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="bug, enhancement, priority:high"
                  className="w-full rounded-lg border border-slate-700 bg-[#0b0f17] px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {parsedLabels.length === 0 ? (
                  <span className="text-xs italic text-slate-500">
                    All labels will be removed.
                  </span>
                ) : (
                  parsedLabels.map((label) => (
                    <span
                      key={label}
                      className="inline-flex items-center gap-1 rounded-full border border-indigo-500/30 bg-indigo-500/12 px-2 py-0.5 text-[11px] font-medium text-indigo-200"
                    >
                      {label}
                      <button
                        type="button"
                        onClick={() =>
                          setText(
                            parsedLabels.filter((item) => item !== label).join(", "),
                          )
                        }
                        className="text-indigo-300 hover:text-white"
                        aria-label={`Remove ${label}`}
                      >
                        ×
                      </button>
                    </span>
                  ))
                )}
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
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
              className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {submitting
                ? "Saving..."
                : target.mode === "comment"
                  ? "Post Comment"
                  : "Save Labels"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
