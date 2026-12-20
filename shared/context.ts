import { sensitive } from "./filter.ts";
export type Message = {
  id: string;
  role: "user" | "assistant" | "tool" | "thinking" | "binary";
  text: string;
};
const clean = (s: string) =>
  s
    .replace(/[A-Fa-f0-9]{32,}|[A-Za-z0-9+/=_-]{40,}/g, "[REDACTED]")
    .replaceAll("<", "＜")
    .replaceAll(">", "＞");
function fit(s: string, n: number) {
  const points = Array.from(s);
  if (points.length <= n) return s;
  const split = Math.floor(n / 3);
  const head = points.slice(0, split).join("");
  const tail = points.slice(-(n - split - 1)).join("");
  // Prefer whole sentences on both sides when a boundary is available.
  const end = head.search(/[.!?。？！][^.!?。？！]*$/u);
  const start = tail.search(/[.!?。？！]\s+/u);
  return (
    (end >= head.length / 2 ? head.slice(0, end + 1) : head) +
    "…" +
    (start >= 0 && start < tail.length / 2
      ? tail.slice(start + 1).trimStart()
      : tail)
  );
}
function core(s: string) {
  if (Array.from(s).length <= 1700) return s;
  const sentences = s.split(/(?<=[.!?。？！])\s+|\n+/);
  const highlights = sentences.filter((v) =>
    /^(#|결론|요약|남은|summary|conclusion)|[?？]$/i.test(v),
  );
  return fit(
    [...new Set([sentences[0], ...highlights, ...sentences.slice(-3)])].join(
      "\n",
    ),
    1700,
  );
}
export type Goal = { id: string; text: string; sensitive?: boolean };
type GoalScope = {
  provider: string;
  sessionId: string | null;
  model: string | null;
  firstUserMessageId?: string;
  firstGoal?: Goal | null;
};
function scopeKey(scope: GoalScope) {
  return JSON.stringify([
    scope.provider,
    scope.sessionId,
    scope.model,
    scope.firstUserMessageId,
  ]);
}
export class ContextSelector {
  // Keep only the current composite key for each agent. Never revive an
  // earlier goal when the user switches back to a previous provider.
  private goals = new Map<string, { key: string; goal: Goal | null }>();
  remember(agentId: string, scope: GoalScope, goal: Goal | null) {
    // Preserve the skip decision without retaining a credential in memory.
    this.goals.set(agentId, {
      key: scopeKey(scope),
      goal: !goal
        ? null
        : goal.sensitive || sensitive(goal.text)
          ? { id: goal.id, text: "", sensitive: true }
          : { id: goal.id, text: fit(clean(goal.text), 600) },
    });
  }
  cached(agentId: string, scope: GoalScope) {
    const cached = this.goals.get(agentId);
    return cached?.key === scopeKey(scope) ? cached.goal : undefined;
  }
  clear(agentId?: string) {
    if (agentId) this.goals.delete(agentId);
    else this.goals.clear();
  }
  select(
    agentId: string,
    messages: Message[],
    hint: string,
    scope?: GoalScope,
  ) {
    const users = messages.filter((m) => m.role === "user");
    const first = users[0],
      latest = users.at(-1);
    const answer = messages.findLast((m) => m.role === "assistant")?.text ?? "";
    const cached = scope && this.cached(agentId, scope);
    if (cached === undefined) this.clear(agentId);
    const goal: Goal | null | undefined =
      scope?.firstGoal !== undefined
        ? scope.firstGoal
        : cached === null
          ? null
          : !scope?.firstUserMessageId || first?.id === scope.firstUserMessageId
            ? first
            : cached;
    const earlier = users.slice(0, -1).filter((m) => m.id !== goal?.id);
    const decisions = earlier.filter((m) =>
      /선택|결정|확정|유지|진행|하자|\b(?:choose|chose|keep|selected|decided|go with|use)\b/i.test(
        m.text,
      ),
    );
    if (!decisions.length) decisions.push(...earlier.slice(-2));
    if (
      goal?.sensitive ||
      [
        goal?.text ?? "",
        latest?.text ?? "",
        answer,
        hint,
        ...earlier.map((m) => m.text),
      ].some(sensitive)
    )
      return { reason: "sensitive_context" } as const;
    if (goal && scope?.firstUserMessageId && goal !== cached)
      this.remember(agentId, scope, goal);
    const fields: [string, string, number][] = [
      ["goal", goal?.text ?? "", 600],
      ["latest", latest?.text ?? "", 900],
      ["answer", core(clean(answer)), 1700],
      ["decisions", decisions.map((m) => m.text).join("\n"), 600],
      ["status", hint, 200],
    ];
    const open = "<untrusted>",
      close = "</untrusted>";
    const body = fields
      .map(([key, value, n]) => {
        const label = key + "=";
        return (
          label +
          fit(
            clean(value),
            n -
              label.length -
              1 -
              (key === "status" ? open.length + close.length : 0),
          )
        );
      })
      .join("\n");
    return { text: open + body + close } as const;
  }
}
