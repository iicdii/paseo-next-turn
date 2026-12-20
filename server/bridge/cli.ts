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
import { connect } from "node:net";
import { Transform } from "node:stream";
const privateFrame = ${privateFrame.toString()};
const env = { ...process.env };
const { PASEO_NEXT_TURN_SOCKET: address, PASEO_NEXT_TURN_AGENT: agent,
  PASEO_NEXT_TURN_BASE: base } = env;
for (const key of Object.keys(env)) if (key.startsWith("PASEO_NEXT_TURN_")) delete env[key];

const [command, ...args] = process.argv.slice(2);
const child = spawn(command, args, { env, stdio: ["pipe","pipe","inherit"] });
const codex = base === "codex";
let socket, timer, port, closed = false, delay = 100, partial = false;
const activeRequests = new Map();
const recentlyCancelled = new Set();
function retireCancelled(id) {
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
process.stdin.on("data", chunk => {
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
function finish(id, value, retryAfterMs) {
  const job = pending.get(id);
  if (!job) return;
  pending.delete(id);
  deferred.delete(id);
  const packet = job.cancelled ? {type:"cancelled", id} : retryAfterMs !== undefined
    ? {type:"result", id, error:"rate_limit", retryAfterMs}
    : {type:"result", id, text:typeof value === "string" && value.trim() ? value.trim() : null};
  if (socket?.writable) socket.write(JSON.stringify(packet) + "\n");
}
function cancel(id) {
  const job = pending.get(id);
  if (!job || job.cancelled) return;
  job.cancelled = true;
  if (codex) { deferred.add(id); flushCancels(); }
  else job.controller.abort();
}
async function handle({id, type, sessionId, turnId, prompt}) {
  if (type === "cancel") return cancel(id);
  if (type !== "predict" || !sessionId || !id.startsWith("nt-") || pending.has(id)) return;
  const controller = new AbortController();
  pending.set(id, {controller, turnId});
  try {
    if (codex) {
      if (activeRequests.size >= 64 || !turnId || !rpc(id, "thread/sample", {threadId:sessionId, expectedTurnId:turnId,
          prompt, effort:"low", disableMcp:true})) return finish(id, null);
      return;
    }
    const pw = process.env.OPENCODE_PASSWORD;
    if (!port || !pw) return finish(id, null);
    const response = await fetch("http://127.0.0.1:" + port + "/api/session/" +
      encodeURIComponent(sessionId) + "/generate", {
      method:"POST", redirect:"error", signal:controller.signal,
      headers:{"Content-Type":"application/json", Authorization:"Basic " + Buffer.from("opencode:" + pw).toString("base64")},
      body:JSON.stringify({prompt})
    });
    if (response.status !== 200) {
      const retry = response.status === 429 ? retryMs(response.headers.get("Retry-After")) : undefined;
      void response.body?.cancel().catch(() => {});
      return finish(id, null, retry);
    }
    finish(id, (await response.json()).data?.text);
  } catch { finish(id, null); }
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
    socket.write(JSON.stringify({type:"hello", agent, base}) + "\n");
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
    const frame = JSON.parse(line.toString("utf8"));
    if (!frame.method && typeof frame.id === "string" && frame.id.startsWith("nt-c-")) {
      const id = "nt-" + frame.id.slice(5);
      if (recentlyCancelled.has(id)) return true;
      if (activeRequests.get(id) !== "cancelling") return false;
      if (!frame.error) {
        retireCancelled(id);
        finish(id, null);
      }
      return true;
    }
    if (privateFrame(frame, recentlyCancelled)) return true;
    if (!privateFrame(frame, activeRequests)) return false;
    if (!frame.method) {
      // The original response can also arrive before the cancel ack.
      if (activeRequests.get(frame.id) === "cancelling") retireCancelled(frame.id);
      else activeRequests.delete(frame.id);
      const expected = pending.get(frame.id)?.turnId;
      const text = frame.result?.sourceTurnId === expected ? frame.result?.text : null;
      if (frame.error) finish(frame.id, null, codexLimit(frame.error));
      else finish(frame.id, text);
    }
    return true;
  } catch { return false; }
}
// Keep original buffers, including CRLF, malformed UTF-8 and trailing fragments.
let tail = Buffer.alloc(0), bypass = false;
const tap = new Transform({
  transform(chunk, encoding, done) {
    if (!codex) {
      if (!port) {
        const text = tail.toString() + chunk.toString();
        port = /server listening on http:\/\/127\.0\.0\.1:(\d+)\s/.exec(text)?.[1];
        tail = Buffer.from(text.slice(-128));
      }
      return done(null, chunk);
    }
    let start = 0, end;
    while ((end = chunk.indexOf(10, start)) >= 0) {
      const part = chunk.subarray(start, end+1);
      const line = tail.length ? Buffer.concat([tail,part]) : part;
      if (bypass || !consume(line)) this.push(line);
      tail = Buffer.alloc(0);
      bypass = false;
      start = end+1;
    }
    if (start < chunk.length) {
      tail = Buffer.concat([tail,chunk.subarray(start)]);
      if (bypass || tail.length > 8388608 || !/^\s*(?:\{|$)/.test(tail.subarray(0,64).toString())) {
        bypass = true;
        this.push(tail);
        tail = Buffer.alloc(0);
      }
    }
    done();
  },
  flush(done) { if (codex && tail.length) this.push(tail); done(); }
});
child.stdout.pipe(tap).pipe(process.stdout);
`;
}
