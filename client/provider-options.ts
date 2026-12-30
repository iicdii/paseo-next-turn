import { providerConfig, isHelperCommandValid, hasIsolatedInstance } from "../shared/provider.ts";
import type { usePaseo } from "@getpaseo/plugin/client";

export function providerOptions(id: string, base = id, launchWrap = true) {
  const bridgeAllowed = launchWrap && (base === "codex" || base === "opencode");
  const helperAllowed = base === "claude" || (id === "codex" && base === id);
  return { bridgeAllowed, helperAllowed, localOnly: !bridgeAllowed && !helperAllowed };
}

export type ProviderOptions = ReturnType<typeof providerOptions>;

export async function loadProviderOptions(api: Pick<ReturnType<typeof usePaseo>, "config" | "providers">) {
  const { entries } = await api.providers.snapshot();
  const config = await Promise.resolve().then(() => api.config.get()).then(r => r.config).catch(() => null);
  const profiles = new Map<string, ProviderOptions>();
  for (const entry of entries) {
    const { provider, launchWrap } = entry;
    if (entry.enabled === false) continue;
    const local = providerOptions(provider, "", false);
    if (entry.error || entries.filter(e => e.provider === provider).length !== 1) {
      profiles.set(provider, local);
      continue;
    }
    if (!config && entry.source === "custom") {
      profiles.set(provider, { helperAllowed: false, bridgeAllowed: !!launchWrap, localOnly: !launchWrap });
      continue;
    }
    const resolved = config ? providerConfig(config, provider, entry) : {
      base: provider, sessionOnly: hasIsolatedInstance([], entry, provider), command: undefined, args: undefined,
    };
    if (!resolved) {
      profiles.set(provider, local);
      continue;
    }
    const { base, sessionOnly, command, args } = resolved;
    const options = providerOptions(provider, base, !!launchWrap);
    const platform = (globalThis as { process?: { platform?: string } }).process?.platform ??
      (/^(?:[a-z]:[\\/]|\\\\)|\.(?:exe|cmd)$/i.test([command].flat()[0] ?? "") ? "win32" : "posix");
    const helperAllowed = options.helperAllowed && !sessionOnly && isHelperCommandValid(base, command, args, platform);
    profiles.set(provider, { bridgeAllowed: options.bridgeAllowed, helperAllowed, localOnly: !options.bridgeAllowed && !helperAllowed });
  }
  return profiles;
}
