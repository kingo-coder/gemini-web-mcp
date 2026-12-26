import { BridgeRpcError, type SelectorOverrides } from "@gemini-web-mcp/protocol";
import { readConversationHistory, sendPromptInPage } from "./dom-driver.js";
import { mergeSelectors } from "./selectors.js";
import { listChatsAndProjectsFromDom } from "./sidebar.js";

export type ContentScriptRequest =
  | { action: "ping" }
  | {
      action: "send_prompt";
      prompt: string;
      skill?: string;
      timeoutMs?: number;
      selectorOverrides?: SelectorOverrides;
    }
  | {
      action: "read_history";
      lastN?: number;
      fullHistory?: boolean;
      maxScrollSteps?: number;
      selectorOverrides?: SelectorOverrides;
    }
  | {
      action: "list_chats";
      selectorOverrides?: SelectorOverrides;
    };

chrome.runtime.onMessage.addListener(
  (message: ContentScriptRequest, _sender, sendResponse) => {
    if (!message || typeof message !== "object" || !("action" in message)) {
      return false;
    }

    if (message.action === "ping") {
      sendResponse({ ok: true, url: window.location.href });
      return false;
    }

    const handleAsync = async () => {
      try {
        if (message.action === "send_prompt") {
          const selectors = mergeSelectors(message.selectorOverrides);
          const result = await sendPromptInPage(document, message.prompt, {
            ...(message.skill ? { skill: message.skill } : {}),
            ...(message.timeoutMs ? { timeoutMs: message.timeoutMs } : {}),
            selectors,
          });
          return {
            ok: true,
            result: {
              ...result,
              url: window.location.href,
            },
          };
        }

        if (message.action === "read_history") {
          const selectors = mergeSelectors(message.selectorOverrides);
          const result = await readConversationHistory(document, window.location.href, {
            ...(message.lastN !== undefined ? { lastN: message.lastN } : {}),
            ...(message.fullHistory !== undefined ? { fullHistory: message.fullHistory } : {}),
            ...(message.maxScrollSteps !== undefined
              ? { maxScrollSteps: message.maxScrollSteps }
              : {}),
            selectors,
          });
          return { ok: true, result };
        }

        if (message.action === "list_chats") {
          const selectors = mergeSelectors(message.selectorOverrides);
          const result = listChatsAndProjectsFromDom(document, window.location.href, selectors);
          return { ok: true, result };
        }

        return {
          ok: false,
          error: { code: "INTERNAL_ERROR", message: "Unknown content script action" },
        };
      } catch (err) {
        if (err instanceof BridgeRpcError) {
          return { ok: false, error: err.toPayload() };
        }
        return {
          ok: false,
          error: {
            code: "INTERNAL_ERROR",
            message: err instanceof Error ? err.message : String(err),
          },
        };
      }
    };

    void handleAsync().then(sendResponse);
    return true;
  },
);
