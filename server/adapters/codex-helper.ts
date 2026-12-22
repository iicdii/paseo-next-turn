import { helper, defaultRunner } from "./helper.ts";
import { promptFor } from "./in-session-bridge.ts";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { writeFile, readFile, unlink } from "node:fs/promises";

function parseCodexEvents(stdout: string) {
  let text: string | null = null;
  let status: number | undefined;
  const end = stdout.lastIndexOf("\n");
  if (end < 0) return { text, status };
  for (const line of stdout.slice(0, end).split("\n")) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line);
      if (
        event.type === "item.completed" &&
        event.item?.type === "agent_message" &&
        typeof event.item.text === "string"
      ) {
        const candidate = event.item.text.trim();
        if (candidate) text = candidate;
      } else if (event.type === "turn.completed") {
        status = 0;
      } else if (event.type === "turn.failed" || event.type === "error") {
        status = 1;
      }
    } catch {}
  }
  return { text, status };
}

export function codexHelper(dir: string, runner = defaultRunner) {
  return helper("codex", dir, runner, async (input, model, run) => {
    const outFile = join(dir, "last-" + randomUUID());
    await writeFile(outFile, "", { flag: "wx", mode: 0o600 });
    let cleanupOwned = false;
    const removeOutFile = () => unlink(outFile).catch(() => {});
    try {
      const args = [
        "exec",
        "--json",
        "--ephemeral",
        "--ignore-user-config",
        "--ignore-rules",
        "--skip-git-repo-check",
        "--sandbox",
        "read-only",
        "--output-last-message",
        outFile,
        "--disable",
        "shell_tool",
        "--disable",
        "apps",
        "--disable",
        "plugins",
        "--disable",
        "multi_agent",
        "--disable",
        "multi_agent_v2",
        "-c",
        'web_search="disabled"',
        "-c",
        "mcp_servers={}",
        "-c",
        'model_reasoning_effort="low"',
        "-c",
        "notify=[]",
        "--model",
        model,
        "-",
      ];
      return await run(
        args,
        promptFor(input) + "\n" + input.context,
        async (stdout) =>
          parseCodexEvents(stdout).text ??
          ((await readFile(outFile, "utf8").catch(() => "")).trim() || null),
        {
          earlyExit: (stdout) => parseCodexEvents(stdout).status,
          onSpawned: () => {
            cleanupOwned = true;
          },
          onSettled: () => removeOutFile(),
        },
      );
    } finally {
      if (!cleanupOwned) await removeOutFile();
    }
  });
}
