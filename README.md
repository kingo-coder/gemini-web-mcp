# `gemini-web-mcp` (Gemini Tab-Bridge MCP)

Connect any MCP-compatible AI agent (Claude Code, Cursor, Antigravity, Windsurf, custom agents) to your signed-in **`gemini.google.com`** browser session — **without API keys** — supporting individual chats, whole Gemini Projects/Notebooks (`/notebook/<uuid>`), `/skill` prefixes, and full Markdown conversation history.

## Architecture

Instead of headless browsers that trigger Google sign-in walls or cookie-scraping hacks, `gemini-web-mcp` runs directly inside your real signed-in Chrome/Chromium browser:

```
AI Agent(s) ──(stdio MCP)──▶ Thin MCP Server ──(WS + Token)──▶ Local Multiplexing Broker
                                                                     │ (127.0.0.1:41937)
                                                                     ▼
                                                           Chrome MV3 Extension
                                                      (strictly gemini.google.com/*)
                                                                     │
                                                                     ▼
                                                      Chrome Tab Group: "MCP: Gemini"
                                                 ┌───────────────────┴───────────────────┐
                                          /app/<chatId>                        /notebook/<uuid>
```

1. **Scoped Chrome Extension ([`packages/extension`](packages/extension))**: Strictly limited via `host_permissions` to `https://gemini.google.com/*`. Organizes agent-driven tabs in a color-coded **`MCP: Gemini`** Chrome Tab Group so everything remains visible and controllable, with a one-click **Pause** kill switch in the popup.
2. **Local Multiplexing Broker ([`packages/broker`](packages/broker))**: Loopback-only (`127.0.0.1:41937`) WebSocket daemon secured with a 256-bit local pairing token (`~/.gemini-web-mcp/token`, `chmod 0600`) and `Origin: chrome-extension://...` verification. Uses per-session FIFO locks so concurrent agents never interleave typing in the same chat while allowing parallel execution across distinct chats. Auto-starts in the background when the first MCP client connects.
3. **Thin Stdio MCP Server ([`packages/mcp-server`](packages/mcp-server))**: Built with `@modelcontextprotocol/sdk`. Configured at setup time with `--target` (chat URL/ID) or `--project` (Gemini Project/Notebook URL or local JSON manifest), exposing MCP Tools and MCP Resources (`gemini://session/history`, `gemini://chats/{chatId}/history`, etc.).
4. **Shared Protocol ([`packages/protocol`](packages/protocol))**: Shared Zod schemas, Gemini URL/ID target parser, and typed JSON-RPC wire envelopes.

### How History Retrieval & Prompting Work
- **3-Stage History Pipeline**:
  1. **Scroll-up hydration**: Scrolls `<infinite-scroller data-test-id="chat-history-container">` upward with `MutationObserver` settlement detection to load lazy-loaded older turns (skipped automatically on the `lastN` fast path when enough turns are already rendered).
  2. **Semantic turn extraction**: Pairs `<user-query>` (reading `.query-text .query-text-line` while excluding duplicate `.cdk-visually-hidden` labels, and capturing `<user-query-file-preview>` attachment metadata) with `<model-response>` (`.markdown-main-panel` + `<thinking-overlay>`).
  3. **DOM → GFM Markdown serialization**: Preserves bold (`<b>`/`<strong>`), italic (`<i>`/`<em>`), headings, nested lists, `<code-block>` fenced code with language tags, `<table-block>` tables (stripping export footer buttons), and extracts inline `<sources-carousel-inline>` citations cleanly into a separate `citations[]` field.
- **Reliable Generation Detection**: Injects text into `.ql-editor[role="textbox"][contenteditable="true"]` (avoiding Quill's sibling `.ql-clipboard`), waits for Angular's dynamic Mic → Send button swap, and monitors `aria-busy`, Stop-button visibility, `<message-actions>`, and DOM quiet settlement.

---

## Prerequisites

- **Node.js** `>= 20` (tested on Node 22)
- **pnpm** (`corepack enable` or `npm i -g pnpm`)
- **Google Chrome** (or Chromium / Brave / Arc / Edge) signed into [gemini.google.com](https://gemini.google.com)

---

## Quick Start

### 1. Clone, Install & Build
```bash
git clone https://github.com/kingo-coder/gemini-web-mcp.git
cd gemini-web-mcp
pnpm install
pnpm build
```

### 2. Load the Chrome Extension
1. Open `chrome://extensions` in your signed-in Chrome browser.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select `packages/extension/dist`.

### 3. Pair Once With Your Local Token
Print your locally generated 64-character pairing token:
```bash
node packages/mcp-server/dist/index.js token
```
Click the **Gemini Tab-Bridge** extension icon in Chrome, paste the token, and click **Save & Connect**.

*(The first MCP client automatically spawns the background broker daemon on `127.0.0.1:41937`. To run it in the foreground for debugging, use `node packages/broker/dist/cli.js start`.)*

---

## MCP Client Configuration

### Pin to a Specific Chat Session
```json
{
  "mcpServers": {
    "gemini-chat": {
      "command": "node",
      "args": [
        "/ABSOLUTE/PATH/TO/gemini-web-mcp/packages/mcp-server/dist/index.js",
        "--target",
        "https://gemini.google.com/app/YOUR_CHAT_ID"
      ]
    }
  }
}
```

### Pin to a Whole Gemini Project / Notebook
```json
{
  "mcpServers": {
    "gemini-project": {
      "command": "node",
      "args": [
        "/ABSOLUTE/PATH/TO/gemini-web-mcp/packages/mcp-server/dist/index.js",
        "--project",
        "https://gemini.google.com/notebook/YOUR_PROJECT_UUID"
      ]
    }
  }
}
```

### Pin to a Custom Multi-Chat JSON Manifest (with optional `/skill`)
```json
{
  "mcpServers": {
    "gemini-workspace": {
      "command": "node",
      "args": [
        "/ABSOLUTE/PATH/TO/gemini-web-mcp/packages/mcp-server/dist/index.js",
        "--project",
        "/ABSOLUTE/PATH/TO/gemini-project.json",
        "--skill",
        "code-review"
      ]
    }
  }
}
```

Example `gemini-project.json`:
```json
{
  "name": "My Research Workspace",
  "projectUrl": "https://gemini.google.com/notebook/706377f9-ec81-4cc3-acc0-c00901a255e6",
  "defaultSkill": "study-tutor",
  "chats": [
    { "alias": "mdp-lab", "chatId": "25eb40a88ef9db1f" },
    { "alias": "rl-search", "chatId": "3a4800275175cf37" }
  ]
}
```

### CLI Flags & Environment Variables

| Flag | Env Var | Description |
| --- | --- | --- |
| `--target <url-or-id>` | `GEMINI_TARGET` | Pin to a Gemini chat URL/ID or Project/Notebook URL |
| `--project <url-or-file>` | `GEMINI_PROJECT` | Pin to a native `/notebook/<uuid>` URL or local JSON manifest |
| `--skill <name>` | `GEMINI_SKILL` | Optional Gemini `/skill` prepended to prompts |
| `--account <index>` | `GEMINI_ACCOUNT_INDEX` | Google multi-account index (`/u/<index>`) |
| `--allow-unscoped` | `GEMINI_ALLOW_UNSCOPED=1` | Allow accessing chats outside the pinned scope |
| `--timeout <ms>` | `GEMINI_MCP_TIMEOUT_MS` | Response timeout in ms (default `180000`) |
| `--port <port>` | `GEMINI_MCP_PORT` | Local broker port (default `41937`) |

---

## Available MCP Tools & Resources

### Tools
| Tool | Description |
| --- | --- |
| `ask_gemini` | Type and send a prompt directly into Gemini's composer, wait for generation to complete, and return Markdown, citations, thinking trace, and resolved URL/`chatId`. |
| `read_chat_history` | Read turns as structured Markdown (`lastN` fast path or `fullHistory: true` scroll-up hydration), including attachments and detected `parentProject`. |
| `list_chats` | List child chats inside a pinned Gemini Project/Notebook (`<project-chat-row>`), manifest chats, or recent sidebar chats and projects. |
| `start_new_chat` | Open a new chat (inside the pinned Project/Notebook if set) and optionally send an initial prompt. |
| `get_bridge_status` | Inspect extension connection status, pause state, active Gemini tabs, and current scope. |

### Resources
- `gemini://session/info` — Current target binding, detected parent project, and bridge status (`application/json`)
- `gemini://session/history` — Full Markdown transcript of the active session (`text/markdown`)
- `gemini://chats` — Index of chats in the pinned project or sidebar (`application/json`)
- `gemini://chats/{chatId}/history` — Full Markdown transcript for any allowed chat ID (`text/markdown`)

---

## Security & Responsible Use

- **Zero credential export**: The extension never reads or exports Google cookies or auth tokens; it operates strictly inside your signed-in `gemini.google.com` tabs. If Google asks for sign-in or verification, the bridge stops and returns `AUTH_REQUIRED` for you to handle manually.
- **Local-only broker**: Binds strictly to `127.0.0.1`, enforces `Origin: chrome-extension://...`, and authenticates every WebSocket handshake with a 256-bit local secret (`~/.gemini-web-mcp/token`).
- **Selector resilience**: If Google updates Gemini's frontend DOM, selectors can be hot-overridden via `chrome.storage.local.selectorOverrides` without rebuilding.
- **Personal use**: Runs against your own Gemini web account quota; use at reasonable request rates in accordance with Google's Terms of Service.

---

## Development

```bash
pnpm typecheck
pnpm build
pnpm test
```

## License

MIT
