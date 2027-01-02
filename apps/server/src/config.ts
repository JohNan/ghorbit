import { z } from "zod";
import { parseRepoFullName, RepoOwnerSchema } from "@ghorbit/shared";

export interface ConfiguredRepoRef {
  owner: string;
  name: string;
}

export interface AppConfig {
  ghToken?: string;
  ghOwner?: string;
  ghOrgs: string[];
  ghOrgTokens: Record<string, string>;
  ghRepos: ConfiguredRepoRef[];
  ghRepoTokens: Record<string, string>;
  detectReleasePrs: boolean;
  port: number;
  host: string;
  dataDir: string;
  workspaceDir: string;
  orbitApiUrl?: string;
  orbitPublicUrl?: string;
  orbitAuthToken?: string;
  ghorbitAuthToken?: string;
  corsOrigins: string[];
  syncIntervalMs: number;
  orbitPollIntervalMs: number;
  staticDir?: string;
}

const emptyToUndefined = (value: unknown): unknown => {
  if (typeof value !== "string") {
    return value;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
};

const optionalString = z.preprocess(emptyToUndefined, z.string().optional());

const optionalOwner = z.preprocess(emptyToUndefined, RepoOwnerSchema.optional());

const optionalHttpUrl = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .refine((value) => {
      try {
        const parsed = new URL(value);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    }, "Must be a valid http:// or https:// URL")
    .transform((value) => value.replace(/\/+$/, ""))
    .optional(),
);

const optionalBoolean = (defaultValue: boolean) =>
  z.preprocess((value) => {
    if (value === undefined || value === null) {
      return defaultValue;
    }
    if (typeof value === "boolean") {
      return value;
    }
    if (typeof value === "string") {
      const trimmed = value.trim().toLowerCase();
      if (trimmed.length === 0) {
        return defaultValue;
      }
      if (trimmed === "true" || trimmed === "1" || trimmed === "yes") {
        return true;
      }
      if (trimmed === "false" || trimmed === "0" || trimmed === "no") {
        return false;
      }
    }
    return value;
  }, z.boolean());

const EnvSchema = z.object({
  GH_TOKEN: optionalString,
  GH_OWNER: optionalOwner,
  GH_ORGS: optionalString,
  GH_ORG_TOKENS: optionalString,
  GH_REPOS: optionalString,
  DETECT_RELEASE_PRS: optionalBoolean(true),
  GHORBIT_PORT: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(65535).default(3000),
  ),
  GHORBIT_HOST: z.preprocess(emptyToUndefined, z.string().default("0.0.0.0")),
  GHORBIT_DATA_DIR: z.preprocess(emptyToUndefined, z.string().default("./data")),
  WORKSPACE_DIR: z.preprocess(emptyToUndefined, z.string().default("/workspace")),
  ORBIT_API_URL: optionalHttpUrl,
  ORBIT_PUBLIC_URL: optionalHttpUrl,
  ORBIT_AUTH_TOKEN: optionalString,
  GHORBIT_AUTH_TOKEN: optionalString,
  GHORBIT_CORS_ORIGIN: optionalString,
  SYNC_INTERVAL_MS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(30_000).default(180_000),
  ),
  ORBIT_POLL_INTERVAL_MS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(5_000).default(15_000),
  ),
  STATIC_DIR: optionalString,
});

export function parseGhOrgs(raw?: string): string[] {
  if (!raw) {
    return [];
  }
  const orgs: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    const parsed = RepoOwnerSchema.safeParse(trimmed);
    if (!parsed.success) {
      throw new Error(`Invalid GitHub owner in GH_ORGS: '${trimmed}'`);
    }
    const lower = parsed.data.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      orgs.push(parsed.data);
    }
  }
  return orgs;
}

export function parseGhRepos(raw?: string): ConfiguredRepoRef[] {
  if (!raw) {
    return [];
  }
  const repos: ConfiguredRepoRef[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    const parsed = parseRepoFullName(trimmed);
    if (!parsed) {
      throw new Error(
        `Invalid GitHub repository in GH_REPOS: '${trimmed}'; expected 'owner/repo'`,
      );
    }
    const key = `${parsed.owner.toLowerCase()}/${parsed.name.toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      repos.push({ owner: parsed.owner, name: parsed.name });
    }
  }
  return repos;
}

export function parseGhOrgTokens(raw?: string): {
  owners: string[];
  tokens: Record<string, string>;
  repos: ConfiguredRepoRef[];
  repoTokens: Record<string, string>;
} {
  if (!raw) {
    return { owners: [], tokens: {}, repos: [], repoTokens: {} };
  }
  const owners: string[] = [];
  const seenOwners = new Set<string>();
  const tokens: Record<string, string> = {};
  const repos: ConfiguredRepoRef[] = [];
  const seenRepos = new Set<string>();
  const repoTokens: Record<string, string> = {};

  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) {
      throw new Error("Invalid GH_ORG_TOKENS entry; expected 'owner=token' or 'owner/repo=token'");
    }
    const ownerRaw = trimmed.slice(0, eqIdx).trim();
    const token = trimmed.slice(eqIdx + 1).trim();

    if (ownerRaw.includes("/")) {
      const parsedRepo = parseRepoFullName(ownerRaw);
      if (!parsedRepo) {
        throw new Error(`Invalid GitHub repository in GH_ORG_TOKENS: '${ownerRaw}'`);
      }
      if (!token) {
        throw new Error(
          `Empty GitHub token for repository '${parsedRepo.owner}/${parsedRepo.name}' in GH_ORG_TOKENS`,
        );
      }
      const key = `${parsedRepo.owner.toLowerCase()}/${parsedRepo.name.toLowerCase()}`;
      if (!seenRepos.has(key)) {
        seenRepos.add(key);
        repos.push({ owner: parsedRepo.owner, name: parsedRepo.name });
      }
      repoTokens[key] = token;
      continue;
    }

    const parsedOwner = RepoOwnerSchema.safeParse(ownerRaw);
    if (!parsedOwner.success) {
      throw new Error(`Invalid GitHub owner in GH_ORG_TOKENS: '${ownerRaw}'`);
    }
    if (!token) {
      throw new Error(`Empty GitHub token for owner '${parsedOwner.data}' in GH_ORG_TOKENS`);
    }

    const lower = parsedOwner.data.toLowerCase();
    if (!seenOwners.has(lower)) {
      seenOwners.add(lower);
      owners.push(parsedOwner.data);
    }
    tokens[lower] = token;
  }

  return { owners, tokens, repos, repoTokens };
}

export function resolveGitHubToken(
  config: AppConfig,
  owner?: string | null,
  repoName?: string | null,
): string | undefined {
  if (owner && repoName) {
    const repoToken = (config.ghRepoTokens ?? {})[`${owner.toLowerCase()}/${repoName.toLowerCase()}`];
    if (repoToken) {
      return repoToken;
    }
  }
  if (owner) {
    const orgToken = (config.ghOrgTokens ?? {})[owner.toLowerCase()];
    if (orgToken) {
      return orgToken;
    }
  }
  return config.ghToken;
}

export function hasAnyGitHubToken(config: AppConfig): boolean {
  return (
    Boolean(config.ghToken) ||
    Object.keys(config.ghOrgTokens ?? {}).length > 0 ||
    Object.keys(config.ghRepoTokens ?? {}).length > 0
  );
}

export function collectConfigSecrets(config: AppConfig): Array<string | undefined> {
  return [
    config.ghToken,
    ...Object.values(config.ghOrgTokens ?? {}),
    ...Object.values(config.ghRepoTokens ?? {}),
    config.orbitAuthToken,
    config.ghorbitAuthToken,
  ];
}

export function parseCorsOrigins(raw?: string): string[] {
  if (!raw) {
    return [];
  }
  const origins: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim().toLowerCase().replace(/\/+$/, "");
    if (!trimmed || trimmed === "*") {
      continue;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        continue;
      }
      const normalized = parsed.origin.toLowerCase();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        origins.push(normalized);
      }
    } catch {
      continue;
    }
  }
  return origins;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.parse(env);
  const parsedOrgTokens = parseGhOrgTokens(parsed.GH_ORG_TOKENS);
  const primaryOwnerLower = parsed.GH_OWNER?.toLowerCase();

  const ghOrgs: string[] = [];
  const seenOrgs = new Set<string>();
  for (const org of [...parseGhOrgs(parsed.GH_ORGS), ...parsedOrgTokens.owners]) {
    const lower = org.toLowerCase();
    if (primaryOwnerLower && lower === primaryOwnerLower) {
      continue;
    }
    if (!seenOrgs.has(lower)) {
      seenOrgs.add(lower);
      ghOrgs.push(org);
    }
  }

  const ghRepos: ConfiguredRepoRef[] = [];
  const seenRepos = new Set<string>();
  for (const repoRef of [...parseGhRepos(parsed.GH_REPOS), ...parsedOrgTokens.repos]) {
    const key = `${repoRef.owner.toLowerCase()}/${repoRef.name.toLowerCase()}`;
    if (!seenRepos.has(key)) {
      seenRepos.add(key);
      ghRepos.push({ owner: repoRef.owner, name: repoRef.name });
    }
  }

  return {
    ghToken: parsed.GH_TOKEN,
    ghOwner: parsed.GH_OWNER,
    ghOrgs,
    ghOrgTokens: parsedOrgTokens.tokens,
    ghRepos,
    ghRepoTokens: parsedOrgTokens.repoTokens,
    detectReleasePrs: parsed.DETECT_RELEASE_PRS,
    port: parsed.GHORBIT_PORT,
    host: parsed.GHORBIT_HOST,
    dataDir: parsed.GHORBIT_DATA_DIR,
    workspaceDir: parsed.WORKSPACE_DIR,
    orbitApiUrl: parsed.ORBIT_API_URL,
    orbitPublicUrl: parsed.ORBIT_PUBLIC_URL,
    orbitAuthToken: parsed.ORBIT_AUTH_TOKEN,
    ghorbitAuthToken: parsed.GHORBIT_AUTH_TOKEN,
    corsOrigins: parseCorsOrigins(parsed.GHORBIT_CORS_ORIGIN),
    syncIntervalMs: parsed.SYNC_INTERVAL_MS,
    orbitPollIntervalMs: parsed.ORBIT_POLL_INTERVAL_MS,
    staticDir: parsed.STATIC_DIR,
  };
}
