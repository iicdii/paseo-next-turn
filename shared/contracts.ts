import {
  defineRpc,
  defineSettings,
  defineSubscription,
} from "@getpaseo/plugin";
import { z } from "zod";

export const locales = [
  "en",
  "ko",
  "ja",
  "zh-CN",
  "es",
  "fr",
  "pt-BR",
  "ru",
  "ar",
] as const;
export type Language = (typeof locales)[number];
const profile = z.object({
  mode: z.enum(["auto", "extract-only", "off"]).default("auto"),
  bridge: z.boolean().default(true),
  helper: z.boolean().default(true),
});
export const defaultProfile = profile.parse({});
export const nextTurnSettings = defineSettings({
  id: "preferences",
  scope: "host",
  version: 1,
  schema: z.object({
    enabled: z.boolean().default(true),
    language: z.enum(["auto", ...locales]).default("auto"),
    onSwitch: z.boolean().default(true),
    profiles: z.record(z.string(), profile).default({}),
  }),
});
export type Preferences = z.infer<typeof nextTurnSettings.schema>;
export const deviceSettings = defineSettings({
  id: "keyboard",
  scope: "device",
  version: 1,
  schema: z.object({ tab: z.boolean().default(true) }),
});
export const SkipReason = z.enum([
  "busy",
  "disabled",
  "no_extractable_offer",
  "sensitive_context",
  "bridge_unavailable",
  "tier3_locked",
  "timeout",
  "rate_limit",
  "circuit_open",
  "unavailable",
  "filtered",
]);
export type SkipReason = z.infer<typeof SkipReason>;
export const DiagnosticReason = z.enum([
  ...SkipReason.options,
  "local_only_provider",
  "extract_only",
  "history_only",
  "unfocused",
  "on_switch_disabled",
]);
export type DiagnosticReason = z.infer<typeof DiagnosticReason>;
const id = z.string().min(1).max(256);
const agent = z.object({ agentId: id });
const claim = agent.extend({ epoch: z.int().nonnegative(), suggestionId: id });
const base = agent.extend({
  epoch: z.int().nonnegative(),
  turnSeq: z.int().nonnegative(),
  turnId: id.nullable(),
});
const wireSuggestionText = z.string().min(1).max(280).refine(
  s => s === s.trim() && !/[\r\n\u2028\u2029\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s),
);
export const SuggestionWatchEvent = z.discriminatedUnion("state", [
  base.extend({ state: z.enum(["idle", "cleared", "dismissed", "consumed"]) }),
  base.extend({ state: z.literal("skipped"), reason: SkipReason }),
  base.extend({
    state: z.literal("ready"),
    text: wireSuggestionText,
    suggestionId: id,
    tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  }),
]);
export type SuggestionWatchEvent = z.infer<typeof SuggestionWatchEvent>;
const seq = z.int().nonnegative().optional();
const watchInput = agent.extend({
  clientVersion: z.int().min(1).optional(),
  seq,
  viewerId: id.optional(),
  leaseMs: z.int().min(0).max(180000).optional(),
});
export const suggestionWatchSub = defineSubscription({
  name: "suggestion.watch",
  permissions: ["workspace.write", "daemon.manage"],
  input: watchInput,
  event: SuggestionWatchEvent,
});
const output = z.boolean();
export const suggestionAcceptRpc = defineRpc({
  name: "suggestion.accept",
  permissions: ["workspace.write", "daemon.manage"],
  input: claim,
  output,
});
export const suggestionDismissRpc = defineRpc({
  name: "suggestion.dismiss",
  permissions: ["workspace.write", "daemon.manage"],
  input: claim,
  output,
});
export const suggestionRequestRpc = defineRpc({
  name: "suggestion.request",
  permissions: ["workspace.write", "daemon.manage"],
  input: watchInput.extend({ watchSeq: seq, replaceSuggestionId: id.optional() }),
  output,
});
const viewer = agent.extend({ viewerId: id, seq, watchSeq: seq });
export const suggestionReleaseRpc = defineRpc({
  name: "suggestion.release",
  permissions: ["workspace.write", "daemon.manage"],
  input: viewer.extend({
    reason: z.enum(["typing", "unfocused", "hidden"]),
    expired: z.boolean().optional(),
  }),
  output,
});
export const suggestionPresenceRpc = defineRpc({
  name: "suggestion.presence",
  permissions: ["workspace.write", "daemon.manage"],
  input: viewer.extend({
    focused: z.boolean(),
    manual: z.boolean().optional(),
    focusSeq: z.int().positive().optional(),
    turnSeq: z.int().nonnegative().optional(),
    leaseMs: z.int().min(0).max(180000),
  }),
  output,
});
export const diagnosticReasonLabel = DiagnosticReason.catch("unavailable");
const diagnostic = z.object({
  at: z.int().nonnegative(),
  provider: id.optional(),
  reason: z.string().pipe(diagnosticReasonLabel),
  tier: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  latencyMs: z.int().nonnegative().optional(),
});
export type Diagnostic = z.infer<typeof diagnostic>;
export const suggestionDiagnosticsRpc = defineRpc({
  name: "suggestion.diagnostics",
  permissions: ["daemon.manage"],
  input: z.object({}),
  output: z.array(diagnostic),
});
