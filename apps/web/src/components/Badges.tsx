import type {
  CiState,
  OrbitSession,
  ReleaseStatusType,
  RepoGroup,
  ReviewDecision,
} from "@ghorbit/shared";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  GitPullRequest,
  Globe,
  Lock,
  MinusCircle,
  Radio,
  Rocket,
  Tag,
  XCircle,
} from "lucide-react";
import {
  type BadgeTone,
  getCiStatusMeta,
  getOrbitLaunchTarget,
  getReleaseStatusMeta,
  getReviewDecisionMeta,
  normalizeHexColor,
} from "../utils/filters";

const TONE_CLASSES: Record<BadgeTone, string> = {
  emerald: "bg-emerald-500/12 text-emerald-300 border-emerald-500/30",
  rose: "bg-rose-500/12 text-rose-300 border-rose-500/30",
  amber: "bg-amber-500/12 text-amber-300 border-amber-500/30",
  sky: "bg-sky-500/12 text-sky-300 border-sky-500/30",
  indigo: "bg-indigo-500/12 text-indigo-300 border-indigo-500/30",
  violet: "bg-violet-500/12 text-violet-300 border-violet-500/30",
  slate: "bg-slate-500/12 text-slate-300 border-slate-600/40",
};

const DOT_CLASSES: Record<BadgeTone, string> = {
  emerald: "bg-emerald-400",
  rose: "bg-rose-400",
  amber: "bg-amber-400",
  sky: "bg-sky-400",
  indigo: "bg-indigo-400",
  violet: "bg-violet-400",
  slate: "bg-slate-500",
};

export function CiBadge({ state, compact = false }: { state: CiState; compact?: boolean }) {
  const meta = getCiStatusMeta(state);
  const Icon =
    state === "SUCCESS"
      ? CheckCircle2
      : state === "FAILURE" || state === "ERROR"
        ? XCircle
        : state === "PENDING" || state === "EXPECTED"
          ? Clock
          : MinusCircle;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${TONE_CLASSES[meta.tone]}`}
      title={meta.label}
    >
      <Icon className="h-3 w-3 shrink-0" />
      <span>{compact ? meta.shortLabel : meta.label}</span>
    </span>
  );
}

export function CiDot({ state }: { state: CiState }) {
  const meta = getCiStatusMeta(state);
  return (
    <span
      className="inline-flex items-center gap-1.5 text-xs text-slate-300"
      title={meta.label}
    >
      <span className={`h-2 w-2 rounded-full ${DOT_CLASSES[meta.tone]}`} />
      <span className="sr-only">{meta.label}</span>
    </span>
  );
}

export function ReviewBadge({ decision }: { decision: ReviewDecision }) {
  if (decision === "NONE") return null;
  const meta = getReviewDecisionMeta(decision);
  const Icon =
    decision === "APPROVED"
      ? CheckCircle2
      : decision === "CHANGES_REQUESTED"
        ? AlertCircle
        : Clock;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${TONE_CLASSES[meta.tone]}`}
    >
      <Icon className="h-3 w-3 shrink-0" />
      <span>{meta.shortLabel}</span>
    </span>
  );
}

export function VisibilityBadge({ isPrivate }: { isPrivate: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${
        isPrivate
          ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
          : "border-slate-700 bg-slate-800/80 text-slate-400"
      }`}
    >
      {isPrivate ? <Lock className="h-2.5 w-2.5" /> : <Globe className="h-2.5 w-2.5" />}
      <span>{isPrivate ? "Private" : "Public"}</span>
    </span>
  );
}

export function ReleaseStatusBadge({
  status,
  unreleasedCount = 0,
  compact = false,
}: {
  status: ReleaseStatusType;
  unreleasedCount?: number;
  compact?: boolean;
}) {
  const meta = getReleaseStatusMeta(status, unreleasedCount);
  const Icon =
    status === "draft_stable" || status === "draft_prerelease"
      ? Tag
      : status === "release_pr_open"
        ? GitPullRequest
        : status === "prerelease_pending_stable" || status === "unreleased_commits"
          ? Rocket
          : CheckCircle2;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${TONE_CLASSES[meta.tone]}`}
    >
      <Icon className="h-3 w-3 shrink-0" />
      <span>{compact ? meta.shortLabel : meta.label}</span>
    </span>
  );
}

export function OrbitSessionBadge({
  session,
  orbitPublicUrl,
}: {
  session: OrbitSession | null;
  orbitPublicUrl?: string | null;
}) {
  if (!session) return null;
  const isWaiting = session.waitingConfirmation;
  const isRunning = session.running;
  const toneClass = isWaiting
    ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
    : isRunning
      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
      : "border-slate-700 bg-slate-800 text-slate-300";

  const label = isWaiting
    ? "Orbit waiting"
    : isRunning
      ? session.agentState || "Orbit live"
      : "Orbit idle";

  const launch = getOrbitLaunchTarget({ orbitPublicUrl, workspaceId: session.id });
  const title = `Session ${session.id}${session.title ? ` — ${session.title}` : ""}`;
  const className = `inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${toneClass}`;

  if (launch.href) {
    return (
      <a
        href={launch.href}
        target={launch.isAndroid ? undefined : "_blank"}
        rel={launch.isAndroid ? undefined : "noopener noreferrer"}
        onClick={(e) => e.stopPropagation()}
        className={`${className} transition hover:brightness-110`}
        title={title}
      >
        <Radio className={`h-3 w-3 ${isRunning ? "animate-pulse" : ""}`} />
        <span className="truncate max-w-[120px]">{label}</span>
      </a>
    );
  }

  return (
    <span className={className} title={title}>
      <Radio className={`h-3 w-3 ${isRunning ? "animate-pulse" : ""}`} />
      <span className="truncate max-w-[120px]">{label}</span>
    </span>
  );
}

export function GroupChips({
  groupIds,
  groups,
}: {
  groupIds: readonly string[];
  groups: readonly RepoGroup[];
}) {
  if (groupIds.length === 0) return null;
  const groupMap = new Map(groups.map((g) => [g.id, g]));

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {groupIds.map((id) => {
        const group = groupMap.get(id);
        const color = normalizeHexColor(group?.color);
        return (
          <span
            key={id}
            className="inline-flex items-center gap-1 rounded border border-slate-700/80 bg-slate-800/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-200"
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: color }}
            />
            <span>{group?.name ?? id}</span>
          </span>
        );
      })}
    </span>
  );
}
