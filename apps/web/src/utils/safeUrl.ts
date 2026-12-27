const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

/**
 * Strictly sanitizes URLs rendered inside Markdown links/images.
 *
 * Allowed:
 * - http:, https:, mailto: absolute URLs
 * - #fragment anchors
 * - safe relative paths starting with `/`, `./`, or `../` (excluding `//` and `/\`)
 *
 * Rejected (returns ""):
 * - javascript:, data:, vbscript:, file:, ftp:, or any other scheme
 * - protocol-relative URLs (`//example.com`)
 * - control characters (including obfuscated tabs/newlines inside schemes)
 * - malformed / invalid URLs
 */
export function sanitizeMarkdownUrl(rawUrl: string): string {
  if (typeof rawUrl !== "string") {
    return "";
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return "";
  }

  if (CONTROL_CHAR_REGEX.test(trimmed)) {
    return "";
  }

  if (trimmed.startsWith("#")) {
    return trimmed;
  }

  // Block protocol-relative URLs and backslash-obfuscated variants.
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\") || trimmed.startsWith("\\")) {
    return "";
  }

  if (
    trimmed.startsWith("/") ||
    trimmed.startsWith("./") ||
    trimmed.startsWith("../")
  ) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (!ALLOWED_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return "";
    }
    return trimmed;
  } catch {
    return "";
  }
}

export function isExternalHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}
