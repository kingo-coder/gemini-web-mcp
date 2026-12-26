# `@gemini-web-mcp/broker`

Always-on local multiplexing WebSocket daemon bridging multiple concurrent MCP server instances to a single signed-in Chrome extension connection.

## Features

- **Loopback-only binding**: Listens strictly on `127.0.0.1:41937` (override via `GEMINI_MCP_PORT` or `--port`).
- **Local pairing token auth**: Automatically generates a 256-bit hex secret on first run and saves it to `~/.gemini-web-mcp/token` (`chmod 0600`), verified with `crypto.timingSafeEqual`.
- **Origin enforcement**: Connections on `/extension` must present a `chrome-extension://` (or `moz-extension://` / `extension://`) `Origin` header in addition to the pairing token.
- **Per-session FIFO locking (`KeyedMutex`)**: Concurrent RPCs targeting the same chat serialize in order so agents never interleave typing in the same prompt box, while RPCs targeting different chats execute concurrently across separate tabs.
- **Auto-spawn daemon**: `@gemini-web-mcp/mcp-server` calls `ensureBrokerRunning()` to spawn the broker detached in the background automatically if it is not already healthy (tracked via `~/.gemini-web-mcp/broker.json`).

## CLI Usage

```bash
# Print (or generate on first run) the 64-char local pairing token
node dist/cli.js token

# Start the broker in the foreground (useful for debugging)
node dist/cli.js start [--port 41937]

# Check broker health and connected extension status
node dist/cli.js status

# Stop the background broker daemon
node dist/cli.js stop
```

## Endpoints

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `GET /health` | Loopback | JSON health check and `BridgeStatus` |
| `WS /extension?token=<token>` | Token + Extension `Origin` | Chrome MV3 extension channel |
| `WS /client` | `Authorization: Bearer <token>` | Stdio MCP server client channel |

## Environment Variables

- `GEMINI_MCP_PORT` — Override listening port (default `41937`).
- `GEMINI_MCP_STATE_DIR` — Override state directory storing `token` and `broker.json` (default `~/.gemini-web-mcp`).
