import { describe, expect, it } from "vitest";
import {
  type AppConfig,
  collectConfigSecrets,
  hasAnyGitHubToken,
  loadConfig,
  parseGhOrgs,
  parseGhOrgTokens,
  parseGhRepos,
  resolveGitHubToken,
} from "../src/config.js";

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    ghOrgs: [],
    ghOrgTokens: {},
    ghRepos: [],
    ghRepoTokens: {},
    detectReleasePrs: true,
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

  it("parses and deduplicates GH_REPOS case-insensitively and rejects invalid entries", () => {
    expect(parseGhRepos(undefined)).toEqual([]);
    expect(parseGhRepos("  , ")).toEqual([]);
    expect(
      parseGhRepos("Ext-Org/Cool-Lib, acme-org/shared-app, ext-org/cool-lib"),
    ).toEqual([
      { owner: "Ext-Org", name: "Cool-Lib" },
      { owner: "acme-org", name: "shared-app" },
    ]);

    expect(() => parseGhRepos("only-owner")).toThrow(/GH_REPOS/);
    expect(() => parseGhRepos("org/repo/extra")).toThrow(/GH_REPOS/);
    expect(() => parseGhRepos("bad owner/repo")).toThrow(/GH_REPOS/);
    expect(() => parseGhRepos("org/..")).toThrow(/GH_REPOS/);
  });

  it("parses owner/repo=token entries in GH_ORG_TOKENS without echoing secrets", () => {
    const parsed = parseGhOrgTokens(
      "Acme-Org=ghp_org_tok, Ext-Org/Cool-Lib=ghp_repo=tok=, ext-org/cool-lib=ghp_repo_updated",
    );
    expect(parsed.owners).toEqual(["Acme-Org"]);
    expect(parsed.tokens).toEqual({ "acme-org": "ghp_org_tok" });
    expect(parsed.repos).toEqual([{ owner: "Ext-Org", name: "Cool-Lib" }]);
    expect(parsed.repoTokens).toEqual({ "ext-org/cool-lib": "ghp_repo_updated" });

    const secret = "ghp_never_leak_repo_token_secret_98765";
    try {
      parseGhOrgTokens(`ext-org/bad/repo=${secret}`);
      expect.unreachable("Expected parseGhOrgTokens to throw");
    } catch (error) {
      expect(String(error)).toContain("GH_ORG_TOKENS");
      expect(String(error)).not.toContain(secret);
    }

    expect(() => parseGhOrgTokens("ext-org/cool-lib=")).toThrow(/Empty GitHub token/);
    expect(() => parseGhOrgTokens("ext-org/cool-lib=   ")).toThrow(/Empty GitHub token/);
  });

  it("parses DETECT_RELEASE_PRS boolean env values with default true", () => {
    expect(loadConfig({}).detectReleasePrs).toBe(true);
    expect(loadConfig({ DETECT_RELEASE_PRS: "" }).detectReleasePrs).toBe(true);
    expect(loadConfig({ DETECT_RELEASE_PRS: "true" }).detectReleasePrs).toBe(true);
    expect(loadConfig({ DETECT_RELEASE_PRS: "TRUE" }).detectReleasePrs).toBe(true);
    expect(loadConfig({ DETECT_RELEASE_PRS: "1" }).detectReleasePrs).toBe(true);
    expect(loadConfig({ DETECT_RELEASE_PRS: "yes" }).detectReleasePrs).toBe(true);
    expect(loadConfig({ DETECT_RELEASE_PRS: "false" }).detectReleasePrs).toBe(false);
    expect(loadConfig({ DETECT_RELEASE_PRS: "FALSE" }).detectReleasePrs).toBe(false);
    expect(loadConfig({ DETECT_RELEASE_PRS: "0" }).detectReleasePrs).toBe(false);
    expect(loadConfig({ DETECT_RELEASE_PRS: "No" }).detectReleasePrs).toBe(false);
    expect(() => loadConfig({ DETECT_RELEASE_PRS: "maybe" })).toThrow();
  });

  it("merges GH_REPOS with repo-scoped GH_ORG_TOKENS and applies repo > org > default precedence", () => {
    const config = loadConfig({
      GH_TOKEN: "ghp_default_tok",
      GH_ORGS: "acme-org",
      GH_REPOS: "Ext-Org/Shared-Lib, acme-org/app",
      GH_ORG_TOKENS:
        "acme-org=ghp_acme_org_tok, acme-org/app=ghp_acme_app_tok, ext-org/shared-lib=ghp_ext_repo_tok, your-org/solo-repo=ghp_solo_tok",
      DETECT_RELEASE_PRS: "false",
    });

    expect(config.ghRepos).toEqual([
      { owner: "Ext-Org", name: "Shared-Lib" },
      { owner: "acme-org", name: "app" },
      { owner: "your-org", name: "solo-repo" },
    ]);
    expect(config.ghRepoTokens).toEqual({
      "acme-org/app": "ghp_acme_app_tok",
      "ext-org/shared-lib": "ghp_ext_repo_tok",
      "your-org/solo-repo": "ghp_solo_tok",
    });
    expect(config.detectReleasePrs).toBe(false);

    // Token precedence: owner/repo > owner > GH_TOKEN
    expect(resolveGitHubToken(config, "Acme-Org", "App")).toBe("ghp_acme_app_tok");
    expect(resolveGitHubToken(config, "Acme-Org", "Other-Repo")).toBe("ghp_acme_org_tok");
    expect(resolveGitHubToken(config, "Octocat", "Other-Repo")).toBe("ghp_default_tok");
    expect(resolveGitHubToken(config, "Ext-Org", "Shared-Lib")).toBe("ghp_ext_repo_tok");

    const repoOnly = makeConfig({
      ghRepos: [{ owner: "ext-org", name: "cool-lib" }],
      ghRepoTokens: { "ext-org/cool-lib": "ghp_repo_only_secret" },
    });
    expect(hasAnyGitHubToken(repoOnly)).toBe(true);
    expect(collectConfigSecrets(repoOnly)).toContain("ghp_repo_only_secret");
  });
});
