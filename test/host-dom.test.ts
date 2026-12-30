import { deviceSettings } from "../shared/contracts.ts";
import { Store } from "../client/store.ts";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import test from "node:test";
import assert from "node:assert/strict";
import {
  registerHost,
  prepareAccept,
  onUserActivity,
  isWeb,
  watchMount,
  COORDINATOR_VERSION,
  type KeyboardHost,
} from "../client/dom/host.ts";

type Change = { target: NodeStub; type: string; attributeName: string | null };
const observers = new Set<Observer>();
class Observer {
  callback: (records: Change[]) => void;
  constructor(callback: (records: Change[]) => void) {
    this.callback = callback;
  }
  observe() {
    observers.add(this);
  }
  disconnect() {
    observers.delete(this);
  }
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 8));

class NodeStub {
  textContent = "";
  contains(other: NodeStub): boolean {
    return other === this || this.children.some(child => child.contains(other));
  }
  writes = 0;
  isConnected = true;
  clientHeight = 20;
  scrollHeight = 20;
  clientWidth = 100;
  scrollWidth = 100;
  setAttribute(name: string, value: string) {
    this.writes++;
    this.attrs[name] = value;
    this.change(name);
  }
  removeAttribute(name: string) {
    this.writes++;
    delete this.attrs[name];
    this.change(name);
  }
  change(attributeName: string | null = null) {
    for (const observer of observers)
      observer.callback([
        {
          target: this,
          type: attributeName ? "attributes" : "childList",
          attributeName,
        },
      ]);
  }
  parent?: NodeStub;
  children: NodeStub[] = [];
  attrs: Record<string, string> = {};
  value = "";
  disabled = false;
  readOnly = false;
  selectionStart = 0;
  selectionEnd = 0;
  tagName = "DIV";
  get parentElement() {
    return this.parent;
  }
  style = {
    display: "block",
    pointerEvents: "auto",
    overflowX: "visible",
    overflowY: "visible",
    paddingLeft: "16px",
    paddingRight: "16px",
    fontSize: "16px",
  };
  rect = { top: 20, bottom: 40, height: 20, left: 10, right: 110, width: 100 };
  getBoundingClientRect() {
    return this.rect;
  }
  add(id: string, attrs: Record<string, string> = {}) {
    const child = new NodeStub();
    child.parent = this;
    child.attrs = { "data-testid": id, ...attrs };
    this.children.push(child);
    return child;
  }
  getAttribute(key: string) {
    return this.attrs[key] ?? null;
  }
  matches(selector: string): boolean {
    if (selector.includes(",")) return selector.split(",").some((s) => this.matches(s.trim()));
    const space = selector.indexOf(" ");
    if (space > 0)
      return (
        !!this.parent?.closest(selector.slice(0, space)) && this.matches(selector.slice(space + 1))
      );
    const tag = selector.match(/^[a-z]+/)?.[0];
    if (tag && this.tagName.toLowerCase() !== tag) return false;
    if (tag === selector || selector === "*") return true;
    if (selector.startsWith("#")) return this.attrs.id === selector.slice(1);
    const parts = [...selector.matchAll(/\[([\w-]+)(?:(\^?=)"([^"]*)")?\]/g)];
    return (
      parts.length > 0 &&
      parts.every(([, name, op, value]) =>
        op === "^="
          ? this.attrs[name]?.startsWith(value)
          : op === "="
            ? this.attrs[name] === value
            : name in this.attrs,
      )
    );
  }
  closest(selector: string): NodeStub | undefined {
    return this.matches(selector) ? this : this.parent?.closest(selector);
  }
  querySelectorAll(selector: string): NodeStub[] {
    return this.children.flatMap((child) => [
      ...(selector.split(",").some((s) => child.matches(s.trim())) ? [child] : []),
      ...child.querySelectorAll(selector),
    ]);
  }
}

const slot = Symbol.for("paseo.next-turn.dom-coordinator");
const globals = globalThis as Record<PropertyKey, unknown>;
const location = { workspaceId: "w", paneId: "1", tabId: "agent_a" };
function setup(t: test.TestContext, original: string | null = "Message", init?: (doc: NodeStub) => void) {
  const tree = new NodeStub();
  const pane = tree.add("workspace-pane-1");
  const tab = pane.add("workspace-tab-agent_a", { "aria-selected": "true" });
  const panel = pane.add("panel");
  const track = panel.add("composer-track-scroll");
  const box = panel.add("message-input-root");
  const input = box.add("input", { "data-composer-input": "" });
  if (original !== null) input.attrs.placeholder = original;
  input.tagName = "textarea";

  const listeners = new Map<string, Set<(event: object) => void>>();
  const doc = Object.assign(tree, {
    activeElement: input,
    addEventListener(name: string, fn: (event: object) => void, capture: boolean) {
      assert.equal(capture, true);
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(fn);
    },
    removeEventListener(name: string, fn: (event: object) => void, capture: boolean) {
      assert.equal(capture, true);
      assert.ok(listeners.get(name)?.delete(fn));
    },
  });
  const actions: string[] = [];
  const state = {
    ready: true,
    tabEnabled: true,
    prompt: "",
    ...location,
    agentId: "a",
    text: "Continue",
    suggestionId: "s",
    epoch: 1,
    focused: true,
    consumed: false,
    accept() {
      actions.push("accept");
    },
  };
  const subscribers = new Set<() => void>();
  const sync = () => subscribers.forEach((fn) => fn());
  let inline = new Set<string>();
  const host: KeyboardHost = {
    visibleAgents: () => [state.agentId],
    lookup: (id) => (id === state.agentId && state.ready ? state : undefined),
    subscribe(fn) {
      subscribers.add(fn);
      return () => {
        subscribers.delete(fn);
      };
    },
    inline(ids) {
      inline = ids;
    },
  };
  globals.MutationObserver = Observer;
  globals.document = doc;
  globals.window = {
    innerHeight: 500,
    innerWidth: 800,
    getComputedStyle: (node: NodeStub) => node.style,
    addEventListener: (name: string, fn: () => void) => doc.addEventListener(name, fn, true),
    removeEventListener: (name: string, fn: () => void) => doc.removeEventListener(name, fn, true),
  };
  init?.(doc);
  const dispose = registerHost(host);
  t.after(() => {
    dispose();
    delete globals.MutationObserver;
    assert.equal(observers.size, 0);
    assert.equal(subscribers.size, 0);
    assert.ok([...listeners.values()].every((set) => !set.size));
    delete globals.window;
    delete globals.document;
    assert.equal(slot in globals, false);
  });
  function emit(name: string, event = {}) {
    listeners.get(name)?.forEach((fn) => fn({ type: name, target: input, ...event }));
  }
  function key(overrides: Record<string, unknown> = {}, expected?: string) {
    actions.length = 0;
    let prevented = false,
      stopped = false;
    emit("keydown", {
      key: "Tab",
      target: input,
      ...overrides,
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
    });
    assert.deepEqual(actions, expected ? [expected] : []);
    assert.equal(prevented, !!expected);
    assert.equal(stopped, !!expected);
  }
  return {
    pane,
    panel,
    tab,
    input,
    track,
    box,
    doc,
    state,
    emit,
    key,
    listeners,
    host,
    dispose,
    sync,
    inline: () => inline.has(state.agentId),
  };
}

test("native registration is inert; focused web Tab accepts only ready drafts", (t) => {
  assert.equal(isWeb(), false);
  registerHost({} as KeyboardHost)();
  assert.equal(slot in globals, false);
  const { key, state, input } = setup(t);
  assert.equal(input.attrs.placeholder, "Continue");
  key({}, "accept");
  state.ready = false;
  key();
  key({ key: "Escape" });
});
test("activity is web-only, throttled across inputs and removed on teardown", (t) => {
  let calls = 0,
    now = 0;
  const record = () => {
    calls++;
  };
  onUserActivity(record)();
  t.mock.method(Date, "now", () => now);
  const { doc, emit } = setup(t);
  const stop = onUserActivity(record);
  for (const name of ["mousemove", "click", "keydown", "scroll"]) {
    emit(name);
    now += 14999;
    emit("mousemove");
    now++;
  }
  assert.equal(calls, 4);
  Object.assign(doc, { visibilityState: "hidden" });
  emit("click");
  stop();
  Object.assign(doc, { visibilityState: "visible" });
  emit("mousemove");
  assert.equal(calls, 4);
});
test("modified, held, unrelated and consumed keys pass through", (t) => {
  const { key } = setup(t);
  for (const flag of ["shiftKey", "ctrlKey", "altKey", "metaKey", "repeat", "defaultPrevented"])
    key({ [flag]: true });
  key({ key: "Enter" });
});
test("Escape always belongs to Paseo, even when idle with a ready suggestion", (t) => {
  const { state, key, input } = setup(t);
  key({ key: "Escape" });
  assert.equal(input.attrs.placeholder, "Continue");
  state.ready = false;
  key({ key: "Escape" });
});

test("Tab requires an empty editable textarea and focus in both snapshots", (t) => {
  const { input, key, state, doc, pane, sync } = setup(t);
  for (const change of [
    { value: " " },
    { selectionEnd: 1 },
    { disabled: true },
    { readOnly: true },
    { tagName: "INPUT" },
    { isConnected: false },
  ]) {
    Object.assign(input, change);
    key();
    Object.assign(input, {
      value: "",
      selectionEnd: 0,
      disabled: false,
      readOnly: false,
      tagName: "textarea",
      isConnected: true,
    });
    sync();
    key({}, "accept");
  }
  state.prompt = " ";
  sync();
  assert.equal(input.attrs.placeholder, "Message");
  key();
  state.prompt = "";
  state.focused = false;
  sync();
  key();
  state.focused = true;
  doc.activeElement = pane;
  key();
  doc.activeElement = input;
  delete input.attrs["data-composer-input"];
  key();
});

test("split panes, compact headers, embedded composers and ambiguous mappings fall back", (t) => {
  const { pane, tab, track, input, box, state, sync, key, inline } = setup(t);
  function fallback() {
    sync();
    assert.equal(inline(), false);
    assert.equal(input.attrs.placeholder, "Message");
    key();
  }
  for (const el of [tab, track, input, box]) {
    el.style.display = "none";
    fallback();
    el.style.display = "block";
    sync();
    key({}, "accept");
  }
  state.paneId = "2";
  fallback();
  state.paneId = "1";
  tab.attrs["data-testid"] = "workspace-tab-agent_b";
  fallback();
  tab.attrs["data-testid"] = "workspace-tab-agent_a";
  const extra = pane.add("workspace-tab-agent_b", { "aria-selected": "true" });
  fallback();
  extra.style.display = "none";
  const embedded = pane.add("embedded");
  const second = embedded.add("message-input-root").add("other", { "data-composer-input": "" });
  second.tagName = "TEXTAREA";
  fallback();
  assert.equal(second.getAttribute("placeholder"), null);
  embedded.style.display = "none";
  sync();
  key({}, "accept");
  const duplicate = box.add("extra", { "data-composer-input": "" });
  duplicate.tagName = "textarea";
  fallback();
  duplicate.style.display = "none";
  pane.add("workspace-pane-nested").add("workspace-tab-agent_a", { "aria-selected": "true" });
  fallback();
});

test("both axes must intersect the viewport and all clipping ancestors", (t) => {
  const { input, pane, doc, key, sync } = setup(t);
  const rect = { ...input.rect };
  for (const patch of [
    { top: -20, bottom: 0 },
    { top: 500, bottom: 520 },
    { height: 0 },
    { left: -20, right: 0 },
    { left: 800, right: 820 },
    { width: 0 },
  ]) {
    input.rect = { ...rect, ...patch };
    key();
    assert.equal(input.attrs.placeholder, "Message");
    input.rect = { ...rect };
    sync();
  }
  Object.assign(input.rect, { left: 0, right: 20, width: 20 });
  for (const overflow of ["auto", "hidden", "scroll", "clip"]) {
    pane.style.overflowX = overflow;
    pane.rect.left = 20;
    key();
    pane.rect.left = 19;
    sync();
    key({}, "accept");
    doc.style.overflowX = overflow;
    doc.rect.right = 18;
    key();
    doc.style.overflowX = "visible";
    pane.style.overflowY = overflow;
    pane.rect.top = 40;
    sync();
    key();
    pane.rect.top = 20;
    sync();
    key({}, "accept");
  }
});

test("IME and its end grace yield, composition immediately restores the hint", (t) => {
  const { emit, key, input } = setup(t);
  const clock = t.mock.method(Date, "now", () => 1000);
  key({ isComposing: true });
  key({ keyCode: 229 });
  emit("compositionstart");
  assert.equal(input.attrs.placeholder, "Message");
  key();
  key({ key: "Escape" });
  emit("compositionend");
  key();
  clock.mock.mockImplementation(() => 1051);
  key({}, "accept");
});

test("only interactive overlays, menus, modals, lists and autocomplete block Tab", (t) => {
  const { doc, key } = setup(t);
  const root = doc.add("root", { id: "overlay-root" });
  root.style.pointerEvents = "none";
  root.add("preview").style.pointerEvents = "none";
  for (const role of ["status", "alert", "tooltip"])
    root.add("passive", { role }).add("close", { role: "button" });
  key({}, "accept");
  const button = root.add("popover").add("choice", { role: "button" });
  key();
  button.style.pointerEvents = "none";
  key({}, "accept");
  const popups: Record<string, string>[] = [
    { "aria-modal": "true" },
    { role: "listbox" },
    { role: "menu" },
    { role: "dialog" },
    { "data-testid": "composer-autocomplete-popover" },
  ];
  for (const attrs of popups) {
    const popup = doc.add("popup", attrs);
    key();
    popup.rect.height = 0;
    key({}, "accept");
  }
});

for (const tag of ["textarea", "select"]) {
  test("native overlay " + tag + " blocks Tab except inside passive notices", (t) => {
    const { doc, key } = setup(t);
    const root = doc.add("overlay", { id: "overlay-root" });
    for (const role of ["tooltip", "status", "alert"])
      root.add("notice", { role }).add("child").tagName = tag;
    key({}, "accept");
    root.add("control").tagName = tag;
    key();
  });
}

test("only a visible tray in the current message root blocks Tab, fullscreen yields", (t) => {
  const { pane, panel, doc, key, box } = setup(t);
  doc.add("workspace-pane-2").add("composer-attachment-tray").add("file");
  pane.add("composer-attachment-tray").add("file");
  const hidden = pane.add("inactive");
  hidden.style.display = "none";
  hidden.add("message-input-root").add("composer-attachment-tray").add("file");
  key({}, "accept");
  const tray = box.add("composer-attachment-tray");
  tray.add("file");
  key();
  tray.style.display = "none";
  key({}, "accept");
  panel.attrs["data-testid"] = "composer-fullscreen";
  key();
});

test("Tab setting never controls placeholder visibility", (t) => {
  const { state, input, key, sync } = setup(t);
  state.tabEnabled = false;
  sync();
  key();
  assert.equal(input.attrs.placeholder, state.text);
  state.tabEnabled = true;
  key({}, "accept");
});

test("A to B to A restores both originals when suggestions have identical text", async (t) => {
  const { pane, panel, tab, input, state, dispose, key } = setup(t);
  const other = pane.add("second");
  other.add("composer-track-scroll");
  const otherInput = other.add("message-input-root").add("input", {
    "data-composer-input": "",
    placeholder: "B original",
  });
  otherInput.tagName = "textarea";
  for (const id of ["b", "a"]) {
    state.agentId = id;
    state.tabId = "agent_" + id;
    panel.style.display = id === "a" ? "block" : "none";
    other.style.display = id === "b" ? "block" : "none";
    tab.setAttribute("data-testid", "workspace-tab-agent_" + id);
    await flush();
    assert.equal(input.attrs.placeholder, id === "a" ? state.text : "Message");
    assert.equal(otherInput.attrs.placeholder, id === "b" ? state.text : "B original");
  }
  key({}, "accept");
  dispose();
  assert.equal(input.attrs.placeholder, "Message");
});

test("a reused node never takes another agent's suggestion as its original", (t) => {
  const { input, tab, state, sync, dispose } = setup(t);
  for (const id of ["b", "a"]) {
    Object.assign(state, { agentId: id, tabId: "agent_" + id });
    tab.attrs["data-testid"] = "workspace-tab-agent_" + id;
    sync();
    assert.equal(input.attrs.placeholder, state.text);
  }
  dispose();
  assert.equal(input.attrs.placeholder, "Message");
});

for (const original of [null, "", "Message"]) {
  test("restores exact original " + JSON.stringify(original) + " on teardown", (t) => {
    const { input, dispose } = setup(t, original);
    assert.equal(input.attrs.placeholder, "Continue");
    dispose();
    assert.equal(input.getAttribute("placeholder"), original);
  });
}

test("host writes refresh the original and self writes do not loop", async (t) => {
  const { input, dispose } = setup(t);
  await flush();
  assert.equal(input.writes, 1);
  input.setAttribute("placeholder", "New locale");
  await flush();
  await flush();
  assert.equal(input.writes, 3);
  assert.equal(input.attrs.placeholder, "Continue");
  dispose();
  assert.equal(input.attrs.placeholder, "New locale");
});

test("cleanup preserves unobserved host writes and cancels queued work", async (t) => {
  const { input, dispose } = setup(t);
  input.setAttribute("placeholder", "External");
  dispose();
  await flush();
  assert.equal(input.attrs.placeholder, "External");
  assert.equal(input.writes, 2);
});

test("repeated host contention falls back until a new suggestion", async (t) => {
  const { input, state, key, inline, sync } = setup(t);
  for (const text of ["One", "Two", "Three"]) {
    input.setAttribute("placeholder", text);
    await flush();
  }
  sync();
  key();
  assert.equal(inline(), false);
  assert.equal(input.attrs.placeholder, "Three");
  state.suggestionId = "next";
  sync();
  key({}, "accept");
});

test("a clipped suggestion falls back without changing the input or the sentence", (t) => {
  const { input, state, inline, sync } = setup(t);
  input.scrollHeight = 42;
  sync();
  assert.equal(inline(), false);
  assert.equal(input.attrs.placeholder, "Message");
  assert.equal(input.value, "");
  assert.equal(state.text, "Continue");
  input.scrollHeight = input.clientHeight;
  input.clientWidth += 100;
  sync();
  assert.equal(input.attrs.placeholder, "Continue");
});

for (const field of ["clientHeight", "paddingLeft", "paddingRight", "fontSize"] as const) {
  test("same-width clipping is rechecked when " + field + " changes", async (t) => {
    const { input, emit, inline, sync, key } = setup(t);
    input.scrollHeight = 40;
    sync();
    assert.equal(inline(), false);
    const writes = input.writes;
    sync();
    assert.equal(input.writes, writes);
    if (field === "clientHeight") input.clientHeight = 40;
    else {
      input.style[field] = "8px";
      input.scrollHeight = 20;
    }
    emit("resize");
    await flush();
    assert.equal(input.clientWidth, 100);
    assert.equal(input.attrs.placeholder, "Continue");
    assert.equal(inline(), true);
    key({}, "accept");
  });
}

test("cancelled beforeinput restores an empty composer without a subsequent input", async (t) => {
  const { emit, input, key } = setup(t);
  emit("beforeinput");
  assert.equal(input.attrs.placeholder, "Message");
  key();
  await flush();
  assert.equal(input.attrs.placeholder, "Continue");
  key({}, "accept");
});

test("beforeinput recovery leaves actual typing and ongoing composition alone", async (t) => {
  const { emit, input, key } = setup(t);
  emit("beforeinput");
  input.value = "mine";
  emit("input");
  await flush();
  assert.equal(input.attrs.placeholder, "Message");
  key();
  input.value = "";
  emit("input");
  emit("beforeinput");
  emit("compositionstart");
  await flush();
  assert.equal(input.attrs.placeholder, "Message");
  key();
  emit("compositionend");
  assert.equal(input.attrs.placeholder, "Continue");
});

test("a track in another panel below the same pane cannot authorize the only visible box", (t) => {
  const { track, pane, input, sync, key } = setup(t);
  track.style.display = "none";
  pane.add("other-panel").add("composer-track-scroll");
  sync();
  assert.equal(input.attrs.placeholder, "Message");
  key();
});

test("a rendered zero-height track qualifies, a retained hidden track does not", (t) => {
  const { track, pane, input, sync, key } = setup(t);
  track.rect.height = 0;
  track.rect.bottom = track.rect.top;
  const hidden = pane.add("retained");
  hidden.style.display = "none";
  hidden.add("composer-track-scroll");
  sync();
  assert.equal(input.attrs.placeholder, "Continue");
  key({}, "accept");
  track.style.display = "none";
  sync();
  assert.equal(input.attrs.placeholder, "Message");
  key();
});

for (const name of ["beforeinput", "input", "compositionstart"]) {
  test(name + " immediately releases ownership and hides the card", (t) => {
    const { input, emit, inline, sync, key } = setup(t);
    if (name === "input") input.value = "x";
    emit(name);
    assert.equal(input.attrs.placeholder, "Message");
    sync();
    assert.equal(inline(), true);
    key();
  });
}

test("duplicate hosts, upgrades, delayed cleanup and reload share one listener set", (t) => {
  const { listeners, dispose, host, key, input, state } = setup(t);
  const counts = (count: number) =>
    assert.ok([...listeners.values()].every((set) => set.size === count));
  const second = registerHost(host);
  counts(1);
  assert.equal(input.attrs.placeholder, "Message");
  key();
  second();
  key({}, "accept");
  const old = globals[slot] as { version: number };
  assert.equal(old.version, COORDINATOR_VERSION);
  old.version = 3;
  state.text = "Next";
  const next = registerHost(host);
  assert.notEqual(globals[slot], old);
  dispose();
  counts(1);
  assert.equal(input.attrs.placeholder, "Next");
  key({}, "accept");
  next();
  next();
  counts(0);
  assert.equal(input.attrs.placeholder, "Message");
  const reload = registerHost(host);
  key({}, "accept");
  reload();
  assert.equal(input.attrs.placeholder, "Message");
});

test("a visible footer takes ownership from a retained hidden mount", (t) => {
  const { pane } = setup(t);
  const store = new Store();
  const a = Symbol(),
    b = Symbol();
  store.mount("a", a);
  store.mount("a", b);
  const old = pane.add("old");
  const current = pane.add("current");
  old.style.display = "none";
  const stopA = watchMount(old, (visible) => store.mountVisibility("a", a, visible));
  const stopB = watchMount(current, (visible) => store.mountVisibility("a", b, visible));
  assert.ok(store.owner("a", b));
  current.style.display = "none";
  old.style.display = "block";
  old.change("style");
  assert.ok(store.owner("a", a));
  stopA?.();
  stopB?.();
  store.dispose();
});

function claimFixture(t: test.TestContext, route: "Tab" | "card" | "action" | "idle" = "Tab") {
  const dom = setup(t);
  dom.dispose();
  const store = new Store();
  const header = { agentId: "a", epoch: 1, turnId: "turn", turnSeq: 1 };
  const event = {
    ...header,
    state: "ready",
    suggestionId: "s",
    text: "Continue",
    tier: 1,
  } as const;
  const inserted: string[] = [];
  const composer = {
    prompt: "",
    insertText(text: string) {
      inserted.push(text);
    },
    async focus() {},
  };
  let focused = true;
  let calls = 0;
  let resolve!: (ok: boolean) => void;
  const layout = {
    focusedTabId: location.tabId,
    focusedPaneId: location.paneId,
    panes: [{ id: location.paneId, activeTabId: location.tabId }],
    tabs: [
      {
        id: location.tabId,
        paneId: location.paneId,
        panelId: "paseo/agent",
        params: { agentId: "a" },
      },
    ],
  };
  const client = {
    workspaceLayout: () => ({ get: () => layout }),
    composers: (query: { focused?: boolean }) => (query.focused && !focused ? [] : [composer]),
    rpc() {
      calls++;
      return new Promise<boolean>((done) => {
        resolve = done;
      });
    },
  } as unknown as PluginClientContext;
  const unmount = store.beacon(Symbol(), "a", true, location);
  const removeFooter = store.mount("a", Symbol());
  store.update("a", event);
  const cleanup = store.activeSuggestion("a", event);
  const stop = registerHost(store.host(client));
  const press = (target = dom.input) => {
    let prevented = false;
    dom.emit("keydown", {
      key: "Tab",
      target,
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {},
    });
    return prevented;
  };
  store.setTab(deviceSettings.schema.parse({ tab: false }).tab);
  assert.equal(dom.input.attrs.placeholder, event.text);
  assert.equal(press(), false);
  if (route === "Tab" || route === "idle") {
    store.setTab(deviceSettings.schema.parse({}).tab);
    if (route === "Tab") {
      assert.equal(press(), true);
      assert.equal(press(), false);
    }
  } else {
    dom.doc.activeElement = dom.pane.add("accept", { role: "button" });
    if (route === "card") {
      dom.input.scrollHeight = 42;
      dom.emit("visibilitychange");
      assert.equal(store.isInline("a"), false);
      void store.run(client, "a", "accept", event);
    } else {
      void store.run(client, "a", "accept");
    }
  }
  assert.equal(calls, route === "idle" ? 0 : 1);
  return {
    ...dom,
    store,
    composer,
    layout,
    event,
    client,
    press,
    inserted,
    cleanup,
    unmount,
    removeFooter,
    blur() {
      focused = false;
    },
    consume() {
      store.update("a", { ...header, state: "consumed" });
      cleanup();
      assert.equal(dom.input.attrs.placeholder, "Message");
    },
    async finish(ok = true, consumeAfter = false) {
      if (calls) resolve(ok);
      await flush();
      if (consumeAfter) store.update("a", { ...header, state: "consumed" });
      stop();
      store.dispose();
      return inserted;
    },
  };
}

test("an embedded editor cannot borrow an offscreen agent's track in the same pane", async (t) => {
  const f = claimFixture(t, "idle");
  for (const el of [f.input, f.box]) Object.assign(el.rect, { top: 520, bottom: 540 });
  const other = f.pane.add("embedded").add("message-input-root").add("other", {
    "data-composer-input": "",
    placeholder: "B original",
  });
  other.tagName = "textarea";
  f.doc.activeElement = other;
  f.emit("visibilitychange");
  const hint = other.attrs.placeholder;
  const intercepted = f.press(other);
  assert.deepEqual(await f.finish(), []);
  assert.equal(intercepted, false);
  assert.equal(hint, "B original");
  assert.equal(other.writes, 0);
});

test("a consumed subscription event before the RPC response still inserts exactly once", async (t) => {
  const f = claimFixture(t);
  f.consume();
  assert.deepEqual(await f.finish(), ["Continue"]);
});

test("a successful claim before consumed also inserts exactly once", async (t) => {
  const f = claimFixture(t);
  assert.deepEqual(await f.finish(), ["Continue"]);
});

test("a competing consumer never authorizes the local draft", async (t) => {
  const f = claimFixture(t);
  f.consume();
  assert.deepEqual(await f.finish(false), []);
});

const races: Record<string, (f: ReturnType<typeof claimFixture>) => void> = {
  "footer unmount after consumed": (f) => f.removeFooter(),
  "SDK tab switch before the next render": (f) => {
    f.layout.panes[0].activeTabId = "agent_b";
  },
  "SDK pane focus": (f) => {
    f.layout.focusedPaneId = "other";
  },
  "SDK focus": (f) => f.blur(),
  "SDK draft": (f) => {
    f.composer.prompt = "mine";
  },
  "DOM focus": (f) => {
    f.doc.activeElement = f.pane.add("other-button", { role: "button" });
  },
  "another input": (f) => {
    const other = f.pane.add("other-input");
    other.tagName = "input";
    f.doc.activeElement = other;
  },
  "temporary focus loss": (f) => f.emit("focusout"),
  "DOM draft": (f) => {
    f.input.value = "mine";
  },
  "IME start": (f) => f.emit("compositionstart"),
  beforeinput: (f) => f.emit("beforeinput"),
  readonly: (f) => {
    f.input.readOnly = true;
  },
  "hidden input": (f) => {
    f.input.style.display = "none";
  },
  "node disconnected": (f) => {
    f.input.isConnected = false;
  },
  "node replaced": (f) => {
    f.box.children = [];
    const next = f.box.add("new", { "data-composer-input": "", placeholder: "Message" });
    next.tagName = "textarea";
    f.doc.activeElement = next;
  },
  menu: (f) => f.doc.add("popup", { role: "menu" }),
  modal: (f) => f.doc.add("modal", { "aria-modal": "true" }),
  attachment: (f) => f.box.add("composer-attachment-tray"),
  autocomplete: (f) => f.box.add("composer-autocomplete-popover"),
  fullscreen: (f) => {
    f.panel.attrs["data-testid"] = "composer-fullscreen";
  },
  "device setting": (f) => f.store.setTab(false),
  "different selected tab": (f) => {
    f.tab.attrs["aria-selected"] = "false";
  },
  "workspace change": (f) => {
    f.unmount();
    f.store.beacon(Symbol(), "a", true, { ...location, workspaceId: "elsewhere" });
  },
  "unmount and remount": (f) => {
    f.unmount();
    f.store.beacon(Symbol(), "a", true, location);
  },
  "new epoch": (f) => f.store.update("a", { ...f.event, epoch: 2 }),
  "replacement suggestion": (f) => {
    const { agentId, epoch, turnId, turnSeq } = f.event;
    f.store.update("a", { ...f.event, suggestionId: "replacement" });
    f.store.update("a", { agentId, epoch, turnId, turnSeq, state: "consumed" });
  },
};
for (const [name, change] of Object.entries(races)) {
  test("Tab cancels insertion during the RPC on " + name, async (t) => {
    const f = claimFixture(t);
    f.consume();
    change(f);
    assert.deepEqual(await f.finish(), []);
  });
}

for (const route of ["card", "action"] as const) {
  for (const order of ["before", "after"]) {
    test(route + " rejects a focus round trip with consumed " + order + " RPC reply", async (t) => {
      const f = claimFixture(t, route);
      const origin = f.doc.activeElement;
      const other = f.pane.add("other-button", { role: "button" });
      if (order === "before") f.consume();
      for (const target of [other, origin]) {
        f.emit("focusout", { target: f.doc.activeElement, relatedTarget: target });
        f.doc.activeElement = target;
        f.emit("focusin", { target });
      }
      assert.deepEqual(await f.finish(true, order === "after"), []);
    });
  }
  test(route + " allows direct focus on the target composer", async (t) => {
    const f = claimFixture(t, route);
    f.emit("focusout", { target: f.doc.activeElement, relatedTarget: f.input });
    f.doc.activeElement = f.input;
    f.emit("focusin");
    assert.deepEqual(await f.finish(), ["Continue"]);
  });
  test(route + " accepts after consumed without initial textarea focus or Tab enabled", async (t) => {
    const f = claimFixture(t, route);
    f.consume();
    assert.deepEqual(await f.finish(), ["Continue"]);
  });
  for (const name of [
    "DOM draft",
    "IME start",
    "DOM focus",
    "another input",
    "SDK tab switch before the next render",
    "SDK pane focus",
    "SDK focus",
    "workspace change",
    "different selected tab",
    "menu",
    "modal",
    "node replaced",
    "replacement suggestion",
  ]) {
    test(route + " cancels after consumed during delayed RPC on " + name, async (t) => {
      const f = claimFixture(t, route);
      f.consume();
      races[name](f);
      assert.deepEqual(await f.finish(), []);
    });
  }
}

test("a connected button losing focus before composer focus cancels acceptance", async (t) => {
  const f = claimFixture(t, "card");
  f.emit("focusout", { target: f.doc.activeElement, relatedTarget: null });
  f.doc.activeElement = f.input;
  f.emit("focusin");
  assert.deepEqual(await f.finish(), []);
});

test("a consumed card can unmount its focused button while the RPC is pending", async (t) => {
  const f = claimFixture(t, "card");
  f.consume();
  f.emit("focusout", { target: f.doc.activeElement, relatedTarget: null });
  f.doc.activeElement.isConnected = false;
  const body = f.doc.add("body");
  Object.assign(f.doc, { body, activeElement: body });
  assert.deepEqual(await f.finish(), ["Continue"]);
});

test("an action still checks the DOM when the fallback layout has no tab strip or track", async (t) => {
  const f = claimFixture(t, "idle");
  f.tab.style.display = "none";
  f.track.style.display = "none";
  f.emit("visibilitychange");
  assert.equal(f.store.isInline("a"), false);
  void f.store.run(f.client, "a", "accept");
  f.consume();
  assert.deepEqual(await f.finish(), ["Continue"]);
});

test("a stale registration cannot remove the replacement suggestion", async (t) => {
  const f = claimFixture(t);
  const newer = { ...f.event, text: "New draft", suggestionId: "next" };
  f.store.update("a", newer);
  const remove = f.store.activeSuggestion("a", newer);
  f.cleanup();
  assert.equal(f.input.attrs.placeholder, newer.text);
  remove();
  assert.equal(f.input.attrs.placeholder, "Message");
  assert.deepEqual(await f.finish(), []);
});

test("two visible panes with identical text bind independently and only the focused one accepts", (t) => {
  const { doc, host, input, key, state } = setup(t);
  const pane = doc.add("workspace-pane-2");
  pane.add("workspace-tab-agent_b", { "aria-selected": "true" });
  const panel = pane.add("panel");
  panel.add("composer-track-scroll");
  const other = panel.add("message-input-root").add("input", {
    "data-composer-input": "",
    placeholder: "Other",
  });
  other.tagName = "textarea";
  const second = { ...state, paneId: "2", tabId: "agent_b", agentId: "b", focused: false };
  const stop = registerHost({
    ...host,
    visibleAgents: () => ["b"],
    lookup: () => second,
    inline() {},
  });
  assert.equal(input.attrs.placeholder, state.text);
  assert.equal(other.attrs.placeholder, state.text);
  key({}, "accept");
  doc.activeElement = other;
  key({ target: other });
  second.focused = true;
  state.focused = false;
  key({ target: other }, "accept");
  stop();
  assert.equal(input.attrs.placeholder, state.text);
  assert.equal(other.attrs.placeholder, "Other");
});

test("a host with the same agent ID and no ready suggestion still makes ownership ambiguous", (t) => {
  const { input, key, host } = setup(t);
  const remove = registerHost({ ...host, lookup: () => undefined, inline() {} });
  key();
  assert.equal(input.attrs.placeholder, "Message");
  remove();
  key({}, "accept");
});

test("a stale Tab callback cannot authorize a new generation on the same node", (t) => {
  const { state, host, input, emit, dispose } = setup(t);
  let verify: (() => boolean) | undefined;
  const candidate = {
    ...state,
    accept(_generation: number, check: () => boolean) {
      verify = check;
    },
  };
  dispose();
  const old = registerHost({ ...host, lookup: () => candidate });
  emit("keydown", { key: "Tab", target: input, preventDefault() {}, stopPropagation() {} });
  assert.ok(verify);
  const previous = globals[slot] as { version: number };
  previous.version = 2;
  const stop = registerHost(host);
  old();
  assert.equal(verify(), false);
  assert.equal(input.attrs.placeholder, state.text);
  stop();
});

function tiptap(env: ReturnType<typeof setup>) {
  const { input, sync } = env;
  input.tagName = "DIV";
  delete input.attrs["data-composer-input"];
  Object.assign(input.attrs, {
    "data-prompt-editor": "", "data-empty": "", contenteditable: "true", "aria-placeholder": "Ask",
  });
  const child = input.add("paragraph");
  const selection = { isCollapsed: true, rangeCount: 1, anchorNode: child };
  Object.assign(globals.window as object, { getSelection: () => selection });
  sync();
  return { child, selection };
}

test("Tiptap binds the right attribute, guards child selections and restores on input and replacement", t => {
  const env = setup(t);
  const { input, doc, key, emit, sync, dispose } = env;
  const { child, selection } = tiptap(env);
  assert.equal(input.attrs.placeholder, "Message");
  assert.equal(input.attrs["aria-placeholder"], "Continue");
  doc.activeElement = child;
  key({ target: child }, "accept");
  selection.isCollapsed = false;
  key({ target: child });
  selection.isCollapsed = true;
  selection.rangeCount = 0;
  key({ target: child });
  selection.rangeCount = 1;
  selection.anchorNode = env.tab;
  key({ target: child });
  emit("compositionstart", { target: { parentElement: child } });
  assert.equal(input.attrs["aria-placeholder"], "Ask");
  emit("compositionend", { target: child });
  for (const text of [" ", "\u00a0", "\n", "draft"]) {
    input.textContent = text;
    sync();
    assert.equal(input.attrs["aria-placeholder"], "Ask");
    assert.equal(prepareAccept(env.state), undefined);
  }
  input.textContent = "";
  for (const attr of ["aria-readonly", "aria-disabled", "contenteditable", "data-empty"]) {
    const old = input.attrs[attr];
    input.attrs[attr] = attr.startsWith("aria") ? "true" : "false";
    sync();
    assert.equal(prepareAccept(env.state), undefined);
    if (old === undefined) delete input.attrs[attr];
    else input.attrs[attr] = old;
  }
  child.attrs["data-token-source"] = "";
  sync();
  assert.equal(prepareAccept(env.state), undefined);
  delete child.attrs["data-token-source"];
  sync();
  assert.equal(input.attrs["aria-placeholder"], "Continue");
  input.tagName = "TEXTAREA";
  input.attrs["data-composer-input"] = "";
  delete input.attrs["data-prompt-editor"];
  sync();
  assert.equal(input.attrs["aria-placeholder"], "Ask");
  assert.equal(input.attrs.placeholder, "Continue");
  dispose();
  assert.equal(input.attrs.placeholder, "Message");
});

test("Tiptap yields to three host rewrites and detects subtree edits", async t => {
  const env = setup(t);
  const { input, inline } = env;
  tiptap(env);
  input.textContent = "draft";
  input.change();
  await flush();
  assert.equal(input.attrs["aria-placeholder"], "Ask");
  input.textContent = "";
  env.sync();
  for (let i = 1; i <= 3; i++) {
    input.setAttribute("aria-placeholder", "host" + i);
    await flush();
    assert.equal(inline(), i < 3);
  }
  assert.equal(input.attrs["aria-placeholder"], "host3");
});

test("Tiptap measures pseudo text, removes probes on exceptions and remeasures after font loads", async t => {
  let height = 30, created = 0, removed = 0, fail = false;
  let load: (() => void) | undefined;
  let resolve!: () => void;
  const ready = new Promise<void>(done => { resolve = done; });
  const env = setup(t, null, doc => Object.assign(doc, {
    fonts: { ready, addEventListener: (_: string, cb: () => void) => { load = cb; },
      removeEventListener: () => { load = undefined; } },
    body: { appendChild(probe: NodeStub) {
      assert.equal(probe.textContent, "Continue");
      assert.equal(probe.attrs["aria-hidden"], "true");
      if (fail) throw Error("measurement failed");
    } },
    createElement() {
      created++;
      return Object.assign(new NodeStub(), { scrollHeight: height, remove: () => removed++ });
    },
  }));
  tiptap(env);
  assert.equal(env.inline(), false);
  env.sync();
  assert.equal(created, 1);
  height = 20;
  resolve();
  await flush();
  assert.ok(env.inline());
  fail = true;
  env.sync();
  assert.equal(env.inline(), false);
  fail = false;
  load!();
  await flush();
  assert.ok(env.inline());
  env.input.clientWidth = 0;
  env.sync();
  assert.equal(env.inline(), false);
  assert.equal(created, removed);
  env.dispose();
  assert.equal(load, undefined);
});

test("unknown editor permits only a continuous explicit claim in the same scope", t => {
  const env = setup(t);
  const { input, state, doc, emit, key, box, pane } = env;
  delete input.attrs["data-composer-input"];
  env.sync();
  key();
  const verify = () => prepareAccept(state)!;
  assert.ok(verify()());
  const old = verify();
  input.attrs["data-composer-input"] = "";
  assert.equal(old(), false);
  box.add("other", { "data-prompt-editor": "" });
  assert.equal(prepareAccept(state), undefined);
  box.children.pop();
  delete input.attrs["data-composer-input"];
  const roundtrip = verify();
  emit("focusin", { target: env.tab });
  emit("focusin");
  assert.equal(roundtrip(), false);
  const button = box.add("button");
  doc.activeElement = button;
  const consumed = verify();
  Object.assign(doc, { body: doc });
  doc.activeElement = doc;
  button.isConnected = false;
  assert.ok(consumed());
  for (const id of ["composer-attachment-tray", "composer-fullscreen", "modal"]) {
    const check = verify();
    doc.add(id, id === "modal" ? { role: "dialog" } : {});
    assert.equal(prepareAccept(state), undefined);
    assert.equal(check(), false);
    doc.children.pop();
  }
  const replaced = verify();
  pane.style.display = "none";
  doc.add("workspace-pane-1").add("workspace-tab-agent_a", { "aria-selected": "true" });
  assert.equal(replaced(), false);
});

test("compact unknown editor rejects hidden, disabled and multiple fields and intervening edits", t => {
  const { input, box, tab, track, emit, state } = setup(t);
  tab.style.display = track.style.display = "none";
  delete input.attrs["data-composer-input"];
  const verify = prepareAccept(state);
  assert.ok(verify?.());
  emit("beforeinput");
  assert.equal(verify?.(), false);
  input.disabled = true;
  assert.equal(prepareAccept(state), undefined);
  input.disabled = false;
  input.readOnly = true;
  assert.equal(prepareAccept(state), undefined);
  input.readOnly = false;
  input.style.display = "none";
  assert.equal(prepareAccept(state), undefined);
  input.style.display = "block";
  box.add("extra", { role: "textbox" });
  assert.equal(prepareAccept(state), undefined);
});

for (const editor of ["Tiptap", "textarea", "unknown_zero"]) {
  for (const strip of ["hidden", "absent"]) {
    for (const route of ["card", "action"]) {
      test(`compact web: ${editor} with ${strip} tabs accepts only via explicit ${route}`, async t => {
        const f = claimFixture(t, "idle");
        Object.assign(globals.window as object, { innerWidth: 340 });
        if (strip === "hidden") f.tab.style.display = "none";
        else f.pane.children = f.pane.children.filter(child => child !== f.tab);
        if (editor === "Tiptap") tiptap(f);
        if (editor === "unknown_zero") delete f.input.attrs["data-composer-input"];
        f.emit("visibilitychange");
        assert.equal(f.store.isInline("a"), false);
        assert.equal(f.input.attrs.placeholder, "Message");
        if (editor === "Tiptap") assert.equal(f.input.attrs["aria-placeholder"], "Ask");
        assert.equal(f.press(), false);
        if (route === "card") f.doc.activeElement = f.pane.add("accept", { role: "button" });
        void f.store.run(f.client, "a", "accept", route === "card" ? f.event : undefined);
        f.consume();
        assert.deepEqual(await f.finish(), ["Continue"]);
      });
    }
  }

  test(`compact web: ${editor} rejects visible unselected tabs and unpaired tracks before and after RPC`, t => {
    const f = setup(t);
    if (editor === "Tiptap") tiptap(f);
    if (editor === "unknown_zero") delete f.input.attrs["data-composer-input"];
    f.tab.style.display = "none";
    const claim = () => prepareAccept(f.state);
    const beforeTab = claim();
    assert.ok(beforeTab?.());
    f.tab.attrs["aria-selected"] = "false";
    f.tab.style.display = "block";
    assert.equal(claim(), undefined);
    assert.equal(beforeTab?.(), false);
    f.track.style.display = "none";
    assert.equal(claim(), undefined);
    f.tab.style.display = "none";
    f.track.style.display = "block";
    const beforeMove = claim();
    assert.ok(beforeMove?.());
    f.panel.children = [f.box];
    f.track.parent = f.pane;
    f.pane.children.push(f.track);
    assert.equal(claim(), undefined);
    assert.equal(beforeMove?.(), false);
    if (editor === "unknown_zero") {
      f.panel.children = [];
      assert.equal(claim(), undefined);
    }
  });
}
