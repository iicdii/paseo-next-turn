// Serialized into a standalone module. Keep this predicate free of captures.
export function privateFrame(
  frame: { id?: unknown; method?: string; params?: { requestId?: string } },
  ownedIds: Pick<Set<string>, "has">,
) {
  return (
    (!frame.method && typeof frame.id === "string" && ownedIds.has(frame.id)) ||
    (frame.method === "thread/sample/textDelta" &&
      ownedIds.has(frame.params?.requestId ?? ""))
  );
}

export function buildBridgeScript() {
  return String.raw`
import { spawn } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { connect } from "node:net";
import { extname, join } from "node:path";
import { Transform } from "node:stream";
const privateFrame = ${privateFrame.toString()};
const env = { ...process.env };
const { PASEO_NEXT_TURN_SOCKET: address, PASEO_NEXT_TURN_AGENT: agent,
  PASEO_NEXT_TURN_BASE: base } = env;
for (const key of Object.keys(env)) if (key.startsWith("PASEO_NEXT_TURN_")) delete env[key];

function readEnv(map, name) {
  const key = Object.keys(map).find(k => k.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : map[key] || undefined;
}
const CMD_META = /([()\][%!^"\x60<>&|;, *?])/g;
const NEEDS_ESC = /[()\][%!^"\x60<>&|;, *?=\t]/u;
function escCmdArg(arg, twice) {
  const quoted = '"' + arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1") + '"';
  const escaped = quoted.replace(CMD_META, "^$1");
  return twice ? escaped.replace(CMD_META, "^$1") : escaped;
}
function quoteWinCmd(cmd) {
  if (cmd.startsWith('"') && cmd.endsWith('"')) return cmd;
  return cmd === "" || /[\s()!^"<>&|%;,=]/u.test(cmd) ? '"' + cmd + '"' : cmd;
}
function resolveWinTarget(cmd, map) {
  if (cmd.includes("/") || cmd.includes("\\") || extname(cmd)) return cmd;
  const exts = (readEnv(map, "PATHEXT") ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  for (const dir of (readEnv(map, "PATH") ?? "").split(";").filter(Boolean)) {
    for (const ext of exts) {
      const candidate = join(dir, cmd + ext);
      if (statSync(candidate, { throwIfNoEntry: false })?.isFile()) return candidate;
    }
  }
  if (cmd.toLowerCase() === "codex") {
    const localAppData = readEnv(map, "LOCALAPPDATA");
    if (localAppData) {
      try {
        const root = join(localAppData, "Packages");
        for (const entry of readdirSync(root, { withFileTypes: true })) {
          if (!entry.isDirectory() || !entry.name.startsWith("OpenAI.Codex_")) continue;
          const candidate = join(root, entry.name, "LocalCache", "Local", "OpenAI", "Codex", "bin", "codex.exe");
          if (statSync(candidate, { throwIfNoEntry: false })?.isFile()) return candidate;
        }
      } catch {}
    }
  }
  return cmd;
}
function launchChild(cmd, argv, map) {
  if (process.platform !== "win32")
    return spawn(cmd, argv, { env: map, stdio: ["pipe","pipe","inherit"] });
  if (!Object.keys(map).some(k => k.toLowerCase() === "nodefaultcurrentdirectoryinexepath" && map[k] !== undefined))
    map = { ...map, NoDefaultCurrentDirectoryInExePath: "1" };
  const target = resolveWinTarget(cmd, map);
  if (!/\.(?:cmd|bat)$/i.test(target))
    return spawn(target, argv, { env: map, stdio: ["pipe","pipe","inherit"], windowsHide: true });
  const escaped = argv.map(a => {
    if (/[\r\n]/u.test(a)) throw new Error("invalid_arg");
    return a !== "" && !NEEDS_ESC.test(a) ? a : escCmdArg(a, a.includes('"'));
  });
  const line = '"' + [quoteWinCmd(target), ...escaped].join(" ") + '"';
  const shell = readEnv(map, "ComSpec") ?? readEnv(process.env, "ComSpec") ?? "cmd.exe";
  return spawn(shell, ["/d", "/s", "/c", line], {
    env: map, stdio: ["pipe","pipe","inherit"], windowsVerbatimArguments: true, windowsHide: true,
  });
}

const [command, ...args] = process.argv.slice(2);
const child = launchChild(command, args, env);
const codex = base === "codex";
let socket, timer, port, closed = false, delay = 100, partial = false;
const activeRequests = new Map();
const recentlyCancelled = new Set();
const cancelTimers = new Map();
function retireCancelled(id) {
  clearTimeout(cancelTimers.get(id));
  cancelTimers.delete(id);
  activeRequests.delete(id);
  recentlyCancelled.add(id);
  if (recentlyCancelled.size > 64) recentlyCancelled.delete(recentlyCancelled.values().next().value);
}
const pending = new Map();
for (const signal of ["SIGINT","SIGTERM","SIGHUP"]) process.on(signal, () => child.kill(signal));
child.on("error", () => { process.exitCode = 1; });
child.stdin.on("error", () => process.stdin.unpipe(child.stdin));
child.on("close", (code, signal) => {
  closed = true;
  for (const handle of cancelTimers.values()) clearTimeout(handle);
  cancelTimers.clear();
  clearTimeout(timer);
  socket?.destroy();
  process.stdin.unpipe(child.stdin);
  process.stdin.pause();
  process.exitCode = code ?? 1;
  if (signal) {
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
  }
});

// Never splice a generated request into a split host frame.
const deferred = new Set();
const threads = new Map(), resumes = new Map();
let nextGen = 1;
function cancelThread(threadId) {
  for (const [id, job] of pending) {
    if (job.threadId !== threadId || job.cancelled) continue;
    cancel(id, true);
    unavailable(id, "stale_turn", "unknown");
  }
}
function touch(id) {
  const state = threads.get(id);
  if (state) {
    threads.delete(id);
    threads.set(id, state);
  }
  return state;
}
function reset(id, active = null) {
  cancelThread(id);
  // Never let an old resume revive an evicted or invalidated generation.
  for (const [key, req] of resumes) if (req.threadId === id) resumes.delete(key);
  if (!threads.has(id) && threads.size >= 8) {
    const oldest = threads.keys().next().value;
    cancelThread(oldest);
    threads.delete(oldest);
    for (const [key, req] of resumes) if (req.threadId === oldest) resumes.delete(key);
  }
  const state = {phase:active === null ? "unknown" : "active", activeTurnId:active,
    lastTurnId:null, lastStatus:active === null ? null : "inProgress", anchorSource:null,
    itemIds:new Set(), gen:++nextGen};
  threads.delete(id);
  threads.set(id, state);
  return state;
}
function invalidateAll() {
  resumes.clear();
  for (const id of [...threads.keys()]) reset(id);
}
let input = Buffer.alloc(0), skipping = false;
function observeInput(chunk) {
  let start = 0;
  while (start < chunk.length) {
    const end = chunk.indexOf(10, start);
    const part = chunk.subarray(start, end < 0 ? chunk.length : end);
    if (input.length + part.length > 262144) skipping = true;
    if (!skipping) input = Buffer.concat([input, part]);
    if (end < 0) return;
    try {
      if (!skipping) {
        const frame = JSON.parse(input.toString());
        const threadId = frame.params?.threadId;
        if (frame.method === "thread/resume" && frame.id != null && typeof threadId === "string") {
          const key = String(frame.id);
          resumes.delete(key);
          resumes.set(key, {threadId, minGen:threads.get(threadId)?.gen ?? 0});
          if (resumes.size > 32) resumes.delete(resumes.keys().next().value);
        }
      }
    } catch {}
    skipping = false;
    input = Buffer.alloc(0);
    start = end + 1;
  }
}
function collect(state, item) {
  if (item?.type !== "agentMessage" || typeof item.id !== "string") return;
  state.itemIds.delete(item.id);
  state.itemIds.add(item.id);
  if (state.itemIds.size > 64) state.itemIds.delete(state.itemIds.values().next().value);
}
function complete(state, turn, source) {
  state.phase = "idle";
  state.activeTurnId = null;
  state.gen = ++nextGen;
  state.lastStatus = typeof turn.status === "string" ? turn.status : "unknown";
  if (state.lastStatus !== "completed") return state.itemIds.clear();
  state.lastTurnId = turn.id;
  state.anchorSource = source;
  if (Array.isArray(turn.items)) for (const item of turn.items) collect(state, item);
}
function observe({method, params, result, id}) {
  if (!method && id != null) {
    const req = resumes.get(String(id));
    if (!req) return;
    resumes.delete(String(id));
    const state = touch(req.threadId);
    const turns = result?.thread?.turns;
    if ((state && (state.phase !== "unknown" || state.gen !== req.minGen)) ||
        result?.thread?.id !== req.threadId || result.initialTurnsPage != null ||
        !Array.isArray(turns) || turns.some(t => t?.status === "inProgress")) return;
    const last = turns.at(-1);
    if (last?.status === "completed" && typeof last.id === "string")
      complete(reset(req.threadId), last, "resume");
    return;
  }
  const key = params?.threadId;
  if (typeof key !== "string") return;
  const state = touch(key), turn = params.turn;
  if (method === "turn/started" && typeof turn?.id === "string") reset(key, turn.id);
  else if (method === "item/completed" && state?.phase === "active" && state.activeTurnId === params.turnId)
    collect(state, params.item);
  else if (method === "turn/completed" && typeof turn?.id === "string") {
    if (state?.phase === "active" && state.activeTurnId === turn.id) complete(state, turn, "live");
    else reset(key);
  } else if (["thread/reverted","thread/rollback","thread/closed","thread/deleted","thread/archived"].includes(method))
    reset(key);
}
process.stdin.on("data", chunk => {
  if (codex) try { observeInput(chunk); } catch { resumes.clear(); }
  partial = chunk[chunk.length - 1] !== 10;
  // Let pipe() finish writing the host frame before a deferred cancellation.
  if (!partial && deferred.size) queueMicrotask(flushCancels);
});
child.stdin.on("drain", flushCancels);
function flushCancels() {
  for (const id of deferred) {
    if (activeRequests.has(id) && !rpc("nt-c-" + id.slice(3), "thread/sample/cancel", {requestId:id})) break;
    deferred.delete(id);
  }
}
process.stdin.pipe(child.stdin);
function rpc(id, method, params) {
  if (partial || !child.stdin.writable || child.stdin.writableNeedDrain) return false;
  if (method === "thread/sample") activeRequests.set(id, "sampling");
  else activeRequests.set(params.requestId, "cancelling");
  child.stdin.write(JSON.stringify({jsonrpc:"2.0", id, method, params}) + "\n");
  return true;
}
function retryMs(value) {
  if (value == null || value === "") return 300000;
  const delay = /^\d+(?:\.\d+)?$/.test(value)
    ? Math.ceil(Number(value) * 1000)
    : Date.parse(value) - Date.now();
  return Number.isSafeInteger(delay) && delay >= 0 ? delay : 300000;
}
function codexLimit(error) {
  const data = error.data ?? {};
  const info = data.codexErrorInfo ?? error.codexErrorInfo;
  const message = String(error.message ?? "");
  const status = data.httpStatusCode ?? data.statusCode ?? data.status ??
    error.httpStatusCode ?? error.statusCode ?? error.status ?? data.httpStatus ?? error.httpStatus ??
    info?.httpConnectionFailed?.httpStatusCode ?? info?.responseStreamConnectionFailed?.httpStatusCode;
  if (Number(error.code) !== 429 && Number(status) !== 429 &&
      !/rate[_ -]?limit|usage[_ -]?limit|too many requests|\b429\b/i.test(
        [error.code, info, data.code, message].join(" ")
      )) return;
  const ms = data.retryAfterMs ?? data.retry_after_ms ?? error.retryAfterMs;
  if (Number.isSafeInteger(ms) && ms >= 0) return ms;
  return retryMs(data.retryAfter ?? data.retry_after ?? data.retryAfterSeconds ??
    data.retry_after_seconds ?? error.retryAfter ?? data.headers?.["retry-after"] ??
    data.headers?.["Retry-After"] ?? /retry[- ]after[:\s]+(\d+)/i.exec(message)?.[1]);
}
function finish(id, value, retryAfterMs, failure) {
  const job = pending.get(id);
  if (!job) return;
  pending.delete(id);
  const text = typeof value === "string" && value.trim() ? value.trim() : null;
  const packet = job.cancelled ? {type:"cancelled", id} :
    {type:"result", id, text, outcome:text ? "suggestion" : "empty",
      ...(retryAfterMs !== undefined && {outcome:"rate_limit", error:"rate_limit", retryAfterMs}),
      ...failure};
  if (socket?.writable) socket.write(JSON.stringify(packet) + "\n");
}
function unavailable(id, cause, spent = "none", flags = {}) {
  finish(id, null, undefined, {outcome:"unavailable", cause, spent, ...flags});
}
function sampleResult({id, error, result}) {
  const job = pending.get(id);
  if (!job || job.cancelled) return finish(id);
  const state = touch(job.threadId);
  if (state?.phase !== "idle" || state.gen !== job.gen)
    return unavailable(id, "stale_turn", "unknown");
  if (error) {
    const retry = codexLimit(error);
    if (retry !== undefined) return finish(id, null, retry);
    const status = [error, error.data].some(x => x && ["httpStatusCode","statusCode","status","httpStatus","http_status_code"].some(k => k in Object(x)));
    if (!job.deltaSeen && error.data?.codexErrorInfo == null && error.codexErrorInfo == null && !status) {
      const code = Number(error.code), msg = error.message;
      const transient = msg === "thread/sample requires a loaded source" ||
        msg === "sample source must be a persistent root thread";
      if (code === -32601 || (code === -32600 &&
          (transient || msg === "thread/sample requires experimentalApi capability")))
        return unavailable(id, "protocol_error", "none", {latch:!transient});
      if (code === -32600 && /^sample source (?:must be idle|turn must be the latest(?: finished)? turn)$/i.test(msg)) {
        unavailable(id, "stale_turn", "none", {anchorMismatch:/latest/i.test(msg)});
        return reset(job.threadId);
      }
    }
    return unavailable(id, "harness_error", "unknown");
  }
  if (result?.sourceTurnId !== job.expectedTurnId) {
    unavailable(id, "stale_turn", "unknown");
    return reset(job.threadId);
  }
  finish(id, result.text);
}
function cancel(id, stale = false) {
  const job = pending.get(id);
  if (!job || job.cancelled) return;
  job.cancelled = !stale;
  if (codex) { deferred.add(id); flushCancels(); }
  else job.controller.abort();
}
async function handle({id, type, sessionId, lastAssistantMessageId, prompt}) {
  if (type === "cancel") return cancel(id);
  if (type !== "predict" || !sessionId || !id.startsWith("nt-") || pending.has(id)) return;
  const controller = new AbortController();
  const job = {controller, threadId:sessionId, deltaSeen:false};
  pending.set(id, job);
  try {
    if (codex) {
      const state = touch(sessionId);
      if (!state || state.phase === "unknown") return unavailable(id, "no_turn_anchor");
      if (state.phase !== "idle" || state.lastStatus !== "completed" || !state.lastTurnId)
        return unavailable(id, "stale_turn");
      const token = typeof lastAssistantMessageId === "string";
      if (state.anchorSource === "resume" && (!token || !state.itemIds.has(lastAssistantMessageId)))
        return unavailable(id, "no_turn_anchor");
      if (token && !state.itemIds.size) return unavailable(id, "no_turn_anchor");
      if (token && !state.itemIds.has(lastAssistantMessageId))
        return unavailable(id, "stale_turn");
      job.gen = state.gen;
      job.expectedTurnId = state.lastTurnId;
      if (activeRequests.size >= 64 || !rpc(id, "thread/sample", {threadId:sessionId,
          expectedTurnId:job.expectedTurnId, prompt, effort:"low", disableMcp:true}))
        return unavailable(id, "backpressure");
      return;
    }
    const pw = process.env.OPENCODE_PASSWORD;
    if (!port || !pw) return unavailable(id, "not_connected");
    const response = await fetch("http://127.0.0.1:" + port + "/api/session/" +
      encodeURIComponent(sessionId) + "/generate", {
      method:"POST", redirect:"error", signal:controller.signal,
      headers:{"Content-Type":"application/json", Authorization:"Basic " + Buffer.from("opencode:" + pw).toString("base64")},
      body:JSON.stringify({prompt})
    });
    if (response.status !== 200) {
      const retry = response.status === 429 ? retryMs(response.headers.get("Retry-After")) : undefined;
      void response.body?.cancel().catch(() => {});
      return retry === undefined ? unavailable(id, "harness_error", "unknown") : finish(id, null, retry);
    }
    finish(id, (await response.json()).data?.text);
  } catch { unavailable(id, "harness_error", "unknown"); }
}
function retry() {
  if (closed) return;
  timer = setTimeout(open, delay).unref();
  delay = Math.min(5000, delay * 2);
}
function open() {
  try { socket = connect(address); } catch { return retry(); }
  socket.unref();
  socket.setEncoding("utf8");
  socket.on("connect", () => {
    delay = 100;
    socket.write(JSON.stringify({type:"hello", agent, base, proto:2}) + "\n");
  });
  let buf = "";
  socket.on("data", chunk => {
    buf += chunk;
    let end;
    while ((end = buf.indexOf("\n")) >= 0) {
      try { handle(JSON.parse(buf.slice(0,end))).catch(() => {}); } catch {}
      buf = buf.slice(end+1);
    }
    if (buf.length > 65536) socket.destroy();
  });
  socket.on("error", () => socket.destroy());
  socket.on("close", () => {
    for (const id of pending.keys()) cancel(id);
    pending.clear();
    retry();
  });
}
open();

function consume(line) {
  try {
    const text = line.toString("utf8");
    if (/^\s*$/.test(text)) return false;
    const frame = JSON.parse(text);
    if (!frame || typeof frame !== "object" || Array.isArray(frame)) { invalidateAll(); return false; }
    if (!frame.method && typeof frame.id === "string" && frame.id.startsWith("nt-c-")) {
      const id = "nt-" + frame.id.slice(5);
      if (recentlyCancelled.has(id)) return true;
      if (activeRequests.get(id) !== "cancelling") return false;
      const retire = () => {
        retireCancelled(id);
        finish(id, null);
      };
      if (!frame.error) retire();
      // The original response can still arrive after an unsuccessful cancel.
      else if (!cancelTimers.has(id)) cancelTimers.set(id, setTimeout(retire, 1500).unref());
      return true;
    }
    if (privateFrame(frame, recentlyCancelled)) return true;
    if (!privateFrame(frame, activeRequests)) {
      observe(frame);
      return false;
    }
    if (frame.method) {
      const job = pending.get(frame.params.requestId);
      if (job) job.deltaSeen = true;
    }
    if (!frame.method) {
      // The original response can also arrive before the cancel ack.
      if (activeRequests.get(frame.id) === "cancelling") retireCancelled(frame.id);
      else activeRequests.delete(frame.id);
      deferred.delete(frame.id);
      sampleResult(frame);
    }
    return true;
  } catch { invalidateAll(); return false; }
}
// Keep original buffers, including CRLF, malformed UTF-8 and trailing fragments.
let banner = "", tailLen = 0, bypass = false, jsonStarted = false;
const tailChunks = [];
function flushTail(stream) {
  for (const part of tailChunks) stream.push(part);
  tailChunks.length = tailLen = 0;
}
const tap = new Transform({
  transform(chunk, encoding, done) {
    if (!codex) {
      if (!port) {
        const text = banner + chunk.toString();
        port = /server listening on http:\/\/127\.0\.0\.1:(\d+)\s/.exec(text)?.[1];
        banner = text.slice(-128);
      }
      return done(null, chunk);
    }
    let start = 0;
    while (start < chunk.length) {
      const end = chunk.indexOf(10, start);
      const part = chunk.subarray(start, end < 0 ? chunk.length : end + 1);
      if (!bypass && !jsonStarted) {
        const first = part.find(byte => byte !== 32 && byte !== 9 && byte !== 13 && byte !== 10);
        jsonStarted = first === 123;
        if (first !== undefined && !jsonStarted) bypass = true;
        if (bypass) { invalidateAll(); flushTail(this); }
      }
      if (!bypass && tailLen + part.length > 8388608) {
        invalidateAll();
        bypass = true;
        flushTail(this);
      }
      if (bypass) this.push(part);
      else if (end < 0) {
        tailChunks.push(part);
        tailLen += part.length;
      } else {
        const line = tailLen ? Buffer.concat([...tailChunks, part], tailLen + part.length) : part;
        tailChunks.length = tailLen = 0;
        if (!consume(line)) this.push(line);
      }
      if (end < 0) break;
      bypass = jsonStarted = false;
      start = end + 1;
    }
    done();
  },
  flush(done) { flushTail(this); done(); }
});
child.stdout.pipe(tap).pipe(process.stdout);
`;
}
