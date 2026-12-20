// Observed host markup. A missing or ambiguous match leaves the key to Paseo.
const PANE = '[data-testid^="workspace-pane-"]';
const TAB_PREFIX = "workspace-tab-agent_";
const SELECTED = `[data-testid^="${TAB_PREFIX}"][aria-selected="true"]`;
const TRAY = '[data-testid="composer-attachment-tray"]';
const INPUT = "textarea[data-composer-input]";
const BOX = '[data-testid="message-input-root"]';
const TRACK = '[data-testid="composer-track-scroll"]';
const FULL = '[data-testid="composer-fullscreen"]';
const POPUPS =
  '[aria-modal="true"], [role="dialog"], [role="listbox"], [role="menu"], [data-testid="composer-autocomplete-popover"]';
const INTERACTIVE =
  '#overlay-root button, #overlay-root a[href], #overlay-root input, #overlay-root textarea, #overlay-root select, #overlay-root [role="button"], #overlay-root [tabindex], #overlay-root [contenteditable="true"]';
const PASSIVE = '[role="tooltip"], [role="status"], [role="alert"]';
const PLACEHOLDER = "placeholder";
const SURFACES = [PANE, SELECTED, INPUT, TRACK, BOX].join(", ");

interface Tree {
  querySelectorAll(selector: string): ArrayLike<ElementLike>;
}
interface ElementLike extends Tree {
  closest(selector: string): ElementLike | null;
  matches(selector: string): boolean;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  isConnected: boolean;
  clientHeight: number;
  scrollHeight: number;
  clientWidth: number;
  scrollWidth: number;
  tagName: string;
  parentElement: ElementLike | null;
  getBoundingClientRect(): {
    height: number;
    top: number;
    bottom: number;
    width: number;
    left: number;
    right: number;
  };
  checkVisibility?(options: { visibilityProperty: boolean; opacityProperty: boolean }): boolean;

  disabled?: boolean;
  readOnly?: boolean;
  value?: string;
  selectionStart?: number | null;
  selectionEnd?: number | null;
}
interface Key {
  type: string;
  target: ElementLike | null;
  relatedTarget?: ElementLike | null;
  key: string;
  keyCode: number;
  defaultPrevented: boolean;
  repeat: boolean;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  isComposing: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}
interface HostDocument extends Tree {
  activeElement: ElementLike | null;
  body?: ElementLike;
  visibilityState?: string;
  addEventListener(name: string, fn: (event: Key) => void, capture: boolean): void;
  removeEventListener(name: string, fn: (event: Key) => void, capture: boolean): void;
}

export interface Location {
  workspaceId: string;
  paneId: string | null;
  tabId: string;
}

export interface Candidate extends Location {
  agentId: string;
  epoch: number;
  suggestionId: string;
  text: string;
  prompt: string;
  focused: boolean;
  tabEnabled: boolean;
  pending?: number;
  consumed: boolean;
  accept(generation: number, verify: () => boolean): void;
}

export interface KeyboardHost {
  subscribe(sync: () => void): () => void;
  visibleAgents(): string[];
  lookup(agentId: string): Candidate | undefined;
  inline(ids: Set<string>): void;
}

interface PlaceholderBinding extends Location {
  node: ElementLike;
  hostKey: symbol;
  agentId: string;
  epoch: number;
  suggestionId: string;
  generation: number;
  original: string | null;
  applied: string;
  rewrites: number;
  lastRewrite: number;
  interrupted: boolean;
  consumed: boolean;
}

interface Change {
  target: ElementLike;
  type: string;
  attributeName: string | null;
  addedNodes?: ArrayLike<ElementLike>;
  removedNodes?: ArrayLike<ElementLike>;
}

interface Observer {
  observe(
    target: Tree,
    options: {
      attributes: boolean;
      attributeFilter: string[];
      childList?: boolean;
      subtree?: boolean;
    },
  ): void;
  disconnect(): void;
}

export const COORDINATOR_VERSION = 4;
const SLOT = Symbol.for("paseo.next-turn.dom-coordinator");
interface Coordinator {
  version: number;
  markers: Set<Observer>;
  prepareAccept(match: Address): (() => boolean) | undefined;
  register(host: KeyboardHost): () => void;
  dispose(): void;
}
const root = globalThis as {
  document?: HostDocument;
  MutationObserver?: new (cb: (changes: Change[]) => void) => Observer;
  window?: {
    innerHeight: number;
    innerWidth: number;
    getComputedStyle(node: ElementLike): {
      overflowX: string;
      overflowY: string;
      display: string;
      visibility: string;
      opacity: string;
      pointerEvents: string;
      paddingLeft: string;
      paddingRight: string;
      fontSize: string;
    };
    addEventListener(name: string, fn: () => void): void;
    removeEventListener(name: string, fn: () => void): void;
  };
  [SLOT]?: Coordinator;
};

export function isWeb() {
  return !!root.window && typeof root.document?.addEventListener === "function";
}
export function onUserActivity(cb: () => void) {
  const doc = root.document;
  if (!isWeb() || !doc) return () => {};
  const events = ["mousemove", "click", "keydown", "scroll", "touchstart"];
  let next = 0;
  const activity = () => {
    const now = Date.now();
    if (doc.visibilityState === "hidden" || now < next) return;
    next = now + 15000;
    cb();
  };
  for (const name of events) doc.addEventListener(name, activity, true);
  return () => {
    for (const name of events) doc.removeEventListener(name, activity, true);
  };
}

// Only duplicate footer mounts need a marker. A scrolled-out chat is still mounted.
export function watchMount(marker: unknown, update: (visible: boolean) => void) {
  if (!isWeb() || !marker || !root.MutationObserver) return;
  const node = marker as ElementLike;
  const refresh = () => update(rendered(node));
  const observer = new root.MutationObserver(refresh);
  const markers = root[SLOT]?.markers;
  markers?.add(observer);
  for (let el: ElementLike | null = node; el; el = el.parentElement)
    observer.observe(el, { attributes: true, attributeFilter: ["style", "class", "hidden"] });
  refresh();
  return () => {
    markers?.delete(observer);
    observer.disconnect();
  };
}

function rendered(node: ElementLike) {
  const view = root.window;
  if (!node.isConnected || !view) return false;
  if (node.checkVisibility)
    return node.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  for (let el: ElementLike | null = node; el; el = el.parentElement) {
    const css = view.getComputedStyle(el);
    if (css.display === "none" || css.visibility === "hidden" || css.opacity === "0") return false;
  }
  return true;
}

function blocked(doc: HostDocument, node: ElementLike) {
  const box = node.closest(BOX);
  if (
    !box ||
    node.closest(FULL) ||
    Array.from(box.querySelectorAll(TRAY)).some(
      (tray) => tray.closest(BOX) === box && visible(tray),
    )
  )
    return true;
  return Array.from(doc.querySelectorAll(POPUPS + ", " + INTERACTIVE)).some(
    (el) =>
      !el.closest(PASSIVE) &&
      root.window?.getComputedStyle(el).pointerEvents !== "none" &&
      visible(el),
  );
}

const clips = /^(hidden|auto|scroll|clip)$/;
function visible(node: ElementLike) {
  const view = root.window;
  const rect = node.getBoundingClientRect();
  if (!view || !rendered(node) || !(rect.width > 0 && rect.height > 0)) return false;
  let left = Math.max(0, rect.left),
    right = Math.min(view.innerWidth, rect.right);
  let top = Math.max(0, rect.top),
    bottom = Math.min(view.innerHeight, rect.bottom);
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const { overflowX, overflowY } = view.getComputedStyle(parent);
    if (!clips.test(overflowX) && !clips.test(overflowY)) continue;
    const bounds = parent.getBoundingClientRect();
    if (clips.test(overflowX)) {
      left = Math.max(left, bounds.left);
      right = Math.min(right, bounds.right);
    }
    if (clips.test(overflowY)) {
      top = Math.max(top, bounds.top);
      bottom = Math.min(bottom, bounds.bottom);
    }
  }
  return right > left && bottom > top;
}

// AgentTracks and the composer occupy sibling branches of ComposerDock. Never
// cross the pane boundary or pair an embedded box with another editor's track.
function paired(box: ElementLike, pane: ElementLike) {
  for (let dock = box.parentElement; dock && dock !== pane; dock = dock.parentElement) {
    // An empty track has a layout box but can have zero height. The stream
    // (including the track) precedes the input branch in document order.
    const parts = Array.from(dock.querySelectorAll(TRACK + ", " + BOX)).filter(rendered);
    if (parts.length === 1 && parts[0] === box) continue;
    const track = parts[0];
    return (
      parts.length === 2 &&
      parts[1] === box &&
      track.matches(TRACK) &&
      track.closest(PANE) === pane &&
      !track.closest(BOX) &&
      !box.closest(TRACK)
    );
  }
  return false;
}

type Address = Location & { agentId: string };

function findInput(doc: HostDocument, match: Address, fallback = false) {
  if (!match.workspaceId || !match.tabId || doc.visibilityState === "hidden") return;
  if (!fallback && !match.paneId) return;
  const panes = Array.from(doc.querySelectorAll(PANE)).filter(
    (el) =>
      (!match.paneId || el.getAttribute("data-testid") === "workspace-pane-" + match.paneId) &&
      visible(el),
  );
  const pane = panes[0] ?? null;
  if (
    (match.paneId && !pane) ||
    panes.length > 1 ||
    pane?.parentElement?.closest(PANE) ||
    (pane && Array.from(pane.querySelectorAll(PANE)).some(visible))
  )
    return;
  const scope = pane ?? doc;
  const selected = Array.from(scope.querySelectorAll(SELECTED)).filter(visible);
  if (
    (!fallback && !selected.length) ||
    selected.length > 1 ||
    (selected.length &&
      (selected[0].getAttribute("data-testid") !== TAB_PREFIX + match.agentId ||
        (selected[0].closest(PANE) ?? null) !== pane))
  )
    return;
  // Include offscreen editors when checking ambiguity, but not hidden retained tabs.
  const inputs = Array.from(scope.querySelectorAll(INPUT)).filter(rendered);
  const node = inputs[0];
  if (inputs.length !== 1 || node.disabled || node.readOnly || !visible(node)) return;
  const box = node.closest(BOX);
  if (!box || (box.closest(PANE) ?? null) !== pane || !visible(box)) return;
  // Explicit actions also work in compact layouts without a tab strip or track.
  if (fallback && !Array.from(scope.querySelectorAll(TRACK)).some(rendered)) return node;
  if (pane && paired(box, pane)) return node;
}

type Target = { hostKey: symbol; match: Candidate; node: ElementLike };

function sameOwner(binding: PlaceholderBinding, { hostKey, match, node }: Target) {
  return (
    binding.node === node &&
    binding.hostKey === hostKey &&
    binding.workspaceId === match.workspaceId &&
    binding.paneId === match.paneId &&
    binding.tabId === match.tabId &&
    binding.agentId === match.agentId &&
    binding.epoch === match.epoch &&
    binding.suggestionId === match.suggestionId &&
    binding.applied === match.text
  );
}

function write(node: ElementLike, value: string | null) {
  if (node.getAttribute(PLACEHOLDER) === value) return;
  if (value === null) node.removeAttribute(PLACEHOLDER);
  else node.setAttribute(PLACEHOLDER, value);
}

function clipped(node: ElementLike) {
  return node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1;
}

function geometry(node: ElementLike) {
  const css = root.window!.getComputedStyle(node);
  return [node.clientWidth, node.clientHeight, css.paddingLeft, css.paddingRight, css.fontSize]
    .join("|");
}

// Ignore text and layout churn in the timeline. A retained panel may hide an
// entire subtree by changing a single ancestor's style.
function containsSurface(node: ElementLike) {
  return !!node.matches && (node.matches(SURFACES) || node.querySelectorAll(SURFACES).length > 0);
}

function createCoordinator(doc: HostDocument): Coordinator {
  const hosts = new Map<symbol, KeyboardHost>();
  const stops = new Map<symbol, () => void>();
  const owners = new WeakMap<ElementLike, PlaceholderBinding>();
  const active = new Set<PlaceholderBinding>();
  const conflicts = new WeakMap<ElementLike, PlaceholderBinding>();
  const overflow = new WeakMap<ElementLike, { binding: PlaceholderBinding; geometry: string }>();
  const typing = new WeakMap<ElementLike, PlaceholderBinding>();
  let generation = 0;
  let editRevision = 0;
  let focusRevision = 0;
  let composing: ElementLike | null = null;
  let graceUntil = 0;
  let disposed = false;
  let syncing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function restore(b: PlaceholderBinding) {
    if (
      owners.get(b.node)?.generation === b.generation &&
      b.node.getAttribute(PLACEHOLDER) === b.applied
    )
      write(b.node, b.original);
  }

  function release(b: PlaceholderBinding) {
    if (owners.get(b.node)?.generation !== b.generation) return;
    active.delete(b);
    try {
      if (!b.consumed) restore(b);
    } finally {
      owners.delete(b.node);
    }
  }

  function targets() {
    const claims = new Map<string, symbol | null>();
    for (const [key, host] of hosts)
      for (const id of host.visibleAgents()) claims.set(id, claims.has(id) ? null : key);
    const result: Target[] = [];
    for (const [id, hostKey] of claims) {
      if (!hostKey) continue;
      const match = hosts.get(hostKey)?.lookup(id);
      if (!match || match.agentId !== id) continue;
      const node = findInput(doc, match);
      if (node) result.push({ hostKey, match, node });
    }
    return result;
  }

  function apply(target: Target) {
    const { node, hostKey, match } = target;
    const suppressed = typing.get(node);
    if (
      node.value !== "" ||
      match.prompt !== "" ||
      composing === node ||
      (suppressed && sameOwner(suppressed, target))
    )
      return true;
    const failed = conflicts.get(node);
    if (failed && sameOwner(failed, target)) return false;
    const previous = overflow.get(node);
    if (previous && sameOwner(previous.binding, target) && geometry(node) === previous.geometry)
      return false;
    const current = node.getAttribute(PLACEHOLDER);
    let b = owners.get(node);
    if (!b) {
      if (match.pending !== undefined || match.consumed) return false;
      b = {
        node,
        hostKey,
        workspaceId: match.workspaceId,
        paneId: match.paneId,
        tabId: match.tabId,
        agentId: match.agentId,
        epoch: match.epoch,
        suggestionId: match.suggestionId,
        generation: ++generation,
        original: current,
        applied: match.text,
        lastRewrite: 0,
        rewrites: 0,
        interrupted: false,
        consumed: false,
      };
      owners.set(node, b);
      active.add(b);
    } else if (match.consumed) {
      // Keep the generation until the claim returns, but remove the displayed hint now.
      if (match.pending !== b.generation) return false;
      if (!b.consumed) restore(b);
      b.consumed = true;
      return true;
    } else if (current !== b.applied) {
      b.original = current;
      const now = Date.now();
      b.rewrites = now - b.lastRewrite < 500 ? b.rewrites + 1 : 1;
      b.lastRewrite = now;
      if (b.rewrites >= 3) {
        conflicts.set(node, b);
        return false;
      }
    }
    write(node, b.applied);
    // Native text wrapping includes the host font and focus-hint padding.
    if (node.getAttribute(PLACEHOLDER) !== b.applied) {
      conflicts.set(node, b);
      return false;
    }
    if (clipped(node)) {
      overflow.set(node, { binding: b, geometry: geometry(node) });
      return false;
    }
    overflow.delete(node);
    return true;
  }

  function sync() {
    if (disposed || syncing) return;
    syncing = true;
    const inline = new Map<symbol, Set<string>>();
    try {
      const next = targets();
      // Retire old owners before sampling any originals, including reused inputs.
      for (const b of active) {
        const target = next.find((t) => sameOwner(b, t));
        if (
          !target ||
          b.node.value !== "" ||
          target.match.prompt !== "" ||
          (b.consumed && !target.match.consumed)
        )
          release(b);
        else if (!target.match.focused || !target.match.tabEnabled) b.interrupted = true;
      }
      for (const target of next) {
        const { node, hostKey, match } = target;
        if (apply(target)) {
          const ids = inline.get(hostKey) ?? new Set<string>();
          ids.add(match.agentId);
          inline.set(hostKey, ids);
        } else {
          const binding = owners.get(node);
          if (binding) release(binding);
        }
      }
    } catch {
      for (const b of active) release(b);
      inline.clear();
    } finally {
      for (const [key, host] of hosts) host.inline(inline.get(key) ?? new Set());
      syncing = false;
    }
  }

  function eligible(b: PlaceholderBinding, afterRpc: boolean) {
    const node = b.node;
    if (
      disposed ||
      owners.get(node)?.generation !== b.generation ||
      !node.isConnected ||
      doc.activeElement !== node ||
      node.value !== "" ||
      composing ||
      Date.now() < graceUntil ||
      typeof node.selectionStart !== "number" ||
      node.selectionStart !== node.selectionEnd ||
      (!b.consumed && clipped(node)) ||
      blocked(doc, node)
    )
      return;
    const target = targets().find((t) => sameOwner(b, t));
    const match = target?.match;
    if (
      !match?.tabEnabled ||
      !match.focused ||
      match.prompt !== "" ||
      match.pending !== (afterRpc ? b.generation : undefined) ||
      (afterRpc && b.interrupted) ||
      b.consumed !== match.consumed ||
      node.getAttribute(PLACEHOLDER) !== (b.consumed ? b.original : b.applied)
    )
      return;
    return match;
  }

  function keydown(event: Key) {
    if (event.key !== "Tab") return;
    if (
      event.defaultPrevented ||
      event.shiftKey ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.repeat ||
      event.isComposing ||
      event.keyCode === 229
    )
      return;
    const b = event.target && owners.get(event.target);
    if (!b) return;
    let match;
    try {
      match = eligible(b, false);
      if (!match) {
        sync();
        return;
      }
    } catch {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    b.interrupted = false;
    match.accept(b.generation, () => !!eligible(b, true));
  }

  function input(event: Key) {
    const node = event.target;
    if (!node) return;
    editRevision++;
    const b = owners.get(node);
    if (b) {
      typing.set(node, b);
      release(b);
      // A cancelled beforeinput has no matching input to clear suppression.
      if (event.type === "beforeinput")
        queueMicrotask(() => {
          if (disposed || typing.get(node) !== b || composing === node || node.value !== "") return;
          typing.delete(node);
          sync();
        });
    }
    if (!b && event.type === "input" && node.value === "") typing.delete(node);
    sync();
  }
  function schedule() {
    if (!disposed && timer === undefined)
      timer = setTimeout(() => {
        timer = undefined;
        sync();
      }, 0);
  }
  const listeners = {
    keydown,
    input,
    beforeinput: input,
    compositionstart(event: Key) {
      composing = event.target;
      input(event);
    },
    compositionend(event: Key) {
      composing = null;
      graceUntil = Date.now() + 50;
      if (event.target?.value === "") typing.delete(event.target);
      sync();
    },
    focusout(event: Key) {
      const b = event.target && owners.get(event.target);
      if (b) b.interrupted = true;
      if (event.target === composing) composing = null;
      // Removal can fire focusout while the button is still attached.
      const target = event.target;
      if (target && event.relatedTarget === null)
        queueMicrotask(() => {
          if (!disposed && target.isConnected) focusRevision++;
        });
    },
    focusin() {
      focusRevision++;
      schedule();
    },
    visibilitychange: sync,
    scroll: schedule,
  };
  const observer =
    root.MutationObserver &&
    new root.MutationObserver((changes) => {
      for (const { target, type, attributeName, addedNodes, removedNodes } of changes) {
        if (attributeName === PLACEHOLDER) {
          const b = owners.get(target);
          if (!b || target.getAttribute(PLACEHOLDER) === (b.consumed ? b.original : b.applied))
            continue;
        }
        if ((attributeName === "style" || attributeName === "class") && !containsSurface(target))
          continue;
        if (
          type === "childList" &&
          addedNodes &&
          removedNodes &&
          !Array.from(addedNodes).some(containsSurface) &&
          !Array.from(removedNodes).some(containsSurface)
        )
          continue;
        schedule();
        return;
      }
    });
  observer?.observe(doc, {
    attributes: true,
    childList: true,
    subtree: true,
    attributeFilter: [
      "aria-selected",
      PLACEHOLDER,
      "disabled",
      "readonly",
      "hidden",
      "data-testid",
      "data-composer-input",
      "style",
      "class",
    ],
  });
  for (const [name, fn] of Object.entries(listeners)) doc.addEventListener(name, fn, true);
  root.window?.addEventListener("resize", schedule);
  return {
    version: COORDINATOR_VERSION,
    markers: new Set(),
    prepareAccept(match) {
      const primary = findInput(doc, match);
      const node = primary ?? findInput(doc, match, true);
      if (!node || node.value !== "" || composing) return;
      const origin = doc.activeElement;
      const revision = editRevision;
      const initialFocus = focusRevision;
      return () => {
        const focus = doc.activeElement;
        return (
          !disposed &&
          revision === editRevision &&
          // Only a direct move into this composer may introduce a focusin.
          (focusRevision === initialFocus ||
            (focusRevision === initialFocus + 1 && focus === node && origin !== node)) &&
          !composing &&
          Date.now() >= graceUntil &&
          node.value === "" &&
          // The consumed event may have unmounted the focused card button.
          (focus === origin || focus === node || (focus === doc.body && !origin?.isConnected)) &&
          findInput(doc, match, !primary) === node &&
          !blocked(doc, node)
        );
      };
    },
    register(host) {
      const key = Symbol();
      hosts.set(key, host);
      stops.set(key, host.subscribe(sync));
      sync();
      return () => {
        if (!hosts.delete(key)) return;
        stops.get(key)?.();
        stops.delete(key);
        host.inline(new Set());
        if (!hosts.size) this.dispose();
        else sync();
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      observer?.disconnect();
      for (const marker of this.markers) marker.disconnect();
      this.markers.clear();
      clearTimeout(timer);
      for (const [name, fn] of Object.entries(listeners)) doc.removeEventListener(name, fn, true);
      root.window?.removeEventListener("resize", schedule);
      for (const stop of stops.values()) stop();
      stops.clear();
      for (const b of active) release(b);
      for (const host of hosts.values()) host.inline(new Set());
      hosts.clear();
      if (root[SLOT] === this) delete root[SLOT];
    },
  };
}

export function prepareAccept(match: Address) {
  if (isWeb() && root[SLOT]?.version === COORDINATOR_VERSION)
    return root[SLOT].prepareAccept(match);
}

export function registerHost(host: KeyboardHost) {
  if (!isWeb() || !root.document) return () => {};
  const previous = root[SLOT];
  if (previous && previous.version < COORDINATOR_VERSION) {
    previous.dispose();
    if (root[SLOT] === previous) delete root[SLOT];
  }
  const coordinator = (root[SLOT] ??= createCoordinator(root.document));
  if (coordinator.version !== COORDINATOR_VERSION) return () => {};
  return coordinator.register(host);
}
