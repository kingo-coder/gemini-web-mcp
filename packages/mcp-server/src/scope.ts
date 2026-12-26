import {
  BridgeRpcError,
  buildTargetUrl,
  parseGeminiTarget,
  type ConversationTurn,
  type GeminiTarget,
  type ProjectRef,
} from "@gemini-web-mcp/protocol";
import type { McpServerConfig } from "./config.js";

/**
 * Tracks active session resolution & scope enforcement across tool/resource calls.
 */
export class SessionScopeManager {
  readonly config: McpServerConfig;
  private activeTarget: GeminiTarget;
  private detectedParentProject?: ProjectRef;
  private readonly allowedProjectChatIds = new Set<string>();

  constructor(config: McpServerConfig) {
    this.config = config;
    this.activeTarget =
      config.pinnedTarget ??
      (config.projectManifest?.chats[0]
        ? parseGeminiTarget(
            config.projectManifest.chats[0].url ?? config.projectManifest.chats[0].chatId,
            { accountIndex: config.accountIndex },
          )
        : {
            kind: "new_chat",
            ...(config.accountIndex !== undefined ? { accountIndex: config.accountIndex } : {}),
          });

    if (config.projectManifest) {
      for (const c of config.projectManifest.chats) {
        this.allowedProjectChatIds.add(c.chatId);
      }
    }
  }

  getActiveTarget(): GeminiTarget {
    return this.activeTarget;
  }

  getDetectedParentProject(): ProjectRef | undefined {
    return this.detectedParentProject;
  }

  /**
   * Records discovered chat IDs belonging to the pinned project (from list_chats or start_new_chat).
   */
  registerProjectChats(chatIds: string[]): void {
    for (const id of chatIds) {
      if (id) this.allowedProjectChatIds.add(id);
    }
  }

  /**
   * Updates active session binding when a fresh chat or project prompt mints a new /app/<chatId>.
   */
  recordResolvedSession(chatId?: string, parentProject?: ProjectRef): void {
    if (parentProject) {
      this.detectedParentProject = parentProject;
    }
    if (!chatId) return;

    if (
      this.config.pinnedTarget?.kind === "project" ||
      this.config.projectManifest !== undefined
    ) {
      this.allowedProjectChatIds.add(chatId);
    }

    if (this.activeTarget.kind === "new_chat") {
      this.activeTarget = {
        kind: "chat",
        chatId,
        ...(this.config.accountIndex !== undefined
          ? { accountIndex: this.config.accountIndex }
          : {}),
      };
    }
  }

  /**
   * Resolves an optional user/agent-supplied target override and validates it
   * against this MCP server's configured session/project scope.
   */
  resolveTarget(override?: string): GeminiTarget {
    if (!override || !override.trim()) {
      return this.activeTarget;
    }

    // Check manifest aliases first (e.g. "architecture" -> chatId)
    if (this.config.projectManifest) {
      const byAlias = this.config.projectManifest.chats.find(
        (c) => c.alias === override.trim() || c.chatId === override.trim(),
      );
      if (byAlias) {
        return parseGeminiTarget(byAlias.url ?? byAlias.chatId, {
          accountIndex: this.config.accountIndex,
        });
      }
    }

    const candidate = parseGeminiTarget(override, {
      accountIndex: this.config.accountIndex,
    });

    if (this.config.allowUnscoped) {
      return candidate;
    }

    // Single-chat pin: only allow the pinned chatId
    if (
      this.config.pinnedTarget?.kind === "chat" ||
      this.config.pinnedTarget?.kind === "project_chat"
    ) {
      const pinnedId = this.config.pinnedTarget.chatId;
      if (
        (candidate.kind === "chat" || candidate.kind === "project_chat") &&
        candidate.chatId === pinnedId
      ) {
        return candidate;
      }
      throw new BridgeRpcError(
        "SCOPE_VIOLATION",
        `This MCP server is pinned to chat "${pinnedId}". Pass --allow-unscoped to access other chats.`,
      );
    }

    // Native Project / Notebook pin: allow the project itself or chats inside it
    if (this.config.pinnedTarget?.kind === "project") {
      const pinnedProjectId = this.config.pinnedTarget.projectId;
      if (candidate.kind === "project" && candidate.projectId === pinnedProjectId) {
        return candidate;
      }
      if (candidate.kind === "project_chat" && candidate.projectId === pinnedProjectId) {
        return candidate;
      }
      if (candidate.kind === "chat") {
        // If we haven't listed project chats yet or chatId is known in this project, allow it
        // (and verify parentProject when history is fetched)
        if (this.allowedProjectChatIds.size === 0 || this.allowedProjectChatIds.has(candidate.chatId)) {
          return candidate;
        }
        throw new BridgeRpcError(
          "SCOPE_VIOLATION",
          `Chat "${candidate.chatId}" is not in pinned project "${pinnedProjectId}". Call list_chats first or pass --allow-unscoped.`,
        );
      }
      throw new BridgeRpcError(
        "SCOPE_VIOLATION",
        `This MCP server is pinned to project "${pinnedProjectId}".`,
      );
    }

    // Manifest-only pin: only chats listed in manifest (or newly created during this session)
    if (this.config.projectManifest) {
      if (candidate.kind === "chat" && this.allowedProjectChatIds.has(candidate.chatId)) {
        return candidate;
      }
      throw new BridgeRpcError(
        "SCOPE_VIOLATION",
        `Target "${override}" is not listed in project manifest "${this.config.projectManifest.name}".`,
      );
    }

    return candidate;
  }

  /**
   * Computes the target for starting a brand-new chat (inside pinned project if applicable).
   */
  resolveNewChatTarget(): GeminiTarget {
    if (this.config.pinnedTarget?.kind === "project") {
      return this.config.pinnedTarget;
    }
    if (this.config.projectManifest?.projectUrl) {
      return parseGeminiTarget(this.config.projectManifest.projectUrl, {
        accountIndex: this.config.accountIndex,
      });
    }
    if (!this.config.allowUnscoped && this.config.pinnedTarget?.kind === "chat") {
      throw new BridgeRpcError(
        "SCOPE_VIOLATION",
        `Cannot start a new chat while pinned to single chat "${this.config.pinnedTarget.chatId}". Pass --allow-unscoped to enable new chats.`,
      );
    }
    return {
      kind: "new_chat",
      ...(this.config.accountIndex !== undefined ? { accountIndex: this.config.accountIndex } : {}),
    };
  }

  describeScope(): Record<string, unknown> {
    return {
      pinnedTarget: this.config.pinnedTarget ?? null,
      activeTarget: this.activeTarget,
      activeUrl: buildTargetUrl(this.activeTarget),
      projectManifest: this.config.projectManifest
        ? {
            name: this.config.projectManifest.name,
            chatCount: this.config.projectManifest.chats.length,
          }
        : null,
      detectedParentProject: this.detectedParentProject ?? null,
      defaultSkill: this.config.defaultSkill ?? null,
      allowUnscoped: this.config.allowUnscoped,
    };
  }
}

/**
 * Formats structured conversation turns into a readable Markdown transcript for MCP Resources.
 */
export function formatTurnsAsMarkdown(
  title: string | undefined,
  url: string,
  turns: ConversationTurn[],
  parentProject?: ProjectRef,
): string {
  const lines: string[] = [];
  lines.push(`# ${title || "Gemini Conversation"}`);
  lines.push("");
  lines.push(`- **URL**: ${url}`);
  if (parentProject) {
    lines.push(`- **Project**: ${parentProject.title} (${parentProject.url})`);
  }
  lines.push(`- **Turns**: ${turns.length}`);
  lines.push("");

  for (const turn of turns) {
    const heading = turn.role === "user" ? "## User" : "## Gemini";
    lines.push(heading);
    lines.push("");
    if (turn.attachments.length > 0) {
      for (const att of turn.attachments) {
        const dur = att.duration ? ` (${att.duration})` : "";
        lines.push(`> *Attachment [${att.kind}]: ${att.label}${dur}*`);
      }
      lines.push("");
    }
    if (turn.thinking) {
      lines.push("<details><summary>Thinking</summary>");
      lines.push("");
      lines.push(turn.thinking);
      lines.push("");
      lines.push("</details>");
      lines.push("");
    }
    lines.push(turn.markdown);
    if (turn.citations.length > 0) {
      lines.push("");
      lines.push(`*Citations: ${turn.citations.join(", ")}*`);
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd() + "\n";
}
