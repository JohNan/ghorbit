import { type FormEvent, useState } from "react";
import type { CreateGroupRequest, RepoGroup, UpdateGroupRequest } from "@ghorbit/shared";
import { ArrowDown, ArrowUp, FolderGit2, Plus, Trash2 } from "lucide-react";
import { normalizeHexColor } from "../utils/filters";

const COLOR_PRESETS = [
  "#6366f1",
  "#10b981",
  "#38bdf8",
  "#f59e0b",
  "#ec4899",
  "#8b5cf6",
  "#ef4444",
  "#14b8a6",
];

interface GroupManagerViewProps {
  groups: RepoGroup[];
  onCreate: (body: CreateGroupRequest) => Promise<unknown>;
  onUpdate: (id: string, body: UpdateGroupRequest) => Promise<unknown>;
  onDelete: (id: string) => Promise<unknown>;
}

function slugifyId(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export function GroupManagerModal({
  groups,
  onCreate,
  onUpdate,
  onDelete,
}: GroupManagerViewProps) {
  const [newName, setNewName] = useState("");
  const [newId, setNewId] = useState("");
  const [idTouched, setIdTouched] = useState(false);
  const [newColor, setNewColor] = useState("#6366f1");
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const sorted = [...groups].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const name = newName.trim();
    const id = (newId.trim() || slugifyId(name)).toLowerCase();
    if (!name) {
      setFormError("Group name is required.");
      return;
    }
    if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(id)) {
      setFormError("ID must be lowercase alphanumeric with hyphens or underscores.");
      return;
    }
    const maxOrder = sorted.reduce((max, g) => Math.max(max, g.sortOrder), 0);
    setCreating(true);
    try {
      await onCreate({
        id,
        name,
        color: normalizeHexColor(newColor),
        sortOrder: maxOrder + 10,
      });
      setNewName("");
      setNewId("");
      setIdTouched(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to create group.");
    } finally {
      setCreating(false);
    }
  };

  const handleMove = async (index: number, delta: -1 | 1) => {
    const targetIndex = index + delta;
    const current = sorted[index];
    const neighbor = sorted[targetIndex];
    if (!current || !neighbor) return;

    setBusyId(current.id);
    try {
      const nextCurrentOrder = neighbor.sortOrder;
      const nextNeighborOrder =
        current.sortOrder === neighbor.sortOrder
          ? neighbor.sortOrder - delta
          : current.sortOrder;
      await onUpdate(current.id, { sortOrder: nextCurrentOrder });
      await onUpdate(neighbor.id, { sortOrder: nextNeighborOrder });
    } finally {
      setBusyId(null);
    }
  };

  const handleRename = async (group: RepoGroup, name: string) => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === group.name) return;
    setBusyId(group.id);
    try {
      await onUpdate(group.id, { name: trimmed });
    } finally {
      setBusyId(null);
    }
  };

  const handleColor = async (group: RepoGroup, color: string) => {
    setBusyId(group.id);
    try {
      await onUpdate(group.id, { color: normalizeHexColor(color) });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    try {
      await onDelete(id);
      setConfirmDeleteId(null);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="gho-surface rounded-xl p-5">
        <div className="mb-4 flex items-center gap-2">
          <FolderGit2 className="h-4 w-4 text-indigo-400" />
          <h2 className="text-sm font-semibold text-slate-100">Create Repository Group</h2>
        </div>

        <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="gho-group-name"
                className="mb-1 block text-xs font-medium text-slate-300"
              >
                Group Name
              </label>
              <input
                id="gho-group-name"
                type="text"
                value={newName}
                onChange={(e) => {
                  const val = e.target.value;
                  setNewName(val);
                  if (!idTouched) {
                    setNewId(slugifyId(val));
                  }
                }}
                placeholder="Web Apps"
                className="w-full rounded-lg border border-slate-700 bg-[#0b0f17] px-3 py-1.5 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label
                htmlFor="gho-group-id"
                className="mb-1 block text-xs font-medium text-slate-300"
              >
                Slug ID
              </label>
              <input
                id="gho-group-id"
                type="text"
                value={newId}
                onChange={(e) => {
                  setIdTouched(true);
                  setNewId(e.target.value);
                }}
                placeholder="web-apps"
                className="gho-mono w-full rounded-lg border border-slate-700 bg-[#0b0f17] px-3 py-1.5 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs text-slate-400">Color:</span>
              {COLOR_PRESETS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setNewColor(hex)}
                  className={`h-6 w-6 rounded-full border-2 transition ${
                    newColor.toLowerCase() === hex.toLowerCase()
                      ? "scale-110 border-white"
                      : "border-transparent opacity-80 hover:opacity-100"
                  }`}
                  style={{ backgroundColor: hex }}
                  aria-label={`Select color ${hex}`}
                />
              ))}
              <input
                type="color"
                value={normalizeHexColor(newColor)}
                onChange={(e) => setNewColor(e.target.value)}
                className="ml-1 h-6 w-8 cursor-pointer rounded border border-slate-700 bg-transparent"
                aria-label="Custom color"
              />
            </div>

            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{creating ? "Creating..." : "Create Group"}</span>
            </button>
          </div>

          {formError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {formError}
            </div>
          )}
        </form>
      </div>

      <div className="gho-surface overflow-hidden rounded-xl">
        <div className="border-b border-slate-800 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-slate-100">
            Existing Groups{" "}
            <span className="gho-mono ml-1 text-xs font-normal text-slate-400">
              ({sorted.length})
            </span>
          </h3>
        </div>

        {sorted.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No groups configured yet. Create one above to organize repositories.
          </div>
        ) : (
          <ul className="divide-y divide-slate-800">
            {sorted.map((group, index) => {
              const isBusy = busyId === group.id;
              return (
                <li
                  key={group.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <input
                      type="color"
                      value={normalizeHexColor(group.color)}
                      disabled={isBusy}
                      onChange={(e) => void handleColor(group, e.target.value)}
                      className="h-6 w-6 shrink-0 cursor-pointer rounded border border-slate-700 bg-transparent"
                      aria-label={`Color for ${group.name}`}
                    />
                    <div className="min-w-0 flex-1">
                      <input
                        type="text"
                        defaultValue={group.name}
                        disabled={isBusy}
                        onBlur={(e) => void handleRename(group, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.currentTarget.blur();
                          }
                        }}
                        className="w-full max-w-xs rounded border border-transparent bg-transparent px-1.5 py-0.5 text-sm font-medium text-slate-100 hover:border-slate-700 focus:border-indigo-500 focus:bg-[#0b0f17] focus:outline-none"
                      />
                      <div className="flex items-center gap-2 px-1.5 text-[11px] text-slate-500">
                        <span className="gho-mono">{group.id}</span>
                        <span>·</span>
                        <span className="gho-mono">
                          {group.repoCount} repo{group.repoCount === 1 ? "" : "s"}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={isBusy || index === 0}
                      onClick={() => void handleMove(index, -1)}
                      className="rounded border border-slate-700 p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-30"
                      aria-label="Move up"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || index === sorted.length - 1}
                      onClick={() => void handleMove(index, 1)}
                      className="rounded border border-slate-700 p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-30"
                      aria-label="Move down"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    {confirmDeleteId === group.id ? (
                      <div className="ml-1 inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDelete(group.id)}
                          className="rounded bg-rose-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-rose-500"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmDeleteId(group.id)}
                        className="ml-1 rounded border border-slate-700 p-1 text-slate-400 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-40"
                        aria-label={`Delete ${group.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
