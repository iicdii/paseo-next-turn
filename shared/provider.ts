import { z } from "zod";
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
    instanceSettings: z.record(z.string(), z.unknown()).optional(),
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
type Entry = {
  instanceSettings?: unknown;
  signInCommand?: string;
  source?: string;
};
function plain(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function ambient(value: unknown) {
  return plain(value) && Reflect.ownKeys(value).every(key => {
    if (typeof key !== "string") return false;
    const v = value[key];
    switch (key) {
      case "credentialSource": return v === undefined || v === "cli_login";
      case "shareStaticConfig": return v === undefined || typeof v === "boolean";
      case "configDir":
      case "codexHome": return v === undefined;
      case "baseUrl": return v === undefined || v === "";
      default: return false;
    }
  });
}
export function hasIsolatedInstance(chain: { instanceSettings?: unknown }[], entry: Entry, base: string) {
  if (chain.some(p => p.instanceSettings !== undefined && !ambient(p.instanceSettings))) return true;
  const settings = entry.instanceSettings;
  // Paseo 0.23 advertises a suggested directory even for the default CLI login.
  // The actual directory selection lives in values.configDir or values.codexHome.
  if (settings !== undefined && (!plain(settings) ||
    (settings.managedDirPath !== undefined && typeof settings.managedDirPath !== "string") ||
    !plain(settings.secretStatus) || Object.values(settings.secretStatus).some(v => v !== false) ||
    !ambient(settings.values))) return true;
  return entry.signInCommand !== undefined &&
    entry.signInCommand !== (base === "claude" ? "claude auth login" : "codex login");
}

export function hasAccountSwitchEnv(keys: string[]) {
  return keys.some(k => /^(?:CLAUDE_CONFIG_DIR|CLAUDE_SECURESTORAGE_CONFIG_DIR|CODEX_HOME|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_BASE_URL|OPENAI_API_KEY|OPENAI_BASE_URL|CODEX_API_KEY|CODEX_ACCESS_TOKEN|CLAUDE_CODE_USE_.*)$/i.test(k));
}

export function isHelperCommandValid(base: string, command: string | string[] = base,
  args: string[] | undefined, platform: string) {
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

export function providerConfig(config: { providers?: Record<string, unknown> | null; envOverrides?: unknown },
  profile: string, entry: Entry) {
  try {
    const providers = config.providers ?? {};
    let base = profile;
    const seen = new Set<string>(),
      chain = [];
    while (true) {
      if (seen.has(base)) return null;
      seen.add(base);
      const raw = Object.hasOwn(providers, base) ? providers[base] : {};
      if (plain(raw) && raw.instanceSettings !== undefined && !plain(raw.instanceSettings)) return null;
      const item = profileSchema.parse(raw);
      if (plain(raw) && raw.instanceSettings !== undefined)
        item.instanceSettings = raw.instanceSettings as Record<string, unknown>;
      if (item.enabled === false) return null;
      chain.unshift(item);
      if (!item.extends) break;
      base = item.extends;
    }
    if (
      !["codex", "claude", "opencode", "antigravity"].includes(base) ||
      (["codex", "claude", "opencode", "antigravity"].includes(profile) &&
        profile !== base) ||
      (entry.source === "custom" && base === profile)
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
    const sessionOnly = hasIsolatedInstance(chain, entry, base) ||
      hasAccountSwitchEnv(Object.keys(env)) ||
      chain.some(p => p.options !== undefined || p.params !== undefined || p.model_provider !== undefined);
    return { base, sessionOnly, command, args, env, modelProvider: merged.model_provider };
  } catch {
    return null;
  }
}
