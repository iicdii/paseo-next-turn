import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { providerConfig, isHelperCommandValid } from "../shared/provider.ts";
export type Api = PluginHandlerContext["paseo"];
export interface Route {
  profile: string;
  model: string | null;
  base: string;
  launchWrap: boolean;
  sessionOnly?: boolean;
  // Only a local launcher may request the private overrides.
  launch: () => {
    modelProvider?: string;
    command?: string | string[];
    args?: string[];
    env: Record<string, string>;
  };
}
export function canBridge(route: Route) {
  return (
    route.launchWrap && (route.base === "codex" || route.base === "opencode")
  );
}

// Session wrappers inherit Paseo's complete launch. A standalone helper cannot
// reconstruct custom Codex providers, config flags or arbitrary wrappers.
export function canHelp(route: Route, platform = process.platform) {
  const { base } = route;
  if (
    route.sessionOnly ||
    !route.model ||
    (base !== "claude" && base !== "codex")
  )
    return false;
  const { command = base, args, modelProvider } = route.launch();
  if (
    base === "codex" &&
    (route.profile !== base || modelProvider !== undefined)
  )
    return false;
  return isHelperCommandValid(base, command, args, platform);
}

export async function resolveRoute(
  api: Api,
  profile: string,
  model: string | null,
  { allowSessionModel = false } = {},
): Promise<Route | null> {
  model = model?.trim() || null;
  if (model === "default" || model === "auto") model = null;
  if (!model && !allowSessionModel) return null;
  try {
    const [{ config }, { entries }] = await Promise.all([
      api.config.get(),
      api.providers.snapshot(),
    ]);
    const rows = entries.filter((e) => e.provider === profile);
    if (rows.length !== 1 || rows[0].enabled === false || rows[0].error)
      return null;
    if (
      model &&
      rows[0].models?.length &&
      rows[0].models.filter((m) => m.id === model).length !== 1
    )
      return null;
    const merged = providerConfig(config, profile, rows[0]);
    if (!merged) return null;
    const { base, sessionOnly, command, args, env } = merged;
    if (base === "opencode" && (process.env.PASEO_OPENCODE_SERVER_URL !== undefined ||
        process.env.PASEO_OPENCODE_SERVER_PASSWORD !== undefined)) return null;
    const route: Route = {
      sessionOnly,
      profile,
      base,
      model,
      launchWrap: rows[0].launchWrap === true,
      launch: () => ({
        command,
        args,
        modelProvider: base === "codex" ? merged.modelProvider : undefined,
        env: { ...env },
      }),
    };
    return allowSessionModel || canHelp(route) ? route : null;
  } catch {
    return null;
  }
}
