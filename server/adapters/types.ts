import type { Language } from "../../shared/contracts.ts";
import type { Goal } from "../../shared/context.ts";
import type { Route } from "../route.ts";
export type Turn = {
  sessionId: string | null;
  tone?: "formal" | "informal" | null;
  answer: string;
  users: string[];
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
  canStart?: () => boolean;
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
  ): Promise<string | null | { retryAfterMs: number }>;
  dispose?(): void | Promise<void>;
}
