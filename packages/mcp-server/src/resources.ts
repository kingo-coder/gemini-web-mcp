import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BrokerClient } from "./broker-client.js";
import { formatTurnsAsMarkdown, type SessionScopeManager } from "./scope.js";

export function registerGeminiResources(
  server: McpServer,
  broker: BrokerClient,
  scope: SessionScopeManager,
): void {
  server.registerResource(
    "session-info",
    "gemini://session/info",
    {
      title: "Gemini Session Info",
      description: "Active target binding (session or project), resolved URL, and bridge connection state.",
      mimeType: "application/json",
    },
    async (uri) => {
      let bridgeStatus: unknown = { extensionConnected: false };
      try {
        bridgeStatus = await broker.getStatus();
      } catch (err) {
        bridgeStatus = {
          extensionConnected: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }

      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                scope: scope.describeScope(),
                bridge: bridgeStatus,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerResource(
    "session-history",
    "gemini://session/history",
    {
      title: "Active Gemini Session History",
      description: "Full Markdown conversation transcript of the active/pinned Gemini chat session.",
      mimeType: "text/markdown",
    },
    async (uri) => {
      const target = scope.getActiveTarget();
      const history = await broker.readHistory({ target, fullHistory: true });
      scope.recordResolvedSession(history.chatId, history.parentProject);

      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/markdown",
            text: formatTurnsAsMarkdown(
              history.title,
              history.url,
              history.turns,
              history.parentProject,
            ),
          },
        ],
      };
    },
  );

  server.registerResource(
    "chats-index",
    "gemini://chats",
    {
      title: "Gemini Chats & Projects Index",
      description: "List of chats inside the pinned project (or recent chats & projects visible in Gemini's sidebar).",
      mimeType: "application/json",
    },
    async (uri) => {
      const target =
        scope.config.pinnedTarget?.kind === "project"
          ? scope.config.pinnedTarget
          : scope.getActiveTarget();
      const list = await broker.listChats({ target });
      if (scope.config.pinnedTarget?.kind === "project") {
        scope.registerProjectChats(list.chats.map((c) => c.chatId));
      }

      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(list, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    "chat-history-by-id",
    new ResourceTemplate("gemini://chats/{chatId}/history", { list: undefined }),
    {
      title: "Gemini Chat History by ID",
      description: "Full Markdown conversation transcript for a specific Gemini chatId within allowed scope.",
      mimeType: "text/markdown",
    },
    async (uri, variables) => {
      const rawChatId = Array.isArray(variables.chatId)
        ? variables.chatId[0]
        : variables.chatId;
      const target = scope.resolveTarget(rawChatId);
      const history = await broker.readHistory({ target, fullHistory: true });
      scope.recordResolvedSession(history.chatId, history.parentProject);

      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/markdown",
            text: formatTurnsAsMarkdown(
              history.title,
              history.url,
              history.turns,
              history.parentProject,
            ),
          },
        ],
      };
    },
  );
}
