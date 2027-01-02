import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { detectReleaseAutomationPr, type Label } from "@ghorbit/shared";

const DEFAULT_GROUPS = [
  { id: "home-assistant", name: "Home Assistant", color: "#0ea5e9", sortOrder: 10 },
  { id: "mobile", name: "Mobile & Apps", color: "#22c55e", sortOrder: 20 },
  { id: "web", name: "Web & Frontend", color: "#a855f7", sortOrder: 30 },
  { id: "infra-tools", name: "Infra & Tooling", color: "#f59e0b", sortOrder: 40 },
  { id: "other", name: "Other", color: "#64748b", sortOrder: 90 },
] as const;

const SCHEMA_V3_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS repos (
  full_name TEXT PRIMARY KEY COLLATE NOCASE,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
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
  repo_full_name TEXT NOT NULL COLLATE NOCASE,
  group_id TEXT NOT NULL,
  PRIMARY KEY (repo_full_name, group_id),
  FOREIGN KEY (repo_full_name) REFERENCES repos(full_name) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (group_id) REFERENCES repo_groups(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pull_requests (
  repo_full_name TEXT NOT NULL COLLATE NOCASE,
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL,
  author TEXT NOT NULL,
  is_bot INTEGER NOT NULL DEFAULT 0,
  is_dependabot INTEGER NOT NULL DEFAULT 0,
  is_draft INTEGER NOT NULL DEFAULT 0,
  is_release_pr INTEGER NOT NULL DEFAULT 0,
  release_automation_tool TEXT,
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
  PRIMARY KEY (repo_full_name, number),
  FOREIGN KEY (repo_full_name) REFERENCES repos(full_name) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS issues (
  repo_full_name TEXT NOT NULL COLLATE NOCASE,
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL,
  author TEXT NOT NULL,
  labels_json TEXT NOT NULL DEFAULT '[]',
  comments_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (repo_full_name, number),
  FOREIGN KEY (repo_full_name) REFERENCES repos(full_name) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS releases (
  repo_full_name TEXT NOT NULL COLLATE NOCASE,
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
  PRIMARY KEY (repo_full_name, id),
  FOREIGN KEY (repo_full_name) REFERENCES repos(full_name) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS release_workflows (
  repo_full_name TEXT NOT NULL COLLATE NOCASE,
  file_name TEXT NOT NULL,
  path TEXT NOT NULL,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  inputs_json TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (repo_full_name, file_name),
  FOREIGN KEY (repo_full_name) REFERENCES repos(full_name) ON DELETE CASCADE ON UPDATE CASCADE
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
  repo_owner TEXT,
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

CREATE INDEX IF NOT EXISTS idx_repos_owner ON repos(owner COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_repos_name ON repos(name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_prs_updated_at ON pull_requests(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_issues_updated_at ON issues(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_releases_repo_created ON releases(repo_full_name, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sync_runs_started ON sync_runs(id DESC);
CREATE INDEX IF NOT EXISTS idx_orbit_dispatches_created ON orbit_dispatches(id DESC);
`;

const LEGACY_TARGET_KEY_REGEX = /^([^#]+)(#(?:pr-\d+|issue-\d+|release))$/;

function tableExists(db: DatabaseSync, tableName: string): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName) as { name: string } | undefined;
  return Boolean(row);
}

function migrateV1ToV2(db: DatabaseSync): void {
  db.exec("PRAGMA foreign_keys = OFF;");
  let committed = false;
  try {
    db.exec("BEGIN;");

    db.exec(`
      CREATE TABLE repos_v2 (
        full_name TEXT PRIMARY KEY COLLATE NOCASE,
        owner TEXT NOT NULL,
        name TEXT NOT NULL,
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

      CREATE TABLE repo_group_assignments_v2 (
        repo_full_name TEXT NOT NULL COLLATE NOCASE,
        group_id TEXT NOT NULL,
        PRIMARY KEY (repo_full_name, group_id),
        FOREIGN KEY (repo_full_name) REFERENCES repos(full_name) ON DELETE CASCADE ON UPDATE CASCADE,
        FOREIGN KEY (group_id) REFERENCES repo_groups(id) ON DELETE CASCADE
      );

      CREATE TABLE pull_requests_v2 (
        repo_full_name TEXT NOT NULL COLLATE NOCASE,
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
        PRIMARY KEY (repo_full_name, number),
        FOREIGN KEY (repo_full_name) REFERENCES repos(full_name) ON DELETE CASCADE ON UPDATE CASCADE
      );

      CREATE TABLE issues_v2 (
        repo_full_name TEXT NOT NULL COLLATE NOCASE,
        number INTEGER NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        url TEXT NOT NULL,
        author TEXT NOT NULL,
        labels_json TEXT NOT NULL DEFAULT '[]',
        comments_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (repo_full_name, number),
        FOREIGN KEY (repo_full_name) REFERENCES repos(full_name) ON DELETE CASCADE ON UPDATE CASCADE
      );

      CREATE TABLE releases_v2 (
        repo_full_name TEXT NOT NULL COLLATE NOCASE,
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
        PRIMARY KEY (repo_full_name, id),
        FOREIGN KEY (repo_full_name) REFERENCES repos(full_name) ON DELETE CASCADE ON UPDATE CASCADE
      );

      CREATE TABLE release_workflows_v2 (
        repo_full_name TEXT NOT NULL COLLATE NOCASE,
        file_name TEXT NOT NULL,
        path TEXT NOT NULL,
        name TEXT NOT NULL,
        url TEXT NOT NULL,
        inputs_json TEXT NOT NULL DEFAULT '[]',
        PRIMARY KEY (repo_full_name, file_name),
        FOREIGN KEY (repo_full_name) REFERENCES repos(full_name) ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);

    db.exec(`
      INSERT INTO repos_v2 (
        full_name, owner, name, description, url, is_private, primary_language, topics_json,
        default_branch, default_branch_sha, default_branch_ci, allowed_merge_methods_json,
        pushed_at, updated_at, manual_groups, muted, pinned, unreleased_commit_count,
        unreleased_commits_json, compare_etag, compared_base_ref, compared_head_sha,
        workflows_sha
      )
      SELECT
        owner || '/' || name, owner, name, description, url, is_private, primary_language, topics_json,
        default_branch, default_branch_sha, default_branch_ci, allowed_merge_methods_json,
        pushed_at, updated_at, manual_groups, muted, pinned, unreleased_commit_count,
        unreleased_commits_json, compare_etag, compared_base_ref, compared_head_sha,
        workflows_sha
      FROM repos;
    `);

    if (tableExists(db, "repo_group_assignments")) {
      db.exec(`
        INSERT INTO repo_group_assignments_v2 (repo_full_name, group_id)
        SELECT r.owner || '/' || r.name, old.group_id
        FROM repo_group_assignments old
        INNER JOIN repos r ON r.name = old.repo_name;
      `);
    }

    if (tableExists(db, "pull_requests")) {
      db.exec(`
        INSERT INTO pull_requests_v2 (
          repo_full_name, number, title, body, url, author, is_bot, is_dependabot, is_draft,
          head_ref_name, head_sha, base_ref_name, mergeable, review_decision, ci_state,
          ci_checks_json, labels_json, comments_count, additions, deletions, changed_files,
          created_at, updated_at
        )
        SELECT
          r.owner || '/' || r.name, old.number, old.title, old.body, old.url, old.author,
          old.is_bot, old.is_dependabot, old.is_draft, old.head_ref_name, old.head_sha,
          old.base_ref_name, old.mergeable, old.review_decision, old.ci_state,
          old.ci_checks_json, old.labels_json, old.comments_count, old.additions,
          old.deletions, old.changed_files, old.created_at, old.updated_at
        FROM pull_requests old
        INNER JOIN repos r ON r.name = old.repo_name;
      `);
    }

    if (tableExists(db, "issues")) {
      db.exec(`
        INSERT INTO issues_v2 (
          repo_full_name, number, title, body, url, author, labels_json, comments_count,
          created_at, updated_at
        )
        SELECT
          r.owner || '/' || r.name, old.number, old.title, old.body, old.url, old.author,
          old.labels_json, old.comments_count, old.created_at, old.updated_at
        FROM issues old
        INNER JOIN repos r ON r.name = old.repo_name;
      `);
    }

    if (tableExists(db, "releases")) {
      db.exec(`
        INSERT INTO releases_v2 (
          repo_full_name, id, node_id, tag_name, target_commitish, name, body,
          is_draft, is_prerelease, url, created_at, published_at, updated_at
        )
        SELECT
          r.owner || '/' || r.name, old.id, old.node_id, old.tag_name, old.target_commitish,
          old.name, old.body, old.is_draft, old.is_prerelease, old.url, old.created_at,
          old.published_at, old.updated_at
        FROM releases old
        INNER JOIN repos r ON r.name = old.repo_name;
      `);
    }

    if (tableExists(db, "release_workflows")) {
      db.exec(`
        INSERT INTO release_workflows_v2 (
          repo_full_name, file_name, path, name, url, inputs_json
        )
        SELECT
          r.owner || '/' || r.name, old.file_name, old.path, old.name, old.url, old.inputs_json
        FROM release_workflows old
        INNER JOIN repos r ON r.name = old.repo_name;
      `);
    }

    if (tableExists(db, "orbit_dispatches")) {
      const dispatchCols = db
        .prepare("PRAGMA table_info(orbit_dispatches)")
        .all() as unknown as Array<{ name: string }>;
      if (!dispatchCols.some((col) => col.name === "repo_owner")) {
        db.exec("ALTER TABLE orbit_dispatches ADD COLUMN repo_owner TEXT;");
      }
      db.exec(`
        UPDATE orbit_dispatches
        SET repo_owner = (SELECT owner FROM repos WHERE repos.name = orbit_dispatches.repo_name COLLATE NOCASE)
        WHERE repo_owner IS NULL;
      `);
    }

    if (tableExists(db, "triage_state")) {
      const repoOwners = db
        .prepare("SELECT name, owner FROM repos")
        .all() as unknown as Array<{ name: string; owner: string }>;
      const ownerByRepoName = new Map<string, { owner: string; name: string }>();
      for (const row of repoOwners) {
        ownerByRepoName.set(row.name.toLowerCase(), { owner: row.owner, name: row.name });
      }

      const triageRows = db
        .prepare(
          `SELECT target_type, target_key, snoozed_until, snooze_until_activity,
                  snoozed_remote_updated_at, updated_at
           FROM triage_state`,
        )
        .all() as unknown as Array<{
          target_type: string;
          target_key: string;
          snoozed_until: string | null;
          snooze_until_activity: number;
          snoozed_remote_updated_at: string | null;
          updated_at: string;
        }>;

      const deleteStmt = db.prepare(
        "DELETE FROM triage_state WHERE target_type = ? AND target_key = ?",
      );
      const upsertStmt = db.prepare(
        `INSERT OR REPLACE INTO triage_state (
          target_type, target_key, snoozed_until, snooze_until_activity,
          snoozed_remote_updated_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)`,
      );

      for (const row of triageRows) {
        if (row.target_key.includes("/")) {
          continue;
        }
        const match = LEGACY_TARGET_KEY_REGEX.exec(row.target_key);
        if (!match?.[1] || !match[2]) {
          continue;
        }
        const matched = ownerByRepoName.get(match[1].toLowerCase());
        if (!matched) {
          continue;
        }
        const newKey = `${matched.owner}/${matched.name}${match[2]}`;
        deleteStmt.run(row.target_type, row.target_key);
        upsertStmt.run(
          row.target_type,
          newKey,
          row.snoozed_until,
          row.snooze_until_activity,
          row.snoozed_remote_updated_at,
          row.updated_at,
        );
      }
    }

    db.exec(`
      DROP TABLE IF EXISTS release_workflows;
      DROP TABLE IF EXISTS releases;
      DROP TABLE IF EXISTS issues;
      DROP TABLE IF EXISTS pull_requests;
      DROP TABLE IF EXISTS repo_group_assignments;
      DROP TABLE IF EXISTS repos;

      ALTER TABLE repos_v2 RENAME TO repos;
      ALTER TABLE repo_group_assignments_v2 RENAME TO repo_group_assignments;
      ALTER TABLE pull_requests_v2 RENAME TO pull_requests;
      ALTER TABLE issues_v2 RENAME TO issues;
      ALTER TABLE releases_v2 RENAME TO releases;
      ALTER TABLE release_workflows_v2 RENAME TO release_workflows;

      CREATE INDEX IF NOT EXISTS idx_repos_owner ON repos(owner COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS idx_repos_name ON repos(name COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS idx_prs_updated_at ON pull_requests(updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_issues_updated_at ON issues(updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_releases_repo_created ON releases(repo_full_name, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sync_runs_started ON sync_runs(id DESC);
      CREATE INDEX IF NOT EXISTS idx_orbit_dispatches_created ON orbit_dispatches(id DESC);
    `);

    if (!tableExists(db, "schema_migrations")) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          applied_at TEXT NOT NULL
        );
      `);
    }
    db.prepare(
      "INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (2, ?)",
    ).run(new Date().toISOString());

    db.exec("COMMIT;");
    committed = true;
  } catch (error) {
    if (!committed) {
      try {
        db.exec("ROLLBACK;");
      } catch {
        // Ignore rollback failure when transaction is already closed.
      }
    }
    throw error;
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }

  const fkErrors = db.prepare("PRAGMA foreign_key_check;").all();
  if (fkErrors.length > 0) {
    throw new Error(
      `Foreign key check failed after v1->v2 migration: ${JSON.stringify(fkErrors)}`,
    );
  }
}

function migrateV2ToV3(db: DatabaseSync): void {
  let committed = false;
  try {
    db.exec("BEGIN;");

    const prCols = db
      .prepare("PRAGMA table_info(pull_requests)")
      .all() as unknown as Array<{ name: string }>;
    const colNames = new Set(prCols.map((col) => col.name));

    if (!colNames.has("is_release_pr")) {
      db.exec("ALTER TABLE pull_requests ADD COLUMN is_release_pr INTEGER NOT NULL DEFAULT 0;");
    }
    if (!colNames.has("release_automation_tool")) {
      db.exec("ALTER TABLE pull_requests ADD COLUMN release_automation_tool TEXT;");
    }

    const prRows = db
      .prepare(
        `SELECT repo_full_name, number, author, head_ref_name, title, labels_json
         FROM pull_requests`,
      )
      .all() as unknown as Array<{
        repo_full_name: string;
        number: number;
        author: string;
        head_ref_name: string;
        title: string;
        labels_json: string;
      }>;

    const updateStmt = db.prepare(
      `UPDATE pull_requests
       SET is_release_pr = ?, release_automation_tool = ?
       WHERE repo_full_name = ? AND number = ?`,
    );

    for (const row of prRows) {
      let labels: Label[] = [];
      try {
        const parsed: unknown = JSON.parse(row.labels_json);
        if (Array.isArray(parsed)) {
          labels = parsed.filter(
            (entry): entry is Label =>
              typeof entry === "object" &&
              entry !== null &&
              typeof (entry as { name?: unknown }).name === "string",
          );
        }
      } catch {
        labels = [];
      }

      const tool = detectReleaseAutomationPr({
        author: row.author,
        headRefName: row.head_ref_name,
        title: row.title,
        labels,
      });

      updateStmt.run(tool ? 1 : 0, tool, row.repo_full_name, row.number);
    }

    if (!tableExists(db, "schema_migrations")) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          applied_at TEXT NOT NULL
        );
      `);
    }
    db.prepare(
      "INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (3, ?)",
    ).run(new Date().toISOString());

    db.exec("COMMIT;");
    committed = true;
  } catch (error) {
    if (!committed) {
      try {
        db.exec("ROLLBACK;");
      } catch {
        // Ignore rollback failure when transaction is already closed.
      }
    }
    throw error;
  }
}

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 5000;");

  if (!tableExists(db, "repos")) {
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec(SCHEMA_V3_SQL);
    const now = new Date().toISOString();
    const insertMigration = db.prepare(
      "INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)",
    );
    insertMigration.run(1, now);
    insertMigration.run(2, now);
    insertMigration.run(3, now);
  } else {
    const hasV2 = tableExists(db, "schema_migrations")
      ? db.prepare("SELECT version FROM schema_migrations WHERE version = 2").get()
      : undefined;
    if (!hasV2) {
      migrateV1ToV2(db);
    }
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec(SCHEMA_V3_SQL);
    const hasV3 = tableExists(db, "schema_migrations")
      ? db.prepare("SELECT version FROM schema_migrations WHERE version = 3").get()
      : undefined;
    if (!hasV3) {
      migrateV2ToV3(db);
    }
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
