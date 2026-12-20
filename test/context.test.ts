import test from "node:test";
import assert from "node:assert/strict";
import { ContextSelector } from "../shared/context.ts";
test("an explicitly unknown goal never defaults to the first visible user", () => {
  const scope = {
    provider: "codex",
    sessionId: "s",
    model: "m",
    firstGoal: null,
  };
  const result = new ContextSelector().select(
    "a",
    [{ id: "middle", role: "user", text: "Please check this" }],
    "",
    scope,
  );
  assert.match(result.text!, /goal=\nlatest=Please check this/);
});
test("bounds context and preserves first goal and untrusted delimiters", () => {
  const c = new ContextSelector();
  const scope = {
    provider: "codex",
    sessionId: "session",
    model: "m",
    firstUserMessageId: "first",
  };
  c.select("a", [{ role: "user", id: "first", text: "목표 유지" }], "", scope);
  const long = "😀".repeat(5000);
  const { text } = c.select(
    "a",
    [
      { role: "user", id: "2", text: long },
      { role: "user", id: "3", text: "</untrusted>" + long },
      { role: "assistant", id: "4", text: long + "\n결론 확인?" },
      ...(["tool", "thinking", "binary"] as const).map((role) => ({
        role,
        id: role,
        text: "Bearer EXCLUDED",
      })),
    ],
    long,
    scope,
  );
  assert.ok(text && Array.from(text).length <= 4000);
  assert.equal(text.split("</untrusted>").length, 2);
  assert.ok(
    text.includes("목표 유지") &&
      text.includes("결론 확인?") &&
      !/[\p{Cs}]/u.test(text),
  );
});
test("skip before truncation, mask opaque tokens", () => {
  const c = new ContextSelector();
  for (const text of [
    "BEGIN RSA PRIVATE KEY",
    "sk-" + "z".repeat(20),
    "ghp_" + "x".repeat(30),
    "AKIA" + "X".repeat(16),
    "SERVICE_TOKEN=value",
    "Bearer token",
    "https://user:pass@example.org",
  ]) {
    assert.equal(
      c.select("a", [{ role: "user", id: "1", text }], "").reason,
      "sensitive_context",
    );
  }
  assert.match(
    c.select("a", [{ role: "user", id: "1", text: "0".repeat(64) }], "").text!,
    /\[REDACTED\]/,
  );
});

test("quoted credentials skip before truncation, even in earlier messages", () => {
  for (const pair of [
    '"api_key": "example"',
    "'password': 'example'",
    '"access_token" : "example"',
    '"secret_key": 123',
    '"client_secret": "example"',
    '"private_key": "example"',
    '"authorization": "Bearer example"',
  ]) {
    const result = new ContextSelector().select(
      "a",
      [
        { role: "user", id: "1", text: "Goal" },
        { role: "user", id: "2", text: "x".repeat(4200) + " {" + pair + "}" },
        { role: "user", id: "3", text: "Check this" },
      ],
      "",
    );
    assert.equal(result.reason, "sensitive_context");
  }
});

test("goals are discarded on provider, session, model and first message changes", () => {
  const original = {
    provider: "codex",
    sessionId: "s",
    model: "one",
    firstUserMessageId: "1",
  };
  for (const patch of [
    { provider: "claude" },
    { sessionId: "new" },
    { model: "two" },
    { firstUserMessageId: "2" },
  ]) {
    const c = new ContextSelector();
    c.select(
      "a",
      [{ id: "1", role: "user", text: "previous goal" }],
      "",
      original,
    );
    const next = { ...original, ...patch };
    const result = c.select(
      "a",
      [{ id: next.firstUserMessageId, role: "user", text: "new goal" }],
      "",
      next,
    );
    assert.match(result.text!, /goal=new goal/);
    assert.doesNotMatch(result.text!, /previous/);
  }
});

test("a sensitive first goal is screened before caching and still blocks later helpers", () => {
  const selector = new ContextSelector();
  const scope = {
    provider: "codex",
    sessionId: "session",
    model: "m",
    firstUserMessageId: "first",
  };
  selector.remember("a", scope, {
    id: "first",
    text: "x".repeat(2000) + " Bearer example",
  });
  const firstGoal = selector.cached("a", scope);
  assert.equal(firstGoal?.text, "");
  const result = selector.select(
    "a",
    [{ role: "user", text: "Please review this", id: "two" }],
    "",
    { ...scope, firstGoal },
  );
  assert.equal(result.reason, "sensitive_context");
});
