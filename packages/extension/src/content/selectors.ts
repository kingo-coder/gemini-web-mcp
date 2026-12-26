import type { SelectorOverrides } from "@gemini-web-mcp/protocol";

export interface SelectorCatalog {
  promptInput: string[];
  sendButton: string[];
  stopButton: string[];
  historyScroller: string[];
  turnContainer: string[];
  userQuery: string[];
  userQueryLine: string[];
  modelResponse: string[];
  modelMarkdownPanel: string[];
  thinkingPanel: string[];
  messageActions: string[];
  loadingSpinner: string[];
  projectSidenavLink: string[];
  projectLandingTitle: string[];
  projectChatRow: string[];
  projectChatLink: string[];
  sidebarConversationLink: string[];
}

/**
 * Verified selector cascades calibrated against live Dec 2026 Gemini HTML snapshots
 * (standalone chat, project chat, and /notebook/<uuid> project landing page).
 * Every key can be hot-overridden via chrome.storage.local.selectorOverrides.
 */
export const DEFAULT_SELECTORS: SelectorCatalog = {
  // Explicitly requires [role="textbox"] or .ql-editor to avoid sibling .ql-clipboard[contenteditable="true"]
  promptInput: [
    'rich-textarea .ql-editor[role="textbox"][contenteditable="true"]',
    'div.ql-editor[role="textbox"][contenteditable="true"]',
    'rich-textarea [role="textbox"][contenteditable="true"]',
    'div[role="textbox"][contenteditable="true"][aria-label*="prompt" i]',
  ],
  // Send button mounts dynamically after text is typed, replacing the Dictate (mic) button
  sendButton: [
    'button[aria-label*="Send" i]',
    "button.send-button",
    'button[data-test-id="send-button"]',
  ],
  stopButton: [
    'button[aria-label*="Stop" i]',
    "button.stop-button",
    'button[data-test-id="stop-button"]',
  ],
  historyScroller: [
    'infinite-scroller[data-test-id="chat-history-container"]',
    '[data-test-id="chat-history-container"]',
    "infinite-scroller.chat-history",
  ],
  turnContainer: [
    'infinite-scroller[data-test-id="chat-history-container"] .conversation-container',
    ".conversation-container",
  ],
  userQuery: ["user-query", "user-query-content"],
  userQueryLine: [
    ".query-text .query-text-line",
    ".query-text p",
  ],
  modelResponse: ["model-response"],
  modelMarkdownPanel: [
    "message-content .markdown-main-panel",
    "message-content .markdown",
    "message-content",
  ],
  thinkingPanel: [
    "thinking-overlay",
    "model-thoughts",
    '[data-test-id="thoughts-content"]',
  ],
  messageActions: [
    "message-actions",
    '[data-test-id="thumb-up-button"]',
    '[data-test-id="more-menu-button"]',
  ],
  loadingSpinner: [
    '[data-test-id="loading-content-spinner"]',
    "mat-progress-spinner",
    "chat-loading-animation",
  ],
  projectSidenavLink: [
    'project-sidenav-list a[href*="/notebook/"]',
    'project-sidenav-list a[href*="/project/"]',
    'project-sidenav-list a[href*="/projects/"]',
  ],
  projectLandingTitle: [
    "notebook-title-container-content h1",
    "project-editor-window-v2 h1",
  ],
  projectChatRow: [
    "project-chat-history project-chat-row",
    "project-chat-row",
  ],
  projectChatLink: [
    'a[data-test-id="navigate-to-recent-chat"]',
    'a[href*="/app/"]',
  ],
  sidebarConversationLink: [
    'conversations-list a[data-test-id="conversation"]',
    'conversations-list a[href*="/app/"]',
  ],
};

export function mergeSelectors(overrides?: SelectorOverrides): SelectorCatalog {
  if (!overrides) return DEFAULT_SELECTORS;
  const merged = { ...DEFAULT_SELECTORS };
  for (const key of Object.keys(DEFAULT_SELECTORS) as Array<keyof SelectorCatalog>) {
    const custom = overrides[key];
    if (Array.isArray(custom) && custom.length > 0) {
      merged[key] = [...custom, ...DEFAULT_SELECTORS[key]];
    }
  }
  return merged;
}

export function queryFirst<T extends Element = Element>(
  root: ParentNode,
  selectors: string[],
): T | null {
  for (const sel of selectors) {
    try {
      const el = root.querySelector<T>(sel);
      if (el) return el;
    } catch {
      // Ignore unsupported pseudo-selectors in older engines
    }
  }
  return null;
}

export function queryAllFirst<T extends Element = Element>(
  root: ParentNode,
  selectors: string[],
): T[] {
  for (const sel of selectors) {
    try {
      const list = Array.from(root.querySelectorAll<T>(sel));
      if (list.length > 0) return list;
    } catch {
      // Ignore invalid selector
    }
  }
  return [];
}

/**
 * Finds the Send button either via standard selectors or by checking for a button
 * hosting a Material icon named "send" (used when aria-label is localized).
 */
export function findSendButton(
  root: ParentNode,
  selectors: SelectorCatalog = DEFAULT_SELECTORS,
): HTMLButtonElement | null {
  const direct = queryFirst<HTMLButtonElement>(root, selectors.sendButton);
  if (direct) return direct;

  const sendIcons = root.querySelectorAll('mat-icon[fonticon="send"], mat-icon[data-mat-icon-name="send"]');
  for (const icon of sendIcons) {
    const btn = icon.closest("button");
    if (btn) return btn;
  }
  return null;
}

/**
 * Finds the Stop generating button via selectors or Material icon "stop" / "stop_circle".
 */
export function findStopButton(
  root: ParentNode,
  selectors: SelectorCatalog = DEFAULT_SELECTORS,
): HTMLButtonElement | null {
  const direct = queryFirst<HTMLButtonElement>(root, selectors.stopButton);
  if (direct) return direct;

  const stopIcons = root.querySelectorAll(
    'mat-icon[fonticon="stop"], mat-icon[data-mat-icon-name="stop"], mat-icon[fonticon="stop_circle"]',
  );
  for (const icon of stopIcons) {
    const btn = icon.closest("button");
    if (btn) return btn;
  }
  return null;
}
