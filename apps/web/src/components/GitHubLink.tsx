import type { ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { getSafeLinkUrl } from "../utils/filters";

interface GitHubTitleLinkProps {
  href: string | null | undefined;
  children: ReactNode;
  className?: string;
  colorClassName?: string;
  truncate?: boolean;
  title?: string;
  iconClassName?: string;
}

export function GitHubTitleLink({
  href,
  children,
  className = "",
  colorClassName = "text-slate-100",
  truncate = false,
  title,
  iconClassName = "h-3.5 w-3.5",
}: GitHubTitleLinkProps) {
  const safeUrl = getSafeLinkUrl(href);
  if (!safeUrl) {
    return (
      <span className={`${colorClassName} ${truncate ? "truncate" : ""} ${className}`}>
        {children}
      </span>
    );
  }

  return (
    <a
      href={safeUrl}
      target="_blank"
      rel="noopener noreferrer"
      title={title}
      className={`group inline-flex max-w-full items-baseline gap-1.5 rounded-xs transition hover:text-indigo-300 hover:underline decoration-indigo-400/60 underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 ${colorClassName} ${truncate ? "min-w-0 overflow-hidden" : ""} ${className}`}
    >
      <span className={`min-w-0 ${truncate ? "truncate" : "break-words"}`}>{children}</span>
      <ExternalLink
        className={`shrink-0 translate-y-[1px] text-slate-500 transition group-hover:text-indigo-300 ${iconClassName}`}
        aria-hidden="true"
      />
      <span className="sr-only"> (opens on GitHub)</span>
    </a>
  );
}
