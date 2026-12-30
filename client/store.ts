import type { PluginClientContext, PluginWorkspaceLayoutState } from "@getpaseo/plugin/client";
import {
  suggestionWatchSub,
  suggestionRequestRpc,
  suggestionPresenceRpc,
  suggestionReleaseRpc,
  suggestionAcceptRpc,
  suggestionDismissRpc,
  type SuggestionWatchEvent,
} from "../shared/contracts.ts";
import { isWeb, prepareAccept, type KeyboardHost, type Location } from "./dom/host.ts";

type Ready = Extract<SuggestionWatchEvent, { state: "ready" }>;
type Claim = { event: Ready; generation?: number; verify: () => boolean };
export type Action = "accept" | "dismiss" | "request";
const leaseDuration = 180000;

export function activeLocation(
  state: PluginWorkspaceLayoutState,
  workspaceId: string,
  agentId: string,
): Location | undefined {
  const tabs = state.tabs.filter(
    (tab) =>
      tab.panelId === "paseo/agent" &&
      tab.params.agentId === agentId &&
      (tab.paneId === null
        ? state.focusedTabId === tab.id
        : state.panes.some((p) => p.id === tab.paneId && p.activeTabId === tab.id)),
  );
  if (!tabs.length) return;
  // Multiple visible instances cannot be assigned to an individual pill.
  return { workspaceId, paneId: tabs.length === 1 ? tabs[0].paneId : null, tabId: tabs[0].id };
}

export function isAccessDenied(error: unknown) {
  const e = error as { code?: string; name?: string; message?: string } | null;
  return e?.code === "access_denied" || e?.name === "PluginAccessDeniedError" ||
    /not authorized for plugin (?:rpc|subscription)|access[_ ]denied/i.test(e?.message ?? String(error));
}

export class Store {
  private readonly storeId = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  private attempt = 0;
  private seq = 0;
  private listeners = new Set<() => void>();
  private revision = 0;
  private owners = new Map<string, Map<symbol, boolean | undefined>>();
  private events = new Map<string, SuggestionWatchEvent>();
  private viewers = new Map<string, {
    report: (renew?: boolean, manual?: boolean, turnSeq?: number) => Promise<boolean>;
    request: (canSend: () => boolean) => Promise<void>;
    syncFocus: () => void;
    deny: () => void;
    current: () => string;
  }>();
  private beacons = new Map<symbol, { id: string; focused: boolean; location?: Location }>();
  private suggestions = new Map<string, { event: Ready }>();
  private claims = new Map<string, Claim>();
  private inline = new Set<string>();
  private pending = new Set<SuggestionWatchEvent>();
  tabEnabled = false;
  setTab(enabled: boolean) {
    if (this.tabEnabled === enabled) return;
    this.tabEnabled = enabled;
    this.notify();
  }
  readonly cleanups = new Set<() => void>();
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  snapshot = () => this.revision;
  private notify() {
    const focusedId = this.focused();
    for (const [id, v] of this.viewers) if (id !== focusedId) v.syncFocus();
    this.revision++;
    this.listeners.forEach((fn) => fn());
  }
  beacon(key: symbol, id: string, focused: boolean, location?: Location) {
    const beacon = { id, focused, location };
    this.beacons.set(key, beacon);
    this.notify();
    return () => {
      if (this.beacons.get(key) !== beacon) return;
      this.beacons.delete(key);
      this.notify();
    };
  }
  visible(id: string) {
    return [...this.beacons.values()].some((v) => v.id === id);
  }
  focused() {
    return [...this.beacons.values()].find((v) => v.focused)?.id;
  }
  viewer(client: PluginClientContext, agentId: string, baseViewerId = this.storeId) {
    let watchSeq: number | undefined;
    let denied = false;
    let onDenied: (() => void) | undefined;
    let onStop: (() => void) | undefined;
    let viewerId = baseViewerId;
    let until = 0;
    let focusSeq = 0;
    let focusConfirmed = false;
    let focusInterrupted = false;
    let pendingCompletionTurnSeq: number | undefined;
    let releasedAt = 0;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    let connecting = false;
    let cancelOpening: (() => void) | undefined;
    let requesting = false;
    let pending: { manual: boolean; promise: Promise<boolean>; resolve: (ok: boolean) => void } | undefined;
    const syncFocus = () => {
      clearTimeout(expiry);
      focusSeq = 0;
      focusConfirmed = false;
      focusInterrupted = true;
      pendingCompletionTurnSeq = undefined;
      until = 0;
    };
    const deny = () => {
      if (denied) return;
      denied = true;
      disconnect();
      onDenied?.();
    };
    const guarded = async (rpc: () => Promise<boolean>) => {
      const id = viewerId;
      try { return await rpc() && id === viewerId && !denied; }
      catch (error) {
        if (id === viewerId && isAccessDenied(error)) deny();
        return false;
      }
    };
    const arm = () => {
      clearTimeout(expiry);
      until = Date.now() + leaseDuration;
      expiry = setTimeout(() => void report(false).catch(() => {}), leaseDuration);
      return leaseDuration;
    };
    const report = async (renew = true, manual = false, turnSeq?: number): Promise<boolean> => {
      if (denied || !viewerId || this.viewers.get(agentId)?.report !== report) return false;
      const focused = this.focused() === agentId;
      if (focused && turnSeq !== undefined) pendingCompletionTurnSeq = turnSeq;
      if (!focused) {
        syncFocus();
      } else if (renew) arm();
      const leaseMs = Math.min(leaseDuration, until - Date.now());
      if (leaseMs <= 0) {
        pending?.resolve(false);
        pending = undefined;
        pendingCompletionTurnSeq = undefined;
        if (!focusConfirmed) focusSeq = 0;
        if (connecting && cancelOpening && this.focused() !== agentId) {
          cancelOpening();
          return false;
        }
        releasedAt = ++this.seq;
        return guarded(() => client.rpc(suggestionReleaseRpc, {
          ...(watchSeq !== undefined && { watchSeq }),
          agentId,
          viewerId,
          seq: releasedAt,
          reason: "unfocused",
          ...(focused && { expired: true }),
        }));
      }
      if (connecting) {
        // Coalesce activity and turn completion while the subscription opens.
        // A queued request carries its own lease once the watch is ready.
        if (!pending) {
          let resolve!: (ok: boolean) => void;
          const promise = new Promise<boolean>((done) => { resolve = done; });
          pending = { promise, resolve, manual };
        } else if (manual) {
          pending.manual = true;
        }
        return pending.promise;
      }
      const seq = ++this.seq;
      if (!focusSeq) focusSeq = seq;
      const currentFocusSeq = focusSeq;
      const outgoingTurnSeq = !manual ? pendingCompletionTurnSeq : undefined;
      const includeFocusSeq = outgoingTurnSeq !== undefined || currentFocusSeq > 1;
      const ok = await guarded(() => client.rpc(suggestionPresenceRpc, {
        ...(watchSeq !== undefined && { watchSeq }),
        agentId,
        viewerId,
        seq,
        focused: true,
        leaseMs,
        ...(manual && { manual }),
        ...(includeFocusSeq && { focusSeq: currentFocusSeq }),
        ...(outgoingTurnSeq !== undefined && { turnSeq: outgoingTurnSeq }),
      }));
      if (ok) focusConfirmed = true;
      if (ok && outgoingTurnSeq !== undefined && pendingCompletionTurnSeq === outgoingTurnSeq)
        pendingCompletionTurnSeq = undefined;
      if (ok && seq > releasedAt) releasedAt = 0;
      return ok;
    };
    const request = async (canSend: () => boolean) => {
      if (denied || requesting || this.focused() !== agentId) return;
      const initial = this.event(agentId);
      const replaceSuggestionId = initial?.state === "ready" ? initial.suggestionId : undefined;
      requesting = true;
      try {
        if ((connecting || releasedAt || !focusSeq) && !(await report(true, true))) return;
        if (connecting || this.viewers.get(agentId)?.report !== report ||
            this.focused() !== agentId || !canSend()) return;
        const current = this.event(agentId);
        if ((current?.state === "ready" ? current.suggestionId : undefined) !== replaceSuggestionId) return;
        const ok = await guarded(() => client.rpc(suggestionRequestRpc, {
          ...(watchSeq !== undefined && { watchSeq }),
          agentId, viewerId, seq: ++this.seq, leaseMs: arm(), ...(replaceSuggestionId && { replaceSuggestionId }),
        }));
        if (ok) focusConfirmed = true;
      } finally {
        requesting = false;
      }
    };
    const begin = (onBlur?: () => void) => {
      viewerId = baseViewerId + "-" + ++this.attempt;
      connecting = true;
      focusConfirmed = false;
      focusInterrupted = false;
      releasedAt = 0;
      clearTimeout(expiry);
      until = 0;
      const focused = this.focused() === agentId;
      pendingCompletionTurnSeq = undefined;
      cancelOpening = focused ? onBlur : undefined;
      if (focused) arm();
      const input = {
        clientVersion: 2,
        agentId,
        viewerId,
        seq: ++this.seq,
        leaseMs: 0,
      };
      watchSeq = input.seq;
      focusSeq = focused ? input.seq : 0;
      const ready = () => {
        if (input.viewerId !== viewerId || !connecting) return;
        cancelOpening = undefined;
        connecting = false;
        const queued = pending;
        pending = undefined;
        if (queued?.manual && focused && !focusInterrupted && !releasedAt && this.focused() === agentId) {
          queued.resolve(true);
          return;
        }
        const uninterrupted = focused && !focusInterrupted;
        // Only confirm focus after this subscription is active.
        void report(!uninterrupted, queued?.manual).then((ok) => queued?.resolve(ok), () => queued?.resolve(false));
      };
      return { input, ready };
    };
    const disconnect = () => {
      cancelOpening = undefined;
      syncFocus();
      viewerId = "";
      connecting = true;
      pending?.resolve(false);
      pending = undefined;
    };
    const stop = () => {
      onStop?.();
      disconnect();
      if (this.viewers.get(agentId)?.report === report) this.viewers.delete(agentId);
      this.cleanups.delete(stop);
    };
    const activity = () => requesting ? Promise.resolve(false) : report();
    this.viewers.set(agentId, { report, request, syncFocus, deny, current: () => viewerId });
    this.cleanups.add(stop);
    return {
      report, activity, begin, disconnect, stop, deny,
      onDenied: (fn: () => void) => { onDenied = fn; },
      onStop: (fn: () => void) => { onStop = fn; },
    };
  }
  connect(client: PluginClientContext, agentId: string, viewer: ReturnType<Store["viewer"]>) {
    let disposed = false;
    let denied = false;
    let attemptGen = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let close: (why: "typing" | "hidden", retryLater?: boolean, release?: boolean) => void = () => {};
    viewer.onDenied(() => {
      denied = true;
      clearTimeout(retry);
      close("hidden", false, false);
    });
    const connect = () => {
      if (disposed || denied) return;
      const gen = ++attemptGen;
      let closed = false;
      let opened = false;
      let closedBeforeReady = false;
      let handle: (() => void) | undefined;
      const current = () => gen === attemptGen && !closed && !disposed && !denied;
      const { input, ready } = viewer.begin(() => {
        if (!current()) return;
        finish("hidden");
        connect();
      });
      const finish = (why: "typing" | "hidden", retryLater = false, release = true) => {
        if (closed || gen !== attemptGen) return;
        closed = true;
        viewer.disconnect();
        if (release && !denied) {
          try {
            void client.rpc(suggestionReleaseRpc, {
              agentId, viewerId: input.viewerId, watchSeq: input.seq, seq: ++this.seq, reason: why,
            }).catch(() => {});
          } catch { /* The transport may already be gone. */ }
        }
        handle?.();
        this.update(agentId);
        if (retryLater && !disposed && !denied) retry = setTimeout(connect, 1000);
      };
      close = finish;
      const failed = (error: unknown) => {
        if (!current()) return;
        if (isAccessDenied(error)) viewer.deny();
        else finish("hidden", true, false);
      };
      try {
        const sub = client.subscribe(suggestionWatchSub, input, e => {
          if (!current() || closedBeforeReady || e.agentId !== agentId) return;
          const prev = this.events.get(agentId);
          if (prev && (e.state === "idle" || e.epoch < prev.epoch || e.turnSeq < prev.turnSeq)) {
            finish("hidden");
            queueMicrotask(connect);
            return;
          }
          this.update(agentId, e);
        }, { onClosed: reason => {
          if (!current()) return;
          if (isAccessDenied(reason?.error)) viewer.deny();
          else if (!opened) closedBeforeReady = true;
          else finish("hidden", true);
        } });
        handle = sub;
        if (closed) handle();
        void sub.ready.then(() => {
          if (!current()) return;
          if (closedBeforeReady) return finish("hidden", true);
          opened = true;
          ready();
        }, failed);
      } catch (error) {
        failed(error);
      }
    };
    const stop = (reason: "typing" | "hidden") => {
      disposed = true;
      clearTimeout(retry);
      close(reason);
    };
    viewer.onStop(() => stop("hidden"));
    connect();
    return stop;
  }
  mount(id: string, key: symbol) {
    const all = this.owners.get(id) ?? new Map<symbol, boolean | undefined>();
    all.set(key, undefined);
    this.owners.set(id, all);
    this.notify();
    return () => {
      if (this.owners.get(id) !== all || !all.has(key)) return;
      if (this.owner(id, key)) this.claims.delete(id);
      all.delete(key);
      if (!all.size) this.owners.delete(id);
      this.notify();
    };
  }
  duplicate(id: string) {
    return (this.owners.get(id)?.size ?? 0) > 1;
  }
  mountVisibility(id: string, key: symbol, visible: boolean) {
    const all = this.owners.get(id);
    if (!all?.has(key) || all.get(key) === visible) return;
    const wasOwner = this.owner(id, key);
    all.set(key, visible);
    if (wasOwner !== this.owner(id, key) || (wasOwner && !visible)) this.claims.delete(id);
    this.notify();
  }
  owner(id: string, key: symbol) {
    const all = this.owners.get(id);
    if (!all) return false;
    if (all.size === 1) return all.has(key);
    const mounts = [...all];
    const preferred =
      mounts.find(([, shown]) => shown) ?? mounts.find(([, shown]) => shown === undefined);
    return preferred?.[0] === key;
  }
  activeSuggestion(id: string, event: Ready) {
    const entry = { event };
    this.suggestions.set(id, entry);
    this.notify();
    return () => {
      if (this.suggestions.get(id) !== entry) return;
      this.suggestions.delete(id);
      this.notify();
    };
  }
  isInline(id: string) {
    return this.inline.has(id);
  }
  private isFocused(client: PluginClientContext, agentId: string, composer: unknown) {
    const focused = client.composers({ focused: true });
    return this.focused() === agentId && focused.length === 1 && focused[0] === composer;
  }
  private onlyBeacon(agentId: string) {
    const visible = [...this.beacons.values()].filter((b) => b.id === agentId);
    return visible.length === 1 ? visible[0] : undefined;
  }
  // Both card presses and registered actions reach run(). Keep their guard
  // independent of the inline binding and of the device's Tab preference.
  private explicitClaim(client: PluginClientContext, event: Ready): Claim | undefined {
    const { agentId } = event;
    const beacon = this.onlyBeacon(agentId);
    const location = beacon?.location;
    if (!location) return;
    const { workspaceId, paneId, tabId } = location;
    const layout = client.workspaceLayout(workspaceId);
    const initial = layout.get();
    const { focusedPaneId, focusedTabId } = initial;
    const focused = client.composers({ focused: true })[0];
    const current = (state: PluginWorkspaceLayoutState) => {
      const live = activeLocation(state, workspaceId, agentId);
      return (
        live?.tabId === tabId &&
        live.paneId === paneId &&
        state.focusedPaneId === focusedPaneId &&
        state.focusedTabId === focusedTabId
      );
    };
    if (!current(initial)) return;
    const verify = prepareAccept({ ...location, agentId });
    if (!verify) return;
    return {
      event,
      verify: () =>
        this.onlyBeacon(agentId) === beacon &&
        current(layout.get()) &&
        client.composers({ focused: true })[0] === focused &&
        verify(),
    };
  }
  host(client: PluginClientContext): KeyboardHost {
    return {
      subscribe: this.subscribe,
      visibleAgents: () => [...new Set([...this.beacons.values()].map((b) => b.id))],
      inline: (ids) => {
        if (ids.size === this.inline.size && [...ids].every((id) => this.inline.has(id))) return;
        this.inline = ids;
        this.notify();
      },
      lookup: (agentId) => {
        const location = this.onlyBeacon(agentId)?.location;
        if (!location) return;
        const current = this.event(agentId);
        const claim = this.claims.get(agentId);
        const consumed = current?.state === "consumed" && !!claim;
        const event = consumed ? claim.event : this.suggestions.get(agentId)?.event;
        if (!event || (!consumed && event !== current)) return;
        // Layout hooks can lag a tab switch while a claim is in flight.
        const layout = client.workspaceLayout(location.workspaceId).get();
        const live = activeLocation(layout, location.workspaceId, agentId);
        if (!live?.paneId || live.paneId !== location.paneId || live.tabId !== location.tabId)
          return;
        const list = client.composers({ agentId });
        if (list.length !== 1) return;
        return {
          ...location,
          agentId,
          epoch: event.epoch,
          suggestionId: event.suggestionId,
          text: event.text,
          prompt: list[0].prompt,
          consumed,
          focused:
            layout.focusedTabId === live.tabId &&
            layout.focusedPaneId === live.paneId &&
            this.isFocused(client, agentId, list[0]),
          tabEnabled: this.tabEnabled && (!this.pending.has(event) || claim?.generation !== undefined),
          pending: claim?.generation,
          accept: (generation, verify) => {
            void this.run(client, agentId, "accept", event, { event, generation, verify });
          },
        };
      },
    };
  }
  event(id: string) {
    return this.events.get(id);
  }
  update(id: string, e?: SuggestionWatchEvent) {
    if (e && e.agentId !== id) return;
    const previous = this.events.get(id);
    const claim = this.claims.get(id);
    // consumed omits suggestionId. Only the uninterrupted claim for this turn may survive.
    if (
      claim &&
      e !== claim.event &&
      !(
        e?.state === "consumed" &&
        e.epoch === claim.event.epoch &&
        e.turnSeq === claim.event.turnSeq &&
        e.turnId === claim.event.turnId
      )
    )
      this.claims.delete(id);
    if (previous && e && e.turnSeq > previous.turnSeq && this.focused() === id)
      void this.viewers
        .get(id)?.report(true, false, e.turnSeq)
        .catch(() => {});
    if (e) this.events.set(id, e);
    else this.events.delete(id);
    this.notify();
  }
  async run(
    client: PluginClientContext,
    agentId: string,
    action: Action,
    expected = this.event(agentId),
    claim?: Claim,
  ) {
    const empty = () => {
      const list = client.composers({ agentId });
      if (!this.visible(agentId) || list.length !== 1 || list[0].prompt !== "") return null;
      if (claim?.generation !== undefined && !this.isFocused(client, agentId, list[0])) return null;
      return list[0];
    };
    let pending;
    const viewer = this.viewers.get(agentId);
    const owner = viewer?.current();
    try {
      const initial = empty();
      if (!initial) return;
      if (action === "request") {
        await this.viewers.get(agentId)?.request(() => !!empty());
        return;
      }
      if (
        !expected ||
        expected.state !== "ready" ||
        this.pending.has(expected) ||
        this.event(agentId) !== expected
      )
        return;
      if (action === "accept" && !claim && isWeb()) {
        claim = this.explicitClaim(client, expected);
        if (!claim) return;
      }
      if (claim) this.claims.set(agentId, claim);
      pending = expected;
      this.pending.add(expected);
      const { epoch, suggestionId, text } = expected;
      const ok = await client.rpc(
        action === "accept" ? suggestionAcceptRpc : suggestionDismissRpc,
        { agentId, epoch, suggestionId },
      );
      const current = this.event(agentId);
      if (
        !ok ||
        action !== "accept" ||
        !current ||
        (current !== expected && (current.state !== "consumed" || current.epoch !== epoch))
      )
        return;
      const composer = empty();
      if (!composer) return;
      if (claim && (composer !== initial || this.claims.get(agentId) !== claim || !claim.verify()))
        return;
      composer.insertText(text);
      if (this.event(agentId) === expected)
        this.update(agentId, {
          agentId,
          epoch,
          turnId: expected.turnId,
          turnSeq: expected.turnSeq,
          state: "consumed",
        });
      await composer.focus();
    } catch (error) {
      if (viewer && viewer.current() === owner && isAccessDenied(error)) viewer.deny();
      /* A disconnect cannot authorize a draft insertion. */
    } finally {
      if (pending) this.pending.delete(pending);
      if (claim && this.claims.get(agentId) === claim) {
        this.claims.delete(agentId);
        this.notify();
      }
    }
  }
  dispose() {
    this.cleanups.forEach((stop) => stop());
    this.listeners.clear();
    this.events.clear();
    this.owners.clear();
    this.beacons.clear();
    this.inline.clear();
    this.suggestions.clear();
    this.claims.clear();
    this.pending.clear();
    this.tabEnabled = false;
  }
}
// Clients for different hosts can share the JS module.
const hosts = new WeakMap<PluginClientContext, Store>();
export function storeFor(client: PluginClientContext) {
  let store = hosts.get(client);
  if (!store) {
    store = new Store();
    hosts.set(client, store);
  }
  return store;
}
