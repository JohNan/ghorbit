import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import {
  bearerAuthMiddleware,
  corsMiddleware,
  csrfMiddleware,
  redactSecrets,
  securityHeadersMiddleware,
} from "../src/middleware/security.js";

describe("security middleware", () => {
  it("sets hardened security headers", async () => {
    const app = new Hono();
    app.use("*", securityHeadersMiddleware());
    app.get("/api/ping", (c) => c.json({ ok: true }));

    const res = await app.request("/api/ping");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("permissions-policy")).toContain("camera=()");
  });

  it("enforces strict CORS allowlist", async () => {
    const app = new Hono();
    app.use("*", corsMiddleware(["https://app.example.com"]));
    app.get("/api/data", (c) => c.json({ ok: true }));

    const allowed = await app.request("/api/data", {
      headers: { Origin: "https://app.example.com" },
    });
    expect(allowed.headers.get("access-control-allow-origin")).toBe("https://app.example.com");

    const blocked = await app.request("/api/data", {
      headers: { Origin: "https://evil.example.org" },
    });
    expect(blocked.headers.get("access-control-allow-origin")).toBeNull();

    const preflightBlocked = await app.request("/api/data", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example.org" },
    });
    expect(preflightBlocked.status).toBe(403);
  });

  it("rejects cross-site mutating requests via CSRF middleware", async () => {
    const app = new Hono();
    app.use("*", csrfMiddleware(["https://app.example.com"], "secret-token-value"));
    app.post("/api/action", (c) => c.json({ ok: true }));

    const crossSite = await app.request("http://localhost:3000/api/action", {
      method: "POST",
      headers: { "Sec-Fetch-Site": "cross-site" },
    });
    expect(crossSite.status).toBe(403);

    const crossOrigin = await app.request("http://localhost:3000/api/action", {
      method: "POST",
      headers: { Origin: "https://evil.example.org" },
    });
    expect(crossOrigin.status).toBe(403);

    const sameOrigin = await app.request("http://localhost:3000/api/action", {
      method: "POST",
      headers: { Origin: "http://localhost:3000" },
    });
    expect(sameOrigin.status).toBe(200);

    const bearerAllowed = await app.request("http://localhost:3000/api/action", {
      method: "POST",
      headers: {
        Origin: "https://evil.example.org",
        Authorization: "Bearer secret-token-value",
      },
    });
    expect(bearerAllowed.status).toBe(200);
  });

  it("protects /api routes with timing-safe bearer auth while exempting /api/health", async () => {
    const app = new Hono();
    app.use("*", bearerAuthMiddleware("top-secret-token"));
    app.get("/api/health", (c) => c.json({ ok: true }));
    app.get("/api/queue", (c) => c.json({ ok: true }));

    expect((await app.request("/api/health")).status).toBe(200);
    expect((await app.request("/api/queue")).status).toBe(401);
    expect(
      (
        await app.request("/api/queue", {
          headers: { Authorization: "Bearer wrong-token" },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await app.request("/api/queue", {
          headers: { Authorization: "Bearer top-secret-token" },
        })
      ).status,
    ).toBe(200);
  });

  it("redacts raw secrets and base64 basic auth tokens", () => {
    const token = "ghp_sampleToken1234567890";
    const basic = Buffer.from(`x-access-token:${token}`, "utf8").toString("base64");
    const output = redactSecrets(
      `git failed with AUTHORIZATION: basic ${basic} and raw ${token}`,
      [token],
    );
    expect(output).not.toContain(token);
    expect(output).not.toContain(basic);
    expect(output).toContain("[REDACTED]");
  });
});
