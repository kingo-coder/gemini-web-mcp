import crypto from "node:crypto";
import WebSocket, { type RawData } from "ws";
import {
  BridgeRpcError,
  WireMessageSchema,
  type BridgeStatus,
  type ListChatsParams,
  type ListChatsResult,
  type OpenTargetParams,
  type OpenTargetResult,
  type ReadHistoryParams,
  type ReadHistoryResult,
  type RpcMethod,
  type RpcRequest,
  type SendPromptParams,
  type SendPromptResult,
} from "@gemini-web-mcp/protocol";
import { ensureBrokerRunning, loadOrCreateToken } from "@gemini-web-mcp/broker";

export interface BrokerClientOptions {
  host: string;
  port: number;
  token?: string;
  noAutoSpawn?: boolean;
  defaultTimeoutMs: number;
}

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export class BrokerClient {
  private readonly options: BrokerClientOptions;
  private ws: WebSocket | null = null;
  private connecting: Promise<WebSocket> | null = null;
  private readonly pending = new Map<string, PendingCall>();

  constructor(options: BrokerClientOptions) {
    this.options = options;
  }

  async sendPrompt(params: SendPromptParams): Promise<SendPromptResult> {
    return (await this.call(
      "send_prompt",
      params,
      (params.timeoutMs ?? this.options.defaultTimeoutMs) + 10_000,
    )) as SendPromptResult;
  }

  async readHistory(params: ReadHistoryParams): Promise<ReadHistoryResult> {
    return (await this.call("read_history", params, 60_000)) as ReadHistoryResult;
  }

  async listChats(params: ListChatsParams = {}): Promise<ListChatsResult> {
    return (await this.call("list_chats", params, 30_000)) as ListChatsResult;
  }

  async openTarget(params: OpenTargetParams): Promise<OpenTargetResult> {
    return (await this.call("open_target", params, 30_000)) as OpenTargetResult;
  }

  async getStatus(): Promise<BridgeStatus> {
    return (await this.call("get_status", {}, 10_000)) as BridgeStatus;
  }

  close(): void {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new BridgeRpcError("EXTENSION_DISCONNECTED", "Broker client closed"));
      this.pending.delete(id);
    }
    this.ws?.close();
    this.ws = null;
  }

  private async call(method: RpcMethod, params: unknown, timeoutMs: number): Promise<unknown> {
    const ws = await this.getSocket();
    const id = crypto.randomUUID();

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new BridgeRpcError(
            "GENERATION_TIMEOUT",
            `Broker RPC "${method}" timed out after ${timeoutMs}ms`,
          ),
        );
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      ws.send(
        JSON.stringify({
          type: "rpc_request",
          id,
          method,
          params,
        } satisfies RpcRequest),
        (err) => {
          if (err) {
            clearTimeout(timer);
            this.pending.delete(id);
            reject(err);
          }
        },
      );
    });
  }

  private async getSocket(): Promise<WebSocket> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return this.ws;
    }
    if (this.connecting) {
      return this.connecting;
    }

    this.connecting = this.connectInternal().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async connectInternal(): Promise<WebSocket> {
    let host = this.options.host;
    let port = this.options.port;
    let token = this.options.token;

    if (!this.options.noAutoSpawn) {
      const info = await ensureBrokerRunning({ host, port });
      host = info.host;
      port = info.port;
      token = token ?? info.token;
    } else {
      token = token ?? loadOrCreateToken();
    }

    return new Promise<WebSocket>((resolve, reject) => {
      const ws = new WebSocket(`ws://${host}:${port}/client`, {
        headers: {
          authorization: `Bearer ${token}`,
        },
      });

      ws.once("open", () => {
        this.ws = ws;
        ws.on("message", (raw) => this.handleMessage(raw));
        ws.on("close", () => {
          if (this.ws === ws) {
            this.ws = null;
          }
          for (const [id, entry] of this.pending.entries()) {
            clearTimeout(entry.timer);
            entry.reject(
              new BridgeRpcError("EXTENSION_DISCONNECTED", "Disconnected from local broker"),
            );
            this.pending.delete(id);
          }
        });
        resolve(ws);
      });

      ws.once("error", (err) => {
        reject(err);
      });
    });
  }

  private handleMessage(raw: RawData): void {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw.toString("utf8"));
    } catch {
      return;
    }
    const parsed = WireMessageSchema.safeParse(parsedJson);
    if (!parsed.success || parsed.data.type !== "rpc_response") {
      return;
    }
    const msg = parsed.data;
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
          msg.error?.message ?? "Unknown broker error",
          msg.error?.details,
        ),
      );
    }
  }
}
