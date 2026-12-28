import { Suspense, lazy } from "react";

const SafeMarkdownRenderer = lazy(() => import("./SafeMarkdownRenderer"));

interface SafeMarkdownProps {
  content: string;
  className?: string;
}

export function SafeMarkdown({ content, className }: SafeMarkdownProps) {
  if (!content.trim()) {
    return <p className="text-xs italic text-slate-500">No description provided.</p>;
  }

  return (
    <Suspense fallback={<p className="text-xs text-slate-500">Rendering markdown...</p>}>
      <SafeMarkdownRenderer content={content} className={className} />
    </Suspense>
  );
}
