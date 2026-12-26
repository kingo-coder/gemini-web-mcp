# `@gemini-web-mcp/protocol`

Shared TypeScript types, Zod validation schemas, Gemini target URL/ID parser, and JSON-RPC wire contracts used across `@gemini-web-mcp/broker`, `@gemini-web-mcp/mcp-server`, and `@gemini-web-mcp/extension`.

## Modules

- **[`src/target.ts`](src/target.ts)** — Strict parser and canonical URL builder for `https://gemini.google.com` targets:
  - `parseGeminiTarget(input, { accountIndex? })` — Parses:
    - Standalone or project chat URLs (`https://gemini.google.com/app/<chatId>`) and raw chat IDs
    - Gemini Project / Notebook URLs (`https://gemini.google.com/notebook/<uuid>`, `/project/<id>`, `/projects/<id>`)
    - Project sub-chat URLs (`/(notebook|project|projects)/<projectId>/<chatId>`)
    - Multi-account URLs (`/u/<N>/...`)
    - Generic `https://gemini.google.com/...` URLs as `custom_url` passthrough
    - Rejects non-HTTPS and non-`gemini.google.com` hosts
  - `buildTargetUrl(target)` — Reconstructs canonical URLs with `/u/<N>` prefix when needed
  - `targetLockKey(target)` — Computes per-session mutex keys used by the broker
  - `extractChatIdFromUrl(url)` / `extractProjectIdFromUrl(url)`
- **[`src/types.ts`](src/types.ts)** — Shared domain schemas (`ConversationTurn`, `ChatSummary`, `ProjectRef`, `AttachmentMeta`, `ActiveTabInfo`, `BridgeStatus`, `ProjectManifest`, `SelectorOverrides`, `BridgeErrorCode`).
- **[`src/rpc.ts`](src/rpc.ts)** — Typed WebSocket wire messages (`hello`, `state_update`, `ping`, `pong`, `rpc_request`, `rpc_response`), RPC payload schemas (`send_prompt`, `read_history`, `list_chats`, `open_target`, `get_status`), and `BridgeRpcError`.

## Scripts

```bash
pnpm --filter @gemini-web-mcp/protocol typecheck
pnpm --filter @gemini-web-mcp/protocol build
```
