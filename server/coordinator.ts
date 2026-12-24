import { randomUUID } from "node:crypto";
import {
  defaultProfile,
  type Preferences,
  type Diagnostic,
  SkipReason,
  type DiagnosticReason,
  type SuggestionWatchEvent as Event,
} from "../shared/contracts.ts";
import {
  resolveTargetLanguage,
  detectJapanesePoliteness,
  detectKoreanPoliteness,
  approvesRiskyAction,
  legacyValidSuggestion,
  validSuggestion,
} from "../shared/filter.ts";
import { ContextSelector } from "../shared/context.ts";
import { extractOnly } from "./adapters/extract-only.ts";
import { normalizeOutcome, type PredictionAdapter, type Turn } from "./adapters/types.ts";
import { canBridge, canHelp, resolveRoute, type Api } from "./route.ts";

type Change<E> = E extends Event
  ? Omit<E, keyof ReturnType<typeof header>>
  : never;
type SnapshotChange = Change<Event>;
const watchReason = SkipReason.catch("no_extractable_offer");
type Timer = ReturnType<typeof setTimeout>;
type Listener = (event: Event) => Promise<void>;
function forWatcher(watcher: Watcher, event: Event): Event {
  if (event.state !== "ready" || watcher.clientVersion >= 2 || legacyValidSuggestion(event.text))
    return event;
  const { agentId, epoch, turnSeq, turnId } = event;
  return { agentId, epoch, turnSeq, turnId, state: "skipped", reason: "filtered" };
}
type Watcher = {
  clientVersion: number;
  push: Listener;
  watchSeq: number;
  seq: number;
  seqAtCompletion: number;
  unfocusSeq: number;
  lastFocusSeq: number;
  retiredFocusSeq: number;
  openedAt: number;
  retiredNoSeq: boolean;
  hadPresence: boolean;
  idleExpired: boolean;
  completionConfirmed: boolean;
};
class Session {
  epoch = 0;
  turnSeq = 0;
  turnId: string | null = null;
  completed = 0;
  evaluated = false;
  inferred = false;
  evaluatedFocused = false;
  skippedUnfocused = false;
  skippedSwitch = false;
  event: Event;
  watchers = new Map<string, Watcher>();
  completionWatchers = new WeakSet<Watcher>();
  releasedViewer = false;
  presenceSeen = false;
  unfocusedDiagnostic?: Diagnostic;
  switchDiagnostic?: Diagnostic;
  focus = new Map<string, number>();
  grace = new Map<string, { timer: Timer; watcher: Watcher }>();
  job?: AbortController;
  manual = false;
  debounce?: { timer: Timer; switched: boolean };
  paid = false;
  closed = false;
  stopObserving?: () => void;
  observationReady?: Promise<boolean>;
  observationFailed = false;
  private refs = new WeakMap<Api, AgentRef>();
  claiming = false;
  ref(api: Api) {
    let ref = this.refs.get(api);
    if (!ref) {
      ref = api.agents.ref(this.event.agentId);
      this.refs.set(api, ref);
    }
    return ref;
  }
  currentIdentity?: () => string | undefined;
  observedIdentity?: string;
  lastProvider?: string;
  lastSessionId?: string | null;
  lastModel?: string | null;
  firstUserMessageId?: string;
  lastTimelineEpoch?: string;
  lastSegmentStart?: number;
  lastSeq?: number;
  lastTailUserId?: string;
  constructor(agentId: string) {
    this.event = { state: "idle", agentId, epoch: 0, turnId: null, turnSeq: 0 };
  }
  get pending() {
    return !!(this.job || this.debounce);
  }
  legacyLocalRequest() {
    // Only a lone legacy subscription may promote its initial history timer
    // to a manual local read. Never displace an active read or completion.
    return this.watchers.size === 1 && !this.grace.size && !this.presenceSeen &&
      !this.releasedViewer && !this.liveFocused() && this.event.state !== "ready" &&
      !this.job && (!this.debounce || (this.debounce.switched && !this.completed)) &&
      [...this.watchers.values()].every(w => w.seq < 0 && !w.retiredNoSeq);
  }
  liveFocused() {
    return [...this.watchers.keys()].some(
      (viewer) => (this.focus.get(viewer) ?? 0) > Date.now(),
    );
  }
  completionFocused() {
    const now = Date.now();
    return [...this.watchers.entries()].some(
      ([viewer, watcher]) =>
        watcher.completionConfirmed && (this.focus.get(viewer) ?? 0) > now,
    );
  }
  requestFocused(viewerId?: string) {
    const now = Date.now();
    if (viewerId !== undefined)
      return this.watchers.has(viewerId) && (this.focus.get(viewerId) ?? 0) > now;
    // An anonymous packet could belong to any viewer, including one that left.
    if (this.releasedViewer || !this.watchers.size) return false;
    for (const viewer of this.grace.keys())
      if ((this.focus.get(viewer) ?? 0) <= now) return false;
    for (const [viewer, watcher] of this.watchers)
      if (watcher.retiredNoSeq || (this.focus.get(viewer) ?? 0) <= now) return false;
    return true;
  }
  gracedFocused() {
    return (
      this.liveFocused() ||
      [...this.grace.keys()].some(
        (viewer) => (this.focus.get(viewer) ?? 0) > Date.now(),
      )
    );
  }
  changed(provider: string, sessionId: string | null, model: string | null) {
    return (
      this.lastProvider !== undefined &&
      (this.lastProvider !== provider ||
        this.lastSessionId !== sessionId ||
        this.lastModel !== model)
    );
  }
  cancel() {
    clearTimeout(this.debounce?.timer);
    this.debounce = undefined;
    this.job?.abort();
    this.job = undefined;
    this.manual = false;
    this.paid = false;
  }
}
export class Limits {
  private running = new Set<string>();
  private records = new Map<
    string,
    { starts: number[]; late: boolean[]; retry: number; blocked: number }
  >();
  reserve(key: string, manual = false, now = Date.now()) {
    const record = this.records.get(key) ?? {
      starts: [],
      late: [],
      retry: 0,
      blocked: 0,
    };
    record.starts = record.starts.filter((t) => now - t < 600000);
    this.records.set(key, record);
    if (record.retry > now || record.starts.length >= 12) return "rate_limit";
    if (!manual && record.blocked > now) return "circuit_open";
    if (this.running.size >= 2 || this.running.has(key)) return "busy";
    this.running.add(key);
    record.starts.push(now);
    return (timeout: boolean, retry?: number, unspent = false) => {
      this.running.delete(key);
      if (unspent) {
        // running excludes a second reservation for this profile.
        record.starts.pop();
        return;
      }
      if (retry !== undefined)
        record.retry = Date.now() + Math.max(300000, retry);
      record.late = [...record.late.slice(-9), timeout];
      if (
        (record.late.length >= 3 && record.late.slice(-3).every(Boolean)) ||
        (record.late.length === 10 && record.late.filter(Boolean).length >= 4)
      ) {
        record.blocked = Date.now() + 600000;
        record.late = [];
      }
    };
  }
}
function currentModel(a: {
  model: string | null;
  runtimeInfo?: { model?: string | null } | null;
}) {
  const saved = a.model?.trim();
  const live = a.runtimeInfo?.model?.trim();
  return live || (saved && saved !== "default" && saved !== "auto" ? saved : null);
}

type AgentRef = ReturnType<Api["agents"]["ref"]>;
type Page = Awaited<ReturnType<AgentRef["timeline"]["refetch"]>>;
type Entry = Page["entries"][number];

function identity(a: Page["agent"]) {
  return a
    ? JSON.stringify([
        a.provider,
        a.runtimeInfo?.sessionId ?? null,
        currentModel(a),
      ])
    : undefined;
}
function message(entry: Entry, epoch: string) {
  const { item } = entry;
  if (item.type !== "user_message") return;
  const id =
    "id" in entry && typeof entry.id === "string"
      ? entry.id
      : (item.messageId ??
        item.clientMessageId ??
        (Number.isInteger(entry.seqStart) ? epoch + ":" + entry.seqStart : ""));
  return { id, text: item.text };
}
function firstGoal(entries: Entry[], epoch: string) {
  const first = entries.find((e) => e.item.type === "user_message");
  return first ? (message(first, epoch) ?? null) : null;
}
async function readGoal(ref: AgentRef, tail: Page) {
  const start = tail.activeSegmentStartSeq ?? 0;
  try {
    // SDK 0.21.6 pages carry a window and require an "after" cursor.
    // Only windowless timeline handles receive the direct head query.
    const head = tail.window
      ? await ref.timeline.refetch({
          direction: "after",
          cursor: { epoch: tail.epoch, seq: start },
          limit: 10,
        })
      : await (
          ref.timeline as unknown as {
            refetch(options: {
              direction: "head";
              limit: number;
            }): Promise<Page>;
          }
        ).refetch({ direction: "head", limit: 10 });
    if (head.agent && identity(head.agent) !== identity(tail.agent))
      return "invalidated";
    if (
      head.error ||
      head.gap ||
      head.reset ||
      head.staleCursor ||
      (head.epoch !== undefined && head.epoch !== tail.epoch) ||
      (head.activeSegmentStartSeq !== undefined &&
        head.activeSegmentStartSeq !== start) ||
      head.direction === "tail" ||
      (head.hasOlder && (!tail.window || !start)) ||
      head.entries.some(
        (e) => e.provider !== tail.agent?.provider || e.seqStart < start,
      )
    )
      return null;
    return firstGoal(head.entries, tail.epoch);
  } catch {
    return null;
  }
}

export async function readTurn(
  api: Api,
  agentId: string,
  turnId: string | null,
  cached?: (turn: Turn) => Turn["firstGoal"],
  getRef = () => api.agents.ref(agentId),
): Promise<Turn | "invalidated" | null> {
  const ref = getRef();
  const [page, queue] = await Promise.all([
    ref.timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true }),
    ref.queue.list(),
  ]);
  const a = page.agent;
  if (
    !a ||
    a.activeTurn ||
    a.pendingPermissions.length ||
    queue.held ||
    queue.items.length ||
    page.error ||
    page.hasNewer ||
    page.gap
  )
    return null;
  const users: string[] = [];
  const userMessageIds: string[] = [];
  const boundary = page.entries.findLastIndex(
    (entry) =>
      entry.provider !== a.provider ||
      entry.seqStart < (page.activeSegmentStartSeq ?? 0),
  );
  const segment = page.entries.slice(boundary + 1);
  const lastAssistant = segment.findLastIndex(entry =>
    entry.item.type === "assistant_message" && (turnId === null || entry.turnId === turnId));
  if (lastAssistant < 0) return null;
  const sourceTurn = turnId ?? segment[lastAssistant].turnId ?? null;
  // A known assistant turn survives steering even when the user entry has
  // no turn ID. Without one, only the final anonymous run is attributable.
  const parts: string[] = [];
  for (const [index, entry] of segment.entries()) {
    const { item, turnId: id } = entry;
    const user = message(entry, page.epoch);
    // A newer utterance supersedes the offer even when it belongs to another turn.
    if (index > lastAssistant && (user || item.type === "assistant_message")) return null;
    if (turnId !== null && id && turnId !== id) continue;
    if (user) {
      users.push(user.text);
      userMessageIds.push(user.id);
      if (sourceTurn === null) parts.length = 0;
    } else if (item.type === "assistant_message") {
      if (sourceTurn === null && id != null) parts.length = 0;
      else if ((id ?? null) === sourceTurn) parts.push(item.text);
    }
  }
  const answer = parts.join("\n\n");
  if (!answer) return null;
  const tone =
    [...users]
      .reverse()
      .map((u) => detectKoreanPoliteness(u) ?? detectJapanesePoliteness(u))
      .find(Boolean) ?? null;
  const shorthand = users
    .slice(-3)
    .some((u) =>
      /(?:^|\s)(?:ㅇㅇ|ㄱㄱ|ㅇㅋ)(?:\s|$|[.!?;,~])|(?:임|음|함|됨|셈)[.!?;,~ㅋㅎ]*$/m.test(
        u.trim(),
      ),
    );
  const item = segment[lastAssistant].item;
  const token = item.type === "assistant_message" ? item.messageId : null;
  const turn: Turn = {
    lastAssistantMessageId: typeof token === "string" && token.length <= 256 ? token : null,
    answer,
    users,
    userMessageIds,
    timelineEpoch: page.epoch,
    segmentStart: page.activeSegmentStartSeq,
    tailSeq: segment.at(-1)?.seqEnd,
    hasOlder: page.hasOlder,
    sessionId: a.runtimeInfo?.sessionId ?? null,
    tone: tone === "casual" ? "informal" : tone,
    ...(shorthand && { shorthand: true }),
    profile: a.provider,
    model: currentModel(a),
    agentId,
    turnId: sourceTurn,
  };
  if (!page.hasOlder) turn.firstGoal = firstGoal(segment, page.epoch);
  else {
    const prior =
      !page.reset && !page.retirements?.length ? cached?.(turn) : undefined;
    const goal = prior === undefined ? await readGoal(ref, page) : prior;
    if (goal === "invalidated") return goal;
    turn.firstGoal = goal;
  }
  turn.firstUserMessageId = turn.firstGoal?.id || undefined;
  return turn;
}
export class Coordinator {
  private ordered(s: Session, viewer: string, seq?: number, allowGrace = false) {
    const watcher = s.watchers.get(viewer) ?? (allowGrace ? s.grace.get(viewer)?.watcher : undefined);
    if (!watcher) return false;
    if (seq === undefined) return watcher.seq < 0 && !watcher.retiredNoSeq;
    if (seq <= watcher.seq) return false;
    watcher.seq = seq;
    watcher.retiredNoSeq = false;
    return true;
  }
  private sessions = new Map<string, Session>();
  private selector = new ContextSelector();
  private limits = new Limits();
  private settings: () => Promise<Preferences>;
  private read: typeof readTurn;
  readonly adapters: PredictionAdapter[];
  readonly diagnostics: Diagnostic[] = [];
  constructor(
    settings: () => Promise<Preferences>,
    adapters: PredictionAdapter[] = [],
    read = readTurn,
  ) {
    this.settings = settings;
    this.adapters = [extractOnly, ...adapters];
    this.read = read;
  }
  private get(id: string) {
    let s = this.sessions.get(id);
    if (!s) {
      s = new Session(id);
      this.sessions.set(id, s);
    }
    return s;
  }
  private publish(s: Session, change: SnapshotChange) {
    s.event = { ...header(s), ...change };
    for (const watcher of s.watchers.values()) void watcher.push(forWatcher(watcher, s.event)).catch(() => {});
  }
  private invalidate(s: Session) {
    this.selector.clear(s.event.agentId);
    s.firstUserMessageId = undefined;
    s.lastProvider = undefined;
    s.lastTimelineEpoch = undefined;
    s.lastSegmentStart = undefined;
    s.lastSeq = undefined;
    s.lastTailUserId = undefined;
    s.epoch++;
    this.publish(s, { state: "cleared" });
  }
  private changed(s: Session, turn: Turn) {
    return (
      s.changed(turn.profile, turn.sessionId, turn.model) ||
      s.lastTimelineEpoch !== turn.timelineEpoch ||
      s.lastSegmentStart !== turn.segmentStart ||
      (s.lastSeq !== undefined && (turn.tailSeq ?? -1) < s.lastSeq)
    );
  }
  private scope(s: Session, turn: Turn) {
    return {
      provider: turn.profile,
      sessionId: turn.sessionId,
      model: turn.model,
      firstUserMessageId: s.firstUserMessageId,
    };
  }
  private cachedGoal(s: Session, turn: Turn) {
    if (
      this.changed(s, turn) ||
      (s.lastSeq !== undefined &&
        s.lastSeq === turn.tailSeq &&
        s.lastTailUserId !== turn.userMessageIds?.[0])
    )
      return undefined;
    return this.selector.cached(turn.agentId, this.scope(s, turn));
  }
  private track(s: Session, turn: Turn) {
    const changed = this.changed(s, turn);
    const tailId = turn.userMessageIds?.[0] || undefined;
    const first =
      turn.firstUserMessageId ?? (turn.hasOlder ? undefined : tailId);
    if (
      s.lastProvider !== undefined &&
      (changed || s.firstUserMessageId !== first)
    )
      this.invalidate(s);
    s.lastProvider = turn.profile;
    s.lastSessionId = turn.sessionId;
    s.lastModel = turn.model;
    s.lastTimelineEpoch = turn.timelineEpoch;
    s.lastSegmentStart = turn.segmentStart;
    s.lastSeq = turn.tailSeq;
    s.lastTailUserId = tailId;
    s.firstUserMessageId = first;
    if (turn.firstGoal !== undefined)
      this.selector.remember(turn.agentId, this.scope(s, turn), turn.firstGoal);
  }
  private observe(s: Session, api: Api) {
    if (s.stopObserving || !api.agents?.ref) return;
    const ref = s.ref(api);
    s.currentIdentity = () => identity(ref.current?.());
    if (!ref.subscribe || !ref.timeline?.subscribe) return;
    s.observationFailed = false;
    const reset = () => {
      if (s.stopObserving !== stop) return;
      s.cancel();
      s.completed = 0;
      s.turnId = null;
      s.inferred = false;
      s.evaluatedFocused = false;
      this.invalidate(s);
    };
    const offTimeline = ref.timeline.subscribe(({ event }) => {
      if (
        event.type === "rewind" ||
        event.type === "replacement" ||
        event.type === "subscription_restored" ||
        event.type === "error"
      )
        reset();
      if (event.type === "error" && s.stopObserving === stop) {
        s.observationFailed = true;
        stop();
      }
    });
    const offAgent = ref.subscribe((update) => {
      if (update.kind !== "upsert") return reset();
      const a = update.agent;
      s.observedIdentity = identity(a);
      if (
        s.changed(a.provider, a.runtimeInfo?.sessionId ?? null, currentModel(a))
      )
        reset();
    });
    function stop() {
      if (s.stopObserving !== stop) return;
      s.stopObserving = undefined;
      s.currentIdentity = undefined;
      s.observedIdentity = undefined;
      s.observationReady = undefined;
      offAgent();
      offTimeline();
    }
    s.stopObserving = stop;
    s.observationReady = Promise.resolve(offTimeline.ready).then(
      () => s.stopObserving === stop,
      () => {
        if (s.stopObserving === stop) {
          s.observationFailed = true;
          reset();
          stop();
        }
        return false;
      },
    );
  }
  watch(id: string, viewer: string, push: Listener, api: Api, leaseMs?: number): () => void;
  watch(id: string, viewer: string, push: Listener, api: Api, leaseMs: number | undefined,
    seq: number | undefined, clientVersion?: number): false | (() => void);
  watch(id: string, viewer: string, push: Listener, api: Api, _leaseMs?: number, seq?: number, clientVersion = 1) {
    const s = this.get(id);
    const current = s.watchers.get(viewer) ?? s.grace.get(viewer)?.watcher;
    if (current && (seq === undefined ? current.seq >= 0 : seq <= current.seq)) return false;
    const now = Date.now();
    const initialSeq = seq ?? -1;
    const watcher: Watcher = {
      clientVersion,
      push,
      watchSeq: initialSeq,
      seq: initialSeq,
      seqAtCompletion: -1,
      unfocusSeq: 0,
      lastFocusSeq: 0,
      retiredFocusSeq: 0,
      openedAt: now,
      retiredNoSeq: false,
      hadPresence: false,
      idleExpired: false,
      completionConfirmed: false,
    };
    if (!s.closed) this.observe(s, api);
    clearTimeout(s.grace.get(viewer)?.timer);
    s.grace.delete(viewer);
    s.watchers.set(viewer, watcher);
    // Legacy watch leases are untrusted until the client confirms readiness.
    s.focus.delete(viewer);
    if (!s.gracedFocused() && s.paid) s.cancel();
    void push(forWatcher(watcher, s.event)).catch(() => {});
    // A newly loaded plugin has no completion timestamp for existing history.
    if (!s.closed && !s.pending && !s.evaluated)
      this.schedule(s, api, Date.now(), true, 15);
    return () => {
      if (s.watchers.get(viewer) !== watcher) return;
      s.watchers.delete(viewer);
      s.grace.set(viewer, {
        watcher,
        timer: setTimeout(() => this.detach(id, viewer), 1500),
      });
    };
  }
  unfocus(id: string, viewer: string, seq: number | undefined, _api: Api, expired = false) {
    return this.clearFocus(id, viewer, seq, true, expired);
  }
  private clearFocus(
    id: string,
    viewer: string,
    seq: number | undefined,
    retire: boolean,
    expired = false,
  ) {
    const s = this.sessions.get(id);
    if (!s) return false;
    const watcher = s.watchers.get(viewer) ?? s.grace.get(viewer)?.watcher;
    if (!watcher) return false;
    const until = s.focus.get(viewer) ?? 0;
    if (seq !== undefined && !this.ordered(s, viewer, seq, true)) return false;
    if (retire) watcher.retiredNoSeq = true;
    const validExpiry =
      expired &&
      seq !== undefined &&
      (until > 0 || watcher.idleExpired);
    watcher.hadPresence = true;
    watcher.completionConfirmed = false;
    if (seq !== undefined) {
      watcher.unfocusSeq = seq;
      watcher.idleExpired = validExpiry;
      if (!validExpiry) {
        watcher.retiredFocusSeq = Math.max(watcher.retiredFocusSeq, watcher.lastFocusSeq, seq);
        s.completionWatchers.delete(watcher);
      }
    } else if (watcher.seq >= 0) {
      watcher.idleExpired = false;
      watcher.unfocusSeq = Math.max(watcher.unfocusSeq, watcher.seq);
      watcher.retiredFocusSeq = Math.max(watcher.retiredFocusSeq, watcher.lastFocusSeq, watcher.seq);
      s.completionWatchers.delete(watcher);
    } else {
      watcher.idleExpired = expired || (until > 0 && until - Date.now() <= 2_000);
      if (!watcher.idleExpired) s.completionWatchers.delete(watcher);
    }
    s.presenceSeen = true;
    s.focus.delete(viewer);
    if (!s.gracedFocused() && s.paid) s.cancel();
    return true;
  }
  private clearTransientDiagnostics(s: Session) {
    for (const key of ["unfocusedDiagnostic", "switchDiagnostic"] as const) {
      const item = s[key];
      if (!item) continue;
      const idx = this.diagnostics.indexOf(item);
      if (idx >= 0) this.diagnostics.splice(idx, 1);
      s[key] = undefined;
    }
  }
  presence(
    id: string,
    viewer: string,
    lease: number,
    api: Api,
    manual = false,
    seq?: number,
    turnSeq?: number,
    focusSeq?: number,
  ) {
    const s = this.sessions.get(id);
    if (!s) return false;
    if (focusSeq !== undefined && (seq === undefined || focusSeq > seq)) return false;
    const watcher = s.watchers.get(viewer) ?? (!lease ? s.grace.get(viewer)?.watcher : undefined);
    if (!watcher) return false;
    const prevSeq = watcher.seq;
    if (focusSeq !== undefined) {
      if (watcher.watchSeq > 0 && focusSeq < watcher.watchSeq) return false;
      if (focusSeq <= watcher.retiredFocusSeq) return false;
      if (
        watcher.lastFocusSeq > 0
          ? focusSeq !== watcher.lastFocusSeq && focusSeq <= prevSeq
          : focusSeq !== watcher.watchSeq && focusSeq <= prevSeq
      )
        return false;
    }
    if (!lease) return this.clearFocus(id, viewer, seq, false, false);
    if (!this.ordered(s, viewer, seq)) return false;
    const now = Date.now();
    const initialFocusSeq =
      focusSeq ??
      (seq !== undefined && !manual && !watcher.retiredFocusSeq && !watcher.lastFocusSeq
        ? (watcher.watchSeq > 0 ? watcher.watchSeq : 1)
        : undefined);
    if (initialFocusSeq !== undefined) watcher.lastFocusSeq = initialFocusSeq;
    const switchedFocus =
      !!watcher &&
      focusSeq !== undefined &&
      (focusSeq > watcher.seqAtCompletion ||
        (watcher.unfocusSeq > 0 && focusSeq >= watcher.unfocusSeq));
    if (switchedFocus && watcher) {
      watcher.idleExpired = false;
      watcher.unfocusSeq = 0;
      watcher.completionConfirmed = false;
      s.completionWatchers.delete(watcher);
    }
    const completionRenewal =
      !switchedFocus &&
      s.completed > 0 &&
      now - s.completed < 15_000 &&
      !!watcher &&
      s.completionWatchers.has(watcher) &&
      (watcher.seqAtCompletion >= 0
        ? turnSeq === s.turnSeq &&
          focusSeq !== undefined &&
          focusSeq > 0 &&
          focusSeq <= watcher.seqAtCompletion &&
          (watcher.unfocusSeq === 0 || focusSeq < watcher.unfocusSeq)
        : (turnSeq === s.turnSeq || turnSeq === undefined) &&
          (watcher.hadPresence || (!!s.debounce && !s.debounce.switched)));
    if (watcher) {
      watcher.hadPresence = true;
      watcher.idleExpired = false;
      if (focusSeq !== undefined && watcher.unfocusSeq > 0 && focusSeq < watcher.unfocusSeq)
        watcher.unfocusSeq = 0;
      if (completionRenewal) {
        watcher.unfocusSeq = 0;
        watcher.completionConfirmed = true;
      }
    }
    s.presenceSeen = true;
    s.focus.set(viewer, now + lease);
    if (completionRenewal) this.clearTransientDiagnostics(s);
    if (manual && s.pending && !s.manual && !s.paid) s.cancel();
    if (!manual && ((s.debounce?.switched && !s.paid && !s.manual) || this.canResume(s, completionRenewal))) {
      this.schedule(s, api, Date.now(), !s.completionFocused(), 0);
    }
    return true;
  }
  private canResume(s: Session, completionRenewal = false) {
    return (
      !s.inferred &&
      (!s.evaluatedFocused || (completionRenewal && s.skippedSwitch)) &&
      !s.pending &&
      (s.event.state === "idle" ||
        s.event.state === "cleared" ||
        (s.event.state === "skipped" &&
          (s.skippedUnfocused || (completionRenewal && s.skippedSwitch))))
    );
  }
  release(id: string, viewer: string, seq?: number) {
    const s = this.sessions.get(id);
    if (
      (s?.watchers.has(viewer) || s?.grace.has(viewer)) &&
      seq !== undefined &&
      !this.ordered(s, viewer, seq, true)
    )
      return false;
    return this.detach(id, viewer);
  }
  private detach(id: string, viewer: string) {
    const s = this.sessions.get(id);
    if (!s || (!s.watchers.has(viewer) && !s.grace.has(viewer))) return false;
    clearTimeout(s.grace.get(viewer)?.timer);
    s.grace.delete(viewer);
    s.focus.delete(viewer);
    s.watchers.delete(viewer);
    s.releasedViewer = s.watchers.size > 0 || s.grace.size > 0;
    if (!s.watchers.size && !s.grace.size) {
      s.presenceSeen = false;
      s.cancel();
      if (!s.inferred && !s.evaluatedFocused && s.event.state !== "ready")
        s.evaluated = false;
      s.stopObserving?.();
      if (s.closed) this.sessions.delete(id);
      else if (s.lastProvider !== undefined) {
        // Once observation stops a rewind could be missed. Never replay an
        // unchecked card or cached goal on a later connection.
        this.selector.clear(id);
        s.firstUserMessageId = undefined;
        if (s.event.state === "ready") {
          this.invalidate(s);
          s.evaluated = false;
          s.evaluatedFocused = false;
        }
      }
    } else if (s.paid && !s.gracedFocused()) s.cancel();
    return true;
  }
  async claim(
    {
      agentId,
      epoch,
      suggestionId,
    }: { agentId: string; epoch: number; suggestionId: string },
    state: "consumed" | "dismissed",
    api?: Api,
  ) {
    const s = this.sessions.get(agentId);
    if (
      !s ||
      s.claiming ||
      s.observationFailed ||
      s.event.state !== "ready" ||
      s.epoch !== epoch ||
      s.event.suggestionId !== suggestionId
    )
      return false;
    const card = s.event;
    const expected = JSON.stringify([
      s.lastProvider,
      s.lastSessionId,
      s.lastModel,
    ]);
    const stale = () => {
      s.cancel();
      this.invalidate(s);
      return false;
    };
    const live = s.currentIdentity?.();
    if (live && live !== expected) return stale();
    if (state === "consumed" && api) {
      s.claiming = true;
      try {
        const ref = s.ref(api);
        const snapshot = await ref.refresh();
        if (
          this.sessions.get(agentId) !== s ||
          s.event !== card ||
          s.observationFailed
        )
          return false;
        const current = s.currentIdentity?.();
        if (
          identity(snapshot?.agent ?? null) !== expected ||
          (current && current !== expected)
        )
          return stale();
      } catch {
        return false;
      } finally {
        s.claiming = false;
      }
    }
    s.cancel();
    this.publish(s, { state });
    return true;
  }
  before(id: string) {
    const s = this.get(id);
    s.cancel();
    s.closed = false;
    s.epoch++;
    s.completed = 0;
    s.turnId = null;
    s.evaluated = false;
    s.inferred = false;
    s.evaluatedFocused = false;
    s.skippedUnfocused = false;
    s.skippedSwitch = false;
    s.unfocusedDiagnostic = undefined;
    s.switchDiagnostic = undefined;
    s.completionWatchers = new WeakSet();
    for (const watcher of s.watchers.values()) watcher.completionConfirmed = false;
    this.publish(s, { state: "cleared" });
  }
  after(id: string, turnId: string | null, api: Api) {
    const s = this.get(id);
    s.closed = false;
    if (s.watchers.size) this.observe(s, api);
    if (s.completed && s.turnId === turnId) return;
    if (s.completed || s.evaluated || s.pending) this.before(id);
    s.turnId = turnId;
    s.turnSeq++;
    const now = Date.now();
    s.completed = now;
    const eligible: Watcher[] = [];
    for (const [viewer, watcher] of s.watchers) {
      const until = s.focus.get(viewer) ?? 0;
      watcher.seqAtCompletion = watcher.seq;
      watcher.completionConfirmed = watcher.seq < 0 && until > now;
      if (
        watcher.seq >= 0 ||
        watcher.idleExpired ||
        until > 0 ||
        (!watcher.hadPresence && now - watcher.openedAt < 1_000)
      )
        eligible.push(watcher);
    }
    s.completionWatchers = new WeakSet(eligible);
    if (!s.watchers.size) {
      s.event = { ...header(s), state: s.event.state === "idle" ? "idle" : "cleared" };
      return;
    }
    // Confirm uninterrupted focus on the new turnSeq before starting paid work
    // when onSwitch is off, including after a >3m client lease expiry.
    const needsConfirmation = eligible.some(
      (w) => w.seq >= 0 || (w.hadPresence && !s.liveFocused()),
    );
    if (needsConfirmation) this.publish(s, { state: "cleared" });
    this.schedule(s, api, s.completed, false);
  }
  private schedule(s: Session, api: Api, start: number, switched: boolean, delay = switched ? 0 : 80) {
    s.cancel();
    const timer = setTimeout(() => {
      s.debounce = undefined;
      void this.run(s, api, start, (s.job = new AbortController()), false, switched);
    }, delay);
    s.debounce = { timer, switched };
  }
  request(id: string, api: Api, viewerId?: string, leaseMs?: number, replaceSuggestionId?: string, seq?: number) {
    const s = this.sessions.get(id);
    if (!s || s.closed || !s.watchers.size) return false;
    if (viewerId !== undefined && !this.ordered(s, viewerId, seq)) return false;
    // Only replace the exact draft that was visible at click time.
    if (replaceSuggestionId !== undefined &&
        (s.event.state !== "ready" || s.event.suggestionId !== replaceSuggestionId)) return false;
    if (viewerId && s.event.state === "ready" && replaceSuggestionId === undefined) return false;
    if (viewerId && leaseMs && leaseMs > 0) {
      const now = Date.now();
      const watcher = s.watchers.get(viewerId);
      if (watcher) {
        watcher.hadPresence = true;
        watcher.idleExpired = false;
      }
      s.presenceSeen = true;
      s.focus.set(viewerId, now + leaseMs);
    }
    const eligible = leaseMs !== 0 && s.requestFocused(viewerId);
    if (!eligible && (viewerId !== undefined || leaseMs !== undefined || !s.legacyLocalRequest()))
      return false;
    // A subscription or presence refresh may have just queued a free read.
    // Never let it swallow a manual request or restart a paid prediction.
    if (s.job && (s.manual || s.paid)) return false;
    s.cancel();
    s.manual = true;
    return this.run(
      s,
      api,
      Date.now(),
      (s.job = new AbortController()),
      true,
      false,
      () => eligible && s.requestFocused(viewerId),
    );
  }
  private async run(
    s: Session,
    api: Api,
    start: number,
    job: AbortController,
    manual: boolean,
    switched: boolean,
    canStart = () => s.liveFocused(),
  ) {
    const { signal } = job;
    let provider: string | undefined;
    let tier: Diagnostic["tier"];
    let timer: Timer | undefined;
    let deadline = 0;
    let timedOut = false;
    const settle = () => {
      if (s.job === job) {
        s.job = undefined;
        s.manual = false;
        s.paid = false;
      }
    };
    const skip = (reason: DiagnosticReason) => {
      s.evaluated = true;
      s.skippedUnfocused = reason === "unfocused";
      s.skippedSwitch = reason === "on_switch_disabled";
      if (!s.skippedUnfocused && s.liveFocused()) s.evaluatedFocused = true;
      const at = Date.now();
      const entry: Diagnostic = {
        at,
        ...(provider && { provider }),
        reason,
        tier,
        latencyMs: Math.max(0, at - start),
      };
      if (s.skippedUnfocused) s.unfocusedDiagnostic = entry;
      if (s.skippedSwitch) s.switchDiagnostic = entry;
      this.diagnostics.unshift(entry);
      this.diagnostics.splice(10);
      settle();
      // Keep the watch stream readable by older clients, including replays.
      this.publish(s, { state: "skipped", reason: watchReason.parse(reason) });
      return false;
    };
    const expire = () => {
      if (signal.aborted) return;
      timedOut = true;
      skip("timeout");
      job.abort();
    };
    const arm = (ms: number) => {
      clearTimeout(timer);
      deadline = start + ms;
      timer = setTimeout(expire, Math.max(0, deadline - Date.now()));
    };
    let onAbort: () => void;
    const abort = new Promise<never>((_, reject) => {
      onAbort = () => reject(Error("cancelled"));
      signal.addEventListener("abort", onAbort, { once: true });
    });
    const wait = <T>(p: Promise<T>) => Promise.race([p, abort]);
    arm(manual ? 12000 : 300);
    try {
      const initial = s.currentIdentity?.();
      const observed = s.observedIdentity;
      if (s.observationFailed) return skip("unavailable");
      if (s.observationReady && !(await wait(s.observationReady))) return false;
      if (signal.aborted) return false;
      const [prefs, turn] = await wait(
        Promise.all([
          this.settings(),
          this.read(
            api,
            s.event.agentId,
            s.turnId,
            (tail) => this.cachedGoal(s, tail),
            () => s.ref(api),
          ),
        ]),
      );
      if (signal.aborted) return false;
      if (turn === "invalidated") {
        this.invalidate(s);
        return false;
      }
      if (!turn) return skip("busy");
      if (/^[a-z0-9_-][a-z0-9_.-]*$/i.test(turn.profile)) provider = turn.profile;
      const expected = JSON.stringify([
        turn.profile,
        turn.sessionId,
        turn.model,
      ]);
      const isCurrent = () => {
        if (signal.aborted || s.observationFailed) return false;
        const live = s.currentIdentity?.();
        if (
          (initial && initial !== expected) ||
          (live && live !== expected) ||
          (s.observedIdentity !== observed && s.observedIdentity !== expected)
        ) {
          this.invalidate(s);
          return false;
        }
        return true;
      };
      if (!isCurrent()) return false;
      this.track(s, turn);
      if (!manual && s.inferred) return false;
      const profile = prefs.profiles[turn.profile] ?? defaultProfile;
      if (!manual && (!prefs.enabled || profile.mode === "off"))
        return skip("disabled");
      const language = resolveTargetLanguage(
        prefs.language,
        turn.users,
        turn.answer,
      );
      if (!language) return skip("no_extractable_offer");
      // Never forward the raw cached goal to an adapter.
      const { firstGoal, ...currentTurn } = turn;
      const input = { ...currentTurn, language, signal };
      tier = 1;
      const local = await wait(
        extractOnly.predict({ ...input, deadline, route: null }),
      );
      if (signal.aborted) return false;
      if (Date.now() >= deadline) {
        expire();
        return false;
      }
      const ready = (text: string, tier: 1 | 2 | 3) => {
        if (!isCurrent()) return false;
        if (tier > 1 && !s.gracedFocused()) return skip("unfocused");
        if (tier > 1 && !manual && !s.completionFocused() && !prefs.onSwitch)
          return skip(!s.completed ? "history_only" : "on_switch_disabled");
        if (!validSuggestion(text) || approvesRiskyAction(text, turn.answer, tier === 1 ? "verbatim" : "generated")) return skip("filtered");
        s.evaluated = true;
        this.publish(s, {
          state: "ready",
          tier,
          text,
          suggestionId: randomUUID(),
        });
        return true;
      };
      const extracted = normalizeOutcome(local);
      if (extracted.kind === "suggestion") return ready(extracted.text, 1);
      const focused = canStart();
      if (turn.profile === "antigravity") return skip("local_only_provider");
      if (profile.mode !== "auto" || this.adapters.length === 1)
        return skip("extract_only");
      if (!manual && !s.completed && !prefs.onSwitch) return skip("history_only");
      if (!focused) return skip("unfocused");
      if (!manual && !s.completionFocused() && !prefs.onSwitch)
        return skip("on_switch_disabled");
      const useBridge = profile.bridge;
      if (!profile.helper && !useBridge) return skip("tier3_locked");
      arm(manual ? 12000 : Math.max(...this.adapters.map((a) => a.timeoutMs)));
      const route = await wait(
        resolveRoute(api, turn.profile, turn.model, {
          // Resolve inherited local-only providers even with the bridge off.
          // The helper branch below still requires canHelp, including a model.
          allowSessionModel: true,
        }),
      );
      if (signal.aborted) return false;
      if (!route) return skip("bridge_unavailable");
      if (route.base === "antigravity") return skip("local_only_provider");
      const available = (a: PredictionAdapter) => a.available?.(route, turn.agentId) ?? true;
      const bridge = useBridge && canBridge(route) && turn.sessionId
        ? this.adapters.find(a => a.tier === 2 && available(a)) : undefined;
      const helper = profile.helper && canHelp(route)
        ? this.adapters.find(a => a.tier === 3 && available(a)) : undefined;
      const adapter = bridge ?? helper;
      if (!adapter)
        return skip(profile.helper ? "bridge_unavailable" : "tier3_locked");
      tier = adapter.tier;
      const selectContext = () => {
        const selected = this.selector.select(
          turn.agentId,
          [
            ...turn.users.map((text, i) => ({
              text,
              id:
                turn.userMessageIds?.[i] ||
                (i === 0 && turn.firstUserMessageId) ||
                String(i),
              role: "user" as const,
            })),
            { role: "assistant", id: "answer", text: turn.answer },
          ],
          "completed " + language + " " + (turn.tone ?? ""),
          { ...this.scope(s, turn), firstGoal },
        );
        return selected.text;
      };
      let context = adapter.tier === 3 ? selectContext() : undefined;
      if (adapter.tier === 3 && !context) return skip("sensitive_context");
      arm(manual ? 12000 : adapter.timeoutMs);
      if (Date.now() >= deadline) {
        expire();
        return false;
      }
      if (!isCurrent()) return false;
      if (!canStart()) return skip("unfocused");
      if (!manual && !s.completionFocused() && !prefs.onSwitch)
        return skip(!s.completed ? "history_only" : "on_switch_disabled");
      const finish = this.limits.reserve(turn.profile, manual);
      if (typeof finish === "string") return skip(finish);
      s.paid = true;
      s.evaluatedFocused = true;
      s.inferred = true;
      // Cancellation ends the caller's wait immediately. The concurrency
      // reservation belongs to the adapter until it actually stops.
      const invoke = async (active: PredictionAdapter) => normalizeOutcome(await active.predict({
        ...input, turnId: null, canStart, users: [], answer: "", route, deadline, context,
      }));
      const predict = async () => {
        let retry: number | undefined;
        let unspent = false;
        try {
          let result = await invoke(adapter);
          if (adapter === bridge && result.kind === "unavailable" && result.spent === "none") {
            unspent = true;
            const budget = manual ? 12000 : helper?.timeoutMs ?? 0;
            if (result.cause !== "stale_turn" && helper && available(helper) &&
                Date.now() < deadline && start + budget - Date.now() >= 2500 &&
                isCurrent() && canStart() && (manual || s.completionFocused() || prefs.onSwitch)) {
              arm(budget);
              tier = 3;
              context = selectContext();
              if (!context) return null;
              if (start + budget - Date.now() < 2500 || !isCurrent() || !canStart())
                return result;
              unspent = false;
              result = await invoke(helper);
            }
          }
          if (result.kind === "unavailable") unspent = result.spent === "none";
          if (result.kind === "rate_limit") retry = result.retryAfterMs;
          return result;
        } finally {
          finish(timedOut || Date.now() >= deadline, retry, unspent);
        }
      };
      const result = await wait(predict());
      if (signal.aborted) return false;
      if (Date.now() >= deadline) {
        expire();
        return false;
      }
      if (!result) return skip("sensitive_context");
      switch (result.kind) {
        case "rate_limit": return skip("rate_limit");
        case "empty": return skip("no_extractable_offer");
        case "suggestion": return ready(result.text, tier);
        case "unavailable":
          if (result.cause === "stale_turn") return skip("busy");
          return skip(tier === 3 || result.spent === "unknown" ? "unavailable" : "bridge_unavailable");
      }
    } catch {
      return signal.aborted ? false : skip("unavailable");
    } finally {
      signal.removeEventListener("abort", onAbort!);
      clearTimeout(timer);
      if (s.job === job) {
        s.job = undefined;
        s.manual = false;
        s.paid = false;
      }
    }
  }
  close(id: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    this.before(id);
    s.closed = true;
    s.stopObserving?.();
    this.selector.clear(id);
    if (!s.watchers.size && !s.grace.size) {
      this.sessions.delete(id);
    }
  }
  reset() {
    this.selector.clear();
    for (const [id, s] of this.sessions) if (!s.closed) this.before(id);
  }
  async dispose() {
    for (const s of this.sessions.values()) {
      s.cancel();
      s.stopObserving?.();
      s.grace.forEach(({ timer }) => clearTimeout(timer));
      s.grace.clear();
      s.watchers.clear();
    }
    this.sessions.clear();
    this.selector.clear();
    await Promise.allSettled(this.adapters.map((a) => a.dispose?.()));
  }
}
function header(s: Session) {
  return {
    agentId: s.event.agentId,
    epoch: s.epoch,
    turnSeq: s.turnSeq,
    turnId: s.turnId,
  };
}
