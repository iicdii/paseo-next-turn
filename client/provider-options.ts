import type { usePaseo } from "@getpaseo/plugin/client";

export function providerOptions(id: string, base = id, launchWrap = true) {
  const bridgeAllowed = launchWrap && (base === "codex" || base === "opencode");
  const helperAllowed = base === "claude" || (id === "codex" && base === id);
  return { bridgeAllowed, helperAllowed, localOnly: !bridgeAllowed && !helperAllowed };
}

export type ProviderOptions = ReturnType<typeof providerOptions>;

export async function loadProviderOptions(api: ReturnType<typeof usePaseo>) {
  const { entries } = await api.providers.snapshot();
  const providers = entries.some((e) => e.source === "custom")
    ? await api.config
        .get()
        .then(({ config }) => config.providers)
        .catch(() => null)
    : null;
  const profiles = new Map<string, ProviderOptions>();
  for (const { provider, source, launchWrap } of entries) {
    let base: string = provider;
    if (source === "custom") {
      if (providers === null) {
        // Keep saved switches editable. The daemon still verifies eligibility.
        profiles.set(provider, { localOnly: false, bridgeAllowed: !!launchWrap, helperAllowed: true });
        continue;
      }
      const seen = new Set<string>();
      while (providers && Object.hasOwn(providers, base)) {
        const parent = providers[base]?.extends;
        if (typeof parent !== "string") break;
        if (seen.has(base)) {
          base = "";
          break;
        }
        seen.add(base);
        base = parent;
      }
      if (base === provider || (base !== "claude" && !launchWrap))
        base = "";
    }
    profiles.set(provider, providerOptions(provider, base, !!launchWrap));
  }
  return profiles;
}
