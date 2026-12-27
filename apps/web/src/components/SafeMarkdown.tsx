import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { isExternalHttpUrl, sanitizeMarkdownUrl } from "../utils/safeUrl";

interface SafeMarkdownProps {
  content: string;
  className?: string;
}

const MARKDOWN_COMPONENTS: Components = {
  a: ({ href, children }) => {
    const safeHref = typeof href === "string" ? sanitizeMarkdownUrl(href) : "";
    if (!safeHref) {
      return <span className="text-slate-400">{children}</span>;
    }
    const isExternal = isExternalHttpUrl(safeHref);
    return (
      <a
        href={safeHref}
        target={isExternal ? "_blank" : undefined}
        rel={isExternal ? "noopener noreferrer" : undefined}
      >
        {children}
      </a>
    );
  },
  img: ({ src, alt }) => {
    const safeSrc = typeof src === "string" ? sanitizeMarkdownUrl(src) : "";
    if (!safeSrc) {
      return null;
    }
    return (
      <img
        src={safeSrc}
        alt={alt ?? ""}
        loading="lazy"
        referrerPolicy="no-referrer"
        className="max-w-full rounded-md border border-slate-800"
      />
    );
  },
};

export function SafeMarkdown({ content, className }: SafeMarkdownProps) {
  if (!content.trim()) {
    return <p className="text-xs italic text-slate-500">No description provided.</p>;
  }

  return (
    <div className={className ? `gho-markdown ${className}` : "gho-markdown"}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={sanitizeMarkdownUrl}
        components={MARKDOWN_COMPONENTS}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
