import { spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
import { homedir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import {
  chmod,
  stat,
  lstat,
  mkdir,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { createServer, connect, type Socket } from "node:net";
import { delimiter, isAbsolute, join } from "node:path";
import { once } from "node:events";
import { normalizeOutcome, type PredictionOutcome as Reply } from "../adapters/types.ts";
import { buildBridgeScript } from "./cli.ts";

const probe = [
  "if (!process.versions.electron && process.versions.node &&",
  "Number(process.versions.node.split('.')[0]) >= 18 &&",
  "typeof fetch === 'function' && typeof AbortController === 'function')",
  "process.stdout.write('ok')",
].join(" ");

export function nodeCandidates(electron = !!process.versions.electron) {
  const paths = (process.env.PATH ?? "").split(delimiter).filter(isAbsolute);
  const name = process.platform === "win32" ? "node.exe" : "node";
  return new Set([
    ...(electron ? [] : [process.execPath]),
    ...paths.map((path) => join(path, name)),
    ...[
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/usr/bin",
      join(homedir(), ".vite-plus/bin"),
      join(homedir(), ".local/share/mise/shims"),
    ]
      .filter(isAbsolute)
      .map((path) => join(path, name)),
  ]);
}

async function verifyNode(path: string, signal: AbortSignal) {
  if (!(await stat(path)).isFile() || signal.aborted) return false;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawnProcess(path, ["-e", probe], { env, stdio: "pipe" });
  const stop = () => void terminateProcess(child).catch(() => {});
  const timer = setTimeout(stop, 1000);
  signal.addEventListener("abort", stop, { once: true });
  try {
    let output = "";
    child.stdin.on("error", stop);
    child.stdin.end();
    child.stderr.resume();
    child.stdout.on("data", (chunk) => {
      if (output.length <= 2) output += chunk;
    });
    const [code] = await once(child, "close");
    return !signal.aborted && code === 0 && output === "ok";
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

// Share a single probe across concurrent opens, including a failed lookup.
export function nodeResolver(
  signal: AbortSignal,
  candidates = nodeCandidates(),
) {
  let result: Promise<string | undefined> | undefined;
  async function search() {
    for (const path of candidates) {
      if (signal.aborted) return;
      if (await verifyNode(path, signal).catch(() => false)) return path;
    }
  }
  return () => (result ??= search());
}

// A bare Windows command can resolve to an npm .cmd shim. The wrapper
// launches directly without cmd.exe, so leave script launches to Paseo.
export async function canWrapCommand(
  command: string,
  env: NodeJS.ProcessEnv,
  platform = process.platform,
) {
  if (platform !== "win32") return true;
  if (/\.(cmd|bat)$/i.test(command)) return false;
  const paths = isAbsolute(command)
    ? [command]
    : (env.PATH ?? "")
        .split(";")
        .filter(isAbsolute)
        .map((dir) => join(dir, command));
  const extensions = /\.exe$/i.test(command)
    ? [""]
    : (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";");
  for (const path of paths) {
    for (const ext of extensions) {
      const file = path + ext;
      if (
        await stat(file).then(
          (s) => s.isFile(),
          () => false,
        )
      )
        return /\.(exe|com)$/i.test(file);
    }
  }
  return false;
}

const hash = (s: string) =>
  createHash("sha256").update(s).digest("hex").slice(0, 12);
export async function materialize(dir: string) {
  if (!isAbsolute(dir)) throw Error("invalid_home");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stat = await lstat(dir);
  if (!stat.isDirectory() || (process.getuid && stat.uid !== process.getuid()))
    throw Error("invalid_owner");
  if (process.getuid) await chmod(dir, 0o700);
  const source = buildBridgeScript();
  const file = join(dir, "bridge-" + hash(source) + ".mjs");
  const temp = file + "." + randomUUID();
  try {
    await writeFile(temp, source, { flag: "wx", mode: 0o600 });
    await rename(temp, file);
    return file;
  } finally {
    await unlink(temp).catch(() => {});
  }
}

async function clearStale(path: string) {
  const info = await lstat(path).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "ENOENT") throw err;
  });
  if (!info) return;
  if (!info.isSocket() || info.uid !== process.getuid?.())
    throw Error("unsafe_socket");
  const probe = connect(path);
  try {
    await once(probe, "connect");
    throw Error("already_running");
  } catch (err) {
    if (
      (err as NodeJS.ErrnoException).code !== "ECONNREFUSED" ||
      (await lstat(path)).ino !== info.ino
    )
      throw err;
    await unlink(path);
  } finally {
    probe.destroy();
  }
}

const lost: Reply = { kind: "unavailable", cause: "transport_lost", spent: "unknown" };
export type Bridge = Awaited<ReturnType<typeof startBridge>>;
export async function startBridge(dir: string) {
  const script = await materialize(dir);
  const windows = process.platform === "win32";
  const address = windows
    ? "\\\\.\\pipe\\paseo-next-turn-" + hash(dir)
    : join(dir, "bridge.sock");
  if (!windows) {
    if (Buffer.byteLength(address) > 103) throw Error("socket_path_too_long");
    await clearStale(address);
  }
  const sockets = new Set<Socket>();
  const agents = new Map<string, { socket: Socket; proto: number }>();
  const bridgeDown = new Set<string>();
  const mismatchCount = new Map<string, number>();
  function connected(base: string, key: string) {
    const entry = agents.get(key);
    return entry?.socket.writable && !bridgeDown.has(key) &&
      entry.proto >= (base === "codex" ? 2 : 1) ? entry.socket : undefined;
  }
  const pending = new Map<
    string,
    { socket: Socket; finish: (reply: Reply) => void }
  >();
  const server = createServer((socket) => {
    sockets.add(socket);
    let key = "",
      buf = "";
    socket.setEncoding("utf8");
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      sockets.delete(socket);
      if (agents.get(key)?.socket === socket) {
        agents.delete(key);
        bridgeDown.delete(key);
        mismatchCount.delete(key);
      }
      for (const job of pending.values())
        if (job.socket === socket) job.finish(lost);
    });
    socket.on("data", (chunk) => {
      buf += chunk;
      let end;
      while ((end = buf.indexOf("\n")) >= 0) {
        try {
          const packet = JSON.parse(buf.slice(0, end));
          buf = buf.slice(end + 1);
          if (
            !key &&
            packet.type === "hello" &&
            typeof packet.agent === "string" &&
            ["codex", "opencode"].includes(packet.base)
          ) {
            key = packet.base + ":" + packet.agent;
            agents.set(key, { socket, proto: Number.isSafeInteger(packet.proto) ? packet.proto : 1 });
            bridgeDown.delete(key);
            mismatchCount.delete(key);
          } else {
            const job = pending.get(packet.id);
            // Older wrappers return a result without a type discriminator.
            const result =
              packet.type === "result" ||
              (packet.type === undefined &&
                ("text" in packet || "error" in packet));
            if (
              job?.socket === socket &&
              (result || packet.type === "cancelled")
            ) {
              if (packet.type === "cancelled") {
                job.finish(lost);
                continue;
              }
              let reply: Reply;
              if (packet.error === "rate_limit" || packet.outcome === "rate_limit") {
                const ms = packet.retryAfterMs;
                reply = normalizeOutcome({ retryAfterMs: Number.isSafeInteger(ms) && ms >= 0 ? ms : 300000 });
              } else if (packet.outcome === "unavailable") {
                const { cause, spent } = packet;
                reply = { kind: "unavailable", cause, spent:
                  spent === "none" && ["not_connected", "no_turn_anchor", "legacy_wrapper",
                    "backpressure", "protocol_error", "stale_turn"].includes(cause) ? "none" : "unknown" };
              } else {
                reply = normalizeOutcome(typeof packet.text === "string" ? packet.text : null);
              }
              if (agents.get(key)?.socket === socket) {
                if (reply.kind === "unavailable" && reply.cause === "protocol_error" && packet.latch === true)
                  bridgeDown.add(key);
                if (reply.kind === "unavailable" && reply.cause === "stale_turn" && packet.anchorMismatch === true) {
                  const count = (mismatchCount.get(key) ?? 0) + 1;
                  mismatchCount.set(key, count);
                  if (count >= 3) bridgeDown.add(key);
                } else if (reply.kind === "suggestion" || reply.kind === "empty") {
                  mismatchCount.delete(key);
                }
              }
              job.finish(reply);
            }
          }
        } catch {
          socket.destroy();
          return;
        }
      }
      if (buf.length > 65536) socket.destroy();
    });
  });
  server.listen(address);
  await once(server, "listening");
  async function dispose() {
    for (const socket of sockets) socket.destroy();
    for (const job of pending.values()) job.finish(lost);
    agents.clear();
    await new Promise<void>((done) => server.close(() => done()));
  }
  try {
    if (!windows) await chmod(address, 0o600);
  } catch (err) {
    await dispose();
    throw err;
  }
  return {
    script,
    address,
    dispose,
    has: (base: string, agent: string) =>
      !!connected(base, base + ":" + agent),
    predict(
      base: string,
      agent: string,
      sessionId: string,
      metadata: { lastAssistantMessageId?: string | null } | undefined,
      prompt: string,
      signal: AbortSignal,
    ) {
      return new Promise<Reply>((resolve) => {
        const key = base + ":" + agent;
        const socket = connected(base, key);
        if (!socket || signal.aborted || !sessionId)
          return resolve({ kind: "unavailable", cause: agents.get(key)?.proto === 1 && base === "codex"
            ? "legacy_wrapper" : "not_connected", spent: "none" });
        const token = metadata?.lastAssistantMessageId;
        const lastAssistantMessageId = typeof token === "string" && token.length <= 256 ? token : null;
        const id = "nt-" + randomUUID();
        let cancelTimer: ReturnType<typeof setTimeout> | undefined;
        function finish(reply: Reply) {
          if (!pending.delete(id)) return;
          clearTimeout(cancelTimer);
          signal.removeEventListener("abort", abort);
          resolve(signal.aborted ? lost : reply);
        }
        function abort() {
          // Keep the adapter's concurrency slot until the wrapper settles.
          // Pre-ack wrappers may remain silent after a cancellation.
          cancelTimer = setTimeout(() => finish(lost), 1500);
          if (socket?.writable)
            socket.write(JSON.stringify({ type: "cancel", id }) + "\n");
        }
        pending.set(id, { socket, finish });
        signal.addEventListener("abort", abort, { once: true });
        socket.write(
          JSON.stringify({ type: "predict", id, sessionId, lastAssistantMessageId, prompt }) +
            "\n",
        );
      });
    },
  };
}
