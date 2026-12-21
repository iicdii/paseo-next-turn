import { homedir } from "node:os";
import { join, isAbsolute } from "node:path";
import { Ledger, registeredSessions } from "./server/ledger.ts";
import { randomUUID } from "node:crypto";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import * as c from "./shared/contracts.ts";
import { Coordinator } from "./server/coordinator.ts";

import {
  canWrapCommand,
  nodeResolver,
  startBridge,
  type Bridge,
} from "./server/bridge/ipc.ts";
import { canBridge, resolveRoute } from "./server/route.ts";
import { inSessionBridge } from "./server/adapters/in-session-bridge.ts";
import { claudeHelper } from "./server/adapters/claude-helper.ts";
import { codexHelper } from "./server/adapters/codex-helper.ts";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(c.nextTurnSettings);
  const home = process.env.PASEO_HOME ?? join(homedir(), ".paseo");
  const dir = join(home, "data", "next-turn");
  let bridge: Bridge | undefined;
  const started = isAbsolute(home)
    ? startBridge(dir)
        .then((value) => {
          bridge = value;
        })
        .catch(() => {})
    : Promise.resolve();
  const preferences = async () => {
    const state = await settings.read();
    if (state.status !== "ready") throw Error("invalid_settings");
    return state.values;
  };
  const coordinator = new Coordinator(
    preferences,
    isAbsolute(home)
      ? [inSessionBridge(() => bridge), claudeHelper(dir), codexHelper(dir)]
      : [],
  );
  // Paseo exposes its API in handler contexts, not during registration.
  let recovery: Promise<void> | undefined;
  let ledger: Ledger | undefined;
  const lifetime = new AbortController();
  const resolveNode = nodeResolver(lifetime.signal);
  server.handle(
    c.suggestionWatchSub,
    ({ agentId, viewerId, seq, leaseMs, clientVersion }, { push, paseo }) => {
      if (!ledger && isAbsolute(home)) {
        ledger = new Ledger(join(home, "data"), () =>
          registeredSessions(paseo, lifetime.signal),
        );
        recovery = ledger.recover();
      }
      const stop = coordinator.watch(agentId, viewerId ?? randomUUID(), push, paseo, leaseMs, seq, clientVersion);
      // Reject readiness so the client retries with a fresh viewer and sequence.
      if (!stop) throw new Error("Stale suggestion subscription");
      return stop;
    },
  );
  server.handle(
    c.suggestionPresenceRpc,
    ({ agentId, viewerId, seq, focused, leaseMs, manual, turnSeq, focusSeq }, { paseo }) =>
      coordinator.presence(agentId, viewerId, focused ? leaseMs : 0, paseo, manual, seq, turnSeq, focusSeq),
  );
  server.handle(
    c.suggestionReleaseRpc,
    ({ agentId, viewerId, seq, reason, expired }, { paseo }) =>
      reason === "unfocused"
        ? coordinator.unfocus(agentId, viewerId, seq, paseo, expired)
        : coordinator.release(agentId, viewerId, seq),
  );
  server.handle(c.suggestionRequestRpc, ({ agentId, viewerId, seq, leaseMs, replaceSuggestionId }, { paseo }) =>
    // Anonymous requests can use existing focus but cannot supply a lease.
    coordinator.request(agentId, paseo, viewerId,
      viewerId === undefined && leaseMs !== undefined ? 0 : leaseMs, replaceSuggestionId, seq),
  );
  server.handle(c.suggestionAcceptRpc, (input, { paseo }) =>
    coordinator.claim(input, "consumed", paseo),
  );
  server.handle(c.suggestionDismissRpc, (input) =>
    coordinator.claim(input, "dismissed"),
  );
  server.handle(c.suggestionDiagnosticsRpc, () =>
    coordinator.diagnostics.slice(),
  );
  const stops = [
    server.addHook("agent.open.before", async ({ request }, { paseo }) => {
      if (request.wrap || request.background || request.purpose === "history")
        return;
      try {
        const prefs = await preferences();
        const profile = prefs.profiles[request.provider] ?? c.defaultProfile;
        if (!prefs.enabled || profile.mode !== "auto" || !profile.bridge)
          return;
        const route = await resolveRoute(paseo, request.provider, null, {
          allowSessionModel: true,
        });
        if (!route || !canBridge(route)) return;
        const { command = route.base, env: overrides } = route.launch();
        if (
          !(await canWrapCommand(
            typeof command === "string" ? command : command[0],
            { ...process.env, ...overrides, ...request.env },
          ))
        )
          return;
        if (
          route.base === "opencode" &&
          (request.env?.PASEO_OPENCODE_SERVER_URL !== undefined ||
            request.env?.PASEO_OPENCODE_SERVER_PASSWORD !== undefined)
        )
          return;
        const [node] = await Promise.all([resolveNode(), started]);
        if (!node || !bridge || lifetime.signal.aborted) return;
        const env: Record<string, string> = {
          ...request.env,
          PASEO_NEXT_TURN_AGENT: request.agentId,
          PASEO_NEXT_TURN_BASE: route.base,
          PASEO_NEXT_TURN_SOCKET: bridge.address,
        };
        return {
          ...request,
          env,
          wrap: [node, bridge.script] as const,
        };
      } catch {
        return;
      }
    }),
    settings.subscribe(() => coordinator.reset()),
    server.addHook("agent.turn.before", async ({ agent }) => {
      if (!agent.background) coordinator.before(agent.id);
    }),
    server.addHook(
      "agent.turn.after",
      async ({ agent, outcome, turnId }, { paseo }) => {
        if (!agent.background && outcome.kind === "completed")
          coordinator.after(agent.id, turnId, paseo);
      },
    ),
    server.addHook("agent.close.after", async ({ agent }) =>
      coordinator.close(agent.id),
    ),
  ];
  return async () => {
    lifetime.abort();
    ledger?.dispose();
    await Promise.allSettled([
      coordinator.dispose(),
      started.then(() => bridge?.dispose()),
      recovery,
      ...stops.map(async (stop) => stop()),
    ]);
  };
}
