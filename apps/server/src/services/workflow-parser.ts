import { parse as parseYaml } from "yaml";
import type { ReleaseWorkflow, WorkflowInput } from "@ghorbit/shared";

const CANDIDATE_WORKFLOW_REGEX = /(release|publish|deploy|drafter|promote|tag|build)/i;

const VALID_INPUT_TYPES = new Set<WorkflowInput["type"]>([
  "string",
  "boolean",
  "choice",
  "environment",
  "number",
]);

export function isCandidateReleaseWorkflow(fileName: string): boolean {
  return CANDIDATE_WORKFLOW_REGEX.test(fileName);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringifyDefault(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "boolean" || typeof value === "number") {
    return String(value);
  }
  return null;
}

function extractWorkflowDispatch(doc: Record<string, unknown>): {
  hasDispatch: boolean;
  inputs: Record<string, unknown> | null;
} {
  // YAML 1.1 parsers occasionally turn bare `on:` into boolean key `true`.
  const trigger = doc.on ?? doc["true"];
  if (trigger === undefined || trigger === null) {
    return { hasDispatch: false, inputs: null };
  }

  if (typeof trigger === "string") {
    return { hasDispatch: trigger === "workflow_dispatch", inputs: null };
  }

  if (Array.isArray(trigger)) {
    const found = trigger.some((entry) => entry === "workflow_dispatch");
    return { hasDispatch: found, inputs: null };
  }

  if (isRecord(trigger) && "workflow_dispatch" in trigger) {
    const dispatchConfig = trigger.workflow_dispatch;
    if (dispatchConfig === null || dispatchConfig === undefined) {
      return { hasDispatch: true, inputs: null };
    }
    if (isRecord(dispatchConfig)) {
      return {
        hasDispatch: true,
        inputs: isRecord(dispatchConfig.inputs) ? dispatchConfig.inputs : null,
      };
    }
    return { hasDispatch: true, inputs: null };
  }

  return { hasDispatch: false, inputs: null };
}

function parseInput(name: string, raw: unknown): WorkflowInput {
  if (!isRecord(raw)) {
    return {
      name,
      description: "",
      required: false,
      type: "string",
      defaultValue: null,
      options: [],
    };
  }

  const rawType = typeof raw.type === "string" ? raw.type : "string";
  const type: WorkflowInput["type"] = VALID_INPUT_TYPES.has(rawType as WorkflowInput["type"])
    ? (rawType as WorkflowInput["type"])
    : "string";

  const options = Array.isArray(raw.options)
    ? raw.options
        .filter((opt): opt is string | number | boolean =>
          typeof opt === "string" || typeof opt === "number" || typeof opt === "boolean",
        )
        .map((opt) => String(opt))
    : [];

  return {
    name,
    description: typeof raw.description === "string" ? raw.description : "",
    required: raw.required === true,
    type,
    defaultValue: stringifyDefault(raw.default),
    options,
  };
}

export function parseReleaseWorkflowYaml(
  repoName: string,
  fileName: string,
  path: string,
  htmlUrl: string,
  content: string,
): ReleaseWorkflow | null {
  let parsed: unknown;
  try {
    parsed = parseYaml(content);
  } catch {
    return null;
  }

  if (!isRecord(parsed)) {
    return null;
  }

  const { hasDispatch, inputs: rawInputs } = extractWorkflowDispatch(parsed);
  if (!hasDispatch) {
    return null;
  }

  const inputs: WorkflowInput[] = [];
  if (rawInputs) {
    for (const [inputName, inputDef] of Object.entries(rawInputs)) {
      inputs.push(parseInput(inputName, inputDef));
    }
  }

  const name =
    typeof parsed.name === "string" && parsed.name.trim().length > 0
      ? parsed.name.trim()
      : fileName;

  return {
    repoName,
    fileName,
    path,
    name,
    url: htmlUrl,
    inputs,
  };
}
