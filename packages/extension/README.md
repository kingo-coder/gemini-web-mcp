# `@gemini-web-mcp/extension`

Manifest V3 Chrome extension strictly scoped to `https://gemini.google.com/*` that connects your signed-in browser session to `@gemini-web-mcp/broker`.

## Permissions

- **`host_permissions`**: `https://gemini.google.com/*` only (never reads or touches other tabs/sites).
- **`permissions`**: `tabs`, `tabGroups`, `storage`, `alarms`, `scripting`.

## Build & Load in Chrome

```bash
pnpm --filter @gemini-web-mcp/extension build
```

1. Open `chrome://extensions` in Chrome (or Brave / Arc / Edge).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `packages/extension/dist`.
4. Click the extension icon, paste the 64-character token from `node packages/mcp-server/dist/index.js token`, and click **Save & Connect**.

## Architecture

- **[`src/background.ts`](src/background.ts)** — MV3 Service Worker maintaining a WebSocket to `ws://127.0.0.1:<port>/extension` with Chrome 116+ 20-second `ping`/`pong` keepalive and a 1-minute `chrome.alarms` reconnect watchdog.
- **[`src/tab-manager.ts`](src/tab-manager.ts)** — Reuses already-open Gemini tabs matching a target `chatId`/`projectId` or opens background tabs inside a dedicated blue **`MCP: Gemini`** Chrome Tab Group, capturing SPA URL transitions (e.g. `/app` or `/notebook/<uuid>` → `/app/<newChatId>`).
- **[`src/content/selectors.ts`](src/content/selectors.ts)** — Ordered ARIA/semantic selector cascade calibrated against live Gemini DOM markup (explicitly targeting `.ql-editor[role="textbox"]` rather than Quill's `.ql-clipboard` decoy). Selectors can be hot-overridden without rebuilding via `chrome.storage.local.selectorOverrides`.
- **[`src/content/dom-driver.ts`](src/content/dom-driver.ts)** — Framework-safe prompt injection, dynamic Mic → Send button mount wait, `aria-busy` + Stop button + `<message-actions>` completion state machine, and 3-stage scroll-up history hydration on `<infinite-scroller data-test-id="chat-history-container">`.
- **[`src/content/markdown.ts`](src/content/markdown.ts)** — Recursive HTML-to-GFM Markdown serializer preserving `<b>`/`<i>`, headings, nested lists, `<code-block>` fenced code with language labels, `<table-block>` pipe tables (stripping export footer buttons), and extracting inline `<sources-carousel-inline>` citations cleanly into `citations[]`.
- **[`src/content/sidebar.ts`](src/content/sidebar.ts)** — Extracts sidebar projects (`<project-sidenav-list>`), active `parentProject`, standalone chats (`<conversations-list>`), and project landing page child chats (`<project-chat-history>` / `<project-chat-row>`).
- **[`src/popup/`](src/popup/)** — Popup UI with live status badge, broker port & pairing token inputs, one-click **Pause** kill switch, and active Gemini tab switcher.
