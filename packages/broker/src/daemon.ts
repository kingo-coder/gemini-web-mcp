import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_BROKER_PORT } from "@gemini-web-mcp/protocol";
import { ensureStateDir, getStateDir, loadOrCreateToken } from "./auth.js";

export interface BrokerLockInfo {
  pid: number;
  port: number;
  host: string;
  startedAt: string;
}

export function getBrokerLockPath(stateDir = getStateDir()): string {
  return path.join(stateDir, "broker.json");
}

export function readBrokerLock(stateDir = getStateDir()): BrokerLockInfo | null {
  try {
    const raw = fs.readFileSync(getBrokerLockPath(stateDir), "utf8");
    const parsed = JSON.parse(raw) as Partial<BrokerLockInfo>;
    if (
      typeof parsed.pid === "number" &&
      typeof parsed.port === "number" &&
      typeof parsed.host === "string"
    ) {
      return {
        pid: parsed.pid,
        port: parsed.port,
        host: parsed.host,
        startedAt: parsed.startedAt ?? new Date().toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function writeBrokerLock(info: BrokerLockInfo, stateDir = getStateDir()): void {
  ensureStateDir(stateDir);
  fs.writeFileSync(getBrokerLockPath(stateDir), JSON.stringify(info, null, 2), {
    mode: 0o600,
  });
}

export function removeBrokerLock(stateDir = getStateDir()): void {
  try {
    fs.unlinkSync(getBrokerLockPath(stateDir));
  } catch {
    // ignore
  }
}

export function isBrokerHealthy(host: string, port: number, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get({ host, port, path: "/health", timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

export interface EnsureBrokerOptions {
  port?: number;
  host?: string;
  stateDir?: string;
  cliScriptPath?: string;
  waitTimeoutMs?: number;
}

/**
 * Ensures the local broker daemon is running, spawning it detached if needed.
 */
export async function ensureBrokerRunning(
  options: EnsureBrokerOptions = {},
): Promise<{ host: string; port: number; token: string }> {
  const stateDir = options.stateDir ?? getStateDir();
  const host = options.host ?? "127.0.0.1";
  const desiredPort =
    options.port ??
    (process.env.GEMINI_MCP_PORT ? Number.parseInt(process.env.GEMINI_MCP_PORT, 10) : DEFAULT_BROKER_PORT);
  const token = loadOrCreateToken(stateDir);

  const existing = readBrokerLock(stateDir);
  if (existing && (await isBrokerHealthy(existing.host, existing.port))) {
    return { host: existing.host, port: existing.port, token };
  }

  if (await isBrokerHealthy(host, desiredPort)) {
    return { host, port: desiredPort, token };
  }

  const cliPath =
    options.cliScriptPath ??
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "cli.js");

  const child = spawn(process.execPath, [cliPath, "start", "--port", String(desiredPort)], {
    detached: true,
    stdio: "ignore",
    env: {
      ...process.env,
      GEMINI_MCP_STATE_DIR: stateDir,
    },
  });
  child.unref();

  const deadline = Date.now() + (options.waitTimeoutMs ?? 8000);
  while (Date.now() < deadline) {
    if (await isBrokerHealthy(host, desiredPort, 500)) {
      return { host, port: desiredPort, token };
    }
    await new Promise((r) => setTimeout(r, 150));
  }

  throw new Error(
    `Failed to start local Gemini MCP broker on ${host}:${desiredPort}. Try running 'gemini-web-broker start' directly to inspect logs.`,
  );
}
