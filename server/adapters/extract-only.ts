import { extract } from "../../shared/extract.ts";
import { normalizeOutcome } from "./types.ts";
import type { PredictionAdapter } from "./types.ts";
export const extractOnly: PredictionAdapter = {
  tier: 1,
  timeoutMs: 300,
  async predict({ answer, users, language, signal }) {
    return normalizeOutcome(signal.aborted ? null : extract(answer, users, language));
  },
};
