import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { BridgeRpcError, buildTargetUrl } from "@gemini-web-mcp/protocol";
import type { BrokerClient } from "./broker-client.js";
import type { SessionScopeManager } from "./scope.js";

function formatToolError(err: unknown) {
  const code = err instanceof BridgeRpcError ? err.code : "INTERNAL_ERROR";
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ error: { code, message } }, null, 2),
      },
    ],
  };
}

export function registerGeminiTools(
  server: McpServer,
  broker: BrokerClient,
  scope: SessionScopeManager,
): void {
  server.registerTool(
    "ask_gemini",
    {
      title: "Ask Gemini",
      description:
        "Send a prompt directly into a live Gemini web session (without API keys) via the user's signed-in Chrome browser, wait for Gemini to finish generating, and return the response in clean Markdown along with the resolved session URL/chatId.",
      inputSchema: {
        prompt: z.string().min(1).describe("The message to type and send to Gemini."),
        target: z
          .string()
          .optional()
          .describe(
            "Optional Gemini chat URL, chat ID, manifest alias, or project URL within this server's allowed scope. Defaults to the configured/active session.",
          ),
        skill: z
          .string()
          .optional()
          .describe(
            "Optional Gemini /skill name to invoke with this prompt (e.g., 'code-review').",
          ),
        timeoutMs: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Optional timeout in milliseconds to wait for Gemini's response."),
      },
    },
    async ({ prompt, target, skill, timeoutMs }) => {
      try {
        const resolved = scope.resolveTarget(target);
        const effectiveSkill = skill ?? scope.config.defaultSkill;
        const result = await broker.sendPrompt({
          target: resolved,
          prompt,
          ...(effectiveSkill ? { skill: effectiveSkill } : {}),
          timeoutMs: timeoutMs ?? scope.config.timeoutMs,
        });

        scope.recordResolvedSession(result.chatId, result.parentProject);

        return {
          content: [
            {
              type: "text",
              text: result.replyMarkdown,
            },
            {
              type: "text",
              text: JSON.stringify(
                {
                  chatId: result.chatId,
                  url: result.url,
                  title: result.title,
                  parentProject: result.parentProject,
                  turnIndex: result.turnIndex,
                  durationMs: result.durationMs,
                  citations: result.citations,
                  ...(result.thinking ? { thinking: result.thinking } : {}),
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "read_chat_history",
    {
      title: "Read Gemini Chat History",
      description:
        "Retrieve conversation history from a Gemini chat session as structured Markdown turns. Supports fast recent-turn reads (lastN) or full scroll-up hydration (fullHistory: true).",
      inputSchema: {
        target: z
          .string()
          .optional()
          .describe("Optional chat URL, chat ID, or manifest alias within allowed scope."),
        lastN: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Return only the last N turns (fast path skips scroll-up if already rendered)."),
        fullHistory: z
          .boolean()
          .optional()
          .describe("Scroll to the top of Gemini's infinite scroller to hydrate older lazy-loaded turns."),
        maxScrollSteps: z
          .number()
          .int()
          .positive()
          .max(100)
          .optional()
          .describe("Safety limit on scroll-up iterations during fullHistory hydration (default 20)."),
      },
    },
    async ({ target, lastN, fullHistory, maxScrollSteps }) => {
      try {
        const resolved = scope.resolveTarget(target);
        const result = await broker.readHistory({
          target: resolved,
          ...(lastN !== undefined ? { lastN } : {}),
          ...(fullHistory !== undefined ? { fullHistory } : {}),
          ...(maxScrollSteps !== undefined ? { maxScrollSteps } : {}),
        });

        // If pinned to a native project, validate that an uncached chat actually belongs to it
        if (
          !scope.config.allowUnscoped &&
          scope.config.pinnedTarget?.kind === "project" &&
          result.parentProject &&
          result.parentProject.id !== scope.config.pinnedTarget.projectId
        ) {
          throw new BridgeRpcError(
            "SCOPE_VIOLATION",
            `Chat "${result.chatId ?? result.url}" belongs to project "${result.parentProject.title}" (${result.parentProject.id}), not pinned project "${scope.config.pinnedTarget.projectId}".`,
          );
        }

        scope.recordResolvedSession(result.chatId, result.parentProject);

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
            },
          ],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "list_chats",
    {
      title: "List Gemini Chats & Projects",
      description:
        "List chats belonging to the configured Gemini Project/Notebook (or manifest), or list recent standalone chats and projects visible in Gemini's sidebar when unscoped.",
      inputSchema: {
        project: z
          .string()
          .optional()
          .describe("Optional Gemini Project/Notebook URL to inspect (must be within allowed scope)."),
      },
    },
    async ({ project }) => {
      try {
        // If manifest-only without a live projectUrl, return manifest chats directly
        if (
          scope.config.projectManifest &&
          !scope.config.projectManifest.projectUrl &&
          !project
        ) {
          const chats = scope.config.projectManifest.chats.map((c) => ({
            chatId: c.chatId,
            title: c.alias ?? c.chatId,
            url:
              c.url ??
              buildTargetUrl({
                kind: "chat",
                chatId: c.chatId,
                ...(scope.config.accountIndex !== undefined
                  ? { accountIndex: scope.config.accountIndex }
                  : {}),
              }),
          }));
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  {
                    manifest: scope.config.projectManifest.name,
                    chats,
                  },
                  null,
                  2,
                ),
              },
            ],
          };
        }

        const target = project
          ? scope.resolveTarget(project)
          : scope.config.pinnedTarget?.kind === "project"
            ? scope.config.pinnedTarget
            : scope.getActiveTarget();

        const result = await broker.listChats({ target });
        if (scope.config.pinnedTarget?.kind === "project") {
          scope.registerProjectChats(result.chats.map((c) => c.chatId));
        }

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
            },
          ],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "start_new_chat",
    {
      title: "Start New Gemini Chat",
      description:
        "Open a brand-new Gemini chat (inside the pinned Project/Notebook if one is configured) and optionally send an initial prompt, returning the newly created chatId and URL.",
      inputSchema: {
        prompt: z
          .string()
          .min(1)
          .optional()
          .describe("Optional first prompt to send immediately in the new chat."),
        skill: z.string().optional().describe("Optional Gemini /skill name to invoke."),
        timeoutMs: z.number().int().positive().optional(),
      },
    },
    async ({ prompt, skill, timeoutMs }) => {
      try {
        const newTarget = scope.resolveNewChatTarget();
        if (prompt) {
          const effectiveSkill = skill ?? scope.config.defaultSkill;
          const result = await broker.sendPrompt({
            target: newTarget,
            prompt,
            ...(effectiveSkill ? { skill: effectiveSkill } : {}),
            timeoutMs: timeoutMs ?? scope.config.timeoutMs,
            newTab: true,
          });
          scope.recordResolvedSession(result.chatId, result.parentProject);
          return {
            content: [
              { type: "text", text: result.replyMarkdown },
              {
                type: "text",
                text: JSON.stringify(
                  {
                    chatId: result.chatId,
                    url: result.url,
                    parentProject: result.parentProject,
                    citations: result.citations,
                  },
                  null,
                  2,
                ),
              },
            ],
          };
        }

        const opened = await broker.openTarget({ target: newTarget });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(opened, null, 2),
            },
          ],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "get_bridge_status",
    {
      title: "Get Gemini Bridge Status",
      description:
        "Check whether the Chrome Tab-Bridge extension is connected, whether automation is paused, which Gemini tabs are active in the MCP tab group, and what scope this MCP server is bound to.",
      inputSchema: {},
    },
    async () => {
      try {
        const status = await broker.getStatus();
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  bridge: status,
                  scope: scope.describeScope(),
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );
}
