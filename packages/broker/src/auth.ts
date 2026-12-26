import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function getStateDir(): string {
  const override = process.env.GEMINI_MCP_STATE_DIR;
  if (override && override.trim()) {
    return path.resolve(override.trim());
  }
  return path.join(os.homedir(), ".gemini-web-mcp");
}

export function getTokenPath(stateDir = getStateDir()): string {
  return path.join(stateDir, "token");
}

export function ensureStateDir(stateDir = getStateDir()): string {
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  return stateDir;
}

/**
 * Loads the persistent 256-bit local pairing token or generates one on first run.
 */
export function loadOrCreateToken(stateDir = getStateDir()): string {
  ensureStateDir(stateDir);
  const tokenPath = getTokenPath(stateDir);
  try {
    const existing = fs.readFileSync(tokenPath, "utf8").trim();
    if (existing.length >= 32) {
      return existing;
    }
  } catch {
    // Generate below
  }

  const token = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(tokenPath, `${token}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(tokenPath, 0o600);
  } catch {
    // Windows chmod is a no-op
  }
  return token;
}

export function verifyToken(expected: string, candidate: string | undefined | null): boolean {
  if (!candidate) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(candidate, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
