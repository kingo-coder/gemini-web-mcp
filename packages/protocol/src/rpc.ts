import { z } from "zod";
import { GeminiTargetSchema } from "./target.js";
import {
  ActiveTabInfoSchema,
  BridgeErrorCodeSchema,
  BridgeStatusSchema,
  ChatSummarySchema,
  ConversationTurnSchema,
  ProjectRefSchema,
} from "./types.js";

export const SendPromptParamsSchema = z.object({
  target: GeminiTargetSchema,
  prompt: z.string().min(1),
  skill: z.string().optional(),
  timeoutMs: z.number().int().positive().optional(),
  newTab: z.boolean().optional(),
});

export type SendPromptParams = z.infer<typeof SendPromptParamsSchema>;

export const SendPromptResultSchema = z.object({
  replyMarkdown: z.string(),
  thinking: z.string().optional(),
  citations: z.array(z.string()).default([]),
  chatId: z.string().optional(),
  url: z.string(),
  title: z.string().optional(),
  parentProject: ProjectRefSchema.optional(),
  turnIndex: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
});

export type SendPromptResult = z.infer<typeof SendPromptResultSchema>;

export const ReadHistoryParamsSchema = z.object({
  target: GeminiTargetSchema,
  lastN: z.number().int().positive().optional(),
  fullHistory: z.boolean().optional(),
  maxScrollSteps: z.number().int().positive().max(100).optional(),
});

export type ReadHistoryParams = z.infer<typeof ReadHistoryParamsSchema>;

export const ReadHistoryResultSchema = z.object({
  chatId: z.string().optional(),
  url: z.string(),
  title: z.string().optional(),
  parentProject: ProjectRefSchema.optional(),
  turns: z.array(ConversationTurnSchema),
  totalRenderedTurns: z.number().int().nonnegative(),
  hydratedToTop: z.boolean(),
});

export type ReadHistoryResult = z.infer<typeof ReadHistoryResultSchema>;

export const ListChatsParamsSchema = z.object({
  target: GeminiTargetSchema.optional(),
});

export type ListChatsParams = z.infer<typeof ListChatsParamsSchema>;

export const ListChatsResultSchema = z.object({
  url: z.string(),
  project: ProjectRefSchema.optional(),
  projects: z.array(ProjectRefSchema).default([]),
  chats: z.array(ChatSummarySchema),
});

export type ListChatsResult = z.infer<typeof ListChatsResultSchema>;

export const OpenTargetParamsSchema = z.object({
  target: GeminiTargetSchema,
  focus: z.boolean().optional(),
});

export type OpenTargetParams = z.infer<typeof OpenTargetParamsSchema>;

export const OpenTargetResultSchema = z.object({
  tabId: z.number().int(),
  url: z.string(),
  chatId: z.string().optional(),
  projectId: z.string().optional(),
});

export type OpenTargetResult = z.infer<typeof OpenTargetResultSchema>;

export const RpcMethodSchema = z.enum([
  "send_prompt",
  "read_history",
  "list_chats",
  "open_target",
  "get_status",
]);

export type RpcMethod = z.infer<typeof RpcMethodSchema>;

export const RpcRequestSchema = z.object({
  type: z.literal("rpc_request"),
  id: z.string().min(1),
  method: RpcMethodSchema,
  params: z.unknown(),
});

export type RpcRequest = z.infer<typeof RpcRequestSchema>;

export const RpcErrorPayloadSchema = z.object({
  code: BridgeErrorCodeSchema,
  message: z.string(),
  details: z.unknown().optional(),
});

export type RpcErrorPayload = z.infer<typeof RpcErrorPayloadSchema>;

export const RpcResponseSchema = z.object({
  type: z.literal("rpc_response"),
  id: z.string().min(1),
  ok: z.boolean(),
  result: z.unknown().optional(),
  error: RpcErrorPayloadSchema.optional(),
});

export type RpcResponse = z.infer<typeof RpcResponseSchema>;

export const ExtensionHelloSchema = z.object({
  type: z.literal("hello"),
  role: z.literal("extension"),
  version: z.string(),
  userAgent: z.string().optional(),
  paused: z.boolean().default(false),
  activeTabs: z.array(ActiveTabInfoSchema).default([]),
});

export const ExtensionStateUpdateSchema = z.object({
  type: z.literal("state_update"),
  paused: z.boolean(),
  activeTabs: z.array(ActiveTabInfoSchema),
});

export const PingMessageSchema = z.object({
  type: z.literal("ping"),
  ts: z.number().optional(),
});

export const PongMessageSchema = z.object({
  type: z.literal("pong"),
  ts: z.number().optional(),
});

export const WireMessageSchema = z.discriminatedUnion("type", [
  RpcRequestSchema,
  RpcResponseSchema,
  ExtensionHelloSchema,
  ExtensionStateUpdateSchema,
  PingMessageSchema,
  PongMessageSchema,
]);

export type WireMessage = z.infer<typeof WireMessageSchema>;

export class BridgeRpcError extends Error {
  readonly code: z.infer<typeof BridgeErrorCodeSchema>;
  readonly details?: unknown;

  constructor(
    code: z.infer<typeof BridgeErrorCodeSchema>,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "BridgeRpcError";
    this.code = code;
    this.details = details;
  }

  toPayload(): RpcErrorPayload {
    return {
      code: this.code,
      message: this.message,
      ...(this.details !== undefined ? { details: this.details } : {}),
    };
  }
}

export { BridgeStatusSchema };
