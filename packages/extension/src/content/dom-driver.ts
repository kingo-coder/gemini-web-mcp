import {
  BridgeRpcError,
  extractChatIdFromUrl,
  type AttachmentMeta,
  type ConversationTurn,
  type ReadHistoryResult,
} from "@gemini-web-mcp/protocol";
import { htmlToMarkdown } from "./markdown.js";
import {
  DEFAULT_SELECTORS,
  findSendButton,
  findStopButton,
  queryAllFirst,
  queryFirst,
  type SelectorCatalog,
} from "./selectors.js";
import { extractSidebarProjects } from "./sidebar.js";

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function isAuthWall(doc: Document): boolean {
  const url = doc.location?.href ?? "";
  if (url.includes("accounts.google.com")) return true;
  if (doc.querySelector('a[href*="accounts.google.com/ServiceLogin"]')) {
    // Only treat as auth wall when composer and history are both missing
    const hasComposer = queryFirst(doc, DEFAULT_SELECTORS.promptInput) !== null;
    const hasHistory = queryFirst(doc, DEFAULT_SELECTORS.historyScroller) !== null;
    if (!hasComposer && !hasHistory) return true;
  }
  return false;
}

function extractUserAttachments(userQueryEl: Element): AttachmentMeta[] {
  const attachments: AttachmentMeta[] = [];
  const previews = userQueryEl.querySelectorAll("user-query-file-preview");
  for (const preview of previews) {
    const videoBtn = preview.querySelector('[data-test-id="video-preview-button"]');
    const duration = preview.querySelector(".luminous-video-duration-pill")?.textContent?.trim();
    if (videoBtn) {
      attachments.push({
        kind: "video",
        label: videoBtn.getAttribute("aria-label")?.trim() || "Uploaded video",
        ...(duration ? { duration } : {}),
      });
      continue;
    }
    const img = preview.querySelector("img");
    if (img) {
      attachments.push({
        kind: "image",
        label: img.getAttribute("alt")?.trim() || "Uploaded image",
      });
      continue;
    }
    const label = preview.textContent?.trim() || "Uploaded file";
    attachments.push({ kind: "file", label });
  }
  return attachments;
}

function extractUserText(
  userQueryEl: Element,
  selectors: SelectorCatalog,
): string {
  // Prefer .query-text .query-text-line to exclude sibling <h5 class="cdk-visually-hidden">You said...</h5>
  const lines = queryAllFirst<Element>(userQueryEl, selectors.userQueryLine);
  if (lines.length > 0) {
    return lines
      .map((line) => (line.textContent ?? "").trim())
      .filter(Boolean)
      .join("\n");
  }

  // Fallback: clone and remove visually-hidden + action buttons + file previews
  const clone = userQueryEl.cloneNode(true) as Element;
  for (const junk of clone.querySelectorAll(
    ".cdk-visually-hidden, button, user-query-file-carousel, .luminous-actions-container",
  )) {
    junk.remove();
  }
  return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
}

function extractThinkingText(
  modelResponseEl: Element,
  selectors: SelectorCatalog,
): string | undefined {
  const panel = queryFirst<Element>(modelResponseEl, selectors.thinkingPanel);
  if (!panel) return undefined;
  const text = (panel.textContent ?? "").replace(/\s+/g, " ").trim();
  return text.length > 0 ? text : undefined;
}

/**
 * Extracts chronological turns from currently rendered .conversation-container elements.
 */
export function extractTurnsFromDom(
  doc: Document,
  selectors: SelectorCatalog = DEFAULT_SELECTORS,
): ConversationTurn[] {
  const containers = queryAllFirst<Element>(doc, selectors.turnContainer);
  const turns: ConversationTurn[] = [];
  let idx = 0;

  for (const container of containers) {
    const turnId = container.getAttribute("id") ?? undefined;
    const userEl = queryFirst<Element>(container, selectors.userQuery);
    if (userEl) {
      const text = extractUserText(userEl, selectors);
      const attachments = extractUserAttachments(userEl);
      if (text || attachments.length > 0) {
        turns.push({
          ...(turnId ? { id: turnId } : {}),
          index: idx++,
          role: "user",
          markdown: text,
          citations: [],
          attachments,
        });
      }
    }

    const modelEl = queryFirst<Element>(container, selectors.modelResponse);
    if (modelEl) {
      const panel = queryFirst<Element>(modelEl, selectors.modelMarkdownPanel) ?? modelEl;
      const { markdown, citations } = htmlToMarkdown(panel);
      const thinking = extractThinkingText(modelEl, selectors);
      if (markdown || thinking) {
        turns.push({
          ...(turnId ? { id: turnId } : {}),
          index: idx++,
          role: "model",
          markdown,
          ...(thinking ? { thinking } : {}),
          citations,
          attachments: [],
        });
      }
    }
  }

  return turns;
}

export interface HydrateHistoryOptions {
  lastN?: number;
  fullHistory?: boolean;
  maxScrollSteps?: number;
  settleWaitMs?: number;
  selectors?: SelectorCatalog;
}

/**
 * Stage 1 of history retrieval: scrolls Gemini's <infinite-scroller> to the top
 * repeatedly until no older turns are prepended (or fast-paths if lastN is satisfied).
 */
export async function hydrateHistory(
  doc: Document,
  options: HydrateHistoryOptions = {},
): Promise<{ hydratedToTop: boolean }> {
  const selectors = options.selectors ?? DEFAULT_SELECTORS;
  const currentTurns = extractTurnsFromDom(doc, selectors);

  // Fast path: caller only wants lastN turns and DOM already has enough
  if (!options.fullHistory && options.lastN !== undefined && currentTurns.length >= options.lastN) {
    return { hydratedToTop: false };
  }

  const scroller = queryFirst<HTMLElement>(doc, selectors.historyScroller);
  if (!scroller) {
    return { hydratedToTop: true };
  }

  const maxSteps = options.maxScrollSteps ?? 20;
  const settleWaitMs = options.settleWaitMs ?? 450;
  const originalScrollTop = scroller.scrollTop;

  let prevCount = queryAllFirst(doc, selectors.turnContainer).length;
  let staleRounds = 0;
  let hydratedToTop = false;

  const EventCtor = doc.defaultView?.Event ?? Event;
  const MutationObserverCtor = doc.defaultView?.MutationObserver ?? MutationObserver;

  for (let step = 0; step < maxSteps; step++) {
    scroller.scrollTop = 0;
    scroller.dispatchEvent(new EventCtor("scroll", { bubbles: true }));

    // Wait briefly for prepended turns via MutationObserver or timeout
    const grew = await new Promise<boolean>((resolve) => {
      let resolved = false;
      const done = (val: boolean) => {
        if (resolved) return;
        resolved = true;
        observer.disconnect();
        clearTimeout(timer);
        resolve(val);
      };

      const observer = new MutationObserverCtor(() => {
        const nextCount = queryAllFirst(doc, selectors.turnContainer).length;
        if (nextCount > prevCount) {
          done(true);
        }
      });

      observer.observe(scroller, { childList: true, subtree: true });
      const timer = setTimeout(() => {
        const nextCount = queryAllFirst(doc, selectors.turnContainer).length;
        done(nextCount > prevCount);
      }, settleWaitMs);
    });

    const nextCount = queryAllFirst(doc, selectors.turnContainer).length;
    if (grew && nextCount > prevCount) {
      prevCount = nextCount;
      staleRounds = 0;
      if (!options.fullHistory && options.lastN !== undefined && nextCount * 2 >= options.lastN) {
        break;
      }
    } else {
      staleRounds++;
      if (staleRounds >= 2) {
        hydratedToTop = true;
        break;
      }
    }
  }

  // Restore scroll position to bottom/original
  scroller.scrollTop = Math.max(originalScrollTop, scroller.scrollHeight);
  return { hydratedToTop };
}

/**
 * Full 3-stage conversation history reader.
 */
export async function readConversationHistory(
  doc: Document,
  currentUrl: string,
  options: HydrateHistoryOptions = {},
): Promise<ReadHistoryResult> {
  if (isAuthWall(doc)) {
    throw new BridgeRpcError(
      "AUTH_REQUIRED",
      "Gemini requires sign-in in Chrome. Please sign in to gemini.google.com in your browser and retry.",
    );
  }

  const selectors = options.selectors ?? DEFAULT_SELECTORS;
  const { hydratedToTop } = await hydrateHistory(doc, options);
  const allTurns = extractTurnsFromDom(doc, selectors);
  const turns =
    options.lastN !== undefined && options.lastN < allTurns.length
      ? allTurns.slice(-options.lastN)
      : allTurns;

  const { activeProject } = extractSidebarProjects(doc, selectors);
  const chatId = extractChatIdFromUrl(currentUrl);
  const cleanTitle = doc.title?.replace(/\s*-\s*Google Gemini$/i, "").trim() || undefined;

  return {
    ...(chatId ? { chatId } : {}),
    url: currentUrl,
    ...(cleanTitle ? { title: cleanTitle } : {}),
    ...(activeProject ? { parentProject: activeProject } : {}),
    turns,
    totalRenderedTurns: allTurns.length,
    hydratedToTop,
  };
}

export interface SendPromptDomOptions {
  skill?: string;
  timeoutMs?: number;
  settleMs?: number;
  selectors?: SelectorCatalog;
}

export interface SendPromptDomResult {
  replyMarkdown: string;
  thinking?: string;
  citations: string[];
  turnIndex: number;
  durationMs: number;
  title?: string;
  parentProject?: { id: string; title: string; url: string };
}

/**
 * Framework-safe prompt injection into Gemini's Quill/Angular contenteditable composer.
 */
export function injectPromptText(doc: Document, editor: HTMLElement, text: string): void {
  editor.focus();

  // Select and clear any stale draft text
  const selection = doc.defaultView?.getSelection();
  if (selection) {
    const range = doc.createRange();
    range.selectNodeContents(editor);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  // Primary path: execCommand('insertText') triggers Quill + Angular change detection cleanly
  let inserted = false;
  if (typeof doc.execCommand === "function") {
    try {
      inserted = doc.execCommand("insertText", false, text);
    } catch {
      inserted = false;
    }
  }

  // Fallback for environments where execCommand is unavailable (e.g. jsdom)
  if (!inserted || (editor.textContent ?? "").trim() !== text.trim()) {
    editor.innerHTML = "";
    const lines = text.split("\n");
    for (const line of lines) {
      const p = doc.createElement("p");
      p.textContent = line;
      editor.appendChild(p);
    }
    editor.classList.remove("ql-blank");
  }

  const EventCtor = doc.defaultView?.Event ?? Event;
  editor.dispatchEvent(new EventCtor("input", { bubbles: true, cancelable: true }));
  editor.dispatchEvent(new EventCtor("change", { bubbles: true }));
}

function getLatestModelPanel(
  doc: Document,
  selectors: SelectorCatalog,
): { container: Element; response: Element; panel: Element } | null {
  const containers = queryAllFirst<Element>(doc, selectors.turnContainer);
  const last = containers[containers.length - 1];
  if (!last) return null;
  const response = queryFirst<Element>(last, selectors.modelResponse);
  if (!response) return null;
  const panel = queryFirst<Element>(response, selectors.modelMarkdownPanel) ?? response;
  return { container: last, response, panel };
}

/**
 * Injects a prompt into Gemini's live composer, waits for Send to mount, submits,
 * and drives the completion state machine (aria-busy + Stop button + MutationObserver quiet window).
 */
export async function sendPromptInPage(
  doc: Document,
  prompt: string,
  options: SendPromptDomOptions = {},
): Promise<SendPromptDomResult> {
  const startedAt = Date.now();
  const selectors = options.selectors ?? DEFAULT_SELECTORS;
  const timeoutMs = options.timeoutMs ?? 180_000;
  const settleMs = options.settleMs ?? 1200;

  if (isAuthWall(doc)) {
    throw new BridgeRpcError(
      "AUTH_REQUIRED",
      "Gemini requires sign-in in Chrome. Please sign in and retry.",
    );
  }

  const editor = queryFirst<HTMLElement>(doc, selectors.promptInput);
  if (!editor) {
    throw new BridgeRpcError(
      "SELECTOR_NOT_FOUND",
      "Could not locate Gemini prompt input box (.ql-editor[role='textbox']).",
    );
  }

  const initialContainerCount = queryAllFirst(doc, selectors.turnContainer).length;
  const initialLastModelText =
    getLatestModelPanel(doc, selectors)?.panel.textContent?.trim() ?? "";

  const fullPrompt = options.skill
    ? `/${options.skill.replace(/^\/+/, "")} ${prompt}`
    : prompt;

  injectPromptText(doc, editor, fullPrompt);

  // Wait briefly for Angular to swap the Mic (Dictate) button to the Send button
  let sendBtn: HTMLButtonElement | null = null;
  const sendDeadline = Date.now() + 3000;
  while (Date.now() < sendDeadline) {
    const candidate = findSendButton(doc, selectors);
    if (
      candidate &&
      !candidate.disabled &&
      candidate.getAttribute("aria-disabled") !== "true"
    ) {
      sendBtn = candidate;
      break;
    }
    await delay(50);
  }

  const KeyboardEventCtor = doc.defaultView?.KeyboardEvent ?? KeyboardEvent;
  if (sendBtn) {
    sendBtn.click();
  } else {
    // Keyboard Enter fallback if Send button uses an unrecognized localized label
    editor.dispatchEvent(
      new KeyboardEventCtor("keydown", {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        bubbles: true,
        cancelable: true,
      }),
    );
  }

  // State machine: WAIT_ACK -> GENERATING -> SETTLING -> DONE
  let phase: "WAIT_ACK" | "GENERATING" | "SETTLING" = "WAIT_ACK";
  let lastMutationAt = Date.now();
  let lastObservedText = "";

  const MutationObserverCtor = doc.defaultView?.MutationObserver ?? MutationObserver;
  const observerRoot = doc.body ?? doc.documentElement;
  const observer = new MutationObserverCtor(() => {
    lastMutationAt = Date.now();
  });
  observer.observe(observerRoot, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["aria-busy", "disabled", "aria-disabled", "class"],
  });

  try {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      if (isAuthWall(doc)) {
        throw new BridgeRpcError("AUTH_REQUIRED", "Redirected to Google sign-in.");
      }

      const containers = queryAllFirst(doc, selectors.turnContainer);
      const stopBtn = findStopButton(doc, selectors);
      const latest = getLatestModelPanel(doc, selectors);
      const latestText = latest?.panel.textContent?.trim() ?? "";
      const ariaBusy = latest?.panel.getAttribute("aria-busy");
      const hasNewContainer = containers.length > initialContainerCount;
      const hasNewResponse =
        latest !== null &&
        (hasNewContainer || (latestText.length > 0 && latestText !== initialLastModelText));

      if (latestText !== lastObservedText) {
        lastObservedText = latestText;
        lastMutationAt = Date.now();
      }

      if (phase === "WAIT_ACK") {
        if (stopBtn || ariaBusy === "true" || hasNewResponse) {
          phase = "GENERATING";
        }
      }

      if (phase === "GENERATING") {
        const stillBusy = stopBtn !== null || ariaBusy === "true";
        if (!stillBusy && hasNewResponse) {
          phase = "SETTLING";
        }
      }

      if (phase === "SETTLING") {
        const stillBusy = stopBtn !== null || ariaBusy === "true";
        if (stillBusy) {
          phase = "GENERATING";
        } else {
          const quietElapsed = Date.now() - lastMutationAt;
          const hasActions =
            latest !== null && queryFirst(latest.response, selectors.messageActions) !== null;

          if (quietElapsed >= settleMs || (hasActions && quietElapsed >= Math.min(400, settleMs))) {
            const { markdown, citations } = htmlToMarkdown(latest!.panel);
            const thinking = extractThinkingText(latest!.response, selectors);
            const { activeProject } = extractSidebarProjects(doc, selectors);
            const cleanTitle =
              doc.title?.replace(/\s*-\s*Google Gemini$/i, "").trim() || undefined;

            return {
              replyMarkdown: markdown,
              ...(thinking ? { thinking } : {}),
              citations,
              turnIndex: Math.max(0, containers.length * 2 - 1),
              durationMs: Date.now() - startedAt,
              ...(cleanTitle ? { title: cleanTitle } : {}),
              ...(activeProject ? { parentProject: activeProject } : {}),
            };
          }
        }
      }

      await delay(100);
    }

    throw new BridgeRpcError(
      "GENERATION_TIMEOUT",
      `Gemini did not finish generating within ${timeoutMs}ms (phase=${phase}).`,
    );
  } finally {
    observer.disconnect();
  }
}
