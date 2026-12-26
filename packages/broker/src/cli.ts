#!/usr/bin/env node
import http from "node:http";
import { DEFAULT_BROKER_PORT } from "@gemini-web-mcp/protocol";
import { getStateDir, loadOrCreateToken } from "./auth.js";
import {
  isBrokerHealthy,
  readBrokerLock,
  removeBrokerLock,
  writeBrokerLock,
} from "./daemon.js";
import { GeminiBrokerServer } from "./server.js";

function parsePort(args: string[]): number {
  const idx = args.indexOf("--port");
  if (idx !== -1 && args[idx + 1]) {
    const parsed = Number.parseInt(args[idx + 1]!, 10);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  if (process.env.GEMINI_MCP_PORT) {
    const parsed = Number.parseInt(process.env.GEMINI_MCP_PORT, 10);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return DEFAULT_BROKER_PORT;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0] ?? "start";
  const stateDir = getStateDir();

  if (cmd === "token") {
    const token = loadOrCreateToken(stateDir);
    process.stdout.write(`${token}\n`);
    return;
  }

  if (cmd === "status") {
    const lock = readBrokerLock(stateDir);
    const port = lock?.port ?? parsePort(args);
    const host = lock?.host ?? "127.0.0.1";
    const healthy = await isBrokerHealthy(host, port);
    if (!healthy) {
      process.stdout.write(JSON.stringify({ running: false, host, port }, null, 2) + "\n");
      process.exitCode = 1;
      return;
    }
    const body = await new Promise<string>((resolve, reject) => {
      http
        .get({ host, port, path: "/health" }, (res) => {
          let data = "";
          res.on("data", (chunk) => (data += chunk));
          res.on("end", () => resolve(data));
        })
        .on("error", reject);
    });
    process.stdout.write(`${body}\n`);
    return;
  }

  if (cmd === "stop") {
    const lock = readBrokerLock(stateDir);
    if (!lock) {
      process.stdout.write("Broker is not running.\n");
      return;
    }
    try {
      process.kill(lock.pid, "SIGTERM");
      removeBrokerLock(stateDir);
      process.stdout.write(`Stopped broker (pid ${lock.pid}).\n`);
    } catch (err) {
      removeBrokerLock(stateDir);
      process.stdout.write(
        `Cleaned up stale broker lock (pid ${lock.pid}): ${err instanceof Error ? err.message : String(err)}\n`,
      );
    }
    return;
  }

  if (cmd === "start") {
    const port = parsePort(args);
    const token = loadOrCreateToken(stateDir);
    const server = new GeminiBrokerServer({
      port,
      host: "127.0.0.1",
      token,
      onLog: (level, msg) => {
        process.stderr.write(`[broker:${level}] ${msg}\n`);
      },
    });
    const bound = await server.start();
    writeBrokerLock(
      {
        pid: process.pid,
        host: bound.host,
        port: bound.port,
        startedAt: new Date().toISOString(),
      },
      stateDir,
    );

    const shutdown = async () => {
      removeBrokerLock(stateDir);
      await server.stop();
      process.exit(0);
    };

    process.on("SIGINT", () => void shutdown());
    process.on("SIGTERM", () => void shutdown());
    return;
  }

  process.stderr.write(`Unknown command "${cmd}". Usage: gemini-web-broker [start|stop|status|token]\n`);
  process.exitCode = 1;
}

void main().catch((err) => {
  process.stderr.write(`[broker:fatal] ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
