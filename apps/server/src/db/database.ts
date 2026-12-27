import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const DEFAULT_GROUPS = [
  { id: "home-assistant", name: "Home Assistant", color: "#0ea5e9", sortOrder: 10 },
  { id: "mobile", name: "Mobile & Apps", color: "#22c55e", sortOrder: 20 },
  { id: "web", name: "Web & Frontend", color: "#a855f7", sortOrder: 30 },
  { id: "infra-tools", name: "Infra & Tooling", color: "#f59e0b", sortOrder: 40 },
  { id: "other", name: "Other", color: "#64748b", sortOrder: 90 },
] as const;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS repos (
  name TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  description TEXT,
  url TEXT NOT NULL,
  is_private INTEGER NOT NULL DEFAULT 0,
  primary_language TEXT,
  topics_json TEXT NOT NULL DEFAULT '[]',
  default_branch TEXT NOT NULL DEFAULT 'main',
  default_branch_sha TEXT,
  default_branch_ci TEXT NOT NULL DEFAULT 'NONE',
  allowed_merge_methods_json TEXT NOT NULL DEFAULT '["squash","merge","rebase"]',
  pushed_at TEXT,
  updated_at TEXT NOT NULL,
  manual_groups INTEGER NOT NULL DEFAULT 0,
  muted INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  unreleased_commit_count INTEGER NOT NULL DEFAULT 0,
  unreleased_commits_json TEXT NOT NULL DEFAULT '[]',
  compare_etag TEXT,
  compared_base_ref TEXT,
  compared_head_sha TEXT,
  workflows_sha TEXT
);

CREATE TABLE IF NOT EXISTS repo_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 50
);

CREATE TABLE IF NOT EXISTS repo_group_assignments (
  repo_name TEXT NOT NULL,
  group_id TEXT NOT NULL,
  PRIMARY KEY (repo_name, group_id),
  FOREIGN KEY (repo_name) REFERENCES repos(name) ON DELETE CASCADE,
  FOREIGN KEY (group_id) REFERENCES repo_groups(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pull_requests (
  repo_name TEXT NOT NULL,
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL,
  author TEXT NOT NULL,
  is_bot INTEGER NOT NULL DEFAULT 0,
  is_dependabot INTEGER NOT NULL DEFAULT 0,
  is_draft INTEGER NOT NULL DEFAULT 0,
  head_ref_name TEXT NOT NULL,
  head_sha TEXT NOT NULL,
  base_ref_name TEXT NOT NULL,
  mergeable TEXT NOT NULL DEFAULT 'UNKNOWN',
  review_decision TEXT NOT NULL DEFAULT 'NONE',
  ci_state TEXT NOT NULL DEFAULT 'NONE',
  ci_checks_json TEXT NOT NULL DEFAULT '[]',
  labels_json TEXT NOT NULL DEFAULT '[]',
  comments_count INTEGER NOT NULL DEFAULT 0,
  additions INTEGER NOT NULL DEFAULT 0,
  deletions INTEGER NOT NULL DEFAULT 0,
  changed_files INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (repo_name, number),
  FOREIGN KEY (repo_name) REFERENCES repos(name) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS issues (
  repo_name TEXT NOT NULL,
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL,
  author TEXT NOT NULL,
  labels_json TEXT NOT NULL DEFAULT '[]',
  comments_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (repo_name, number),
  FOREIGN KEY (repo_name) REFERENCES repos(name) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS releases (
  repo_name TEXT NOT NULL,
  id INTEGER NOT NULL,
  node_id TEXT,
  tag_name TEXT NOT NULL,
  target_commitish TEXT,
  name TEXT,
  body TEXT NOT NULL DEFAULT '',
  is_draft INTEGER NOT NULL DEFAULT 0,
  is_prerelease INTEGER NOT NULL DEFAULT 0,
  url TEXT NOT NULL,
  created_at TEXT NOT NULL,
  published_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (repo_name, id),
  FOREIGN KEY (repo_name) REFERENCES repos(name) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS release_workflows (
  repo_name TEXT NOT NULL,
  file_name TEXT NOT NULL,
  path TEXT NOT NULL,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  inputs_json TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (repo_name, file_name),
  FOREIGN KEY (repo_name) REFERENCES repos(name) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS triage_state (
  target_type TEXT NOT NULL,
  target_key TEXT NOT NULL,
  snoozed_until TEXT,
  snooze_until_activity INTEGER NOT NULL DEFAULT 0,
  snoozed_remote_updated_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (target_type, target_key)
);

CREATE TABLE IF NOT EXISTS orbit_dispatches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo_name TEXT NOT NULL,
  target_type TEXT,
  target_number INTEGER,
  action TEXT NOT NULL,
  prompt TEXT NOT NULL,
  cloned INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  error TEXT,
  orbit_url TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  duration_ms INTEGER,
  status TEXT NOT NULL,
  error TEXT,
  repos_synced INTEGER NOT NULL DEFAULT 0,
  rate_limit_remaining INTEGER,
  rate_limit_reset_at TEXT
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_prs_updated_at ON pull_requests(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_issues_updated_at ON issues(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_releases_repo_created ON releases(repo_name, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sync_runs_started ON sync_runs(id DESC);
CREATE INDEX IF NOT EXISTS idx_orbit_dispatches_created ON orbit_dispatches(id DESC);
`;

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA_SQL);

  const migration = db
    .prepare("SELECT version FROM schema_migrations WHERE version = 1")
    .get();
  if (!migration) {
    db.prepare(
      "INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?)",
    ).run(new Date().toISOString());
  }

  const groupCountRow = db
    .prepare("SELECT COUNT(*) AS count FROM repo_groups")
    .get() as { count: number } | undefined;
  if ((groupCountRow?.count ?? 0) === 0) {
    const insertGroup = db.prepare(
      "INSERT INTO repo_groups (id, name, color, sort_order) VALUES (?, ?, ?, ?)",
    );
    for (const group of DEFAULT_GROUPS) {
      insertGroup.run(group.id, group.name, group.color, group.sortOrder);
    }
  }

  return db;
}
