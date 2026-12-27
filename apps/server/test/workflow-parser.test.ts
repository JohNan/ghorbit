import { describe, expect, it } from "vitest";
import {
  isCandidateReleaseWorkflow,
  parseReleaseWorkflowYaml,
} from "../src/services/workflow-parser.js";

describe("workflow-parser", () => {
  it("matches candidate release workflow filenames", () => {
    expect(isCandidateReleaseWorkflow("release.yml")).toBe(true);
    expect(isCandidateReleaseWorkflow("publish-package.yaml")).toBe(true);
    expect(isCandidateReleaseWorkflow("release-drafter.yml")).toBe(true);
    expect(isCandidateReleaseWorkflow("deploy-prod.yml")).toBe(true);
    expect(isCandidateReleaseWorkflow("lint.yml")).toBe(false);
  });

  it("parses typed workflow_dispatch inputs", () => {
    const yaml = `
name: Release Package
on:
  workflow_dispatch:
    inputs:
      channel:
        description: Release channel
        type: choice
        required: true
        default: stable
        options:
          - stable
          - beta
      dry_run:
        description: Skip publish
        type: boolean
        default: false
      version:
        description: Explicit tag
        type: string
      retries:
        description: Retry count
        type: number
        default: 2
      env:
        description: Target environment
        type: environment
`;

    const parsed = parseReleaseWorkflowYaml(
      "sample-web-app",
      "release.yml",
      ".github/workflows/release.yml",
      "https://github.com/octocat/sample-web-app/blob/main/.github/workflows/release.yml",
      yaml,
    );

    expect(parsed).not.toBeNull();
    expect(parsed?.name).toBe("Release Package");
    expect(parsed?.inputs).toEqual([
      {
        name: "channel",
        description: "Release channel",
        required: true,
        type: "choice",
        defaultValue: "stable",
        options: ["stable", "beta"],
      },
      {
        name: "dry_run",
        description: "Skip publish",
        required: false,
        type: "boolean",
        defaultValue: "false",
        options: [],
      },
      {
        name: "version",
        description: "Explicit tag",
        required: false,
        type: "string",
        defaultValue: null,
        options: [],
      },
      {
        name: "retries",
        description: "Retry count",
        required: false,
        type: "number",
        defaultValue: "2",
        options: [],
      },
      {
        name: "env",
        description: "Target environment",
        required: false,
        type: "environment",
        defaultValue: null,
        options: [],
      },
    ]);
  });

  it("supports shorthand string and array workflow_dispatch triggers", () => {
    const shorthand = parseReleaseWorkflowYaml(
      "sample-web-app",
      "release.yml",
      ".github/workflows/release.yml",
      "https://example.com/release.yml",
      "name: Manual\non: workflow_dispatch\n",
    );
    expect(shorthand?.name).toBe("Manual");
    expect(shorthand?.inputs).toEqual([]);

    const arrayTrigger = parseReleaseWorkflowYaml(
      "sample-web-app",
      "publish.yml",
      ".github/workflows/publish.yml",
      "https://example.com/publish.yml",
      "name: Publish\non: [push, workflow_dispatch]\n",
    );
    expect(arrayTrigger?.name).toBe("Publish");
  });

  it("returns null for workflows without workflow_dispatch or invalid YAML", () => {
    const ciOnly = parseReleaseWorkflowYaml(
      "sample-web-app",
      "ci.yml",
      ".github/workflows/ci.yml",
      "https://example.com/ci.yml",
      "name: CI\non:\n  push:\n    branches: [main]\n",
    );
    expect(ciOnly).toBeNull();

    const invalid = parseReleaseWorkflowYaml(
      "sample-web-app",
      "broken.yml",
      ".github/workflows/broken.yml",
      "https://example.com/broken.yml",
      "name: [unclosed",
    );
    expect(invalid).toBeNull();
  });
});
