import test from "node:test";
import assert from "node:assert/strict";
import * as c from "../shared/contracts.ts";
import { Store } from "../client/store.ts";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { resolveRoute, type Api } from "../server/route.ts";
test("SDK namespace, defaults and snapshot shape", () => {
  const names = Object.values(c)
    .filter((v) => typeof v === "object" && "name" in v)
    .map((v) => v.name);
  assert.deepEqual(
    names.sort(),
    [
      "accept",
      "diagnostics",
      "dismiss",
      "presence",
      "release",
      "request",
      "watch",
    ].map((n) => "suggestion." + n),
  );
  assert.equal(c.defaultProfile.helper, true);
  assert.equal(c.deviceSettings.schema.parse({}).tab, true);
  assert.equal(c.nextTurnSettings.schema.parse({}).onSwitch, true);
  assert.equal(c.nextTurnSettings.schema.parse({ onSwitch: false }).onSwitch, false);
  assert.throws(() =>
    c.SuggestionWatchEvent.parse({
      agentId: "x",
      epoch: 1,
      turnId: null,
      turnSeq: 1,
      state: "ready",
    }),
  );
  assert.throws(() => c.SkipReason.parse("raw diagnostic"));
});
test("only the owner renders and only the winning empty composer receives text", async () => {
  const s = new Store(),
    id = "a",
    one = Symbol(),
    two = Symbol();
  const first = s.mount(id, one);
  s.mount(id, two);
  assert.ok(s.owner(id, one));
  assert.ok(!s.owner(id, two));
  first();
  assert.ok(s.owner(id, two));
  s.beacon(one, id, true);
  s.update(id, {
    agentId: id,
    epoch: 1,
    turnId: null,
    turnSeq: 1,
    state: "ready",
    tier: 1,
    text: "Please add tests.",
    suggestionId: "choice",
  });
  const calls: string[] = [];
  const composer = {
    prompt: " ",
    insertText: (text: string) => calls.push(text),
    focus: async () => calls.push("focus"),
  };
  let win = false;
  const client = {
    composers: () => [composer],
    rpc: async () => win,
  } as unknown as PluginClientContext;
  await s.run(client, id, "accept");
  composer.prompt = "";
  await s.run(client, id, "accept");
  win = true;
  const pending = s.run(client, id, "accept");
  composer.prompt = "typed";
  await pending;
  assert.deepEqual(calls, []);
  composer.prompt = "";
  await s.run(client, id, "accept");
  assert.deepEqual(calls, ["Please add tests.", "focus"]);
  s.dispose();
});
test("routes merge overrides privately and reject ambiguous profiles", async () => {
  const wrap = (providers: object) =>
    ({
      config: { get: async () => ({ config: { providers } }) },
      providers: {
        snapshot: async () => ({
          entries: [{ provider: "alias", launchWrap: true }],
        }),
      },
    }) as unknown as Api;
  const route = await resolveRoute(
    wrap({
      alias: { extends: "middle", env: { X: "private" } },
      middle: { extends: "codex", command: "custom", env: { A: "1" } },
    }),
    "alias",
    "m",
    { allowSessionModel: true },
  );
  assert.equal(route?.base, "codex");
  assert.equal(route?.launchWrap, true);
  assert.deepEqual(route?.launch().env, { A: "1", X: "private" });
  assert.ok(!JSON.stringify(route).includes("private"));
  for (const alias of [
    { extends: "alias" },
    { extends: "unknown" },
    { extends: "opencode", serverUrl: "external" },
    { extends: "antigravity", command: ["agy", "--app-data-dir=other"] },
  ]) {
    assert.equal(
      await resolveRoute(wrap({ alias }), "alias", "m", {
        allowSessionModel: true,
      }),
      null,
    );
  }
});

test("missing and partial profiles default to automatic suggestions, explicit choices survive", () => {
  const defaults = { mode: "auto", bridge: true, helper: true };
  assert.deepEqual(c.defaultProfile, defaults);
  const saved = { mode: "extract-only", bridge: false, helper: false };
  const parsed = c.nextTurnSettings.schema.parse({
    profiles: { codex: saved, claude: {} },
  });
  assert.deepEqual(parsed.profiles, { codex: saved, claude: defaults });
});

test("diagnostic RPC accepts only bounded metadata and enumerated reasons", () => {
  const schema = c.suggestionDiagnosticsRpc.output;
  const row = { at: 123, reason: "timeout", latencyMs: 0, tier: 2 };
  assert.deepEqual(schema.parse([row]), [row]);
  assert.deepEqual(schema.parse([{ at: 0, reason: "busy" }]), [
    { at: 0, reason: "busy" },
  ]);
  for (const invalid of [
    { at: -1 },
    { latencyMs: -1 },
    { latencyMs: 0.1 },
    { tier: 4 },
    { reason: 42 },
  ])
    assert.throws(() => schema.parse([{ ...row, ...invalid }]));
  assert.equal(schema.parse([{ ...row, reason: "future" }])[0].reason, "unavailable");
  const extra = schema.safeParse([{ ...row, env: {}, text: "raw" }]);
  if (extra.success) assert.deepEqual(extra.data, [row]);
});

test("manual request renews atomically and rechecks focus after watch readiness", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const store = new Store();
  t.after(() => store.dispose());
  const composer = { prompt: "" };
  const blur = store.beacon(Symbol(), "a", true);
  const calls: unknown[] = [];

  const client = {
    composers: () => [composer],
    rpc: async (rpc: { name: string }, input: unknown) => {
      calls.push([rpc.name, input]);
      return true;
    },
  } as unknown as PluginClientContext;
  const viewer = store.viewer(client, "a", "current");
  await viewer.report();
  t.mock.timers.tick(180000);
  const presence = ["suggestion.presence", {
    agentId: "a", viewerId: "current", seq: 1, focused: true, leaseMs: 180000,
  }];
  assert.deepEqual(calls, [presence, ["suggestion.release", {
    agentId: "a", viewerId: "current", seq: 2, reason: "unfocused", expired: true,
  }]]);
  calls.length = 0;
  await store.run(client, "a", "request");
  const manual = ["suggestion.request", { agentId: "a", viewerId: "current", seq: 4, leaseMs: 180000 }];
  assert.deepEqual(calls.shift(), ["suggestion.presence", {
    agentId: "a", viewerId: "current", seq: 3, manual: true, focused: true, leaseMs: 180000,
  }]);
  assert.deepEqual(calls, [manual]);
  const connecting = viewer.begin();
  const first = store.run(client, "a", "request");
  assert.equal(calls.length, 1);
  connecting.ready();
  await first;
  assert.deepEqual(calls, [manual, ["suggestion.request", { agentId: "a", viewerId: connecting.input.viewerId, leaseMs: 180000, seq: 6 }]]);
  const next = viewer.begin();
  const second = store.run(client, "a", "request");
  blur();
  next.ready();
  await second;
  viewer.stop();
  t.mock.timers.tick(180000);
  assert.deepEqual(calls.slice(2), [["suggestion.release", {
    agentId: "a", viewerId: next.input.viewerId, seq: 8, reason: "unfocused",
  }]]);
});

test("only a new completion renews an expired focused lease, never a replay or a background tab", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const store = new Store();
  t.after(() => store.dispose());
  const calls: string[] = [];
  const client = {
    rpc: async (rpc: { name: string }) => {
      calls.push(rpc.name);
      return true;
    },
  } as unknown as PluginClientContext;
  const blur = store.beacon(Symbol(), "a", true);
  const viewer = store.viewer(client, "a", "v");
  const event = {
    state: "cleared", agentId: "a", epoch: 2, turnSeq: 1, turnId: null,
  } as const;
  store.update("a", event);
  await viewer.report();
  t.mock.timers.tick(180000);
  const done = { ...event, turnSeq: 2, state: "skipped", reason: "no_extractable_offer" } as const;
  store.update("a", done);
  store.update("a", done);
  blur();
  store.update("a", { ...done, turnSeq: 3 });
  assert.deepEqual(calls, ["suggestion.presence", "suggestion.release", "suggestion.presence"]);
});

for (const { name, input } of [c.suggestionWatchSub, c.suggestionRequestRpc]) {
  test(name + " accepts legacy input and bounds the optional lease", () => {
    assert.deepEqual(input.parse({ agentId: "a" }), { agentId: "a" });
    for (const leaseMs of [0, 180000]) {
      const request = { agentId: "a", viewerId: "v", leaseMs };
      assert.deepEqual(input.parse(request), request);
    }
    for (const leaseMs of [-1, 0.5, 180001])
      assert.throws(() => input.parse({ agentId: "a", leaseMs }));
  });
}

test("diagnostics accept an optional provider", () => {
  for (const provider of [undefined, "codex"]) {
    const entry = { at: 0, reason: "history_only", provider };
    assert.deepEqual(c.suggestionDiagnosticsRpc.output.parse([entry]), [entry]);
  }
});

test("initial lease expires locally, coalesces pending renewals and tracks focus during connect", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const store = new Store();
  t.after(() => store.dispose());
  const calls: string[] = [];
  const client = {
    rpc: async ({ name }: { name: string }) => {
      calls.push(name);
      return true;
    },
  } as unknown as PluginClientContext;
  const viewer = store.viewer(client, "a", "v");
  const blur = store.beacon(Symbol(), "a", true);
  const first = viewer.begin();
  assert.deepEqual(first.input, { clientVersion: 2, agentId: "a", viewerId: "v-1", seq: 1, leaseMs: 0 });
  first.ready();
  assert.deepEqual(calls.splice(0), ["suggestion.presence"]);
  t.mock.timers.tick(179999);
  assert.deepEqual(calls, []);
  t.mock.timers.tick(1);
  assert.deepEqual(calls, ["suggestion.release"]);
  const next = viewer.begin();
  const renewed = [viewer.report(), viewer.report()];
  assert.equal(calls.length, 1);
  next.ready();
  assert.deepEqual(await Promise.all(renewed), [true, true]);
  assert.equal(calls.at(-1), "suggestion.presence");
  const losing = viewer.begin();
  blur();
  void viewer.report();
  assert.equal(calls.pop(), "suggestion.release");
  losing.ready();
  const gaining = viewer.begin();
  assert.deepEqual(gaining.input, { clientVersion: 2, agentId: "a", viewerId: "v-4", seq: 9, leaseMs: 0 });
  const blurAgain = store.beacon(Symbol(), "a", true);
  gaining.ready();
  assert.deepEqual(calls.slice(2), ["suggestion.release", "suggestion.presence"]);
  viewer.disconnect();
  blurAgain();
  assert.equal(viewer.begin().input.leaseMs, 0);
  store.beacon(Symbol(), "a", true);
  const pending = viewer.report();
  viewer.stop();
  assert.equal(await pending, false);
});

test("custom providers keep automatic mode and controls when configuration is unavailable", async () => {
  const { loadProviderOptions } = await import("../client/provider-options.ts");
  const profiles = await loadProviderOptions({
    providers: { snapshot: async () => ({ entries: [
      { provider: "custom-a", source: "custom", launchWrap: false },
      { provider: "custom-b", source: "custom", launchWrap: true },
    ] }) },
    config: { get: async () => { throw Error("temporary"); } },
  } as unknown as Parameters<typeof loadProviderOptions>[0]);
  assert.deepEqual(profiles.get("custom-a"), { localOnly: false, helperAllowed: true, bridgeAllowed: false });
  assert.deepEqual(profiles.get("custom-b"), { localOnly: false, helperAllowed: true, bridgeAllowed: true });
});

test("new diagnostics never expand the legacy watch enum", () => {
  for (const reason of ["local_only_provider", "extract_only", "history_only", "unfocused", "on_switch_disabled"]) {
    assert.equal(c.suggestionDiagnosticsRpc.output.parse([{ at: 0, reason }])[0].reason, reason);
    assert.equal(c.SkipReason.safeParse(reason).success, false);
  }
});

test("a lease expiring before ready releases twice without a renewal", t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const store = new Store();
  t.after(() => store.dispose());
  store.beacon(Symbol(), "a", true);
  const calls: string[] = [];
  const client = { rpc: async ({ name }: { name: string }) => {
    calls.push(name);
    return true;
  } } as unknown as PluginClientContext;
  const { ready } = store.viewer(client, "a", "v").begin();
  t.mock.timers.tick(180000);
  assert.deepEqual(calls, ["suggestion.release"]);
  ready();
  assert.deepEqual(calls, ["suggestion.release", "suggestion.release"]);
});

test("bounded identifiers are separate from suggestion text", () => {
  const long = "v".repeat(257);
  const input = c.suggestionRequestRpc.input;
  for (const key of ["viewerId", "agentId", "replaceSuggestionId"] as const) {
    assert.throws(() => input.parse({ agentId: "a", [key]: long }));
    assert.equal(input.parse({ agentId: "a", [key]: long.slice(1) })[key], long.slice(1));
  }
  assert.throws(() => c.suggestionWatchSub.input.parse({ agentId: "a", viewerId: "v".repeat(200000) }));
  assert.throws(() => c.suggestionDiagnosticsRpc.output.parse([{ at: 1, provider: long, reason: "busy" }]));
  const event = { state: "ready", epoch: 0, turnSeq: 1, agentId: "a", suggestionId: "s",
    turnId: "t", text: "𐐀".repeat(140), tier: 2 };
  assert.deepEqual(c.SuggestionWatchEvent.parse(event), event);
  for (const key of ["suggestionId", "turnId"])
    assert.throws(() => c.SuggestionWatchEvent.parse({ ...event, [key]: long }));
});

test("built-in bridge options honor launchWrap", async () => {
  const { loadProviderOptions } = await import("../client/provider-options.ts");
  for (const launchWrap of [false, true]) {
    const profiles = await loadProviderOptions({
      providers: { snapshot: async () => ({ entries: ["opencode", "codex"].map(provider =>
        ({ provider, source: "builtin", launchWrap })) }) },
    } as unknown as Parameters<typeof loadProviderOptions>[0]);
    for (const provider of ["opencode", "codex"])
      assert.deepEqual(profiles.get(provider), { bridgeAllowed: launchWrap,
        helperAllowed: provider === "codex", localOnly: !launchWrap && provider === "opencode" });
  }
});

test("queued manual request accepts intervening ready, explicit regeneration names it", async t => {
  const store = new Store();
  t.after(() => store.dispose());
  store.beacon(Symbol(), "a", true);
  const calls: unknown[] = [];
  const client = { composers: () => [{ prompt: "" }], rpc: async ({ name }: { name: string }, input: unknown) => {
    if (name === "suggestion.request") calls.push(input);
    return true;
  } } as unknown as PluginClientContext;
  const viewer = store.viewer(client, "a", "v");
  const first = viewer.begin();
  const pending = store.run(client, "a", "request");
  store.update("a", { state: "ready", epoch: 0, turnSeq: 1, agentId: "a", suggestionId: "s",
    turnId: "t", text: "Please review the tests.", tier: 2 });
  first.ready();
  await pending;
  assert.deepEqual(calls, []);
  await store.run(client, "a", "request");
  assert.deepEqual(calls, [{ agentId: "a", viewerId: first.input.viewerId, leaseMs: 180000, seq: 2, replaceSuggestionId: "s" }]);
  viewer.disconnect();
  assert.notEqual(viewer.begin().input.viewerId, first.input.viewerId);
});

test("blur closes an opening watch and ignores its late callbacks across retries", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  const store = new Store();
  t.after(() => store.dispose());
  const blur = store.beacon(Symbol(), "a", true);
  const watches: { viewerId: string; leaseMs: number; ready: () => void; closed: () => void; push: () => void }[] = [];
  const stopped: string[] = [];
  const releases: string[] = [];
  const client = {
    subscribe(_sub: unknown, input: { viewerId: string; leaseMs: number }, push: (e: c.SuggestionWatchEvent) => void,
      { onClosed }: { onClosed: () => void }) {
      let resolve!: () => void;
      const promise = new Promise<void>(done => { resolve = done; });
      watches.push({ ...input, ready: resolve, closed: onClosed, push: () =>
        push({ state: "idle", agentId: "a", turnId: null, turnSeq: 0, epoch: 0 }) });
      return Object.assign(() => { stopped.push(input.viewerId); onClosed(); }, { ready: promise });
    },
    rpc: async ({ name }: { name: string }, input: { viewerId: string }) => {
      if (name === "suggestion.release") releases.push(input.viewerId);
      return true;
    },
  } as unknown as PluginClientContext;
  const viewer = store.viewer(client, "a", "v");
  const stop = store.connect(client, "a", viewer);
  blur();
  await viewer.report();
  assert.equal(watches[0].leaseMs, 0);
  assert.equal(watches[1].leaseMs, 0);
  watches[0].ready();
  watches[0].push();
  await Promise.resolve();
  assert.equal(store.event("a"), undefined);
  watches[1].closed();
  t.mock.timers.tick(1000);
  assert.deepEqual(watches.map(w => w.viewerId), ["v-1", "v-2", "v-3"]);
  assert.equal(watches[2].leaseMs, 0);
  stop("typing");
  assert.deepEqual(stopped, ["v-1", "v-2", "v-3"]);
  assert.deepEqual(releases, stopped);
});

test("all viewer messages support legacy or nonnegative integer sequence numbers", () => {
  for (const { input } of [c.suggestionWatchSub, c.suggestionPresenceRpc,
    c.suggestionRequestRpc, c.suggestionReleaseRpc]) {
    const message = { agentId: "a", viewerId: "v", leaseMs: 1, focused: true, reason: "hidden" };
    assert.equal(input.parse(message).seq, undefined);
    for (const seq of [0, 42]) assert.equal(input.parse({ ...message, seq }).seq, seq);
    for (const seq of [-1, 0.5, "1"]) assert.throws(() => input.parse({ ...message, seq }));
  }
});

test("watch v2 validates structure separately from the server quality policy", () => {
  const input = c.suggestionWatchSub.input;
  for (const clientVersion of [0, 1.5, "2"])
    assert.throws(() => input.parse({agentId: "a", clientVersion}));
  assert.equal(input.parse({agentId: "a", clientVersion: 2}).clientVersion, 2);
  const ready = { state: "ready", epoch: 1, turnSeq: 1, turnId: null,
    agentId: "a", suggestionId: "s", tier: 1 };
  for (const text of ["", " abc", "abc ", "a\nb", "a\u2028b", "a\u200bb", "a\0b", "a".repeat(281)])
    assert.throws(() => c.SuggestionWatchEvent.parse({ ...ready, text }));
  assert.ok(c.SuggestionWatchEvent.safeParse({ ...ready, text: "a".repeat(280) }).success);
});
