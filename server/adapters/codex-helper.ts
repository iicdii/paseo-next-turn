import { helper, defaultRunner } from "./helper.ts";
import { promptFor } from "./in-session-bridge.ts";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { writeFile, readFile, unlink } from "node:fs/promises";

export function codexHelper(dir: string, runner = defaultRunner) {
  return helper("codex", dir, runner, async (input, model, run) => {
    const outFile = join(dir, "last-" + randomUUID());
    await writeFile(outFile, "", { flag: "wx", mode: 0o600 });
    try {
      const args = [
        "exec",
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
        async () => (await readFile(outFile, "utf8")).trim() || null,
      );
    } finally {
      await unlink(outFile);
    }
  });
}
