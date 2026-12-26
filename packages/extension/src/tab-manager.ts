import {
  BridgeRpcError,
  buildTargetUrl,
  extractChatIdFromUrl,
  extractProjectIdFromUrl,
  type ActiveTabInfo,
  type GeminiTarget,
} from "@gemini-web-mcp/protocol";

export const MCP_TAB_GROUP_TITLE = "MCP: Gemini";

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Finds or creates the dedicated "MCP: Gemini" tab group in the given window.
 */
async function ensureTabInMcpGroup(tabId: number, windowId?: number): Promise<void> {
  try {
    const groups = await chrome.tabGroups.query({
      title: MCP_TAB_GROUP_TITLE,
      ...(windowId !== undefined ? { windowId } : {}),
    });

    if (groups.length > 0 && groups[0]?.id !== undefined) {
      await chrome.tabs.group({ tabIds: tabId, groupId: groups[0].id });
      return;
    }

    const groupId = await chrome.tabs.group({ tabIds: tabId });
    await chrome.tabGroups.update(groupId, {
      title: MCP_TAB_GROUP_TITLE,
      color: "blue",
    });
  } catch {
    // Tab groups may be unsupported in minimal Chromium forks; continue cleanly
  }
}

function matchesTarget(tabUrl: string, target: GeminiTarget): boolean {
  if (!tabUrl.startsWith("https://gemini.google.com/")) return false;

  switch (target.kind) {
    case "chat":
      return extractChatIdFromUrl(tabUrl) === target.chatId;
    case "project":
      return extractProjectIdFromUrl(tabUrl) === target.projectId;
    case "project_chat":
      return extractChatIdFromUrl(tabUrl) === target.chatId;
    case "new_chat":
      return tabUrl === buildTargetUrl(target) || tabUrl === `${buildTargetUrl(target)}/`;
    case "custom_url":
      return tabUrl === target.url;
  }
}

async function waitForTabLoaded(tabId: number, timeoutMs = 20_000): Promise<chrome.tabs.Tab> {
  const existing = await chrome.tabs.get(tabId);
  if (existing.status === "complete") {
    return existing;
  }

  return new Promise<chrome.tabs.Tab>((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(new BridgeRpcError("TAB_ERROR", `Timed out waiting for Gemini tab ${tabId} to load`));
    }, timeoutMs);

    const onUpdated: Parameters<typeof chrome.tabs.onUpdated.addListener>[0] = (
      updatedId,
      info,
      tab,
    ) => {
      if (updatedId === tabId && info.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve(tab);
      }
    };

    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

/**
 * Ensures content.js is injected and responding in the target Gemini tab.
 */
async function ensureContentScriptReady(tabId: number, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let injected = false;

  while (Date.now() < deadline) {
    try {
      const resp = (await chrome.tabs.sendMessage(tabId, { action: "ping" })) as
        | { ok?: boolean }
        | undefined;
      if (resp?.ok) return;
    } catch {
      if (!injected) {
        injected = true;
        try {
          await chrome.scripting.executeScript({
            target: { tabId },
            files: ["content.js"],
          });
        } catch {
          // Tab might still be navigating
        }
      }
    }
    await delay(200);
  }

  throw new BridgeRpcError(
    "TAB_ERROR",
    `Content script did not respond in Gemini tab ${tabId}. Ensure you are signed in to gemini.google.com.`,
  );
}

/**
 * Finds an existing Gemini tab matching the target (keeping DOM warm) or opens
 * a new background tab inside the "MCP: Gemini" tab group.
 */
export async function resolveOrOpenGeminiTab(
  target: GeminiTarget,
  options: { newTab?: boolean; focus?: boolean } = {},
): Promise<chrome.tabs.Tab> {
  const targetUrl = buildTargetUrl(target);

  if (!options.newTab) {
    const tabs = await chrome.tabs.query({ url: "https://gemini.google.com/*" });
    const match = tabs.find((t) => t.id !== undefined && t.url && matchesTarget(t.url, target));
    if (match?.id !== undefined) {
      if (options.focus) {
        await chrome.tabs.update(match.id, { active: true });
      }
      await ensureContentScriptReady(match.id);
      return match;
    }
  }

  const created = await chrome.tabs.create({
    url: targetUrl,
    active: options.focus ?? false,
  });

  if (created.id === undefined) {
    throw new BridgeRpcError("TAB_ERROR", "Failed to open Gemini tab");
  }

  await ensureTabInMcpGroup(created.id, created.windowId);
  const loaded = await waitForTabLoaded(created.id);
  if (loaded.url?.includes("accounts.google.com")) {
    throw new BridgeRpcError(
      "AUTH_REQUIRED",
      "Google redirected to accounts.google.com. Please sign in to Gemini in Chrome and retry.",
    );
  }

  await ensureContentScriptReady(created.id);
  // Give Angular SPA a brief moment to hydrate route content
  await delay(400);
  return await chrome.tabs.get(created.id);
}

/**
 * Lists all open Gemini tabs and indicates which ones belong to the MCP Tab Group.
 */
export async function listActiveGeminiTabs(): Promise<ActiveTabInfo[]> {
  const tabs = await chrome.tabs.query({ url: "https://gemini.google.com/*" });
  let mcpGroupIds = new Set<number>();
  try {
    const groups = await chrome.tabGroups.query({ title: MCP_TAB_GROUP_TITLE });
    mcpGroupIds = new Set(groups.map((g) => g.id));
  } catch {
    // ignore
  }

  const results: ActiveTabInfo[] = [];
  for (const t of tabs) {
    if (t.id === undefined || !t.url) continue;
    const chatId = extractChatIdFromUrl(t.url);
    const projectId = extractProjectIdFromUrl(t.url);
    results.push({
      tabId: t.id,
      url: t.url,
      title: t.title ?? "Google Gemini",
      ...(chatId ? { chatId } : {}),
      ...(projectId ? { projectId } : {}),
      inGroup: t.groupId !== undefined && mcpGroupIds.has(t.groupId),
    });
  }
  return results;
}
