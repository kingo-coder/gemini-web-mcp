#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadOrCreateToken } from "@gemini-web-mcp/broker";
import { parseMcpServerConfig } from "./config.js";
import { createGeminiMcpServer } from "./server.js";

export * from "./config.js";
export * from "./broker-client.js";
export * from "./scope.js";
export * from "./server.js";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const firstArg = args[0];

  if (firstArg === "token") {
    process.stdout.write(`${loadOrCreateToken()}\n`);
    return;
  }

  if (firstArg === "--help" || firstArg === "-h") {
    process.stdout.write(
      [
        "gemini-web-mcp — Zero-API-key MCP bridge to your signed-in Gemini Chrome session",
        "",
        "Usage:",
        "  gemini-web-mcp [options]          Start stdio MCP server",
        "  gemini-web-mcp token              Print local extension pairing token",
        "",
        "Options:",
        "  --target <url-or-id>              Pin to a Gemini chat URL/ID or Project/Notebook URL",
        "  --project <url-or-manifest.json>  Pin to a Gemini Project/Notebook or JSON manifest",
        "  --skill <name>                    Optional Gemini /skill to apply to prompts",
        "  --account <index>                 Google multi-account index (/u/<index>)",
        "  --allow-unscoped                  Allow accessing chats outside the pinned scope",
        "  --timeout <ms>                    Response timeout in ms (default: 180000)",
        "  --port <port>                     Broker port (default: 41937)",
        "",
      ].join("\n"),
    );
    return;
  }

  const config = parseMcpServerConfig(args);
  const { server, broker } = createGeminiMcpServer(config);
  const transport = new StdioServerTransport();

  await server.connect(transport);

  const cleanup = () => {
    broker.close();
    process.exit(0);
  };
  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);
}

// Only run CLI when invoked directly
const isMain =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith("/index.js") ||
    process.argv[1].endsWith("\\index.js") ||
    process.argv[1].endsWith("gemini-web-mcp"));

if (isMain) {
  void main().catch((err) => {
    process.stderr.write(
      `[gemini-web-mcp:fatal] ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exit(1);
  });
}
