import { z } from "zod";

export interface AppConfig {
  ghToken?: string;
  ghOwner?: string;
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

const EnvSchema = z.object({
  GH_TOKEN: optionalString,
  GH_OWNER: optionalString,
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
  return {
    ghToken: parsed.GH_TOKEN,
    ghOwner: parsed.GH_OWNER,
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
