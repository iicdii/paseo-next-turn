import { spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
import type { PredictionAdapter, PredictionInput } from "./types.ts";
import { lstat, mkdir, readdir } from "node:fs/promises";
import { canHelp } from "../route.ts";
import { join } from "node:path";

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
    signal: AbortSignal,
  ) {
    await mkdir(cwd, { recursive: true, mode: 0o700 });
    if (!(await lstat(cwd)).isDirectory() || (await readdir(cwd)).length)
      return null;
    const { command = base, env } = input.route!.launch();
    const cmd = typeof command === "string" ? command : command[0];
    return predict(input, model, async (args, stdin, read) => {
      if (signal.aborted || (input.canStart && !input.canStart())) return null;
      const child = runner.spawnProcess(cmd, args, cwd, {
        ...process.env,
        ...env,
      });
      let stdout = "",
        stderr = "";
      let stopping = false;
      const stop = () => {
        if (stopping) return;
        stopping = true;
        void runner.terminateProcess(child).catch(() => {});
      };
      const done = new Promise<number | null>((resolve, reject) => {
        child.once("error", reject);
        child.once("close", resolve);
      });
      signal.addEventListener("abort", stop, { once: true });
      child.stdout.setEncoding("utf8").on("data", (chunk) => {
        stdout = (stdout + chunk).slice(-65536);
      });
      child.stderr.setEncoding("utf8").on("data", (chunk) => {
        stderr = (stderr + chunk).slice(-65536);
      });
      child.stdin.on("error", stop);
      try {
        child.stdin.end(stdin);
        const code = await done;
        if (signal.aborted) return null;
        // A successful JSON usage counter can itself be 429.
        const diagnostic =
          code !== 0 || /"is_error"\s*:\s*true/.test(stdout)
            ? stderr + "\n" + stdout
            : stderr;
        const retry = /retry-after["'\s:=]+(\d+)/i.exec(diagnostic);
        if (retry || /\b429\b|retry-after/i.test(diagnostic))
          return { retryAfterMs: retry ? Number(retry[1]) * 1000 : 300000 };
        return code === 0 ? await read(stdout) : null;
      } finally {
        signal.removeEventListener("abort", stop);
      }
    });
  }
  return {
    tier: 3,
    timeoutMs: 6500,
    available: (route) =>
      route.base === base && canHelp(route) && !running.has(route.profile),
    async predict(input) {
      const { route, profile } = input;
      const controller = new AbortController();
      const abort = () => controller.abort();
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
        return null;
      controllers.add(controller);
      input.signal.addEventListener("abort", abort, { once: true });
      const task = execute(input, route.model, controller.signal);
      running.set(profile, task);
      try {
        return await task;
      } catch {
        return null;
      } finally {
        running.delete(profile);
        controllers.delete(controller);
        input.signal.removeEventListener("abort", abort);
      }
    },
    async dispose() {
      disposed = true;
      for (const c of controllers) c.abort();
      await Promise.allSettled(running.values());
    },
  };
}
