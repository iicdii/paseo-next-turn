import { mkdir, readFile, writeFile, unlink, readdir } from "node:fs/promises";
import type { Api } from "./route.ts";
import { join } from "node:path";
import { spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
function singleMatch(preview: string, id: string) {
  const ids = preview.match(/\b[a-f\d-]{36}\b/gi);
  if (ids?.length !== 1 || ids[0] !== id) return false;
  const summary = preview.replace(id, "");
  if (
    summary.match(/\bmatched\b/gi)?.length !== 1 ||
    !/^[ \t]*Matched[ \t]+1(?:[ \t]+conversation)?[ \t]*\r?$/m.test(summary) ||
    /\ball conversations\b|\d\s*\/\s*\d/i.test(summary)
  )
    return false;
  // Count labels may be separated from their values by a line break.
  const counts = summary.replace(/[:=]\s+(?=\d)/g, ": ");
  return counts
    .split(/\r?\n/)
    .every(
      (line) =>
        !/\b(?:matched|total|delet\w*|found|selected|conversations?|count|targets?)\b/i.test(
          line,
        ) ||
        (line.match(/\d+(?:[.,]\d+)*/g) ?? []).every((count) => count === "1"),
    );
}
async function run(args: string[], signal: AbortSignal) {
  if (signal.aborted) throw Error("cancelled");
  const child = spawnProcess("agy", ["conversations", "clean", ...args], {
    stdio: "pipe",
  });
  child.stdin.end();
  child.stderr.resume();
  let stdout = "";
  const stop = () => {
    void terminateProcess(child).catch(() => {});
  };
  const timeout = setTimeout(stop, 5000);
  signal.addEventListener("abort", stop);
  try {
    child.stdout.on("data", (b) => {
      if (stdout.length > 65536) stop();
      else stdout += b;
    });
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    if (code !== 0 || signal.aborted) throw Error("cleanup_failed");
    return stdout;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", stop);
  }
}
// The caller must enumerate every page, including archived agents, or reject.
export class Ledger {
  private dir: string;
  private signal = new AbortController();
  private active: () => Promise<ReadonlySet<string>>;
  private execute: typeof run;
  constructor(
    dataDir: string,
    active: () => Promise<ReadonlySet<string>>,
    execute = run,
  ) {
    this.dir = join(dataDir, "next-turn", "sessions");
    this.active = active;
    this.execute = execute;
  }
  async record(id: string) {
    if (!uuid.test(id)) throw Error("invalid_id");
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await writeFile(join(this.dir, id), id, { mode: 0o600, flag: "wx" });
  }
  async recover() {
    for (const id of await readdir(this.dir).catch(() => [])) {
      if (!uuid.test(id) || this.signal.signal.aborted) continue;
      const path = join(this.dir, id);
      try {
        const safe = async () =>
          (await readFile(path, "utf8")) === id &&
          !(await this.active()).has(id);
        if (!(await safe())) continue;
        const preview = await this.execute(
          ["--dry-run", id],
          this.signal.signal,
        );
        if (
          !singleMatch(preview, id) ||
          !(await safe()) ||
          this.signal.signal.aborted
        )
          continue;
        await this.execute(["-y", id], this.signal.signal);
        await unlink(path);
      } catch {
        /* Retain the record for the next recovery. */
      }
    }
  }
  dispose() {
    this.signal.abort();
  }
}

export async function registeredSessions(api: Api, signal?: AbortSignal) {
  const result = new Set<string>();
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const { entries, pageInfo } = await api.agents.list({
      filter: {
        includeArchived: true,
        includeInternal: true,
        includeBackground: true,
        excludeSubagents: false,
      },
      includeBackground: true,
      page: { limit: 100, cursor },
      signal,
    });
    for (const { agent } of entries) {
      const id = agent.runtimeInfo?.sessionId;
      if (id) result.add(id.toLowerCase());
    }
    if (!pageInfo.hasMore) break;
    if (!pageInfo.nextCursor || seen.has(pageInfo.nextCursor))
      throw Error("incomplete_agent_list");
    cursor = pageInfo.nextCursor;
    seen.add(cursor);
  } while (cursor);
  return result;
}
