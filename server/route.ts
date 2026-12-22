import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
export type Api = PluginHandlerContext["paseo"];
const optionSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string().optional(),
  isDefault: z.boolean().optional(),
});
const modelSchema = optionSchema.extend({
  id: z.string().min(1),
  label: z.string().min(1),
  thinkingOptions: z.array(optionSchema).optional(),
});
const environment = z.record(z.string(), z.string());
const profileSchema = z
  .object({
    extends: z.string().min(1).optional(),
    model_provider: z.string().min(1).optional(),
    enabled: z.boolean().optional(),
    label: z.string().optional(),
    description: z.string().optional(),
    order: z.number().optional(),
    shownModels: z.array(z.string()).optional(),
    disallowedTools: z.array(z.string()).optional(),
    paseoTools: z
      .object({
        enabled: z.boolean().optional(),
        disabledTools: z.array(z.string()).optional(),
      })
      .strict()
      .optional(),
    command: z
      .union([z.string().min(1), z.array(z.string().min(1)).min(1)])
      .optional(),
    args: z.array(z.string()).optional(),
    env: environment.optional(),
    envOverrides: environment.optional(),
    model: z.string().optional(),
    models: z.array(modelSchema).optional(),
    additionalModels: z.array(modelSchema).optional(),
    options: z.record(z.string(), z.unknown()).optional(),
    params: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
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
  if (args?.length || (Array.isArray(command) && command.length !== 1))
    return false;
  const cmd = typeof command === "string" ? command : command[0];
  if (!cmd || /[\x00-\x1f]/.test(cmd)) return false;
  const windows = platform === "win32";
  const unc = windows && cmd.startsWith("\\\\");
  const drive = windows && /^[a-z]:[\\/]/i.test(cmd);
  const posix = !windows && cmd.startsWith("/");
  if (!windows && cmd.includes("\\")) return false;
  const path = cmd.slice(unc ? 2 : drive ? 3 : posix ? 1 : 0);
  const parts = path.split(/[\\/]/);
  if (unc && (parts.length < 3 || parts[0] === "?")) return false;
  if (!unc && !drive && !posix && parts.length !== 1) return false;
  if (parts.some((part) => !part || part === "." || part === "..")) return false;
  const file = parts.at(-1)!;
  if (!windows) return file === base;
  const binary = file.toLowerCase();
  return binary === base || binary === base + ".exe" || binary === base + ".cmd";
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
    const providers = config.providers ?? {};
    let base = profile;
    const seen = new Set<string>(),
      chain = [];
    while (true) {
      if (seen.has(base)) return null;
      seen.add(base);
      const raw = Object.hasOwn(providers, base) ? providers[base] : {};
      const item = profileSchema.parse(raw);
      if (item.enabled === false) return null;
      chain.unshift(item);
      if (!item.extends) break;
      base = item.extends;
    }
    if (
      !["codex", "claude", "opencode", "antigravity"].includes(base) ||
      (["codex", "claude", "opencode", "antigravity"].includes(profile) &&
        profile !== base) ||
      (rows[0].source === "custom" && base === profile)
    )
      return null;
    const merged = chain.reduce(
      (acc, p) => ({
        ...acc,
        ...p,
        env: { ...acc.env, ...p.env, ...p.envOverrides },
      }),
      {
        env: environment.optional().parse(config.envOverrides) ?? {},
      } as z.infer<typeof profileSchema>,
    );
    const { command, args, env = {} } = merged;
    const flags = [...[command].flat(), ...(args ?? [])].join(" ");
    if (
      base === "opencode" &&
      (/https?:|--(?:server|url)|\battach\b/i.test(flags) ||
        process.env.PASEO_OPENCODE_SERVER_URL !== undefined ||
        process.env.PASEO_OPENCODE_SERVER_PASSWORD !== undefined ||
        "PASEO_OPENCODE_SERVER_URL" in env ||
        "PASEO_OPENCODE_SERVER_PASSWORD" in env ||
        Object.keys(env).some((k) => /OPENCODE.*(?:SERVER|URL)/i.test(k)))
    )
      return null;
    if (
      base === "antigravity" &&
      (/--app[-_]data[-_]dir/.test(flags) ||
        Object.keys(env).some((k) => /APP_DATA_DIR/.test(k)))
    )
      return null;
    const route: Route = {
      sessionOnly: chain.some(
        (p) =>
          p.options !== undefined ||
          p.params !== undefined ||
          p.model_provider !== undefined,
      ),
      profile,
      base,
      model,
      launchWrap: rows[0].launchWrap === true,
      launch: () => ({
        command,
        args,
        modelProvider: base === "codex" ? merged.model_provider : undefined,
        env: { ...env },
      }),
    };
    return allowSessionModel || canHelp(route) ? route : null;
  } catch {
    return null;
  }
}
