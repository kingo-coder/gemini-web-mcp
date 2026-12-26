import { z } from "zod";

export const DEFAULT_BROKER_PORT = 41937;
export const DEFAULT_REQUEST_TIMEOUT_MS = 180_000;
export const GEMINI_ORIGIN = "https://gemini.google.com";

export const BridgeErrorCodeSchema = z.enum([
  "EXTENSION_DISCONNECTED",
  "AUTH_REQUIRED",
  "GENERATION_TIMEOUT",
  "SELECTOR_NOT_FOUND",
  "SESSION_PAUSED",
  "RATE_LIMITED",
  "INVALID_TARGET",
  "SCOPE_VIOLATION",
  "TAB_ERROR",
  "INTERNAL_ERROR",
]);

export type BridgeErrorCode = z.infer<typeof BridgeErrorCodeSchema>;

export const ProjectRefSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
});

export type ProjectRef = z.infer<typeof ProjectRefSchema>;

export const ChatSummarySchema = z.object({
  chatId: z.string(),
  title: z.string(),
  url: z.string(),
  timestamp: z.string().optional(),
  subtitle: z.string().optional(),
  projectId: z.string().optional(),
});

export type ChatSummary = z.infer<typeof ChatSummarySchema>;

export const AttachmentMetaSchema = z.object({
  kind: z.enum(["video", "image", "file"]),
  label: z.string(),
  duration: z.string().optional(),
});

export type AttachmentMeta = z.infer<typeof AttachmentMetaSchema>;

export const ConversationTurnSchema = z.object({
  id: z.string().optional(),
  index: z.number().int().nonnegative(),
  role: z.enum(["user", "model"]),
  markdown: z.string(),
  thinking: z.string().optional(),
  citations: z.array(z.string()).default([]),
  attachments: z.array(AttachmentMetaSchema).default([]),
});

export type ConversationTurn = z.infer<typeof ConversationTurnSchema>;

export const ActiveTabInfoSchema = z.object({
  tabId: z.number().int(),
  url: z.string(),
  title: z.string(),
  chatId: z.string().optional(),
  projectId: z.string().optional(),
  inGroup: z.boolean(),
});

export type ActiveTabInfo = z.infer<typeof ActiveTabInfoSchema>;

export const BridgeStatusSchema = z.object({
  brokerVersion: z.string(),
  extensionConnected: z.boolean(),
  paused: z.boolean(),
  browserUserAgent: z.string().optional(),
  activeTabs: z.array(ActiveTabInfoSchema),
  activeLocks: z.array(z.string()),
});

export type BridgeStatus = z.infer<typeof BridgeStatusSchema>;

export const ProjectManifestChatSchema = z.object({
  chatId: z.string().min(1),
  alias: z.string().optional(),
  url: z.string().optional(),
});

export const ProjectManifestSchema = z.object({
  name: z.string().min(1),
  accountIndex: z.number().int().nonnegative().optional(),
  projectUrl: z.string().optional(),
  defaultSkill: z.string().optional(),
  chats: z.array(ProjectManifestChatSchema).default([]),
});

export type ProjectManifest = z.infer<typeof ProjectManifestSchema>;

export const SelectorOverridesSchema = z.record(z.string(), z.array(z.string()));
export type SelectorOverrides = z.infer<typeof SelectorOverridesSchema>;
