import path from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db/database.js";
import { GhorbitRepository } from "./db/repository.js";
import { GitHubActionsService } from "./services/github-actions.js";
import { GitHubSyncService } from "./services/github-sync.js";
import { OrbitBridge } from "./services/orbit-bridge.js";

function main(): void {
  const config = loadConfig();
  const dbPath = path.join(config.dataDir, "ghorbit.sqlite");
  const db = openDatabase(dbPath);
  const repo = new GhorbitRepository(db, { detectReleasePrs: config.detectReleasePrs });

  const syncService = new GitHubSyncService({ config, repo });
  const actionsService = new GitHubActionsService({ config, repo, syncService });
  const orbitBridge = new OrbitBridge({ config, repo });

  const app = createApp({
    config,
    repo,
    syncService,
    actionsService,
    orbitBridge,
  });

  syncService.start();
  orbitBridge.start();

  const server = serve(
    {
      fetch: app.fetch,
      port: config.port,
      hostname: config.host,
    },
    (info) => {
      console.log(
        `[ghorbit] listening on http://${config.host}:${info.port} (orbit: ${orbitBridge.isEnabled() ? "enabled" : "disabled"})`,
      );
    },
  );

  const shutdown = (signal: string) => {
    console.log(`[ghorbit] received ${signal}, shutting down...`);
    syncService.stop();
    orbitBridge.stop();
    server.close(() => {
      try {
        db.close();
      } catch {
        // Ignore close error on exit.
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

main();
