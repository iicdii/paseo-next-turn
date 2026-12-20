import { useEffect, useLayoutEffect, useState, useSyncExternalStore, useRef } from "react";
import { AppState } from "react-native";
import {
  useWorkspaceLayout,
  useComposers,
  type PluginClientContext,
  type PluginComposerPillItemProps,
} from "@getpaseo/plugin/client";
import { onUserActivity, watchMount } from "./dom/host.ts";
import { activeLocation, storeFor, type Store } from "./store.ts";
export function beaconFor(store: Store) {
  return function Beacon({ agentId, workspaceId }: PluginComposerPillItemProps) {
    const [key] = useState(() => Symbol());
    const location = useWorkspaceLayout(workspaceId, (state) =>
      activeLocation(state, workspaceId, agentId),
    );
    const all = useComposers({ agentId });
    const focused = useComposers({ focused: true });
    const active = all.length === 1 && focused.length === 1 && focused[0] === all[0];
    const show = !!location && focused.length > 0;
    useLayoutEffect(
      () => (show ? store.beacon(key, agentId, active, location) : undefined),
      [show, key, agentId, active, location, store],
    );
    return null;
  };
}
function subscribeApp(fn: () => void) {
  if (!AppState?.addEventListener) return () => {};
  const listener = AppState.addEventListener("change", fn);
  return () => listener.remove();
}
export function useInterest(client: PluginClientContext, agentId: string) {
  const store = storeFor(client);
  useSyncExternalStore(store.subscribe, store.snapshot);
  const [key] = useState(() => Symbol());
  useLayoutEffect(() => store.mount(agentId, key), [agentId, key, store]);
  const marker = useRef<import("react-native").View>(null);
  const duplicate = store.duplicate(agentId);
  useLayoutEffect(() => {
    if (!duplicate) return;
    const stop = watchMount(marker.current, (visible) =>
      store.mountVisibility(agentId, key, visible),
    );
    if (!stop) return;
    store.cleanups.add(stop);
    return () => {
      stop();
      store.cleanups.delete(stop);
    };
  }, [agentId, key, store, duplicate]);
  const app = useSyncExternalStore(subscribeApp, () => AppState?.currentState ?? "unknown");
  const composers = useComposers({ agentId });
  const prompt = composers.length === 1 ? composers[0].prompt : undefined;
  const focused = store.focused() === agentId;
  const show =
    store.owner(agentId, key) && store.visible(agentId) && app === "active" && prompt === "";

  const reason = useRef<"typing" | "hidden">("hidden");
  reason.current = prompt ? "typing" : "hidden";
  const active = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!show) return;
    // A late release from a previous mount must never cancel a replacement.
    const viewerId = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
    let disposed = false;
    const viewer = store.viewer(client, agentId, viewerId);
    let lastFocus = store.focused() === agentId;
    const renew = () => void viewer.report().catch(() => {});
    active.current = () => {
      const current = store.focused() === agentId;
      if (current === lastFocus) return;
      lastFocus = current;
      renew();
    };
    const stopActivity = onUserActivity(() => {
      if (store.focused() === agentId) void viewer.activity().catch(() => {});
    });
    const close = store.connect(client, agentId, viewer);
    const stop = () => {
      if (disposed) return;
      disposed = true;
      active.current = null;
      stopActivity();
      viewer.stop();
      close(reason.current);
      store.cleanups.delete(stop);
    };
    store.cleanups.add(stop);
    return stop;
  }, [client, store, agentId, show]);
  useLayoutEffect(() => {
    active.current?.();
  }, [focused]);
  return { store, show, event: store.event(agentId), focused, marker: duplicate ? marker : null };
}
