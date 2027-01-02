import { Octokit } from "@octokit/rest";
import {
  type BulkMergeDependabotRequest,
  type BulkMergeResultItem,
  type CreateReleaseRequest,
  type DispatchWorkflowRequest,
  type MergeMethod,
  type MergePrRequest,
  type PublishReleaseRequest,
  WORKFLOW_FILE_REGEX,
  type WorkflowRunSummary,
} from "@ghorbit/shared";
import {
  type AppConfig,
  collectConfigSecrets,
  resolveGitHubToken,
} from "../config.js";
import type { GhorbitRepository, StoredRepoMeta } from "../db/repository.js";
import { HttpError, redactSecrets } from "../middleware/security.js";
import type { GitHubSyncService } from "./github-sync.js";

export class GitHubActionsService {
  private readonly config: AppConfig;
  private readonly repo: GhorbitRepository;
  private readonly syncService: GitHubSyncService;
  private readonly restClient: Octokit | null;
  private readonly restClientFactory?: (token: string) => Octokit;
  private readonly restClientsByToken = new Map<string, Octokit>();

  constructor(options: {
    config: AppConfig;
    repo: GhorbitRepository;
    syncService: GitHubSyncService;
    restClient?: Octokit;
    restClientFactory?: (token: string) => Octokit;
  }) {
    this.config = options.config;
    this.repo = options.repo;
    this.syncService = options.syncService;
    this.restClient = options.restClient ?? null;
    this.restClientFactory = options.restClientFactory;
  }

  private requireClient(owner: string, repoName?: string): Octokit {
    const token = resolveGitHubToken(this.config, owner, repoName);
    if (this.restClientFactory && token) {
      let cached = this.restClientsByToken.get(token);
      if (!cached) {
        cached = this.restClientFactory(token);
        this.restClientsByToken.set(token, cached);
      }
      return cached;
    }

    const hasScopedTokens =
      Object.keys(this.config.ghOrgTokens ?? {}).length > 0 ||
      Object.keys(this.config.ghRepoTokens ?? {}).length > 0;
    if (
      this.restClient &&
      (!token || token === this.config.ghToken || !hasScopedTokens)
    ) {
      return this.restClient;
    }

    if (token) {
      let cached = this.restClientsByToken.get(token);
      if (!cached) {
        cached = new Octokit({ auth: token });
        this.restClientsByToken.set(token, cached);
      }
      return cached;
    }

    const target = repoName ? `'${owner}/${repoName}'` : `owner '${owner}'`;
    throw new HttpError(503, `GitHub token is not configured for ${target}`);
  }

  private requireRepo(repoName: string, owner?: string): StoredRepoMeta {
    const stored = this.repo.resolveRepo(repoName, owner);
    if (!stored) {
      const label = owner ? `${owner}/${repoName}` : repoName;
      throw new HttpError(404, `Repository '${label}' not found`);
    }
    return stored;
  }

  public resolveMergeMethod(
    repo: { name: string; allowedMergeMethods: MergeMethod[] },
    requested?: MergeMethod,
  ): MergeMethod {
    const allowed: MergeMethod[] =
      repo.allowedMergeMethods.length > 0
        ? repo.allowedMergeMethods
        : ["squash", "merge", "rebase"];

    if (requested) {
      if (!allowed.includes(requested)) {
        throw new HttpError(
          400,
          `Merge method '${requested}' is disabled for '${repo.name}'. Allowed: ${allowed.join(", ")}`,
        );
      }
      return requested;
    }

    if (allowed.includes("squash")) {
      return "squash";
    }
    if (allowed.includes("merge")) {
      return "merge";
    }
    if (allowed.includes("rebase")) {
      return "rebase";
    }
    throw new HttpError(400, `No merge methods enabled for '${repo.name}'`);
  }

  private async safeSyncRepo(repoName: string, owner: string): Promise<void> {
    try {
      await this.syncService.syncRepo(repoName, owner);
    } catch (error) {
      const message = redactSecrets(
        error instanceof Error ? error.message : String(error),
        collectConfigSecrets(this.config),
      );
      console.warn(`[actions] Post-mutation sync failed for ${owner}/${repoName}: ${message}`);
    }
  }

  public async mergePr(
    repoName: string,
    prNumber: number,
    req: MergePrRequest = {},
    options?: { skipSync?: boolean; owner?: string },
  ): Promise<{ merged: boolean; method: MergeMethod; sha: string | null; message: string }> {
    const stored = this.requireRepo(repoName, options?.owner);
    const client = this.requireClient(stored.owner, stored.name);
    const method = this.resolveMergeMethod(stored, req.method);

    const result = await client.pulls.merge({
      owner: stored.owner,
      repo: stored.name,
      pull_number: prNumber,
      merge_method: method,
      commit_title: req.commitTitle,
    });

    if (req.deleteBranch && result.data.merged) {
      try {
        const pr = await client.pulls.get({
          owner: stored.owner,
          repo: stored.name,
          pull_number: prNumber,
        });
        const headRef = pr.data.head.ref;
        if (headRef && headRef !== stored.defaultBranch) {
          await client.git.deleteRef({
            owner: stored.owner,
            repo: stored.name,
            ref: `heads/${headRef}`,
          });
        }
      } catch {
        // Non-fatal if branch was already deleted or protected.
      }
    }

    if (!options?.skipSync) {
      await this.safeSyncRepo(stored.name, stored.owner);
    }

    return {
      merged: result.data.merged,
      method,
      sha: result.data.sha ?? null,
      message: result.data.message,
    };
  }

  public async bulkMergeDependabot(
    req: BulkMergeDependabotRequest,
  ): Promise<BulkMergeResultItem[]> {
    const results: BulkMergeResultItem[] = [];
    const affectedRepos = new Map<string, { name: string; owner: string }>();

    for (const item of req.items) {
      let stored: StoredRepoMeta | null;
      try {
        stored = this.repo.resolveRepo(item.repo, item.owner);
      } catch (error) {
        results.push({
          owner: item.owner,
          repo: item.repo,
          number: item.number,
          ok: false,
          error: redactSecrets(
            error instanceof Error ? error.message : String(error),
            collectConfigSecrets(this.config),
          ),
        });
        continue;
      }

      if (!stored) {
        results.push({
          owner: item.owner,
          repo: item.repo,
          number: item.number,
          ok: false,
          error: "Skipped: Repository not found",
        });
        continue;
      }

      const pr = this.repo.getPullRequest(stored.fullName, item.number);
      if (pr?.isReleasePr) {
        results.push({
          owner: stored.owner,
          repo: stored.name,
          number: item.number,
          ok: false,
          error: "Skipped: PR is a release-automation PR",
        });
        continue;
      }
      if (
        !pr ||
        !pr.isBot ||
        pr.isDraft ||
        pr.ciState !== "SUCCESS" ||
        pr.mergeable !== "MERGEABLE"
      ) {
        results.push({
          owner: stored.owner,
          repo: stored.name,
          number: item.number,
          ok: false,
          error: "Skipped: PR is not a green mergeable bot PR",
        });
        continue;
      }

      try {
        const merged = await this.mergePr(
          stored.name,
          item.number,
          { method: item.method },
          { skipSync: true, owner: stored.owner },
        );
        affectedRepos.set(stored.fullName.toLowerCase(), {
          name: stored.name,
          owner: stored.owner,
        });
        results.push({
          owner: stored.owner,
          repo: stored.name,
          number: item.number,
          ok: true,
          method: merged.method,
        });
      } catch (error) {
        results.push({
          owner: stored.owner,
          repo: stored.name,
          number: item.number,
          ok: false,
          error: redactSecrets(
            error instanceof Error ? error.message : String(error),
            collectConfigSecrets(this.config),
          ),
        });
      }
    }

    for (const affected of affectedRepos.values()) {
      await this.safeSyncRepo(affected.name, affected.owner);
    }

    return results;
  }

  public async updatePrBranch(
    repoName: string,
    prNumber: number,
    owner?: string,
  ): Promise<{ message: string }> {
    const stored = this.requireRepo(repoName, owner);
    const client = this.requireClient(stored.owner, stored.name);

    const result = await client.pulls.updateBranch({
      owner: stored.owner,
      repo: stored.name,
      pull_number: prNumber,
    });

    await this.safeSyncRepo(stored.name, stored.owner);
    return { message: result.data.message ?? "Branch update requested" };
  }

  public async rerunFailedCi(
    repoName: string,
    prNumber: number,
    owner?: string,
  ): Promise<{ rerunCount: number }> {
    const stored = this.requireRepo(repoName, owner);
    const client = this.requireClient(stored.owner, stored.name);

    const pr = await client.pulls.get({
      owner: stored.owner,
      repo: stored.name,
      pull_number: prNumber,
    });

    const runs = await client.actions.listWorkflowRunsForRepo({
      owner: stored.owner,
      repo: stored.name,
      head_sha: pr.data.head.sha,
      per_page: 30,
    });

    const failedRuns = runs.data.workflow_runs.filter(
      (run) =>
        run.conclusion === "failure" ||
        run.conclusion === "cancelled" ||
        run.conclusion === "timed_out",
    );

    let rerunCount = 0;
    for (const run of failedRuns) {
      await client.actions.reRunWorkflowFailedJobs({
        owner: stored.owner,
        repo: stored.name,
        run_id: run.id,
      });
      rerunCount += 1;
    }

    await this.safeSyncRepo(stored.name, stored.owner);
    return { rerunCount };
  }

  public async closePr(repoName: string, prNumber: number, owner?: string): Promise<void> {
    const stored = this.requireRepo(repoName, owner);
    const client = this.requireClient(stored.owner, stored.name);
    await client.pulls.update({
      owner: stored.owner,
      repo: stored.name,
      pull_number: prNumber,
      state: "closed",
    });
    await this.safeSyncRepo(stored.name, stored.owner);
  }

  public async commentPr(
    repoName: string,
    prNumber: number,
    body: string,
    owner?: string,
  ): Promise<void> {
    const stored = this.requireRepo(repoName, owner);
    const client = this.requireClient(stored.owner, stored.name);
    await client.issues.createComment({
      owner: stored.owner,
      repo: stored.name,
      issue_number: prNumber,
      body,
    });
    await this.safeSyncRepo(stored.name, stored.owner);
  }

  public async approvePr(
    repoName: string,
    prNumber: number,
    body?: string,
    owner?: string,
  ): Promise<void> {
    const stored = this.requireRepo(repoName, owner);
    const client = this.requireClient(stored.owner, stored.name);
    await client.pulls.createReview({
      owner: stored.owner,
      repo: stored.name,
      pull_number: prNumber,
      event: "APPROVE",
      body,
    });
    await this.safeSyncRepo(stored.name, stored.owner);
  }

  public async closeIssue(repoName: string, issueNumber: number, owner?: string): Promise<void> {
    const stored = this.requireRepo(repoName, owner);
    const client = this.requireClient(stored.owner, stored.name);
    await client.issues.update({
      owner: stored.owner,
      repo: stored.name,
      issue_number: issueNumber,
      state: "closed",
    });
    await this.safeSyncRepo(stored.name, stored.owner);
  }

  public async reopenIssue(repoName: string, issueNumber: number, owner?: string): Promise<void> {
    const stored = this.requireRepo(repoName, owner);
    const client = this.requireClient(stored.owner, stored.name);
    await client.issues.update({
      owner: stored.owner,
      repo: stored.name,
      issue_number: issueNumber,
      state: "open",
    });
    await this.safeSyncRepo(stored.name, stored.owner);
  }

  public async commentIssue(
    repoName: string,
    issueNumber: number,
    body: string,
    owner?: string,
  ): Promise<void> {
    const stored = this.requireRepo(repoName, owner);
    const client = this.requireClient(stored.owner, stored.name);
    await client.issues.createComment({
      owner: stored.owner,
      repo: stored.name,
      issue_number: issueNumber,
      body,
    });
    await this.safeSyncRepo(stored.name, stored.owner);
  }

  public async setIssueLabels(
    repoName: string,
    issueNumber: number,
    labels: string[],
    owner?: string,
  ): Promise<void> {
    const stored = this.requireRepo(repoName, owner);
    const client = this.requireClient(stored.owner, stored.name);
    await client.issues.setLabels({
      owner: stored.owner,
      repo: stored.name,
      issue_number: issueNumber,
      labels,
    });
    await this.safeSyncRepo(stored.name, stored.owner);
  }

  public async updateOrPublishRelease(
    repoName: string,
    releaseId: number,
    req: PublishReleaseRequest,
    owner?: string,
  ): Promise<{ id: number; url: string; tagName: string; draft: boolean; prerelease: boolean }> {
    const stored = this.requireRepo(repoName, owner);
    const client = this.requireClient(stored.owner, stored.name);

    const response = await client.repos.updateRelease({
      owner: stored.owner,
      repo: stored.name,
      release_id: releaseId,
      tag_name: req.tagName,
      target_commitish: req.targetCommitish,
      name: req.name,
      body: req.body,
      draft: req.draft,
      prerelease: req.prerelease,
    });

    await this.safeSyncRepo(stored.name, stored.owner);
    return {
      id: response.data.id,
      url: response.data.html_url,
      tagName: response.data.tag_name,
      draft: response.data.draft,
      prerelease: response.data.prerelease,
    };
  }

  public async createRelease(
    repoName: string,
    req: CreateReleaseRequest,
    owner?: string,
  ): Promise<{ id: number; url: string; tagName: string; draft: boolean; prerelease: boolean }> {
    const stored = this.requireRepo(repoName, owner);
    const client = this.requireClient(stored.owner, stored.name);

    const response = await client.repos.createRelease({
      owner: stored.owner,
      repo: stored.name,
      tag_name: req.tagName,
      target_commitish: req.targetCommitish ?? stored.defaultBranch,
      name: req.name,
      body: req.body,
      draft: req.draft,
      prerelease: req.prerelease,
      generate_release_notes: req.generateReleaseNotes,
    });

    await this.safeSyncRepo(stored.name, stored.owner);
    return {
      id: response.data.id,
      url: response.data.html_url,
      tagName: response.data.tag_name,
      draft: response.data.draft,
      prerelease: response.data.prerelease,
    };
  }

  public async dispatchWorkflow(
    repoName: string,
    fileName: string,
    req: DispatchWorkflowRequest,
    owner?: string,
  ): Promise<void> {
    if (!WORKFLOW_FILE_REGEX.test(fileName)) {
      throw new HttpError(400, "Invalid workflow filename");
    }
    const stored = this.requireRepo(repoName, owner);
    const client = this.requireClient(stored.owner, stored.name);

    await client.actions.createWorkflowDispatch({
      owner: stored.owner,
      repo: stored.name,
      workflow_id: fileName,
      ref: req.ref || stored.defaultBranch,
      inputs: req.inputs,
    });
  }

  public async listWorkflowRuns(
    repoName: string,
    fileName: string,
    owner?: string,
  ): Promise<WorkflowRunSummary[]> {
    if (!WORKFLOW_FILE_REGEX.test(fileName)) {
      throw new HttpError(400, "Invalid workflow filename");
    }
    const stored = this.requireRepo(repoName, owner);
    const client = this.requireClient(stored.owner, stored.name);

    const response = await client.actions.listWorkflowRuns({
      owner: stored.owner,
      repo: stored.name,
      workflow_id: fileName,
      per_page: 10,
    });

    return response.data.workflow_runs.map((run) => ({
      id: run.id,
      name: run.name ?? fileName,
      status: run.status ?? "unknown",
      conclusion: run.conclusion ?? null,
      url: run.html_url,
      headBranch: run.head_branch ?? null,
      createdAt: run.created_at,
      updatedAt: run.updated_at,
    }));
  }
}
