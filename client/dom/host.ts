// Observed host markup. A missing or ambiguous match leaves the key to Paseo.
const PANE = '[data-testid^="workspace-pane-"]';
const TAB_PREFIX = "workspace-tab-agent_";
const AGENT_TAB = `[data-testid^="${TAB_PREFIX}"]`;
const SELECTED = `${AGENT_TAB}[aria-selected="true"]`;
const TRAY = '[data-testid="composer-attachment-tray"]';
const LEGACY_INPUT = "textarea[data-composer-input]";
const EDITOR_INPUT = "[data-prompt-editor]";
const INPUT = `${LEGACY_INPUT}, ${EDITOR_INPUT}`;
const TOKEN = "[data-token-source]";
const BOX = '[data-testid="message-input-root"]';
const TRACK = '[data-testid="composer-track-scroll"]';
const FULL = '[data-testid="composer-fullscreen"]';
const POPUPS =
  '[aria-modal="true"], [role="dialog"], [role="listbox"], [role="menu"], [data-testid="composer-autocomplete-popover"]';
const INTERACTIVE =
  '#overlay-root button, #overlay-root a[href], #overlay-root input, #overlay-root textarea, #overlay-root select, #overlay-root [role="button"], #overlay-root [tabindex], #overlay-root [contenteditable="true"]';
const PASSIVE = '[role="tooltip"], [role="status"], [role="alert"]';
const PLACEHOLDER = "placeholder";
const SURFACES = [PANE, SELECTED, INPUT, TOKEN, TRACK, BOX].join(", ");

interface Tree {
  querySelectorAll(selector: string): ArrayLike<ElementLike>;
}
interface ElementLike extends Tree {
  contains?(other: ElementLike): boolean;
  textContent?: string | null;
  appendChild?(child: ElementLike): void;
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
  createElement?(tag: string): ElementLike & { style: Record<string, string>; remove(): void };
  fonts?: {
    status?: string;
    ready?: Promise<unknown>;
    addEventListener?(name: string, listener: () => void): void;
    removeEventListener?(name: string, listener: () => void): void;
  };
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
  editorKind: "textarea" | "editor";
  attr: "placeholder" | "aria-placeholder";
  observer?: Observer;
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
      characterData?: boolean;
      attributes?: boolean;
      attributeFilter?: string[];
      childList?: boolean;
      subtree?: boolean;
    },
  ): void;
  disconnect(): void;
}

export const COORDINATOR_VERSION = 5;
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
    getSelection?(): { isCollapsed: boolean; rangeCount: number; anchorNode: ElementLike | null } | null;
    innerHeight: number;
    innerWidth: number;
    getComputedStyle(node: ElementLike): {
      [property: string]: string;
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
  return popupOpen(doc);
}

function popupOpen(doc: HostDocument) {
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

function isEditor(node: ElementLike) {
  return node.tagName.toLowerCase() !== "textarea" && node.matches(EDITOR_INPUT);
}
function editable(node: ElementLike) {
  return !node.disabled && !node.readOnly && (!isEditor(node) ||
    (node.getAttribute("contenteditable") === "true" &&
      node.getAttribute("aria-readonly") !== "true" && node.getAttribute("aria-disabled") !== "true"));
}
function isEmpty(node: ElementLike) {
  if (!isEditor(node)) return node.value === "";
  const e = node.getAttribute("data-empty");
  return e !== null && e !== "false" && !node.querySelectorAll(TOKEN).length && (node.textContent ?? "") === "";
}
function editorFor(target: ElementLike | null) {
  return (target?.closest ? target : target?.parentElement)?.closest(INPUT) ?? null;
}
function inside(node: ElementLike, target: ElementLike | null) {
  return target === node || (!!target && !!node.contains?.(target));
}
function hasCollapsedSelection(node: ElementLike) {
  if (!isEditor(node)) return typeof node.selectionStart === "number" && node.selectionStart === node.selectionEnd;
  const sel = root.window?.getSelection?.();
  return !!sel && sel.isCollapsed === true && sel.rangeCount > 0 && !!sel.anchorNode && inside(node, sel.anchorNode);
}
function blockedGlobal(doc: HostDocument) {
  return popupOpen(doc) || Array.from(doc.querySelectorAll(TRAY + ", " + FULL)).some(visible);
}
type ScanResult =
  | { kind: "known"; node: ElementLike; primary: boolean }
  | { kind: "unknown_zero"; scope: Tree; pane: ElementLike | null }
  | { kind: "blocked" };

function scanInput(doc: HostDocument, match: Address, fallback = false): ScanResult {
  const denied = { kind: "blocked" } as const;
  if (!match.workspaceId || !match.tabId || doc.visibilityState === "hidden") return denied;
  if (!fallback && !match.paneId) return denied;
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
    return denied;
  const scope = pane ?? doc;
  const selected = Array.from(scope.querySelectorAll(SELECTED)).filter(visible);
  if (
    // Compact web can hide the tab strip while retaining the composer track.
    (!selected.length && (!fallback || Array.from(scope.querySelectorAll(AGENT_TAB)).some(visible))) ||
    selected.length > 1 ||
    (selected.length &&
      (selected[0].getAttribute("data-testid") !== TAB_PREFIX + match.agentId ||
        (selected[0].closest(PANE) ?? null) !== pane))
  )
    return denied;
  const all = Array.from(scope.querySelectorAll(INPUT));
  const tracks = Array.from(scope.querySelectorAll(TRACK)).filter(rendered);
  if (!all.length) {
    if (!fallback || blockedGlobal(doc) || tracks.length > 1) return denied;
    const boxes = Array.from(scope.querySelectorAll(BOX));
    if (boxes.length > 1 ||
        (tracks.length === 1 && (boxes.length !== 1 || !pane || !paired(boxes[0], pane))))
      return denied;
    for (const box of boxes) {
      if (!visible(box) || !editable(box)) return denied;
      const fields = Array.from(box.querySelectorAll('textarea, [role="textbox"], [contenteditable]'));
      if (fields.length > 1 || fields.some(field =>
        !visible(field) || !editable(field) || field.getAttribute("aria-disabled") === "true" ||
        field.getAttribute("aria-readonly") === "true" || field.getAttribute("contenteditable") === "false" ||
        (field.tagName.toLowerCase() === "textarea" && field.value !== ""))) return denied;
    }
    return { kind: "unknown_zero", scope, pane };
  }
  const inputs = all.filter(rendered);
  const node = inputs[0];
  if (inputs.length !== 1 || !editable(node) || !visible(node)) return denied;
  const box = node.closest(BOX);
  if (!box || (box.closest(PANE) ?? null) !== pane || !visible(box)) return denied;
  const isPaired = !!(pane && paired(box, pane));
  const primary = isPaired && selected.length === 1;
  if (primary || (fallback && (isPaired || !tracks.length)))
    return { kind: "known", node, primary };
  return denied;
}

function attribute(node: ElementLike) {
  return isEditor(node) ? "aria-placeholder" : PLACEHOLDER;
}

type Target = { hostKey: symbol; match: Candidate; node: ElementLike };

function sameOwner(binding: PlaceholderBinding, { hostKey, match, node }: Target) {
  return (
    binding.node === node &&
    binding.editorKind === (isEditor(node) ? "editor" : "textarea") &&
    binding.attr === attribute(node) &&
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

function write(node: ElementLike, attr: string, value: string | null) {
  if (node.getAttribute(attr) === value) return;
  if (value === null) node.removeAttribute(attr);
  else node.setAttribute(attr, value);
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
  let activeProbe: ReturnType<NonNullable<HostDocument["createElement"]>> | null = null;
  let fontEpoch = 0;
  function geometry(node: ElementLike) {
    const css = root.window!.getComputedStyle(node);
    return [node.clientWidth, node.clientHeight, css.paddingLeft, css.paddingRight, css.fontSize,
      css.lineHeight, css.fontFamily, css.paddingTop, css.paddingBottom, fontEpoch, doc.fonts?.status].join("|");
  }
  function clipped(node: ElementLike, text: string) {
    const exceeds = (el: ElementLike) =>
      el.scrollHeight > node.clientHeight + 1 || el.scrollWidth > node.clientWidth + 1;
    if (!isEditor(node)) return exceeds(node);
    if (node.clientWidth <= 0 || node.clientHeight <= 0) return true;
    if (typeof doc.createElement !== "function") return exceeds(node);
    if (!doc.body?.appendChild) return true;
    try {
      const css = root.window!.getComputedStyle(node);
      const probe = activeProbe = doc.createElement("div");
      Object.assign(probe.style, {
        position: "fixed", visibility: "hidden", pointerEvents: "none", top: "-9999px", left: "-9999px",
        boxSizing: "border-box", margin: "0", border: "0", width: node.clientWidth + "px",
        padding: "0 " + css.paddingRight + " 0 0",
      });
      for (const key of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight",
        "letterSpacing", "wordSpacing", "whiteSpace", "overflowWrap", "wordBreak", "direction"])
        probe.style[key] = css[key];
      probe.setAttribute("aria-hidden", "true");
      probe.textContent = text;
      doc.body.appendChild(probe);
      return exceeds(probe);
    } catch {
      return true;
    } finally {
      try { activeProbe?.remove(); } finally { activeProbe = null; }
    }
  }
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
      b.node.getAttribute(b.attr) === b.applied
    )
      write(b.node, b.attr, b.original);
  }

  function release(b: PlaceholderBinding) {
    if (owners.get(b.node)?.generation !== b.generation) return;
    active.delete(b);
    b.observer?.disconnect();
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
      const scan = scanInput(doc, match);
      if (scan.kind === "known" && scan.primary) result.push({ hostKey, match, node: scan.node });
    }
    return result;
  }

  function apply(target: Target) {
    const { node, hostKey, match } = target;
    const suppressed = typing.get(node);
    if (
      !isEmpty(node) ||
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
    const attr = attribute(node);
    const current = node.getAttribute(attr);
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
        attr,
        editorKind: isEditor(node) ? "editor" : "textarea",
        original: current,
        applied: match.text,
        lastRewrite: 0,
        rewrites: 0,
        interrupted: false,
        consumed: false,
      };
      owners.set(node, b);
      active.add(b);
      if (isEditor(node) && root.MutationObserver) {
        b.observer = new root.MutationObserver(schedule);
        b.observer.observe(node, { characterData: true, childList: true, subtree: true });
      }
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
    write(node, b.attr, b.applied);
    // Native text wrapping includes the host font and focus-hint padding.
    if (node.getAttribute(b.attr) !== b.applied) {
      conflicts.set(node, b);
      return false;
    }
    if (clipped(node, b.applied)) {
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
          !isEmpty(b.node) ||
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
      !inside(node, doc.activeElement) ||
      !isEmpty(node) ||
      composing ||
      Date.now() < graceUntil ||
      !hasCollapsedSelection(node) ||
      (!b.consumed && clipped(node, b.applied)) ||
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
      node.getAttribute(b.attr) !== (b.consumed ? b.original : b.applied)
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
    const editor = editorFor(event.target);
    const b = editor && owners.get(editor);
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
    editRevision++;
    const node = editorFor(event.target);
    if (!node) return;
    const b = owners.get(node);
    if (b) {
      typing.set(node, b);
      release(b);
      // A cancelled beforeinput has no matching input to clear suppression.
      if (event.type === "beforeinput")
        queueMicrotask(() => {
          if (disposed || typing.get(node) !== b || composing === node || !isEmpty(node)) return;
          typing.delete(node);
          sync();
        });
    }
    if (!b && event.type === "input" && isEmpty(node)) typing.delete(node);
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
      composing = editorFor(event.target) ?? event.target;
      input(event);
    },
    compositionend(event: Key) {
      composing = null;
      graceUntil = Date.now() + 50;
      const editor = editorFor(event.target);
      if (editor && isEmpty(editor)) typing.delete(editor);
      sync();
    },
    focusout(event: Key) {
      const editor = editorFor(event.target);
      const b = editor && owners.get(editor);
      if (b) b.interrupted = true;
      if ((editor ?? event.target) === composing) composing = null;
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
        if (target === activeProbe) continue;
        if (attributeName === PLACEHOLDER || attributeName === "aria-placeholder") {
          const b = owners.get(target);
          if (!b || b.attr !== attributeName || target.getAttribute(b.attr) === (b.consumed ? b.original : b.applied))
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
      PLACEHOLDER, "aria-placeholder", "data-prompt-editor", "data-empty", "data-token-source",
      "contenteditable", "aria-readonly", "aria-disabled",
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
  const onFontLoad = () => {
    if (disposed) return;
    fontEpoch++;
    schedule();
  };
  void doc.fonts?.ready?.then(onFontLoad, onFontLoad);
  doc.fonts?.addEventListener?.("loadingdone", onFontLoad);
  root.window?.addEventListener("resize", schedule);
  return {
    version: COORDINATOR_VERSION,
    markers: new Set(),
    prepareAccept(match) {
      const scan = scanInput(doc, match, true);
      if (scan.kind === "blocked" || composing || Date.now() < graceUntil) return;
      const origin = doc.activeElement;
      const attr = scan.kind === "known" ? attribute(scan.node) : undefined;
      const revision = editRevision;
      const initialFocus = focusRevision;
      if (scan.kind === "known" && (!isEmpty(scan.node) || blocked(doc, scan.node))) return;
      return () => {
        if (disposed || doc.visibilityState === "hidden" || composing || Date.now() < graceUntil ||
            editRevision !== revision) return false;
        const focus = doc.activeElement;
        const stable = focus === origin || (focus === doc.body && !origin?.isConnected);
        const again = scanInput(doc, match, true);
        if (scan.kind === "unknown_zero")
          return focusRevision === initialFocus && stable && again.kind === "unknown_zero" &&
            again.pane === scan.pane && again.scope === scan.scope && !blockedGlobal(doc);
        const { node } = scan;
        return again.kind === "known" && again.node === node && attribute(node) === attr && (!scan.primary || again.primary) &&
          isEmpty(node) && !blocked(doc, node) &&
          (focusRevision === initialFocus ||
            (focusRevision === initialFocus + 1 && inside(node, focus) && !inside(node, origin))) &&
          (stable || inside(node, focus));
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
      doc.fonts?.removeEventListener?.("loadingdone", onFontLoad);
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
