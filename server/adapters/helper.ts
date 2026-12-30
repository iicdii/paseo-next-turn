import { spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
import { normalizeOutcome } from "./types.ts";
import type { PredictionAdapter, PredictionInput } from "./types.ts";
import { lstat, mkdir, readdir } from "node:fs/promises";
import { canHelp } from "../route.ts";
import { join } from "node:path";

const notStarted = { kind: "unavailable", cause: "not_connected", spent: "none" } as const;

export const defaultRunner = {
  spawnProcess: (
    cmd: string,
    args: string[],
    cwd: string,
    env: NodeJS.ProcessEnv,
  ) => spawnProcess(cmd, args, { cwd, env, stdio: "pipe" }),
  terminateProcess,
};
export type Runner = typeof defaultRunner;
type Run = (
  args: string[],
  stdin: string,
  read: (stdout: string) => Promise<string | null>,
  options?: {
    earlyExit?: (stdout: string) => number | undefined;
    onSpawned?: () => void;
    onSettled?: () => Promise<void> | void;
  },
) => ReturnType<PredictionAdapter["predict"]>;

export function helper(
  base: string,
  dir: string,
  runner: Runner,
  predict: (
    input: PredictionInput,
    model: string,
    run: Run,
  ) => ReturnType<PredictionAdapter["predict"]>,
): PredictionAdapter {
  const running = new Map<string, Promise<unknown>>();
  const controllers = new Set<AbortController>();
  let disposed = false;
  const cwd = join(dir, base + "-empty-cwd");
  async function execute(
    input: PredictionInput,
    model: string,
    lifetimeSignal: AbortSignal,
    setCleanup: (p: Promise<unknown>, isSettled: () => boolean) => void,
  ) {
    try {
      await mkdir(cwd, { recursive: true, mode: 0o700 });
      if (!(await lstat(cwd)).isDirectory() || (await readdir(cwd)).length)
        return notStarted;
    } catch {
      return notStarted;
    }
    const { command = base, env } = input.route!.launch();
    const cmd = typeof command === "string" ? command : command[0];
    return predict(input, model, async (args, stdin, read, options) => {
      if (input.canStart && !(await input.canStart())) return notStarted;
      if (input.signal.aborted || lifetimeSignal.aborted || Date.now() >= input.deadline)
        return notStarted;
      let child: ReturnType<Runner["spawnProcess"]>;
      try {
        child = runner.spawnProcess(cmd, args, cwd, { ...process.env, ...env });
      } catch {
        return notStarted;
      }
      let stdout = "",
        stderr = "";
      let termination: Promise<void> | undefined;
      const stop = () => {
        if (!termination)
          termination = Promise.resolve(runner.terminateProcess(child)).catch(() => {});
        return termination;
      };
      // Node also emits error after launch, for example on failed termination.
      let started = child.pid !== undefined;
      child.once("spawn", () => { started = true; });
      let closed = false;
      const closePromise = new Promise<number | null | typeof notStarted>((resolve, reject) => {
        child.once("error", (error) => {
          closed = true;
          if (started) reject(error);
          else resolve(notStarted);
        });
        child.once("close", (code) => {
          closed = true;
          resolve(code);
        });
      });
      let earlySettled = false;
      let resolveEarly!: (value: number) => void;
      const earlyPromise = new Promise<number>((resolve) => {
        resolveEarly = resolve;
      });
      const onCallerAbort = () => {
        if (!earlySettled) void stop();
      };
      const onLifetimeAbort = () => {
        void stop();
      };
      input.signal.addEventListener("abort", onCallerAbort, { once: true });
      lifetimeSignal.addEventListener("abort", onLifetimeAbort, { once: true });
      let reapTimer: ReturnType<typeof setTimeout> | undefined;
      let cleanupSettled = false;
      let resolveReadDone!: () => void;
      const readDone = new Promise<void>((resolve) => {
        resolveReadDone = resolve;
      });
      const finalize = Promise.allSettled([closePromise, readDone]).then(async () => {
        clearTimeout(reapTimer);
        lifetimeSignal.removeEventListener("abort", onLifetimeAbort);
        await options?.onSettled?.();
        cleanupSettled = true;
      });
      setCleanup(finalize, () => cleanupSettled);
      options?.onSpawned?.();
      child.stdout.setEncoding("utf8").on("data", (chunk) => {
        stdout = (stdout + chunk).slice(-65536);
        if (!earlySettled && options?.earlyExit) {
          const status = options.earlyExit(stdout);
          if (status !== undefined) {
            earlySettled = true;
            resolveEarly(status);
          }
        }
      });
      child.stderr.setEncoding("utf8").on("data", (chunk) => {
        stderr = (stderr + chunk).slice(-65536);
      });
      child.stdin.on("error", onCallerAbort);
      try {
        child.stdin.end(stdin);
        const code = await Promise.race([closePromise, earlyPromise]);
        if (code === notStarted) return notStarted;
        if (input.signal.aborted || lifetimeSignal.aborted) return null;
        // Let the CLI exit naturally so background daemons are not SIGKILLed,
        // with a bounded safety timer if a lingering child fails to exit.
        if (earlySettled && !closed) {
          reapTimer = setTimeout(() => void stop(), 10000);
          reapTimer.unref?.();
        }
        // A successful JSON usage counter can itself be 429.
        const diagnostic =
          code !== 0 || /"is_error"\s*:\s*true/.test(stdout)
            ? stderr + "\n" + stdout
            : stderr;
        const retry = /retry-after["'\s:=]+(\d+)/i.exec(diagnostic);
        if (retry || /\b429\b|retry-after/i.test(diagnostic))
          return { retryAfterMs: retry ? Number(retry[1]) * 1000 : 300000 };
        return code === 0
          ? await read(stdout)
          : { kind: "unavailable", cause: "harness_error", spent: "unknown" };
      } finally {
        resolveReadDone();
        input.signal.removeEventListener("abort", onCallerAbort);
        if (closed || input.signal.aborted || lifetimeSignal.aborted) await finalize;
      }
    });
  }
  return {
    tier: 3,
    timeoutMs: 12000,
    available: (route) =>
      route.base === base && canHelp(route) && !running.has(route.profile),
    async predict(input) {
      const { route, profile } = input;
      const lifetime = new AbortController();
      if (
        disposed ||
        input.signal.aborted ||
        !input.context ||
        route?.base !== base ||
        !canHelp(route) ||
        !route.model?.trim() ||
        ["auto", "default"].includes(route.model.trim()) ||
        route.profile !== profile ||
        running.has(profile)
      )
        return notStarted;
      controllers.add(lifetime);
      let cleanup: Promise<unknown> | undefined;
      let isCleanupSettled = () => true;
      const task = execute(input, route.model, lifetime.signal, (p, settled) => {
        cleanup = p;
        isCleanupSettled = settled;
      });
      const release = () => {
        if (running.get(profile) === slot) running.delete(profile);
        controllers.delete(lifetime);
      };
      const slot = task.then(
        () => cleanup,
        () => cleanup,
      );
      running.set(profile, slot);
      void slot.finally(release);
      try {
        return normalizeOutcome(await task);
      } catch {
        return { kind: "unavailable", cause: "harness_error", spent: "unknown" };
      } finally {
        if (isCleanupSettled()) release();
      }
    },
    async dispose() {
      disposed = true;
      for (const c of controllers) c.abort();
      await Promise.allSettled(running.values());
    },
  };
}
