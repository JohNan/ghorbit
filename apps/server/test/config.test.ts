import { describe, expect, it } from "vitest";
import {
  type AppConfig,
  collectConfigSecrets,
  hasAnyGitHubToken,
  loadConfig,
  parseGhOrgs,
  parseGhOrgTokens,
  resolveGitHubToken,
} from "../src/config.js";

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    ghOrgs: [],
    ghOrgTokens: {},
    port: 3000,
    host: "127.0.0.1",
    dataDir: ":memory:",
    workspaceDir: "/tmp",
    corsOrigins: [],
    syncIntervalMs: 180_000,
    orbitPollIntervalMs: 15_000,
    ...overrides,
  };
}

describe("config", () => {
  it("parses and deduplicates GH_ORGS case-insensitively while preserving first casing", () => {
    expect(parseGhOrgs(undefined)).toEqual([]);
    expect(parseGhOrgs("  , ")).toEqual([]);
    expect(parseGhOrgs("Acme-Org, your-org, acme-org, YOUR-ORG")).toEqual([
      "Acme-Org",
      "your-org",
    ]);
  });

  it("rejects invalid owners in GH_ORGS", () => {
    expect(() => parseGhOrgs("valid-org, bad owner")).toThrow(/GH_ORGS/);
    expect(() => parseGhOrgs("../escape")).toThrow(/GH_ORGS/);
    expect(() => parseGhOrgs("org/repo")).toThrow(/GH_ORGS/);
  });

  it("parses GH_ORG_TOKENS splitting on the first '=' and deduplicating owners", () => {
    const parsed = parseGhOrgTokens(
      "Acme-Org=ghp_tokenWith=Equals=, your-org=ghp_second_token, acme-org=ghp_updated=tok",
    );
    expect(parsed.owners).toEqual(["Acme-Org", "your-org"]);
    expect(parsed.tokens).toEqual({
      "acme-org": "ghp_updated=tok",
      "your-org": "ghp_second_token",
    });
  });

  it("rejects malformed GH_ORG_TOKENS entries without echoing raw token values", () => {
    const secret = "ghp_never_echo_this_secret_value_12345";

    expect(() => parseGhOrgTokens(secret)).toThrow(/GH_ORG_TOKENS/);
    try {
      parseGhOrgTokens(secret);
      expect.unreachable("Expected parseGhOrgTokens to throw");
    } catch (error) {
      expect(String(error)).not.toContain(secret);
    }

    try {
      parseGhOrgTokens(`=${secret}`);
      expect.unreachable("Expected parseGhOrgTokens to throw");
    } catch (error) {
      expect(String(error)).not.toContain(secret);
    }

    try {
      parseGhOrgTokens(`bad owner=${secret}`);
      expect.unreachable("Expected parseGhOrgTokens to throw");
    } catch (error) {
      expect(String(error)).not.toContain(secret);
    }

    expect(() => parseGhOrgTokens("acme-org=")).toThrow(/Empty GitHub token/);
    expect(() => parseGhOrgTokens("acme-org=   ")).toThrow(/Empty GitHub token/);
  });

  it("merges GH_ORGS and GH_ORG_TOKENS in loadConfig and excludes GH_OWNER from ghOrgs", () => {
    const config = loadConfig({
      GH_TOKEN: "ghp_primary_tok",
      GH_OWNER: "OctoCat",
      GH_ORGS: "acme-org, octocat",
      GH_ORG_TOKENS: "OctoCat=ghp_owner_override, your-org=ghp_your_org_tok, Acme-Org=ghp_acme_tok",
    });

    expect(config.ghOwner).toBe("OctoCat");
    expect(config.ghOrgs).toEqual(["acme-org", "your-org"]);
    expect(config.ghOrgTokens).toEqual({
      octocat: "ghp_owner_override",
      "your-org": "ghp_your_org_tok",
      "acme-org": "ghp_acme_tok",
    });
  });

  it("validates GH_OWNER against RepoOwnerSchema", () => {
    expect(() => loadConfig({ GH_OWNER: "bad/owner" })).toThrow();
    expect(() => loadConfig({ GH_OWNER: "-invalid" })).toThrow();
    expect(loadConfig({ GH_OWNER: "valid-owner" }).ghOwner).toBe("valid-owner");
  });

  it("resolves per-owner tokens, detects token presence, and collects secrets", () => {
    const empty = makeConfig();
    expect(hasAnyGitHubToken(empty)).toBe(false);
    expect(resolveGitHubToken(empty, "acme-org")).toBeUndefined();

    const orgOnly = makeConfig({
      ghOrgs: ["acme-org"],
      ghOrgTokens: { "acme-org": "ghp_org_secret" },
      orbitAuthToken: "orbit-tok",
      ghorbitAuthToken: "ghorbit-tok",
    });
    expect(hasAnyGitHubToken(orgOnly)).toBe(true);
    expect(resolveGitHubToken(orgOnly, "Acme-Org")).toBe("ghp_org_secret");
    expect(resolveGitHubToken(orgOnly, "other-org")).toBeUndefined();
    expect(collectConfigSecrets(orgOnly)).toEqual([
      undefined,
      "ghp_org_secret",
      "orbit-tok",
      "ghorbit-tok",
    ]);

    const mixed = makeConfig({
      ghToken: "ghp_default_secret",
      ghOrgs: ["acme-org"],
      ghOrgTokens: { "acme-org": "ghp_org_secret" },
    });
    expect(resolveGitHubToken(mixed, "acme-org")).toBe("ghp_org_secret");
    expect(resolveGitHubToken(mixed, "octocat")).toBe("ghp_default_secret");
    expect(resolveGitHubToken(mixed)).toBe("ghp_default_secret");
  });
});
