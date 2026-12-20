import { useLayoutEffect } from "react";
import { View, Pressable, Text } from "react-native";
import {
  useTranslation,
  type PluginChatFooterItemProps,
  type PluginClientContext,
} from "@getpaseo/plugin/client";
import { Shortcut } from "@getpaseo/plugin/client/ui";
import { isWeb } from "./dom/host.ts";
import { useDeviceKeyboard } from "./settings.tsx";
import { messages } from "./i18n.ts";
import { useInterest } from "./visibility.ts";
export function footerFor(client: PluginClientContext) {
  return function Mount(props: PluginChatFooterItemProps) {
    const interest = useInterest(client, props.agentId);
    return (
      <>
        {interest.marker && isWeb() ? (
          <View
            ref={interest.marker}
            collapsable={false}
            pointerEvents="none"
            style={{ position: "absolute", width: 0, height: 0 }}
          />
        ) : null}
        <Footer {...props} client={client} interest={interest} />
      </>
    );
  };
}
function Footer({
  agentId,
  theme,
  layout,
  client,
  interest,
}: PluginChatFooterItemProps & {
  client: PluginClientContext;
  interest: ReturnType<typeof useInterest>;
}) {
  const { store, event, show } = interest;
  const { t } = useTranslation(messages);
  useDeviceKeyboard(store);
  const ready = show && event?.state === "ready";
  const web = layout.platform === "web" && isWeb();
  useLayoutEffect(
    () => (ready && web ? store.activeSuggestion(agentId, event) : undefined),
    [store, agentId, ready, web, event],
  );
  if (!ready || (web && store.isInline(agentId))) return null;
  const { colors, fontSize } = theme;
  const button = (action: "accept" | "dismiss") => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t(action)}
      onPress={() => void store.run(client, agentId, action, event)}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        minHeight: 36,
        paddingStart: 10,
        paddingEnd: 10,
        borderRadius: 8,
        backgroundColor: pressed
          ? colors.surface2
          : action === "accept"
            ? colors.accent
            : colors.surface1,
      })}
    >
      {({ pressed }) => (
        <>
          <Text
            style={{
              fontSize: fontSize?.sm ?? 13,
              color: action === "accept" && !pressed ? colors.accentForeground : colors.foreground,
            }}
          >
            {t(action)}
          </Text>
          {action === "accept" && web ? <Shortcut action="accept" /> : null}
        </>
      )}
    </Pressable>
  );
  return (
    <View
      testID={`next-turn-card-${agentId}`}
      style={{
        backgroundColor: colors.surface1,
        borderRadius: 12,
        paddingStart: 12,
        paddingEnd: 8,
        paddingVertical: 6,
        marginStart: 4,
        marginEnd: 4,
        flexDirection: layout.compact ? "column" : "row",
        alignItems: layout.compact ? "stretch" : "center",
        flexWrap: "wrap",
        gap: 6,
      }}
    >
      <Pressable
        accessibilityRole="button"
        style={
          layout.compact ? { paddingVertical: 6 } : { flexGrow: 1, flexShrink: 1, flexBasis: 180 }
        }
        onPress={() => void store.run(client, agentId, "accept", event)}
      >
        <Text
          style={{
            fontSize: fontSize?.base ?? 15,
            writingDirection: "auto",
            color: colors.foreground,
          }}
        >
          ↳ {event.text}
        </Text>
      </Pressable>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
        {button("accept")}
        {button("dismiss")}
      </View>
    </View>
  );
}
