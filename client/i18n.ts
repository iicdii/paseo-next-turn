import { type Diagnostic, type DiagnosticReason, diagnosticReasonLabel } from "../shared/contracts.ts";
import { defineTranslations } from "@getpaseo/plugin/client";
import { resources } from "./i18n-resources.ts";

export const messages = defineTranslations({ resources });

export function diagnosticLine(
  { at, provider, reason, tier, latencyMs }: Diagnostic,
  t: (key: `skip_${DiagnosticReason}` | `tier_${1 | 2 | 3}`) => string,
) {
  const time = new Date(at).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  return [
    time,
    provider,
    t(`skip_${diagnosticReasonLabel.parse(reason)}`),
    tier !== undefined && t(`tier_${tier}`),
    latencyMs !== undefined && latencyMs + " ms",
  ]
    .filter(Boolean)
    .join(" · ");
}
