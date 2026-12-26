import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_BROKER_PORT,
  DEFAULT_REQUEST_TIMEOUT_MS,
  ProjectManifestSchema,
  parseGeminiTarget,
  type GeminiTarget,
  type ProjectManifest,
} from "@gemini-web-mcp/protocol";

export interface McpServerConfig {
  /** Pinned initial target (chat, project/notebook, or new_chat). Undefined = unscoped. */
  pinnedTarget?: GeminiTarget;
  /** Optional local multi-chat manifest loaded via --project <file.json>. */
  projectManifest?: ProjectManifest;
  /** Default Google account index (/u/N). */
  accountIndex?: number;
  /** Optional Gemini /skill name to prepend to prompts. */
  defaultSkill?: string;
  /** Whether agent calls may access chats outside the pinned target/project. */
  allowUnscoped: boolean;
  /** Max time to wait for Gemini generation (ms). */
  timeoutMs: number;
  /** Local broker host & port. */
  brokerHost: string;
  brokerPort: number;
  /** Optional direct token override (used in tests). */
  brokerToken?: string;
  /** Skip auto-spawning broker daemon (used in tests). */
  noAutoSpawn?: boolean;
}

function getFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1] && !args[idx + 1]!.startsWith("--")) {
    return args[idx + 1];
  }
  const prefix = `${flag}=`;
  const eq = args.find((a) => a.startsWith(prefix));
  if (eq) return eq.slice(prefix.length);
  return undefined;
}

function hasFlag(args: string[], flag: string): boolean {
  return args.includes(flag);
}

export function parseMcpServerConfig(
  args: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): McpServerConfig {
  const accountRaw = getFlagValue(args, "--account") ?? env.GEMINI_ACCOUNT_INDEX;
  let accountIndex =
    accountRaw !== undefined && /^\d+$/.test(accountRaw)
      ? Number.parseInt(accountRaw, 10)
      : undefined;

  const targetRaw =
    getFlagValue(args, "--target") ??
    getFlagValue(args, "--session") ??
    env.GEMINI_TARGET ??
    env.GEMINI_SESSION;

  const projectRaw =
    getFlagValue(args, "--project") ??
    getFlagValue(args, "--notebook") ??
    env.GEMINI_PROJECT;

  let projectManifest: ProjectManifest | undefined;
  let pinnedTarget: GeminiTarget | undefined;

  if (projectRaw) {
    if (projectRaw.startsWith("https://") || projectRaw.startsWith("/")) {
      pinnedTarget = parseGeminiTarget(projectRaw, { accountIndex });
    } else if (fs.existsSync(projectRaw)) {
      const content = fs.readFileSync(path.resolve(projectRaw), "utf8");
      projectManifest = ProjectManifestSchema.parse(JSON.parse(content));
      if (accountIndex === undefined && projectManifest.accountIndex !== undefined) {
        accountIndex = projectManifest.accountIndex;
      }
      if (projectManifest.projectUrl) {
        pinnedTarget = parseGeminiTarget(projectManifest.projectUrl, { accountIndex });
      }
    } else {
      // Treat as a bare notebook/project UUID
      pinnedTarget = {
        kind: "project",
        routePrefix: "notebook",
        projectId: projectRaw.trim(),
        ...(accountIndex !== undefined ? { accountIndex } : {}),
      };
    }
  }

  if (targetRaw) {
    pinnedTarget = parseGeminiTarget(targetRaw, { accountIndex });
  }

  const defaultSkill =
    getFlagValue(args, "--skill") ??
    env.GEMINI_SKILL ??
    projectManifest?.defaultSkill;

  const timeoutRaw = getFlagValue(args, "--timeout") ?? env.GEMINI_MCP_TIMEOUT_MS;
  const timeoutMs =
    timeoutRaw && /^\d+$/.test(timeoutRaw)
      ? Number.parseInt(timeoutRaw, 10)
      : DEFAULT_REQUEST_TIMEOUT_MS;

  const portRaw = getFlagValue(args, "--port") ?? env.GEMINI_MCP_PORT;
  const brokerPort =
    portRaw && /^\d+$/.test(portRaw)
      ? Number.parseInt(portRaw, 10)
      : DEFAULT_BROKER_PORT;

  const allowUnscoped =
    hasFlag(args, "--allow-unscoped") ||
    env.GEMINI_ALLOW_UNSCOPED === "1" ||
    env.GEMINI_ALLOW_UNSCOPED === "true" ||
    (!pinnedTarget && !projectManifest);

  return {
    ...(pinnedTarget ? { pinnedTarget } : {}),
    ...(projectManifest ? { projectManifest } : {}),
    ...(accountIndex !== undefined ? { accountIndex } : {}),
    ...(defaultSkill ? { defaultSkill } : {}),
    allowUnscoped,
    timeoutMs,
    brokerHost: env.GEMINI_MCP_HOST ?? "127.0.0.1",
    brokerPort,
  };
}
