import type { PluginClientContext } from "@getpaseo/plugin/client";
import { messages } from "./client/i18n.ts";
import { icon } from "./client/icons.ts";
import { footerFor } from "./client/footer-card.tsx";
import { registerHost } from "./client/dom/host.ts";
import { Settings } from "./client/settings.tsx";
import { storeFor } from "./client/store.ts";
import { beaconFor } from "./client/visibility.ts";
export default function contribute(client: PluginClientContext) {
  if (!client.addChatFooterItem) return () => {};
  const store = storeFor(client);
  const title = messages.message("name");
  const stops = [
    client.addComposerPillItem({
      id: "visibility",
      title,
      Component: beaconFor(store),
    }),
    client.addChatFooterItem({
      id: "suggestion",
      Component: footerFor(client),
    }),
    client.addSettingsScreen({
      id: "preferences",
      title,
      icon,
      Component: (props) => <Settings {...props} store={store} />,
    }),
  ];
  for (const [id, combo] of [
    ["accept", "Mod+Alt+Enter"],
    ["dismiss", "Mod+Alt+Backspace"],
    ["request", "Mod+Alt+/"],
  ] as const) {
    stops.push(
      client.addAction({
        id,
        title: messages.message(id),
        icon,
        context: "agent",
        run(context) {
          return store.run(client, context.agent.id, id);
        },
      }),
      client.addCommandCenterItem({ id, action: id }),
      client.addKeybinding({ action: id, combo }),
    );
  }
  const unregister = registerHost(store.host(client));
  return async () => {
    unregister();
    store.dispose();
    await Promise.allSettled(stops.reverse().map((stop) => stop()));
  };
}
