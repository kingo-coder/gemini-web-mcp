# `@gemini-web-mcp/mcp-server`

Thin stdio Model Context Protocol (MCP) server built on `@modelcontextprotocol/sdk`. Each AI agent client spawns its own process configured with a session, Gemini Project/Notebook, or manifest scope, and multiplexes through `@gemini-web-mcp/broker`.

## CLI Usage

```bash
# Print (or generate) the local pairing token for the Chrome extension
node dist/index.js token

# Start stdio MCP server pinned to a specific chat
node dist/index.js --target https://gemini.google.com/app/<chatId>

# Start stdio MCP server pinned to a whole Gemini Project / Notebook
node dist/index.js --project https://gemini.google.com/notebook/<uuid>

# Start stdio MCP server pinned to a local multi-chat JSON manifest
node dist/index.js --project ./gemini-project.json
```

### Flags & Environment Variables

| Flag | Env Var | Description |
| --- | --- | --- |
| `--target <url-or-id>` | `GEMINI_TARGET` | Pin to a chat URL/ID or Project/Notebook URL |
| `--project <url-or-file>` | `GEMINI_PROJECT` | Pin to a native `/notebook/<uuid>` URL or local JSON manifest |
| `--account <index>` | `GEMINI_ACCOUNT_INDEX` | Google multi-account index (`/u/<index>`) |
| `--allow-unscoped` | `GEMINI_ALLOW_UNSCOPED=1` | Allow accessing chats outside the pinned scope |
| `--timeout <ms>` | `GEMINI_MCP_TIMEOUT_MS` | Response timeout in ms (default `180000`) |
| `--port <port>` | `GEMINI_MCP_PORT` | Local broker port (default `41937`) |

## Scope Enforcement

- **Pinned single chat (`--target /app/<chatId>`)**: Restricts tool and resource calls to that chat unless `--allow-unscoped` is passed (returning `SCOPE_VIOLATION` otherwise).
- **Pinned Project/Notebook (`--project /notebook/<uuid>`)**: Allows listing child chats inside the project, reading/continuing those chats (and verifying live `parentProject.id`), and creating new chats inside the project.
- **Unscoped (no `--target` / `--project`)**: Allows accessing any `gemini.google.com` chat or project.

## MCP Tools

- `ask_gemini` — Injects a prompt into Gemini's composer, waits for completion, and returns Markdown, citations, thinking trace, and resolved `chatId`/`url`.
- `read_chat_history` — Reads turns as structured Markdown (`lastN` fast path or `fullHistory: true` scroll-up hydration).
- `list_chats` — Lists chats in the pinned project/manifest, or recent sidebar chats and projects when unscoped.
- `start_new_chat` — Opens a fresh chat (inside the pinned project if set) and optionally sends an initial prompt.
- `get_bridge_status` — Reports extension connectivity, pause state, active Gemini tabs, and active scope.

## MCP Resources

- `gemini://session/info` (`application/json`) — Current target binding, detected parent project, and bridge status.
- `gemini://session/history` (`text/markdown`) — Full Markdown transcript of the active session.
- `gemini://chats` (`application/json`) — Index of chats in the pinned project or sidebar.
- `gemini://chats/{chatId}/history` (`text/markdown`) — Full Markdown transcript for any allowed `chatId`.
