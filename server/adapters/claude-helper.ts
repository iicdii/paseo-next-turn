import { helper, defaultRunner } from "./helper.ts";
import { promptFor } from "./in-session-bridge.ts";

export function claudeHelper(dir: string, runner = defaultRunner) {
  return helper("claude", dir, runner, async (input, model, run) => {
    const args = [
      "-p",
      "--no-session-persistence",
      "--safe-mode",
      "--tools",
      "",
      "--strict-mcp-config",
      "--permission-prompts",
      "none",
      "--effort",
      "low",
      "--model",
      model,
      "--system-prompt",
      promptFor(input),
      "--output-format",
      "json",
    ];
    return run(args, input.context!, async (stdout) => {
      const data = JSON.parse(stdout);
      return !data.is_error && typeof data.result === "string"
        ? data.result.trim() || null
        : null;
    });
  });
}
