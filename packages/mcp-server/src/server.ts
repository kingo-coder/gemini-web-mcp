import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { BrokerClient } from "./broker-client.js";
import type { McpServerConfig } from "./config.js";
import { registerGeminiResources } from "./resources.js";
import { SessionScopeManager } from "./scope.js";
import { registerGeminiTools } from "./tools.js";

export interface CreatedGeminiMcpServer {
  server: McpServer;
  broker: BrokerClient;
  scope: SessionScopeManager;
}

export function createGeminiMcpServer(config: McpServerConfig): CreatedGeminiMcpServer {
  const server = new McpServer({
    name: "gemini-web-mcp",
    version: "0.1.0",
  });

  const broker = new BrokerClient({
    host: config.brokerHost,
    port: config.brokerPort,
    ...(config.brokerToken ? { token: config.brokerToken } : {}),
    ...(config.noAutoSpawn ? { noAutoSpawn: true } : {}),
    defaultTimeoutMs: config.timeoutMs,
  });

  const scope = new SessionScopeManager(config);
  registerGeminiTools(server, broker, scope);
  registerGeminiResources(server, broker, scope);

  return { server, broker, scope };
}
