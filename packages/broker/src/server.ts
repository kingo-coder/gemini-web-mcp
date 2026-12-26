import crypto from "node:crypto";
import http from "node:http";
import { WebSocketServer, WebSocket, type RawData } from "ws";
import {
  BridgeRpcError,
  DEFAULT_BROKER_PORT,
  DEFAULT_REQUEST_TIMEOUT_MS,
  SendPromptParamsSchema,
  ReadHistoryParamsSchema,
  ListChatsParamsSchema,
  OpenTargetParamsSchema,
  WireMessageSchema,
  targetLockKey,
  type ActiveTabInfo,
  type BridgeStatus,
  type RpcRequest,
  type RpcResponse,
} from "@gemini-web-mcp/protocol";
import { verifyToken } from "./auth.js";
import { KeyedMutex } from "./locks.js";

export const BROKER_VERSION = "0.1.0";

export interface BrokerServerOptions {
  port?: number;
  host?: string;
  token: string;
  requestTimeoutMs?: number;
  /**
   * When true (default), connections to /extension must include a
   * chrome-extension:// or moz-extension:// Origin header.
   */
  requireExtensionOrigin?: boolean;
  onLog?: (level: "info" | "warn" | "error", msg: string) => void;
}

interface PendingRpc {
  resolve: (result: unknown) => void;
  reject: (error: BridgeRpcError) => void;
  timer: NodeJS.Timeout;
}

export class GeminiBrokerServer {
  private readonly host: string;
  private port: number;
  private readonly token: string;
  private readonly requestTimeoutMs: number;
  private readonly requireExtensionOrigin: boolean;
  private readonly log: (level: "info" | "warn" | "error", msg: string) => void;

  private httpServer: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private extensionSocket: WebSocket | null = null;
  private extensionUserAgent: string | undefined;
  private paused = false;
  private activeTabs: ActiveTabInfo[] = [];

  private readonly clients = new Set<WebSocket>();
  private readonly pending = new Map<string, PendingRpc>();
  private readonly mutex = new KeyedMutex();

  constructor(options: BrokerServerOptions) {
    this.host = options.host ?? "127.0.0.1";
    this.port = options.port ?? DEFAULT_BROKER_PORT;
    this.token = options.token;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.requireExtensionOrigin = options.requireExtensionOrigin ?? true;
    this.log = options.onLog ?? (() => {});
  }

  getPort(): number {
    return this.port;
  }

  getStatus(): BridgeStatus {
    return {
      brokerVersion: BROKER_VERSION,
      extensionConnected:
        this.extensionSocket !== null && this.extensionSocket.readyState === WebSocket.OPEN,
      paused: this.paused,
      ...(this.extensionUserAgent ? { browserUserAgent: this.extensionUserAgent } : {}),
      activeTabs: this.activeTabs,
      activeLocks: this.mutex.activeKeys(),
    };
  }

  async start(): Promise<{ host: string; port: number }> {
    if (this.httpServer) {
      return { host: this.host, port: this.port };
    }

    this.httpServer = http.createServer((req, res) => {
      if (req.url === "/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, ...this.getStatus() }));
        return;
      }
      res.writeHead(404);
      res.end("Not Found");
    });

    this.wss = new WebSocketServer({ noServer: true });

    this.httpServer.on("upgrade", (req, socket, head) => {
      this.handleUpgrade(req, socket, head);
    });

    await new Promise<void>((resolve, reject) => {
      const server = this.httpServer!;
      server.once("error", reject);
      server.listen(this.port, this.host, () => {
        server.off("error", reject);
        const addr = server.address();
        if (addr && typeof addr === "object") {
          this.port = addr.port;
        }
        resolve();
      });
    });

    this.log("info", `Broker listening on ws://${this.host}:${this.port}`);
    return { host: this.host, port: this.port };
  }

  async stop(): Promise<void> {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new BridgeRpcError("EXTENSION_DISCONNECTED", "Broker shutting down"));
      this.pending.delete(id);
    }
    this.extensionSocket?.close(1001, "Broker shutting down");
    this.extensionSocket = null;
    for (const client of this.clients) {
      client.close(1001, "Broker shutting down");
    }
    this.clients.clear();

    if (this.wss) {
      await new Promise<void>((resolve) => this.wss!.close(() => resolve()));
      this.wss = null;
    }
    if (this.httpServer) {
      await new Promise<void>((resolve) => this.httpServer!.close(() => resolve()));
      this.httpServer = null;
    }
  }

  private handleUpgrade(
    req: http.IncomingMessage,
    socket: import("node:stream").Duplex,
    head: Buffer,
  ): void {
    const parsedUrl = new URL(req.url ?? "/", `http://${this.host}:${this.port}`);
    const pathname = parsedUrl.pathname;

    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : undefined;
    const queryToken = parsedUrl.searchParams.get("token") ?? undefined;
    const candidateToken = bearerToken ?? queryToken;

    if (!verifyToken(this.token, candidateToken)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    if (pathname === "/extension") {
      if (this.requireExtensionOrigin) {
        const origin = req.headers.origin ?? "";
        const allowedOrigin =
          origin.startsWith("chrome-extension://") ||
          origin.startsWith("moz-extension://") ||
          origin.startsWith("extension://");
        if (!allowedOrigin) {
          socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
      }
      this.wss!.handleUpgrade(req, socket, head, (ws) => {
        this.attachExtension(ws);
      });
      return;
    }

    if (pathname === "/client") {
      this.wss!.handleUpgrade(req, socket, head, (ws) => {
        this.attachClient(ws);
      });
      return;
    }

    socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
    socket.destroy();
  }

  private attachExtension(ws: WebSocket): void {
    if (this.extensionSocket && this.extensionSocket !== ws) {
      this.log("warn", "Replacing previous extension connection");
      this.extensionSocket.close(1000, "Replaced by newer extension connection");
    }
    this.extensionSocket = ws;
    this.log("info", "Chrome extension connected");

    ws.on("message", (raw) => this.handleExtensionMessage(ws, raw));
    ws.on("close", () => {
      if (this.extensionSocket === ws) {
        this.extensionSocket = null;
        this.activeTabs = [];
        this.log("warn", "Chrome extension disconnected");
        for (const [id, entry] of this.pending.entries()) {
          clearTimeout(entry.timer);
          entry.reject(
            new BridgeRpcError(
              "EXTENSION_DISCONNECTED",
              "Chrome extension disconnected while request was in flight",
            ),
          );
          this.pending.delete(id);
        }
      }
    });
  }

  private handleExtensionMessage(ws: WebSocket, raw: RawData): void {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw.toString("utf8"));
    } catch {
      return;
    }
    const parsed = WireMessageSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return;
    }

    const msg = parsed.data;
    switch (msg.type) {
      case "ping":
        ws.send(JSON.stringify({ type: "pong", ts: msg.ts ?? Date.now() }));
        return;
      case "hello":
        this.extensionUserAgent = msg.userAgent;
        this.paused = msg.paused;
        this.activeTabs = msg.activeTabs;
        return;
      case "state_update":
        this.paused = msg.paused;
        this.activeTabs = msg.activeTabs;
        return;
      case "rpc_response": {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        clearTimeout(entry.timer);
        this.pending.delete(msg.id);
        if (msg.ok) {
          entry.resolve(msg.result);
        } else {
          entry.reject(
            new BridgeRpcError(
              msg.error?.code ?? "INTERNAL_ERROR",
              msg.error?.message ?? "Extension returned an unknown error",
              msg.error?.details,
            ),
          );
        }
        return;
      }
      default:
        return;
    }
  }

  private attachClient(ws: WebSocket): void {
    this.clients.add(ws);
    ws.on("message", (raw) => {
      void this.handleClientMessage(ws, raw);
    });
    ws.on("close", () => {
      this.clients.delete(ws);
    });
  }

  private async handleClientMessage(ws: WebSocket, raw: RawData): Promise<void> {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw.toString("utf8"));
    } catch {
      return;
    }
    const parsed = WireMessageSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return;
    }

    const msg = parsed.data;
    if (msg.type === "ping") {
      this.safeSend(ws, { type: "pong", ts: msg.ts ?? Date.now() });
      return;
    }
    if (msg.type !== "rpc_request") {
      return;
    }

    try {
      const result = await this.dispatchRpc(msg);
      this.safeSend(ws, {
        type: "rpc_response",
        id: msg.id,
        ok: true,
        result,
      } satisfies RpcResponse);
    } catch (err) {
      const rpcError =
        err instanceof BridgeRpcError
          ? err
          : new BridgeRpcError(
              "INTERNAL_ERROR",
              err instanceof Error ? err.message : String(err),
            );
      this.safeSend(ws, {
        type: "rpc_response",
        id: msg.id,
        ok: false,
        error: rpcError.toPayload(),
      } satisfies RpcResponse);
    }
  }

  private async dispatchRpc(req: RpcRequest): Promise<unknown> {
    if (req.method === "get_status") {
      return this.getStatus();
    }

    if (!this.extensionSocket || this.extensionSocket.readyState !== WebSocket.OPEN) {
      throw new BridgeRpcError(
        "EXTENSION_DISCONNECTED",
        "Chrome extension is not connected to the local broker. Open Chrome, load the Gemini Tab-Bridge extension, and enter the pairing token.",
      );
    }

    if (this.paused) {
      throw new BridgeRpcError(
        "SESSION_PAUSED",
        "Automation is paused in the Chrome extension popup. Unpause it to resume.",
      );
    }

    const lockKey = this.extractLockKey(req);
    const timeoutMs = this.extractTimeoutMs(req);

    const forward = () => this.forwardToExtension(req.method, req.params, timeoutMs);

    if (lockKey) {
      return this.mutex.runExclusive(lockKey, forward);
    }
    return forward();
  }

  private extractLockKey(req: RpcRequest): string | null {
    if (req.method === "send_prompt") {
      const p = SendPromptParamsSchema.safeParse(req.params);
      if (p.success) return targetLockKey(p.data.target);
    } else if (req.method === "read_history") {
      const p = ReadHistoryParamsSchema.safeParse(req.params);
      if (p.success) return targetLockKey(p.data.target);
    } else if (req.method === "open_target") {
      const p = OpenTargetParamsSchema.safeParse(req.params);
      if (p.success) return targetLockKey(p.data.target);
    } else if (req.method === "list_chats") {
      const p = ListChatsParamsSchema.safeParse(req.params);
      if (p.success && p.data.target) return targetLockKey(p.data.target);
    }
    return null;
  }

  private extractTimeoutMs(req: RpcRequest): number {
    if (req.method === "send_prompt") {
      const p = SendPromptParamsSchema.safeParse(req.params);
      if (p.success && p.data.timeoutMs) {
        return p.data.timeoutMs;
      }
    }
    return this.requestTimeoutMs;
  }

  private forwardToExtension(
    method: RpcRequest["method"],
    params: unknown,
    timeoutMs: number,
  ): Promise<unknown> {
    const ws = this.extensionSocket;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(
        new BridgeRpcError("EXTENSION_DISCONNECTED", "Chrome extension is not connected"),
      );
    }

    const forwardId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(forwardId);
        reject(
          new BridgeRpcError(
            "GENERATION_TIMEOUT",
            `Timed out waiting for Gemini extension response after ${timeoutMs}ms`,
          ),
        );
      }, timeoutMs);

      this.pending.set(forwardId, { resolve, reject, timer });
      ws.send(
        JSON.stringify({
          type: "rpc_request",
          id: forwardId,
          method,
          params,
        } satisfies RpcRequest),
      );
    });
  }

  private safeSend(ws: WebSocket, payload: unknown): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }
}
