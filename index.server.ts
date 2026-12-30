import { homedir } from "node:os";
import { join, isAbsolute } from "node:path";
import type { Api } from "./server/route.ts";
import { randomUUID } from "node:crypto";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import * as c from "./shared/contracts.ts";
import { Coordinator, verifyAgentAccess } from "./server/coordinator.ts";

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

function denied(): never {
  throw Object.assign(new Error("access_denied: suggestion unavailable"), { code: "access_denied" });
}
type Caller = { account?: { id?: string }; origin?: { sessionId?: string | null } };
export function callerKey(context: Caller, scopedHost: boolean, shared = false) {
  if (!scopedHost && context.account === undefined && context.origin?.sessionId === undefined) return;
  const account = context.account?.id?.trim();
  const session = context.origin?.sessionId?.trim();
  if (!account || (!session && (!shared || !scopedHost))) denied();
  return JSON.stringify([account, session]);
}
export function runtimeDirectory(server: Pick<PluginServerContext, "dataDir">) {
  const home = process.env.PASEO_HOME?.trim() || join(homedir(), ".paseo");
  return server.dataDir?.trim() || join(home, "data", "next-turn");
}
export default function contribute(server: PluginServerContext) {
  const daemonApi: Api | undefined = server.paseo;
  const scopedHost = Boolean(daemonApi);
  const settings = server.registerSettings(c.nextTurnSettings);
  const runtimeDir = runtimeDirectory(server);
  let bridge: Bridge | undefined;
  const started = isAbsolute(runtimeDir)
    ? startBridge(runtimeDir)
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
    isAbsolute(runtimeDir)
      ? [inSessionBridge(() => bridge), claudeHelper(runtimeDir), codexHelper(runtimeDir)]
      : [],
    undefined, daemonApi, scopedHost,
  );
  const lifetime = new AbortController();
  const resolveNode = nodeResolver(lifetime.signal);
  async function authorize(ctx: Caller & { paseo: Api }, id: string, shared = false, signal?: AbortSignal) {
    const key = callerKey(ctx, scopedHost, shared);
    if (!(await verifyAgentAccess(ctx.paseo, id, signal)) || signal?.aborted) denied();
    return key;
  }
  server.handle(c.suggestionWatchSub, async (input, ctx) => {
    const { agentId, viewerId, seq, leaseMs, clientVersion } = input;
    const key = await authorize(ctx, agentId, false, ctx.signal);
    if (ctx.signal?.aborted || lifetime.signal.aborted) denied();
    const stop = coordinator.watch(agentId, viewerId ?? randomUUID(), ctx.push, ctx.paseo,
      leaseMs, seq, clientVersion, key, ctx.signal);
    if (!stop) throw new Error("Stale suggestion subscription");
    return stop;
  });
  server.handle(c.suggestionPresenceRpc, async (input, ctx) => {
    const { agentId, viewerId, seq, focused, leaseMs, manual, turnSeq, focusSeq, watchSeq } = input;
    const key = await authorize(ctx, agentId);
    return coordinator.presence(agentId, viewerId, focused ? leaseMs : 0, ctx.paseo,
      manual, seq, turnSeq, focusSeq, key, watchSeq);
  });
  server.handle(c.suggestionReleaseRpc, (input, ctx) => {
    const { agentId, viewerId, seq, reason, expired, watchSeq } = input;
    const key = callerKey(ctx, scopedHost);
    return reason === "unfocused"
      ? coordinator.unfocus(agentId, viewerId, seq, ctx.paseo, expired, key, watchSeq)
      : coordinator.release(agentId, viewerId, seq, key, watchSeq);
  });
  server.handle(c.suggestionRequestRpc, async (input, ctx) => {
    const { agentId, viewerId, seq, leaseMs, replaceSuggestionId, watchSeq } = input;
    if (scopedHost && viewerId === undefined) denied();
    const key = await authorize(ctx, agentId);
    return coordinator.request(agentId, ctx.paseo, viewerId,
      viewerId === undefined && leaseMs !== undefined ? 0 : leaseMs, replaceSuggestionId, seq, key, watchSeq);
  });
  server.handle(c.suggestionAcceptRpc, async (input, ctx) => {
    await authorize(ctx, input.agentId, true);
    return coordinator.claim(input, "consumed", ctx.paseo);
  });
  server.handle(c.suggestionDismissRpc, async (input, ctx) => {
    await authorize(ctx, input.agentId, true);
    return coordinator.claim(input, "dismissed", ctx.paseo);
  });
  server.handle(c.suggestionDiagnosticsRpc, () =>
    coordinator.diagnostics.slice(),
  );
  const stops = [
    server.addHook("agent.open.before", async ({ request }, { paseo }) => {
      if (request.wrap || request.background || request.purpose === "history")
        return;
      if (!isAbsolute(runtimeDir)) return;
      try {
        const prefs = await preferences();
        const profile = prefs.profiles[request.provider] ?? c.defaultProfile;
        if (!prefs.enabled || profile.mode !== "auto" || !profile.bridge)
          return;
        const route = await resolveRoute(daemonApi ?? paseo, request.provider, null, {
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
          coordinator.after(agent.id, turnId, daemonApi ?? paseo);
      },
    ),
    server.addHook("agent.close.after", async ({ agent }) =>
      coordinator.close(agent.id),
    ),
  ];
  return async () => {
    lifetime.abort();
    await Promise.allSettled([
      coordinator.dispose(),
      started.then(() => bridge?.dispose()),
      ...stops.map(async (stop) => stop()),
    ]);
  };
}
