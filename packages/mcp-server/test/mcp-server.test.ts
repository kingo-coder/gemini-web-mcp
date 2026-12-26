import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { GeminiBrokerServer } from "@gemini-web-mcp/broker";
import { parseGeminiTarget } from "@gemini-web-mcp/protocol";
import { createGeminiMcpServer } from "../src/server.js";

const TEST_TOKEN = "b".repeat(64);

function connectMockExtension(port: number): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/extension?token=${TEST_TOKEN}`, {
      headers: { origin: "chrome-extension://mocktestid" },
    });
    ws.once("open", () => {
      ws.send(
        JSON.stringify({
          type: "hello",
          role: "extension",
          version: "0.1.0",
          paused: false,
          activeTabs: [
            {
              tabId: 10,
              url: "https://gemini.google.com/notebook/706377f9-ec81-4cc3-acc0-c00901a255e6",
              title: "Survey of AI",
              projectId: "706377f9-ec81-4cc3-acc0-c00901a255e6",
              inGroup: true,
            },
          ],
        }),
      );
      resolve(ws);
    });
    ws.once("error", reject);
  });
}

describe("gemini-web-mcp end-to-end (MCP Client <-> Broker <-> Mock Extension)", () => {
  let broker: GeminiBrokerServer;
  let ext: WebSocket;
  let port: number;

  beforeEach(async () => {
    broker = new GeminiBrokerServer({
      port: 0,
      host: "127.0.0.1",
      token: TEST_TOKEN,
      requestTimeoutMs: 5000,
    });
    const bound = await broker.start();
    port = bound.port;
    ext = await connectMockExtension(port);

    ext.on("message", (raw) => {
      const msg = JSON.parse(raw.toString("utf8"));
      if (msg.type !== "rpc_request") return;

      if (msg.method === "list_chats") {
        ext.send(
          JSON.stringify({
            type: "rpc_response",
            id: msg.id,
            ok: true,
            result: {
              url: "https://gemini.google.com/notebook/706377f9-ec81-4cc3-acc0-c00901a255e6",
              project: {
                id: "706377f9-ec81-4cc3-acc0-c00901a255e6",
                title: "Survey of AI",
                url: "https://gemini.google.com/notebook/706377f9-ec81-4cc3-acc0-c00901a255e6",
              },
              projects: [],
              chats: [
                {
                  chatId: "25eb40a88ef9db1f",
                  title: "MDP Simulation Lab",
                  url: "https://gemini.google.com/app/25eb40a88ef9db1f",
                  timestamp: "Dec 19",
                  projectId: "706377f9-ec81-4cc3-acc0-c00901a255e6",
                },
              ],
            },
          }),
        );
        return;
      }

      if (msg.method === "read_history") {
        ext.send(
          JSON.stringify({
            type: "rpc_response",
            id: msg.id,
            ok: true,
            result: {
              chatId: msg.params.target.chatId ?? "25eb40a88ef9db1f",
              url: "https://gemini.google.com/app/25eb40a88ef9db1f",
              title: "MDP Simulation Lab",
              parentProject: {
                id: "706377f9-ec81-4cc3-acc0-c00901a255e6",
                title: "Survey of AI",
                url: "https://gemini.google.com/notebook/706377f9-ec81-4cc3-acc0-c00901a255e6",
              },
              turns: [
                {
                  id: "t1",
                  index: 0,
                  role: "user",
                  markdown: "Explain Bellman optimality",
                  citations: [],
                  attachments: [],
                },
                {
                  id: "t1",
                  index: 1,
                  role: "model",
                  markdown: "**Bellman optimality** characterizes optimal value functions.",
                  citations: ["lecture5.pdf"],
                  attachments: [],
                },
              ],
              totalRenderedTurns: 2,
              hydratedToTop: true,
            },
          }),
        );
        return;
      }

      if (msg.method === "send_prompt") {
        ext.send(
          JSON.stringify({
            type: "rpc_response",
            id: msg.id,
            ok: true,
            result: {
              replyMarkdown: `Gemini says: received "${msg.params.prompt}"`,
              citations: [],
              chatId: "newchat12345678",
              url: "https://gemini.google.com/app/newchat12345678",
              title: "New Project Thread",
              parentProject: {
                id: "706377f9-ec81-4cc3-acc0-c00901a255e6",
                title: "Survey of AI",
                url: "https://gemini.google.com/notebook/706377f9-ec81-4cc3-acc0-c00901a255e6",
              },
              turnIndex: 1,
              durationMs: 42,
            },
          }),
        );
      }
    });
  });

  afterEach(async () => {
    ext.close();
    await broker.stop();
  });

  it("supports project scoping: lists project chats, reads history resource, enforces scope, and starts new chat", async () => {
    const projectUrl =
      "https://gemini.google.com/notebook/706377f9-ec81-4cc3-acc0-c00901a255e6";
    const { server, broker: brokerClient } = createGeminiMcpServer({
      pinnedTarget: parseGeminiTarget(projectUrl),
      allowUnscoped: false,
      timeoutMs: 5000,
      brokerHost: "127.0.0.1",
      brokerPort: port,
      brokerToken: TEST_TOKEN,
      noAutoSpawn: true,
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test-agent", version: "1.0.0" });

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      // 1. Check bridge status
      const statusRes = await client.callTool({ name: "get_bridge_status", arguments: {} });
      const statusJson = JSON.parse((statusRes.content as any)[0].text);
      expect(statusJson.bridge.extensionConnected).toBe(true);
      expect(statusJson.scope.pinnedTarget.projectId).toBe(
        "706377f9-ec81-4cc3-acc0-c00901a255e6",
      );

      // 2. List project chats (registers 25eb40a88ef9db1f into allowed scope)
      const listRes = await client.callTool({ name: "list_chats", arguments: {} });
      const listJson = JSON.parse((listRes.content as any)[0].text);
      expect(listJson.chats).toHaveLength(1);
      expect(listJson.chats[0].chatId).toBe("25eb40a88ef9db1f");

      // 3. Enforce scope violation for an unrelated chat ID
      const blocked = await client.callTool({
        name: "read_chat_history",
        arguments: { target: "99891998f8f123b2" },
      });
      expect(blocked.isError).toBe(true);
      expect((blocked.content as any)[0].text).toContain("SCOPE_VIOLATION");

      // 4. Read allowed project chat via MCP Resource Template
      const resourceRes = await client.readResource({
        uri: "gemini://chats/25eb40a88ef9db1f/history",
      });
      const md = (resourceRes.contents[0] as any).text as string;
      expect(md).toContain("# MDP Simulation Lab");
      expect(md).toContain("**Bellman optimality**");
      expect(md).toContain("lecture5.pdf");

      // 5. Ask Gemini inside the project -> creates new thread and returns Markdown
      const askRes = await client.callTool({
        name: "ask_gemini",
        arguments: { prompt: "Compare Q-learning vs SARSA" },
      });
      expect(askRes.isError).toBeFalsy();
      expect((askRes.content as any)[0].text).toContain("Compare Q-learning vs SARSA");
      const meta = JSON.parse((askRes.content as any)[1].text);
      expect(meta.chatId).toBe("newchat12345678");
    } finally {
      await client.close();
      brokerClient.close();
    }
  });
});
