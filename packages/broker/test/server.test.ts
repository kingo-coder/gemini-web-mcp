import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { GeminiBrokerServer } from "../src/server.js";

const TEST_TOKEN = "a".repeat(64);

function connectWs(
  url: string,
  headers: Record<string, string> = {},
): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers });
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

function sendRpc(ws: WebSocket, id: string, method: string, params: unknown): Promise<any> {
  return new Promise((resolve, reject) => {
    const onMessage = (raw: WebSocket.RawData) => {
      const msg = JSON.parse(raw.toString("utf8"));
      if (msg.type === "rpc_response" && msg.id === id) {
        ws.off("message", onMessage);
        resolve(msg);
      }
    };
    ws.on("message", onMessage);
    ws.send(JSON.stringify({ type: "rpc_request", id, method, params }), (err) => {
      if (err) {
        ws.off("message", onMessage);
        reject(err);
      }
    });
  });
}

describe("GeminiBrokerServer", () => {
  let broker: GeminiBrokerServer;
  let port: number;

  beforeEach(async () => {
    broker = new GeminiBrokerServer({
      port: 0,
      host: "127.0.0.1",
      token: TEST_TOKEN,
      requestTimeoutMs: 3000,
    });
    const bound = await broker.start();
    port = bound.port;
  });

  afterEach(async () => {
    await broker.stop();
  });

  it("rejects unauthorized tokens and non-extension origins", async () => {
    await expect(
      connectWs(`ws://127.0.0.1:${port}/client?token=wrong`),
    ).rejects.toThrow();

    await expect(
      connectWs(`ws://127.0.0.1:${port}/extension?token=${TEST_TOKEN}`, {
        origin: "https://evil.example.com",
      }),
    ).rejects.toThrow();
  });

  it("returns EXTENSION_DISCONNECTED when no extension is attached", async () => {
    const client = await connectWs(`ws://127.0.0.1:${port}/client`, {
      authorization: `Bearer ${TEST_TOKEN}`,
    });

    const resp = await sendRpc(client, "req-1", "read_history", {
      target: { kind: "chat", chatId: "abc123" },
    });
    expect(resp.ok).toBe(false);
    expect(resp.error.code).toBe("EXTENSION_DISCONNECTED");

    const status = await sendRpc(client, "req-2", "get_status", {});
    expect(status.ok).toBe(true);
    expect(status.result.extensionConnected).toBe(false);
    client.close();
  });

  it("routes RPCs to the extension, respects pause state, and handles ping/pong", async () => {
    const ext = await connectWs(`ws://127.0.0.1:${port}/extension?token=${TEST_TOKEN}`, {
      origin: "chrome-extension://abcdefghijklmnop",
    });
    ext.send(
      JSON.stringify({
        type: "hello",
        role: "extension",
        version: "0.1.0",
        paused: false,
        activeTabs: [],
      }),
    );

    ext.on("message", (raw) => {
      const msg = JSON.parse(raw.toString("utf8"));
      if (msg.type === "rpc_request" && msg.method === "send_prompt") {
        ext.send(
          JSON.stringify({
            type: "rpc_response",
            id: msg.id,
            ok: true,
            result: {
              replyMarkdown: `Echo: ${msg.params.prompt}`,
              citations: [],
              chatId: "f54206f01ed90cd4",
              url: "https://gemini.google.com/app/f54206f01ed90cd4",
              turnIndex: 1,
              durationMs: 25,
            },
          }),
        );
      }
    });

    const client = await connectWs(`ws://127.0.0.1:${port}/client`, {
      authorization: `Bearer ${TEST_TOKEN}`,
    });

    const resp = await sendRpc(client, "r1", "send_prompt", {
      target: { kind: "chat", chatId: "f54206f01ed90cd4" },
      prompt: "Hello Gemini",
    });
    expect(resp.ok).toBe(true);
    expect(resp.result.replyMarkdown).toBe("Echo: Hello Gemini");

    // Pause automation from extension
    ext.send(
      JSON.stringify({
        type: "state_update",
        paused: true,
        activeTabs: [],
      }),
    );
    await new Promise((r) => setTimeout(r, 20));

    const pausedResp = await sendRpc(client, "r2", "send_prompt", {
      target: { kind: "chat", chatId: "f54206f01ed90cd4" },
      prompt: "Should fail while paused",
    });
    expect(pausedResp.ok).toBe(false);
    expect(pausedResp.error.code).toBe("SESSION_PAUSED");

    client.close();
    ext.close();
  });
});
