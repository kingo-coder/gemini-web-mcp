import { describe, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import {
  extractTurnsFromDom,
  readConversationHistory,
  sendPromptInPage,
} from "../src/content/dom-driver.js";
import { listChatsAndProjectsFromDom } from "../src/content/sidebar.js";

describe("Gemini DOM Driver & Sidebar Extractor", () => {
  it("extracts user turns without duplicating cdk-visually-hidden text and detects parentProject & attachments", async () => {
    const dom = new JSDOM(
      `<!DOCTYPE html>
      <html>
        <head><title>Video Editing Blueprint - Google Gemini</title></head>
        <body>
          <project-sidenav-list>
            <a class="is-active" aria-current="page" href="https://gemini.google.com/notebook/fbe646c2-53a7-46f9-9ce2-cdceef089180" aria-label="Expert Social Media Reviewer">Expert Social Media Reviewer</a>
          </project-sidenav-list>
          <infinite-scroller data-test-id="chat-history-container">
            <div class="conversation-container" id="dc6fe578155deea8">
              <user-query>
                <user-query-content>
                  <user-query-file-preview>
                    <button data-test-id="video-preview-button" aria-label="Show the uploaded video in a lightbox"></button>
                    <div class="luminous-video-duration-pill">0:55</div>
                  </user-query-file-preview>
                  <div class="query-text">
                    <h5 class="cdk-visually-hidden">You said How can this video be improved?</h5>
                    <p class="query-text-line">How can this video be improved?</p>
                  </div>
                </user-query-content>
              </user-query>
              <model-response>
                <thinking-overlay>Let me review the pacing first.</thinking-overlay>
                <message-content>
                  <div class="markdown-main-panel" aria-busy="false">
                    <p>Start with a <b>stronger hook</b>.</p>
                  </div>
                </message-content>
                <message-actions><thumb-up-button></thumb-up-button></message-actions>
              </model-response>
            </div>
          </infinite-scroller>
        </body>
      </html>`,
      { url: "https://gemini.google.com/app/f54206f01ed90cd4" },
    );

    const history = await readConversationHistory(
      dom.window.document,
      "https://gemini.google.com/app/f54206f01ed90cd4",
      { lastN: 2 },
    );

    expect(history.chatId).toBe("f54206f01ed90cd4");
    expect(history.title).toBe("Video Editing Blueprint");
    expect(history.parentProject).toEqual({
      id: "fbe646c2-53a7-46f9-9ce2-cdceef089180",
      title: "Expert Social Media Reviewer",
      url: "https://gemini.google.com/notebook/fbe646c2-53a7-46f9-9ce2-cdceef089180",
    });
    expect(history.turns).toHaveLength(2);
    expect(history.turns[0]!.markdown).toBe("How can this video be improved?");
    expect(history.turns[0]!.attachments).toEqual([
      { kind: "video", label: "Show the uploaded video in a lightbox", duration: "0:55" },
    ]);
    expect(history.turns[1]!.markdown).toBe("Start with a **stronger hook**.");
    expect(history.turns[1]!.thinking).toBe("Let me review the pacing first.");
  });

  it("hydrates lazy-loaded turns when scrolling infinite-scroller to top", async () => {
    const dom = new JSDOM(
      `<infinite-scroller data-test-id="chat-history-container">
        <div class="conversation-container" id="t2">
          <user-query><div class="query-text"><p class="query-text-line">Turn 2</p></div></user-query>
          <model-response><message-content><div class="markdown-main-panel" aria-busy="false"><p>Reply 2</p></div></message-content></model-response>
        </div>
      </infinite-scroller>`,
      { url: "https://gemini.google.com/app/abc12345" },
    );

    // Expose MutationObserver globally for dom-driver in jsdom
    (globalThis as any).MutationObserver = dom.window.MutationObserver;
    (globalThis as any).Event = dom.window.Event;

    const scroller = dom.window.document.querySelector("infinite-scroller")!;
    let prepended = false;
    scroller.addEventListener("scroll", () => {
      if (prepended) return;
      prepended = true;
      setTimeout(() => {
        const older = dom.window.document.createElement("div");
        older.className = "conversation-container";
        older.id = "t1";
        older.innerHTML = `
          <user-query><div class="query-text"><p class="query-text-line">Turn 1</p></div></user-query>
          <model-response><message-content><div class="markdown-main-panel" aria-busy="false"><p>Reply 1</p></div></message-content></model-response>
        `;
        scroller.prepend(older);
      }, 20);
    });

    const res = await readConversationHistory(
      dom.window.document,
      "https://gemini.google.com/app/abc12345",
      { fullHistory: true, settleWaitMs: 60 },
    );

    expect(res.hydratedToTop).toBe(true);
    expect(res.turns.map((t) => t.markdown)).toEqual(["Turn 1", "Reply 1", "Turn 2", "Reply 2"]);
  });

  it("avoids decoy .ql-clipboard, waits for dynamic Send mount, and tracks aria-busy completion", async () => {
    const dom = new JSDOM(
      `<!DOCTYPE html>
      <html>
        <head><title>New Chat - Google Gemini</title></head>
        <body>
          <infinite-scroller data-test-id="chat-history-container"></infinite-scroller>
          <input-area-v2>
            <rich-textarea>
              <div class="ql-clipboard" contenteditable="true"></div>
              <div class="ql-editor ql-blank" role="textbox" contenteditable="true" aria-label="Enter a prompt for Gemini"></div>
            </rich-textarea>
            <div class="input-buttons-wrapper-bottom">
              <button aria-label="Dictate (⌘⇧D)">Mic</button>
            </div>
          </input-area-v2>
        </body>
      </html>`,
      { url: "https://gemini.google.com/app" },
    );

    (globalThis as any).MutationObserver = dom.window.MutationObserver;
    (globalThis as any).Event = dom.window.Event;
    (globalThis as any).KeyboardEvent = dom.window.KeyboardEvent;

    const doc = dom.window.document;
    const editor = doc.querySelector<HTMLElement>(".ql-editor")!;
    const btnWrapper = doc.querySelector(".input-buttons-wrapper-bottom")!;
    const scroller = doc.querySelector("infinite-scroller")!;

    // Simulate Angular swapping Dictate -> Send when text is inserted
    editor.addEventListener("input", () => {
      if ((editor.textContent ?? "").trim().length > 0 && !doc.querySelector('button[aria-label="Send message"]')) {
        const send = doc.createElement("button");
        send.setAttribute("aria-label", "Send message");
        send.addEventListener("click", () => {
          // Mount Stop button + busy response, stream text, then finish
          btnWrapper.innerHTML = `<button aria-label="Stop response">Stop</button>`;
          const turn = doc.createElement("div");
          turn.className = "conversation-container";
          turn.id = "turn-new";
          turn.innerHTML = `
            <user-query><div class="query-text"><p class="query-text-line">${editor.textContent}</p></div></user-query>
            <model-response>
              <message-content><div class="markdown-main-panel" aria-busy="true"><p>Streaming...</p></div></message-content>
            </model-response>
          `;
          scroller.appendChild(turn);

          setTimeout(() => {
            const panel = turn.querySelector(".markdown-main-panel")!;
            panel.innerHTML = `<p>Final <b>answer</b> ready.</p>`;
            panel.setAttribute("aria-busy", "false");
            btnWrapper.innerHTML = `<button aria-label="Dictate (⌘⇧D)">Mic</button>`;
            const actions = doc.createElement("message-actions");
            turn.querySelector("model-response")!.appendChild(actions);
          }, 80);
        });
        btnWrapper.innerHTML = "";
        btnWrapper.appendChild(send);
      }
    });

    const result = await sendPromptInPage(doc, "Summarize RL", {
      skill: "study-tutor",
      settleMs: 120,
      timeoutMs: 3000,
    });

    // Confirm .ql-clipboard was never touched
    expect(doc.querySelector(".ql-clipboard")!.textContent).toBe("");
    expect(result.replyMarkdown).toBe("Final **answer** ready.");
    expect(extractTurnsFromDom(doc)[0]!.markdown).toBe("/study-tutor Summarize RL");
  });

  it("extracts project landing page title and child chats from <project-chat-history>", () => {
    const dom = new JSDOM(
      `<!DOCTYPE html>
      <html><body>
        <project-sidenav-list>
          <a class="is-active" aria-current="page" href="https://gemini.google.com/notebook/706377f9-ec81-4cc3-acc0-c00901a255e6" aria-label="Survey of AI">Survey of AI</a>
        </project-sidenav-list>
        <project-editor-window-v2>
          <notebook-title-container-content><h1>Survey of AI</h1></notebook-title-container-content>
          <project-chat-history>
            <project-chat-row>
              <a data-test-id="navigate-to-recent-chat" href="https://gemini.google.com/app/25eb40a88ef9db1f">
                <h2 data-test-id="chat-title">MDP Simulation Lab</h2>
                <div data-test-id="chat-timestamp">Dec 19</div>
                <p data-test-id="chat-subtitle"></p>
              </a>
            </project-chat-row>
            <project-chat-row>
              <a data-test-id="navigate-to-recent-chat" href="https://gemini.google.com/app/3a4800275175cf37">
                <h2 data-test-id="chat-title">Bridging Search and RL</h2>
                <div data-test-id="chat-timestamp">Dec 18</div>
              </a>
            </project-chat-row>
          </project-chat-history>
        </project-editor-window-v2>
      </body></html>`,
      { url: "https://gemini.google.com/notebook/706377f9-ec81-4cc3-acc0-c00901a255e6" },
    );

    const list = listChatsAndProjectsFromDom(
      dom.window.document,
      "https://gemini.google.com/notebook/706377f9-ec81-4cc3-acc0-c00901a255e6",
    );

    expect(list.project?.title).toBe("Survey of AI");
    expect(list.chats).toHaveLength(2);
    expect(list.chats[0]).toEqual({
      chatId: "25eb40a88ef9db1f",
      title: "MDP Simulation Lab",
      url: "https://gemini.google.com/app/25eb40a88ef9db1f",
      timestamp: "Dec 19",
      projectId: "706377f9-ec81-4cc3-acc0-c00901a255e6",
    });
  });
});
