import {
  BridgeRpcError,
  DEFAULT_BROKER_PORT,
  ListChatsParamsSchema,
  OpenTargetParamsSchema,
  ReadHistoryParamsSchema,
  SendPromptParamsSchema,
  WireMessageSchema,
  extractChatIdFromUrl,
  extractProjectIdFromUrl,
  type RpcRequest,
  type RpcResponse,
  type SelectorOverrides,
} from "@gemini-web-mcp/protocol";
import { listActiveGeminiTabs, resolveOrOpenGeminiTab } from "./tab-manager.js";

const EXTENSION_VERSION = "0.1.0";
const RECONNECT_ALARM_NAME = "gemini-mcp-reconnect";
const KEEPALIVE_INTERVAL_MS = 20_000;

interface StoredConfig {
  brokerPort: number;
  pairingToken: string;
  paused: boolean;
  selectorOverrides?: SelectorOverrides;
}

let ws: WebSocket | null = null;
let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let connectionState: "disconnected" | "connecting" | "connected" = "disconnected";
let lastError: string | null = null;

async function loadConfig(): Promise<StoredConfig> {
  const data = await chrome.storage.local.get([
    "brokerPort",
    "pairingToken",
    "paused",
    "selectorOverrides",
  ]);
  return {
    brokerPort:
      typeof data.brokerPort === "number" && data.brokerPort > 0
        ? data.brokerPort
        : DEFAULT_BROKER_PORT,
    pairingToken: typeof data.pairingToken === "string" ? data.pairingToken.trim() : "",
    paused: Boolean(data.paused),
    ...(data.selectorOverrides
      ? { selectorOverrides: data.selectorOverrides as SelectorOverrides }
      : {}),
  };
}

function stopKeepalive(): void {
  if (keepaliveTimer !== null) {
    clearInterval(keepaliveTimer);
    keepaliveTimer = null;
  }
}

function startKeepalive(socket: WebSocket): void {
  stopKeepalive();
  // Chrome 116+ keeps MV3 service workers alive while WebSocket exchanges frames < 30s
  keepaliveTimer = setInterval(() => {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "ping", ts: Date.now() }));
    } else {
      stopKeepalive();
    }
  }, KEEPALIVE_INTERVAL_MS);
}

async function broadcastStateUpdate(): Promise<void> {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const cfg = await loadConfig();
  const activeTabs = await listActiveGeminiTabs();
  ws.send(
    JSON.stringify({
      type: "state_update",
      paused: cfg.paused,
      activeTabs,
    }),
  );
}

async function connectToBroker(): Promise<void> {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  const cfg = await loadConfig();
  if (!cfg.pairingToken) {
    connectionState = "disconnected";
    lastError = "Enter pairing token from `gemini-web-mcp token`";
    return;
  }

  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  connectionState = "connecting";
  lastError = null;

  const url = `ws://127.0.0.1:${cfg.brokerPort}/extension?token=${encodeURIComponent(cfg.pairingToken)}`;
  const socket = new WebSocket(url);
  ws = socket;

  socket.addEventListener("open", () => {
    connectionState = "connected";
    lastError = null;
    startKeepalive(socket);
    void (async () => {
      const activeTabs = await listActiveGeminiTabs();
      socket.send(
        JSON.stringify({
          type: "hello",
          role: "extension",
          version: EXTENSION_VERSION,
          userAgent: navigator.userAgent,
          paused: cfg.paused,
          activeTabs,
        }),
      );
    })();
  });

  socket.addEventListener("message", (event) => {
    void handleBrokerMessage(socket, String(event.data));
  });

  socket.addEventListener("error", () => {
    lastError = `Unable to reach local broker on 127.0.0.1:${cfg.brokerPort}`;
  });

  socket.addEventListener("close", (ev) => {
    stopKeepalive();
    if (ws === socket) {
      ws = null;
      connectionState = "disconnected";
      if (ev.code === 1006 && !lastError) {
        lastError = `Disconnected from broker on 127.0.0.1:${cfg.brokerPort}`;
      }
      reconnectTimer = setTimeout(() => {
        void connectToBroker();
      }, 5000);
    }
  });
}

async function handleBrokerMessage(socket: WebSocket, raw: string): Promise<void> {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return;
  }
  const parsed = WireMessageSchema.safeParse(json);
  if (!parsed.success) return;

  const msg = parsed.data;
  if (msg.type === "ping") {
    socket.send(JSON.stringify({ type: "pong", ts: msg.ts ?? Date.now() }));
    return;
  }
  if (msg.type !== "rpc_request") return;

  try {
    const result = await executeRpc(msg);
    socket.send(
      JSON.stringify({
        type: "rpc_response",
        id: msg.id,
        ok: true,
        result,
      } satisfies RpcResponse),
    );
  } catch (err) {
    const rpcErr =
      err instanceof BridgeRpcError
        ? err
        : new BridgeRpcError("INTERNAL_ERROR", err instanceof Error ? err.message : String(err));
    socket.send(
      JSON.stringify({
        type: "rpc_response",
        id: msg.id,
        ok: false,
        error: rpcErr.toPayload(),
      } satisfies RpcResponse),
    );
  } finally {
    void broadcastStateUpdate();
  }
}

async function sendToTab<T>(tabId: number, payload: unknown): Promise<T> {
  const response = (await chrome.tabs.sendMessage(tabId, payload)) as
    | { ok: true; result: T }
    | { ok: false; error: { code: any; message: string; details?: unknown } }
    | undefined;

  if (!response) {
    throw new BridgeRpcError("TAB_ERROR", `No response from Gemini tab ${tabId}`);
  }
  if (!response.ok) {
    throw new BridgeRpcError(
      response.error?.code ?? "INTERNAL_ERROR",
      response.error?.message ?? "Tab operation failed",
      response.error?.details,
    );
  }
  return response.result;
}

async function executeRpc(req: RpcRequest): Promise<unknown> {
  const cfg = await loadConfig();
  if (cfg.paused) {
    throw new BridgeRpcError("SESSION_PAUSED", "Automation is paused in extension popup.");
  }

  if (req.method === "open_target") {
    const params = OpenTargetParamsSchema.parse(req.params);
    const tab = await resolveOrOpenGeminiTab(params.target, { focus: params.focus });
    const url = tab.url ?? "";
    return {
      tabId: tab.id!,
      url,
      chatId: extractChatIdFromUrl(url),
      projectId: extractProjectIdFromUrl(url),
    };
  }

  if (req.method === "list_chats") {
    const params = ListChatsParamsSchema.parse(req.params ?? {});
    const target = params.target ?? { kind: "new_chat" as const };
    const tab = await resolveOrOpenGeminiTab(target);
    return await sendToTab(tab.id!, {
      action: "list_chats",
      selectorOverrides: cfg.selectorOverrides,
    });
  }

  if (req.method === "read_history") {
    const params = ReadHistoryParamsSchema.parse(req.params);
    const tab = await resolveOrOpenGeminiTab(params.target);
    return await sendToTab(tab.id!, {
      action: "read_history",
      lastN: params.lastN,
      fullHistory: params.fullHistory,
      maxScrollSteps: params.maxScrollSteps,
      selectorOverrides: cfg.selectorOverrides,
    });
  }

  if (req.method === "send_prompt") {
    const params = SendPromptParamsSchema.parse(req.params);
    const tab = await resolveOrOpenGeminiTab(params.target, { newTab: params.newTab });
    const domResult = await sendToTab<Record<string, unknown>>(tab.id!, {
      action: "send_prompt",
      prompt: params.prompt,
      skill: params.skill,
      timeoutMs: params.timeoutMs,
      selectorOverrides: cfg.selectorOverrides,
    });

    // Re-read tab URL to capture newly minted /app/<chatId> after SPA navigation
    const refreshedTab = await chrome.tabs.get(tab.id!);
    const finalUrl = refreshedTab.url ?? String(domResult.url ?? "");
    const chatId = extractChatIdFromUrl(finalUrl);

    return {
      ...domResult,
      url: finalUrl,
      ...(chatId ? { chatId } : {}),
    };
  }

  throw new BridgeRpcError("INTERNAL_ERROR", `Unsupported RPC method: ${req.method}`);
}

// Popup communication
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object" || !("popupAction" in message)) {
    return false;
  }

  const run = async () => {
    const cfg = await loadConfig();
    if (message.popupAction === "get_state") {
      const activeTabs = await listActiveGeminiTabs();
      return {
        connectionState,
        lastError,
        brokerPort: cfg.brokerPort,
        hasToken: Boolean(cfg.pairingToken),
        paused: cfg.paused,
        activeTabs,
      };
    }

    if (message.popupAction === "save_config") {
      const nextPort = Number(message.brokerPort) || DEFAULT_BROKER_PORT;
      const nextToken =
        typeof message.pairingToken === "string" && message.pairingToken.trim().length > 0
          ? message.pairingToken.trim()
          : cfg.pairingToken;
      await chrome.storage.local.set({
        brokerPort: nextPort,
        pairingToken: nextToken,
      });
      ws?.close();
      ws = null;
      await connectToBroker();
      return { ok: true };
    }

    if (message.popupAction === "toggle_pause") {
      const nextPaused = Boolean(message.paused);
      await chrome.storage.local.set({ paused: nextPaused });
      await broadcastStateUpdate();
      return { ok: true, paused: nextPaused };
    }

    if (message.popupAction === "focus_tab" && typeof message.tabId === "number") {
      const tab = await chrome.tabs.update(message.tabId, { active: true });
      if (tab?.windowId !== undefined) {
        await chrome.windows.update(tab.windowId, { focused: true });
      }
      return { ok: true };
    }

    return { ok: false };
  };

  void run().then(sendResponse);
  return true;
});

// Watchdog alarm (1-minute minimum in MV3) ensures reconnect if broker starts after Chrome
chrome.alarms.create(RECONNECT_ALARM_NAME, { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RECONNECT_ALARM_NAME) {
    void connectToBroker();
  }
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (changeInfo.url?.startsWith("https://gemini.google.com/") || tab.url?.startsWith("https://gemini.google.com/")) {
    void broadcastStateUpdate();
  }
});

chrome.tabs.onRemoved.addListener(() => {
  void broadcastStateUpdate();
});

chrome.runtime.onStartup.addListener(() => {
  void connectToBroker();
});

chrome.runtime.onInstalled.addListener(() => {
  void connectToBroker();
});

// Initial connect when service worker wakes
void connectToBroker();
