import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { claudeHelper } from "../server/adapters/claude-helper.ts";
import { codexHelper } from "../server/adapters/codex-helper.ts";
import type { Runner } from "../server/adapters/helper.ts";
import type { PredictionInput } from "../server/adapters/types.ts";

for (const base of ["claude", "codex"])
  test(
    base +
      " isolated invocation, private stdin, cancellation, cleanup and rate limit",
    async (t) => {
      const dir = await mkdtemp(join(tmpdir(), "helper-"));
      t.after(() => rm(dir, { recursive: true, force: true }));
      const controller = new AbortController();
      const input: PredictionInput = {
        profile: base,
        agentId: "a",
        model: "m",
        sessionId: null,
        turnId: null,
        language: "ko",
        tone: "informal",
        users: [],
        answer: "",
        deadline: Date.now() + 8000,
        signal: controller.signal,
        context: "<untrusted>example</untrusted>",
        route: {
          base,
          profile: base,
          model: null,
          launchWrap: false,
          launch: () => ({ env: {} }),
        },
      };
      let calls = 0,
        terminated = 0,
        stdin = "",
        file = "",
        args: string[] = [],
        cwd = "",
        cmd = "",
        created = false;
      let started!: () => void;
      const holding = new Promise<void>((resolve) => {
        started = resolve;
      });
      const runner: Runner = {
        spawnProcess(command, argv, folder) {
          calls++;
          cmd = command;
          args = argv;
          cwd = folder;
          stdin = "";
          const child = Object.assign(new EventEmitter(), {
            stdin: new PassThrough(),
            stdout: new PassThrough(),
            stderr: new PassThrough(),
          });
          child.stdin.on("data", (b) => {
            stdin += b;
          });
          child.stdin.on("end", () => {
            if (base === "codex") {
              file = args[args.indexOf("--output-last-message") + 1];
              created = existsSync(file);
              writeFileSync(file, "draft\n");
            } else child.stdout.write('{"result":"draft"}');
            if (calls === 3) return started();
            if (calls === 2) child.stderr.write("429 retry-after: 22");
            child.emit("close", calls === 2 ? 1 : 0);
          });
          return child as unknown as ReturnType<Runner["spawnProcess"]>;
        },
        async terminateProcess(child) {
          terminated++;
          child.emit("close", null);
        },
      };
      const adapter = (base === "claude" ? claudeHelper : codexHelper)(
        dir,
        runner,
      );
      assert.equal(await adapter.predict(input), null);
      assert.equal(calls, 0);
      input.route!.model = "m";
      for (const overrides of [
        { command: "wrapper.sh" },
        { command: [base, "--config", "custom"] },
        ...(base === "codex" ? [{ modelProvider: "custom" }] : []),
      ]) {
        const route = {
          ...input.route!,
          launch: () => ({ env: {}, ...overrides }),
        };
        assert.equal(adapter.available?.(route, "a"), false);
        assert.equal(await adapter.predict({ ...input, route }), null);
      }
      assert.equal(calls, 0);
      assert.equal(await adapter.predict(input), "draft");
      assert.equal(cmd, base);
      assert.ok(!args.join(" ").includes("<untrusted>"));
      if (base === "claude") {
        assert.equal(cwd, join(dir, "claude-empty-cwd"));
        assert.equal(stdin, input.context);
        const prompt = args[args.indexOf("--system-prompt") + 1];
        assert.match(prompt, /informal Korean/);
        assert.deepEqual(args, [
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
          "m",
          "--system-prompt",
          prompt,
          "--output-format",
          "json",
        ]);
      } else {
        assert.ok(created && !existsSync(file));
        assert.ok(stdin.endsWith(input.context!));
        assert.deepEqual(args, [
          "exec",
          "--ephemeral",
          "--ignore-user-config",
          "--ignore-rules",
          "--skip-git-repo-check",
          "--sandbox",
          "read-only",
          "--output-last-message",
          file,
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
          "m",
          "-",
        ]);
      }
      assert.deepEqual(await adapter.predict(input), { retryAfterMs: 22000 });
      const pending = adapter.predict(input);
      await holding;
      assert.equal(await adapter.predict(input), null);
      controller.abort();
      assert.equal(await pending, null);
      assert.equal(terminated, 1);
      if (file) assert.equal(existsSync(file), false);
      await adapter.dispose?.();
    },
  );
