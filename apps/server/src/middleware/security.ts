import crypto from "node:crypto";
import type { MiddlewareHandler } from "hono";

const MUTATING_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

export class HttpError extends Error {
  public readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

export function redactSecrets(text: string, secrets: Array<string | undefined>): string {
  let result = text;
  const candidates = new Set<string>();

  for (const secret of secrets) {
    if (!secret || secret.length < 6) {
      continue;
    }
    candidates.add(secret);
    const basicToken = Buffer.from(`x-access-token:${secret}`, "utf8").toString("base64");
    candidates.add(basicToken);
  }

  for (const candidate of candidates) {
    result = result.split(candidate).join("[REDACTED]");
  }

  result = result.replace(
    /(AUTHORIZATION:\s*basic\s+)[A-Za-z0-9+/=]+/gi,
    "$1[REDACTED]",
  );
  result = result.replace(
    /(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi,
    "$1[REDACTED]",
  );

  return result;
}

export function timingSafeTokenEqual(provided: string, expected: string): boolean {
  const providedDigest = crypto.createHash("sha256").update(provided, "utf8").digest();
  const expectedDigest = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  return match?.[1] ?? null;
}

function normalizeOrigin(origin: string | undefined): string | null {
  if (!origin) {
    return null;
  }
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

function getRequestOrigin(reqUrl: string, hostHeader: string | undefined, protoHeader: string | undefined): string | null {
  try {
    const parsed = new URL(reqUrl);
    const rawProto = protoHeader?.split(",")[0]?.trim().toLowerCase();
    const protocol = rawProto === "https" || rawProto === "http" ? `${rawProto}:` : parsed.protocol;
    const host = hostHeader?.split(",")[0]?.trim().toLowerCase() ?? parsed.host.toLowerCase();
    return `${protocol}//${host}`;
  } catch {
    return null;
  }
}

export function securityHeadersMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    await next();
    c.header(
      "Content-Security-Policy",
      [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: https:",
        "font-src 'self' data:",
        "connect-src 'self'",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join("; "),
    );
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Frame-Options", "DENY");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  };
}

export function corsMiddleware(allowedOrigins: string[]): MiddlewareHandler {
  const allowlist = new Set(allowedOrigins.map((origin) => origin.toLowerCase()));

  return async (c, next) => {
    const origin = normalizeOrigin(c.req.header("origin"));
    const isAllowed = origin !== null && allowlist.has(origin);

    if (c.req.method === "OPTIONS") {
      if (isAllowed && origin) {
        c.header("Access-Control-Allow-Origin", origin);
        c.header("Vary", "Origin");
        c.header("Access-Control-Allow-Methods", "GET,POST,PATCH,PUT,DELETE,OPTIONS");
        c.header("Access-Control-Allow-Headers", "Content-Type,Authorization");
        c.header("Access-Control-Max-Age", "600");
        return c.body(null, 204);
      }
      return c.body(null, 403);
    }

    await next();

    if (isAllowed && origin) {
      c.header("Access-Control-Allow-Origin", origin);
      c.header("Vary", "Origin");
    }
  };
}

export function csrfMiddleware(allowedOrigins: string[], expectedAuthToken?: string): MiddlewareHandler {
  const allowlist = new Set(allowedOrigins.map((origin) => origin.toLowerCase()));

  return async (c, next) => {
    if (!MUTATING_METHODS.has(c.req.method) || !c.req.path.startsWith("/api/")) {
      await next();
      return;
    }

    const bearer = extractBearerToken(c.req.header("authorization"));
    if (bearer && expectedAuthToken && timingSafeTokenEqual(bearer, expectedAuthToken)) {
      await next();
      return;
    }

    const secFetchSite = c.req.header("sec-fetch-site")?.trim().toLowerCase();
    if (secFetchSite === "cross-site") {
      return c.json({ error: "Cross-site request blocked" }, 403);
    }

    const rawOrigin = c.req.header("origin");
    if (rawOrigin) {
      const origin = normalizeOrigin(rawOrigin);
      const reqOrigin = getRequestOrigin(
        c.req.url,
        c.req.header("host"),
        c.req.header("x-forwarded-proto"),
      );
      if (!origin || (!allowlist.has(origin) && origin !== reqOrigin)) {
        return c.json({ error: "Cross-origin request blocked" }, 403);
      }
    }

    await next();
  };
}

export function bearerAuthMiddleware(expectedToken?: string): MiddlewareHandler {
  return async (c, next) => {
    if (!expectedToken) {
      await next();
      return;
    }

    const path = c.req.path;
    if (!path.startsWith("/api/") || path === "/api/health" || c.req.method === "OPTIONS") {
      await next();
      return;
    }

    const token = extractBearerToken(c.req.header("authorization"));
    if (!token || !timingSafeTokenEqual(token, expectedToken)) {
      return c.json({ error: "Unauthorized" }, 401);
    }

    await next();
  };
}
