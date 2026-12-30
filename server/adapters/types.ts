import type { Language } from "../../shared/contracts.ts";
import type { Goal } from "../../shared/context.ts";
import type { Route } from "../route.ts";
export type Turn = {
  lastAssistantMessageId?: string | null;
  sessionId: string | null;
  tone?: "formal" | "informal" | null;
  shorthand?: boolean;
  answer: string;
  users: string[];
  tailUserId?: string;
  userMessageIds?: string[];
  firstUserMessageId?: string;
  firstGoal?: Goal | null;
  timelineEpoch?: string;
  segmentStart?: number;
  tailSeq?: number;
  hasOlder?: boolean;
  profile: string;
  model: string | null;
  agentId: string;
  turnId: string | null;
};
export type PredictionInput = Turn & {
  canStart?: () => boolean | Promise<boolean>;
  signal: AbortSignal;
  deadline: number;
  language: Language | "auto";
  route: Route | null;
  context?: string;
};
export interface PredictionAdapter {
  tier: 1 | 2 | 3;
  timeoutMs: number;
  available?(route: Route, agentId: string): boolean;
  predict(
    input: PredictionInput,
  ): Promise<RawPrediction>;
  dispose?(): void | Promise<void>;
}

export type UnavailableCause =
  | "not_connected" | "legacy_wrapper" | "no_turn_anchor" | "stale_turn"
  | "backpressure" | "protocol_error" | "harness_error" | "transport_lost";

export type PredictionOutcome =
  | { kind: "suggestion"; text: string }
  | { kind: "empty" }
  | { kind: "rate_limit"; retryAfterMs: number }
  | { kind: "unavailable"; cause: UnavailableCause; spent: "none" | "unknown" };

type RawPrediction = PredictionOutcome | string | null | { retryAfterMs: number };

export function normalizeOutcome(raw: RawPrediction): PredictionOutcome {
  if (typeof raw === "string" || raw === null)
    return raw?.trim() ? { kind: "suggestion", text: raw } : { kind: "empty" };
  if ("retryAfterMs" in raw)
    return { kind: "rate_limit", retryAfterMs: Math.max(0, Math.min(3600000, raw.retryAfterMs || 0)) };
  return raw;
}
