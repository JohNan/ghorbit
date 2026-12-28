export type ActiveView = "queue" | "releases" | "portfolio" | "groups";

export const VIEW_PATHS: Record<ActiveView, string> = {
  queue: "/",
  releases: "/releases",
  portfolio: "/portfolio",
  groups: "/groups",
};

export function parseViewFromPathname(pathname: string): ActiveView {
  const normalized = pathname.trim().replace(/\/+$/, "").toLowerCase() || "/";
  switch (normalized) {
    case "/releases":
      return "releases";
    case "/portfolio":
    case "/repos":
      return "portfolio";
    case "/groups":
      return "groups";
    default:
      return "queue";
  }
}

export function getPathForView(view: ActiveView): string {
  return VIEW_PATHS[view];
}
