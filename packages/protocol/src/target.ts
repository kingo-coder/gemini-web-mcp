import { z } from "zod";
import { GEMINI_ORIGIN } from "./types.js";

export const ProjectRoutePrefixSchema = z.enum(["notebook", "project", "projects"]);
export type ProjectRoutePrefix = z.infer<typeof ProjectRoutePrefixSchema>;

export const GeminiTargetSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("new_chat"),
    accountIndex: z.number().int().nonnegative().optional(),
  }),
  z.object({
    kind: z.literal("chat"),
    chatId: z.string().min(1),
    accountIndex: z.number().int().nonnegative().optional(),
  }),
  z.object({
    kind: z.literal("project"),
    projectId: z.string().min(1),
    routePrefix: ProjectRoutePrefixSchema.default("notebook"),
    accountIndex: z.number().int().nonnegative().optional(),
  }),
  z.object({
    kind: z.literal("project_chat"),
    projectId: z.string().min(1),
    chatId: z.string().min(1),
    routePrefix: ProjectRoutePrefixSchema.default("notebook"),
    accountIndex: z.number().int().nonnegative().optional(),
  }),
  z.object({
    kind: z.literal("custom_url"),
    url: z.string().url(),
    accountIndex: z.number().int().nonnegative().optional(),
  }),
]);

export type GeminiTarget = z.infer<typeof GeminiTargetSchema>;

const RAW_ID_REGEX = /^[a-zA-Z0-9_-]{6,128}$/;

export interface ParseTargetOptions {
  accountIndex?: number;
}

/**
 * Parses a Gemini URL or raw chat ID into a strongly typed GeminiTarget.
 * Strictly validates that URLs target https://gemini.google.com.
 */
export function parseGeminiTarget(
  input: string,
  options: ParseTargetOptions = {},
): GeminiTarget {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Target cannot be empty");
  }

  // Raw ID shorthand (e.g. "f54206f01ed90cd4")
  if (!trimmed.includes("://") && !trimmed.startsWith("/")) {
    if (!RAW_ID_REGEX.test(trimmed)) {
      throw new Error(
        `Invalid Gemini target "${trimmed}": expected a https://gemini.google.com URL or alphanumeric session ID`,
      );
    }
    return {
      kind: "chat",
      chatId: trimmed,
      ...(options.accountIndex !== undefined
        ? { accountIndex: options.accountIndex }
        : {}),
    };
  }

  const normalizedInput = trimmed.startsWith("/")
    ? `${GEMINI_ORIGIN}${trimmed}`
    : trimmed;

  let parsed: URL;
  try {
    parsed = new URL(normalizedInput);
  } catch {
    throw new Error(`Invalid URL: "${trimmed}"`);
  }

  if (parsed.protocol !== "https:" || parsed.hostname !== "gemini.google.com") {
    throw new Error(
      `Unsupported host "${parsed.origin}": only ${GEMINI_ORIGIN} URLs are allowed`,
    );
  }

  const segments = parsed.pathname.split("/").filter(Boolean);
  let accountIndex = options.accountIndex;
  let offset = 0;

  if (segments[0] === "u" && segments[1] !== undefined && /^\d+$/.test(segments[1])) {
    const urlAccountIndex = Number.parseInt(segments[1], 10);
    if (accountIndex === undefined) {
      accountIndex = urlAccountIndex;
    }
    offset = 2;
  }

  const head = segments[offset];
  const id1 = segments[offset + 1];
  const id2 = segments[offset + 2];

  const accountProp = accountIndex !== undefined ? { accountIndex } : {};

  if (!head || (head === "app" && !id1)) {
    return { kind: "new_chat", ...accountProp };
  }

  if (head === "app" && id1) {
    return { kind: "chat", chatId: id1, ...accountProp };
  }

  if (head === "notebook" || head === "project" || head === "projects") {
    if (id1 && id1 !== "view" && id1 !== "create") {
      if (id2) {
        return {
          kind: "project_chat",
          routePrefix: head,
          projectId: id1,
          chatId: id2,
          ...accountProp,
        };
      }
      return {
        kind: "project",
        routePrefix: head,
        projectId: id1,
        ...accountProp,
      };
    }
  }

  return {
    kind: "custom_url",
    url: parsed.toString(),
    ...accountProp,
  };
}

/**
 * Builds the canonical https://gemini.google.com URL for a parsed GeminiTarget.
 */
export function buildTargetUrl(target: GeminiTarget): string {
  if (target.kind === "custom_url") {
    return target.url;
  }

  const accountPrefix =
    target.accountIndex !== undefined && target.accountIndex > 0
      ? `/u/${target.accountIndex}`
      : "";

  switch (target.kind) {
    case "new_chat":
      return `${GEMINI_ORIGIN}${accountPrefix}/app`;
    case "chat":
      return `${GEMINI_ORIGIN}${accountPrefix}/app/${encodeURIComponent(target.chatId)}`;
    case "project":
      return `${GEMINI_ORIGIN}${accountPrefix}/${target.routePrefix}/${encodeURIComponent(target.projectId)}`;
    case "project_chat":
      return `${GEMINI_ORIGIN}${accountPrefix}/${target.routePrefix}/${encodeURIComponent(target.projectId)}/${encodeURIComponent(target.chatId)}`;
  }
}

/**
 * Computes the mutex lock key for a target so concurrent requests to the same
 * Gemini conversation serialize cleanly while distinct chats execute in parallel.
 */
export function targetLockKey(target: GeminiTarget): string {
  const acct = target.accountIndex ?? 0;
  switch (target.kind) {
    case "chat":
      return `u${acct}:chat:${target.chatId}`;
    case "project":
      return `u${acct}:project:${target.projectId}`;
    case "project_chat":
      return `u${acct}:chat:${target.chatId}`;
    case "new_chat":
      return `u${acct}:new_chat`;
    case "custom_url":
      return `u${acct}:url:${target.url}`;
  }
}

/**
 * Extracts a chatId from a Gemini URL if present (returns undefined otherwise).
 */
export function extractChatIdFromUrl(url: string): string | undefined {
  try {
    const parsed = parseGeminiTarget(url);
    if (parsed.kind === "chat" || parsed.kind === "project_chat") {
      return parsed.chatId;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * Extracts a project/notebook ID from a Gemini URL if present.
 */
export function extractProjectIdFromUrl(url: string): string | undefined {
  try {
    const parsed = parseGeminiTarget(url);
    if (parsed.kind === "project" || parsed.kind === "project_chat") {
      return parsed.projectId;
    }
    return undefined;
  } catch {
    return undefined;
  }
}
