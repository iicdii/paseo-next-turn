import { isWeb } from "./dom/host.ts";
import { loadProviderOptions, providerOptions, type ProviderOptions } from "./provider-options.ts";
import type { Store } from "./store.ts";
import { useEffect, useLayoutEffect, useState } from "react";
import { Text } from "react-native";
import {
  useTranslation,
  useSettings,
  useRpc,
  usePaseo,
  type PluginSurfaceProps,
} from "@getpaseo/plugin/client";
import {
  SettingsSection,
  SettingsCard,
  SettingsSwitch,
  SettingsSelect,
  SettingsRow,
  ScrollView,
} from "@getpaseo/plugin/client/ui";
import {
  nextTurnSettings,
  defaultProfile,
  locales,
  deviceSettings,
  suggestionDiagnosticsRpc,
  type Preferences,
  type Diagnostic,
} from "../shared/contracts.ts";
import { diagnosticLine, messages } from "./i18n.ts";
export function useDeviceKeyboard(store: Store) {
  const device = useSettings(deviceSettings);
  const enabled = device.status === "ready" && device.values.tab;
  useLayoutEffect(() => store.setTab(enabled), [store, enabled]);
  return device;
}
export function Settings({ theme, layout, store }: PluginSurfaceProps & { store: Store }) {
  const { t } = useTranslation(messages);
  const host = useSettings(nextTurnSettings),
    device = useDeviceKeyboard(store);
  const api = usePaseo(),
    read = useRpc(suggestionDiagnosticsRpc);
  const [profiles, setProfiles] = useState(new Map<string, ProviderOptions>());
  const [skips, setSkips] = useState<Diagnostic[]>([]);
  useEffect(() => {
    let live = true;
    void loadProviderOptions(api)
      .then((options) => {
        if (live) setProfiles(options);
      })
      .catch(() => {});
    void read({})
      .then((list) => {
        const parsed = suggestionDiagnosticsRpc.output.safeParse(list);
        if (live && parsed.success) setSkips(parsed.data);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [api, read]);
  if (host.status !== "ready")
    return host.status === "loading" ? null : (
      <Text style={{ color: theme.colors.foreground }}>{t("unavailable")}</Text>
    );
  const v = host.values;
  const save = (patch: Partial<Preferences>) => void host.save({ ...v, ...patch }, host.revision);
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
      <SettingsSection title={t("name")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("enabled")}
            value={v.enabled}
            onValueChange={(enabled) => save({ enabled })}
            hint={t("version")}
            disabled={host.saving}
          />
          <SettingsSelect
            label={t("language")}
            hint={t("languageHint")}
            value={v.language}
            options={[
              { value: "auto", label: t("auto") },
              ...locales.map((value) => ({ value, label: value })),
            ]}
            onValueChange={(language) => save({ language })}
            disabled={host.saving}
          />
          <SettingsSwitch
            label={t("onSwitch")}
            hint={t("onSwitchHint")}
            value={v.onSwitch}
            onValueChange={(onSwitch) => save({ onSwitch })}
            disabled={host.saving}
          />
          {layout.platform === "web" && isWeb() && device.status === "ready" ? (
            <SettingsSwitch
              label={t("tab")}
              hint={t("tabHint")}
              value={device.values.tab}
              onValueChange={(tab) => {
                store.setTab(tab);
                void device.save({ tab }, device.revision).then((saved) => {
                  if (!saved) store.setTab(device.values.tab);
                });
              }}
              disabled={device.saving}
            />
          ) : null}
        </SettingsCard>
      </SettingsSection>
      {[...new Set([...profiles.keys(), ...Object.keys(v.profiles)])].map((id) => {
        const p = v.profiles[id] ?? defaultProfile;
        const { bridgeAllowed, helperAllowed, localOnly } = profiles.get(id) ?? providerOptions(id, "", false);
        const update = (patch: Partial<typeof p>) =>
          save({ profiles: { ...v.profiles, [id]: { ...p, ...patch } } });
        return (
          <SettingsSection title={id} key={id}>
            <SettingsCard>
              <SettingsSelect
                label={t("mode")}
                hint={t("modeHint")}
                value={localOnly && p.mode === "auto" ? "extract-only" : p.mode}
                options={[
                  ...(localOnly
                    ? []
                    : [{ value: "auto" as const, label: t("autoMode") }]),
                  { value: "extract-only", label: t("local") },
                  { value: "off", label: t("off") },
                ]}
                onValueChange={(mode) => update({ mode })}
                disabled={host.saving}
              />
              {bridgeAllowed && (
                <SettingsSwitch
                  label={t("bridge")}
                  hint={t("bridgeHint")}
                  value={p.bridge}
                  onValueChange={(bridge) => update({ bridge })}
                  disabled={host.saving}
                />
              )}
              {helperAllowed && (
                <SettingsSwitch
                  label={t("helper")}
                  hint={t("policy")}
                  value={p.helper}
                  onValueChange={(helper) => update({ helper })}
                  disabled={host.saving}
                />
              )}
              {localOnly && (
                <SettingsRow label={t("localOnlyTitle")} hint={t("localOnlyHint")} />
              )}
            </SettingsCard>
          </SettingsSection>
        );
      })}
      <SettingsCard>
        <SettingsRow
          label={t("skips")}
          hint={skips.map((item) => diagnosticLine(item, t)).join("\n") || t("skipsEmpty")}
          error={host.saveError || device.saveError ? t("unavailable") : null}
        />
      </SettingsCard>
    </ScrollView>
  );
}
