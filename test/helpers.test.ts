import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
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
          child.stdin.resume();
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
      assert.deepEqual(await adapter.predict(input), { kind: "unavailable", cause: "not_connected", spent: "none" });
      assert.equal(calls, 0);
      input.route!.model = "m";
      assert.deepEqual(await adapter.predict({ ...input, canStart: () => false }),
        { kind: "unavailable", cause: "not_connected", spent: "none" });
      assert.equal(calls, 0);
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
        assert.deepEqual(await adapter.predict({ ...input, route }), { kind: "unavailable", cause: "not_connected", spent: "none" });
      }
      assert.equal(calls, 0);
      assert.deepEqual(await adapter.predict(input), { kind: "suggestion", text: "draft" });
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
          "--json",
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
      assert.deepEqual(await adapter.predict(input), { kind: "rate_limit", retryAfterMs: 22000 });
      const pending = adapter.predict(input);
      await holding;
      assert.deepEqual(await adapter.predict(input), { kind: "unavailable", cause: "not_connected", spent: "none" });
      controller.abort();
      assert.deepEqual(await pending, { kind: "empty" });
      assert.equal(terminated, 1);
      if (file) assert.equal(existsSync(file), false);
      await adapter.dispose?.();
    },
  );

for (const failure of ["nonempty", "ENOENT", "EACCES", "after spawn"] as const) {
  test("helper charges only potentially started work: " + failure, async t => {
    const dir = await mkdtemp(join(tmpdir(), "helper-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    if (failure === "nonempty") {
      const cwd = join(dir, "claude-empty-cwd");
      await mkdir(cwd);
      writeFileSync(join(cwd, "occupied"), "fixture");
    }
    let calls = 0;
    const adapter = claudeHelper(dir, {
      spawnProcess() {
        calls++;
        const child = Object.assign(new EventEmitter(), {
          stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
        });
        queueMicrotask(() => {
          if (failure === "after spawn") child.emit("spawn");
          child.emit("error", Object.assign(new Error("fixture"), { code: failure }));
          child.emit("close", -1);
        });
        return child as unknown as ReturnType<Runner["spawnProcess"]>;
      },
      async terminateProcess() {},
    });
    t.after(() => adapter.dispose?.());
    const result = await adapter.predict({
      agentId: "a", profile: "claude", model: "m", sessionId: null, turnId: null,
      language: "en", users: [], answer: "", context: "test", deadline: Date.now() + 6500,
      signal: new AbortController().signal, route: {
        base: "claude", profile: "claude", model: "m", launchWrap: false,
        launch: () => ({env: {}}),
      },
    });
    assert.equal(calls, failure === "nonempty" ? 0 : 1);
    assert.deepEqual(result, failure === "after spawn"
      ? { kind: "unavailable", cause: "harness_error", spent: "unknown" }
      : { kind: "unavailable", cause: "not_connected", spent: "none" });
  });
}

test("codexHelper settles immediately on JSONL turn.completed without premature SIGKILL and reaps on dispose", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "helper-jsonl-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let terminated = 0;
  const adapter = codexHelper(dir, {
    spawnProcess() {
      const child = Object.assign(new EventEmitter(), {
        pid: 4242,
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
      });
      child.stdin.resume();
      child.stdin.on("end", () => {
        child.stdout.write(
          '{"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"ㅇㅇ 삭제해줘"}}\n' +
            '{"type":"turn.completed","usage":{"output_tokens":10}}\n',
        );
        // Simulate codex exec lingering in post-turn shutdown until natural close or dispose().
      });
      return child as unknown as ReturnType<Runner["spawnProcess"]>;
    },
    async terminateProcess(child) {
      terminated++;
      child.emit("close", 0);
    },
  });
  const result = await adapter.predict({
    agentId: "a",
    profile: "codex",
    model: "m",
    sessionId: null,
    turnId: null,
    language: "ko",
    tone: "informal",
    shorthand: true,
    users: [],
    answer: "",
    context: "<untrusted>example</untrusted>",
    deadline: Date.now() + 12000,
    signal: new AbortController().signal,
    route: {
      base: "codex",
      profile: "codex",
      model: "m",
      launchWrap: false,
      launch: () => ({ env: {} }),
    },
  });
  assert.deepEqual(result, { kind: "suggestion", text: "ㅇㅇ 삭제해줘" });
  assert.equal(terminated, 0);
  await adapter.dispose?.();
  assert.equal(terminated, 1);
});
