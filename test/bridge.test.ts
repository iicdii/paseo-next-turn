import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { connect } from "node:net";
import { createInterface } from "node:readline";
import { Coordinator } from "../server/coordinator.ts";
import type { Api } from "../server/route.ts";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import {
  canWrapCommand,
  nodeResolver,
  startBridge,
} from "../server/bridge/ipc.ts";
import contribute from "../index.server.ts";
import { nextTurnSettings } from "../shared/contracts.ts";
import type {
  PluginServerContext,
  PluginSessionOpenRequest,
} from "@getpaseo/plugin/server";
import { inSessionBridge } from "../server/adapters/in-session-bridge.ts";

async function until(check: () => boolean) {
  for (let i = 0; i < 300; i++) {
    if (check()) return;
    await wait(10);
  }
  assert.fail("bridge timeout");
}
async function directory(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "nt-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
async function fixture(
  t: TestContext,
  base: string,
  code: string,
  electronEnv?: string,
  nodeArgs: string[] = [],
) {
  const dir = await directory(t);
  let bridge = await startBridge(dir);
  t.after(() => bridge.dispose());
  if (process.platform !== "win32") {
    for (const path of [bridge.script, bridge.address])
      assert.equal((await stat(path)).mode & 0o777, 0o600);
  }
  const child = spawn(
    process.execPath,
    [...nodeArgs, bridge.script, process.execPath, "-e", code],
    {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: electronEnv,
        PASEO_NEXT_TURN_SOCKET: bridge.address,
        PASEO_NEXT_TURN_AGENT: "agent",
        PASEO_NEXT_TURN_BASE: base,
        OPENCODE_PASSWORD: "fixture",
      },
    },
  );
  const closed = once(child, "close");
  t.after(() => {
    if (child.exitCode === null) child.kill();
  });
  const chunks: Buffer[] = [];
  child.stdout.on("data", (chunk) => chunks.push(chunk));
  child.stderr.pipe(process.stderr, { end: false });
  const output = () => Buffer.concat(chunks);
  await until(() => bridge.has(base, "agent"));
  const predict = (
    prompt: string,
    signal = new AbortController().signal,
    turn: string | null = "turn",
  ) => bridge.predict(base, "agent", "s/1", turn, prompt, signal);
  return {
    child,
    output,
    predict,
    closed,
    adapter: inSessionBridge(() => bridge),
    disconnect: () => bridge.dispose(),
    async restart() {
      bridge = await startBridge(dir);
      await until(() => bridge.has(base, "agent"));
    },
  };
}
const codex = String.raw`
const env=process.env;
console.log(JSON.stringify([env.ELECTRON_RUN_AS_NODE??null,Object.keys(env).some(k=>k.startsWith("PASEO_NEXT_TURN_"))]));
const lines=require("node:readline").createInterface({input:process.stdin});
let held, ackOnly, originalFirst;
lines.on("line",line=>{
  const {id,method,params:p}=JSON.parse(line);
  const reply=x=>console.log(JSON.stringify(x));
  if(method==="thread/sample"){
    if(!/^nt-/.test(id)||p.threadId!=="s/1"||p.expectedTurnId!=="turn"||p.effort!=="low"||p.disableMcp!==true)process.exit(2);
    reply({method:"thread/sample/textDelta",params:{requestId:id,delta:"private"}});
    if(p.prompt==="wait"||p.prompt==="original-first"||p.prompt==="ack-only"){held=id;originalFirst=p.prompt==="original-first";ackOnly=p.prompt==="ack-only";console.log("held");return;}
    if(p.prompt==="late" && held){
      reply({method:"thread/sample/textDelta",params:{requestId:held,delta:"late-private"}});
      reply({id:held,error:{code:-32603}});
    }
    if(p.prompt==="error")return reply({id,error:{code:-32600}});
    if(p.prompt==="rate")return reply({id,error:{code:429,message:"private",data:{retryAfterMs:420000}}});
    if(p.prompt==="limit")return reply({id,error:{code:-32000,message:"Rate limit exceeded. Retry-After: 400"}});
    if(p.prompt==="usage")return reply({id,error:{data:{codexErrorInfo:"usageLimitExceeded"}}});
    const result=JSON.stringify({id,result:{text:p.prompt,sourceTurnId:p.prompt==="stale"?"other":p.expectedTurnId}})+"\n";
    process.stdout.write(result.slice(0,4));
    setImmediate(()=>process.stdout.write(result.slice(4)));
  } else if(method==="thread/sample/cancel"){
    if(p.requestId!==held||id!=="nt-c-"+held.slice(3))process.exit(3);
    if(originalFirst)reply({id:held,error:{code:-32603}});
    reply({id,result:{}});
    if(!ackOnly&&!originalFirst)reply({id:held,error:{code:-32603}});
    console.log("cancelled");
  } else if(method==="quit")process.exit(17);
  else {
    process.stdout.write(Buffer.from([255,0,10]));
    process.stdout.write("{broken\n"+line+"\r\n");
  }
});
`;
test(
  "Codex multiplexing, cancellation, clean child env, reload and exit with live IPC",
  { timeout: 12000 },
  async (t) => {
    const f = await fixture(t, "codex", codex, "0");
    const line =
      ' { "method":"thread/sample/textDelta","params":{"requestId":"main"} }';
    const expected = [Buffer.from('["0",false]\n')];
    async function send() {
      f.child.stdin.write(line + "\n");
      expected.push(
        Buffer.from([255, 0, 10]),
        Buffer.from("{broken\n" + line + "\r\n"),
      );
      await until(() => f.output().length >= Buffer.concat(expected).length);
      assert.deepEqual(f.output(), Buffer.concat(expected));
    }
    await send();
    assert.equal(await f.predict("ok"), "ok");
    for (const p of ["error", " "]) assert.equal(await f.predict(p), null);
    assert.equal(await f.predict("no", undefined, null), null);
    const abort = new AbortController();
    const job = f.predict("wait", abort.signal);
    await until(() => f.output().includes("held"));
    abort.abort();
    assert.equal(await job, null);
    expected.push(Buffer.from("held\ncancelled\n"));
    await until(() => f.output().includes("cancelled"));
    const interrupted = f.predict("original-first");
    await until(() => f.output().toString().endsWith("cancelled\nheld\n"));
    await f.disconnect();
    assert.equal(await interrupted, null);
    expected.push(Buffer.from("held\ncancelled\n"));
    await until(() => f.output().length >= Buffer.concat(expected).length);
    await send();
    await f.restart();
    const route = {
      base: "codex",
      profile: "codex",
      model: null,
      launchWrap: true,
      launch: () => ({ env: {} }),
    };
    assert.ok(f.adapter.available?.(route, "agent"));
    const prompt = await f.adapter.predict({
      route,
      agentId: "agent",
      sessionId: "s/1",
      turnId: "turn",
      language: "ko",
      tone: "formal",
      users: [],
      answer: "",
      model: null,
      profile: "codex",
      deadline: Date.now() + f.adapter.timeoutMs,
      signal: new AbortController().signal,
    });
    assert.match(String(prompt), /formal Korean/);
    await send();
    f.child.stdin.write('{"method":"quit"}\n');
    assert.equal((await f.closed)[0], 17);
  },
);
test(
  "OpenCode passes dynamic listener through, posts only prompt with local auth, aborts fetch",
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(
      t,
      "opencode",
      String.raw`
    if("ELECTRON_RUN_AS_NODE" in process.env)process.exit(3);
    const server=require("node:http").createServer((req,res)=>{
      let data="";
      req.on("data",c=>data+=c);
      req.on("end",()=>{
        if(req.url!=="/api/session/s%2F1/generate"||req.method!=="POST"||
          req.headers.authorization!=="Basic "+Buffer.from("opencode:fixture").toString("base64")||
          req.headers["content-type"]!=="application/json")return res.writeHead(401).end();
        if(data==='{"prompt":"rate"}')return res.writeHead(429,{"Retry-After":"390"}).end("private");
        if(data==='{"prompt":"date"}')return res.writeHead(429,{"Retry-After":new Date(Date.now()+450000).toUTCString()}).end();
        if(data==='{"prompt":"hold"}'){
          console.log("holding");
          res.on("close",()=>console.log("aborted"));
        } else res.end(JSON.stringify({data:{text:data}}));
      });
    });
    server.listen(0,"127.0.0.1",()=>console.log("server listening on http://127.0.0.1:"+server.address().port));
    process.stdin.on("data",()=>process.exit(0));
  `,
    );
    await until(() => f.output().includes("listening"));
    assert.equal(await f.predict("hello"), '{"prompt":"hello"}');
    const abort = new AbortController();
    assert.deepEqual(await f.predict("rate"), {
      error: "rate_limit",
      retryAfterMs: 390000,
    });
    const result = await f.predict("date");
    assert.ok(
      result &&
        typeof result === "object" &&
        result.retryAfterMs > 440000 &&
        result.retryAfterMs <= 450000,
    );
    const job = f.predict("hold", abort.signal);
    await until(() => f.output().includes("holding"));
    const start = Date.now();
    abort.abort();
    assert.equal(await job, null);
    assert.ok(Date.now() - start < 1400);
    await until(() => f.output().includes("aborted"));
    assert.match(
      f.output().toString(),
      /^server listening on http:\/\/127\.0\.0\.1:\d+\nholding\naborted\n$/,
    );
    f.child.stdin.write("done");
    assert.equal((await f.closed)[0], 0);
  },
);
test("open hook respects existing wraps, background, history and No-Go providers", async (t) => {
  const previous = process.env.PASEO_HOME;
  process.env.PASEO_HOME = await directory(t);
  t.after(() => {
    if (previous === undefined) delete process.env.PASEO_HOME;
    else process.env.PASEO_HOME = previous;
  });
  let open!: (
    event: unknown,
    ctx: unknown,
  ) => Promise<PluginSessionOpenRequest | undefined>;
  const noop = () => () => {};
  let prefs: object = {},
    launchWrap = true;
  const dispose = contribute({
    registerSettings: () => ({
      read: async () => ({
        status: "ready",
        values: nextTurnSettings.schema.parse(prefs),
      }),
      subscribe: noop,
    }),
    handle: noop,
    addHook: (name: string, fn: typeof open) => {
      if (name === "agent.open.before") open = fn;
      return noop();
    },
  } as unknown as PluginServerContext);
  t.after(dispose);
  let reads = 0;
  const call = (overrides: object = {}, provider = "codex") =>
    open(
      {
        request: {
          provider,
          agentId: "a",
          env: {},
          ...overrides,
        },
      },
      {
        paseo: {
          config: {
            get: async () => {
              reads++;
              return {
                config: {
                  providers: { [provider]: { command: process.execPath } },
                },
              };
            },
          },
          providers: {
            snapshot: async () => ({
              entries: [{ provider, launchWrap }],
            }),
          },
        },
      },
    );
  for (const o of [
    { wrap: ["other"] },
    { background: true },
    { purpose: "history" },
  ])
    assert.equal(await call(o), undefined);
  assert.equal(reads, 0);
  assert.equal(inSessionBridge(() => undefined).timeoutMs, 3500);
  assert.equal((await call())?.wrap?.[0], process.execPath);
  for (const base of ["claude", "antigravity", "custom-provider"])
    assert.equal(await call({}, base), undefined);
  prefs = {
    profiles: Object.fromEntries(
      ["claude", "antigravity", "codex", "opencode"].map((id) => [
        id,
        { mode: "auto", bridge: true },
      ]),
    ),
  };
  for (const base of ["claude", "antigravity"])
    assert.equal(await call({}, base), undefined);
  const result = await call();
  assert.equal(result?.wrap?.[0], process.execPath);
  assert.equal(result?.env.PASEO_NEXT_TURN_PREV_ERAN, undefined);
  assert.equal(result?.env.ELECTRON_RUN_AS_NODE, undefined);
  assert.ok((await call({}, "opencode"))?.wrap);
  assert.equal(
    await call({ env: { PASEO_OPENCODE_SERVER_URL: "external" } }, "opencode"),
    undefined,
  );
  launchWrap = false;
  assert.equal(await call(), undefined);
  launchWrap = true;
  for (const settings of [
    { enabled: false },
    { profiles: { codex: { bridge: false } } },
    { profiles: { codex: { mode: "off", bridge: true } } },
    { profiles: { codex: { mode: "extract-only", bridge: true } } },
  ]) {
    prefs = settings;
    assert.equal(await call(), undefined);
  }
});

test(
  "unissued nt- IDs and deltas pass through byte-for-byte",
  { timeout: 5000 },
  async (t) => {
    const f = await fixture(t, "codex", "process.stdin.pipe(process.stdout)");
    const data = Buffer.from(
      ' {"id":"nt-host","result":{}}\r\n{"method":"thread/sample/textDelta","params":{"requestId":"nt-host"}}\n',
    );
    f.child.stdin.end(data);
    await f.closed;
    assert.deepEqual(f.output(), data);
  },
);

test("Codex rejects stale source turns", async (t) => {
  const f = await fixture(t, "codex", codex);
  assert.equal(await f.predict("stale"), null);
  assert.equal(await f.predict("ok"), "ok");
  f.child.stdin.end();
  await f.closed;
});

test("Codex IPC exposes only sanitized rate limit metadata", async (t) => {
  const f = await fixture(t, "codex", codex);
  for (const [prompt, retryAfterMs] of [
    ["rate", 420000],
    ["limit", 400000],
    ["usage", 300000],
  ] as const)
    assert.deepEqual(await f.predict(prompt), {
      error: "rate_limit",
      retryAfterMs,
    });
  assert.equal(f.output().toString(), "[null,false]\n");
  f.child.stdin.end();
  await f.closed;
});

test("standalone Node probe is cached, rejects invalid candidates and declines Windows scripts", async (t) => {
  const signal = new AbortController().signal;
  const dir = await directory(t);
  const none = nodeResolver(signal, new Set([dir, join(dir, "missing")]));
  assert.equal(await none(), undefined);
  const find = nodeResolver(signal, new Set([dir, process.execPath]));
  assert.equal(find(), find());
  assert.equal(await find(), process.execPath);
  for (const script of ["codex.cmd", "OPENCODE.BAT"])
    assert.equal(await canWrapCommand(script, {}, "win32"), false);
});

test(
  "Node verification removes Electron mode and requires exact output and zero exit",
  { skip: process.platform === "win32" },
  async (t) => {
    const dir = await directory(t);
    const signal = new AbortController().signal;
    const old = process.env.ELECTRON_RUN_AS_NODE;
    process.env.ELECTRON_RUN_AS_NODE = "1";
    t.after(() => {
      if (old === undefined) delete process.env.ELECTRON_RUN_AS_NODE;
      else process.env.ELECTRON_RUN_AS_NODE = old;
    });
    const paths = new Set<string>();
    for (const script of ["echo ok", "printf ok; exit 1", "exit 0"]) {
      const path = join(dir, "bad" + paths.size);
      await writeFile(path, "#!/bin/sh\n" + script + "\n", { mode: 0o700 });
      paths.add(path);
    }
    assert.equal(await nodeResolver(signal, paths)(), undefined);
    const node = join(dir, "node");
    await writeFile(
      node,
      '#!/bin/sh\n[ -z "${ELECTRON_RUN_AS_NODE+x}" ] || exit 2\nexec "' +
        process.execPath +
        '" "$@"\n',
      { mode: 0o700 },
    );
    assert.equal(await nodeResolver(signal, new Set([node]))(), node);
  },
);

test(
  "bridge preserves stdio and samples without Buffer.at",
  { timeout: 5000 },
  async (t) => {
    const f = await fixture(t, "codex", codex, undefined, [
      "--import",
      "data:text/javascript,Buffer.prototype.at=undefined",
    ]);
    f.child.stdin.write('{"method":"host"}\n');
    await until(() => f.output().includes("host") || f.child.exitCode !== null);
    assert.ok(f.output().includes("host"));
    assert.equal(await f.predict("ok"), "ok");
    f.child.stdin.end();
    await f.closed;
  },
);

test(
  "probe requires standalone Node 18+, fetch and AbortController",
  { skip: process.platform === "win32" },
  async (t) => {
    const dir = await directory(t);
    for (const [i, setup] of [
      'Object.defineProperty(process.versions,"node",{value:"16.0.0"})',
      'process.versions.electron="1"',
      "globalThis.fetch=undefined",
      "globalThis.AbortController=undefined",
    ].entries()) {
      const shim = join(dir, "shim" + i);
      await writeFile(
        shim,
        '#!/bin/sh\nexec "' +
          process.execPath +
          "\" -e '" +
          setup +
          ';\'"$2"\n',
        { mode: 0o700 },
      );
      assert.equal(
        await nodeResolver(new AbortController().signal, new Set([shim]))(),
        undefined,
        setup,
      );
    }
  },
);

test(
  "cancelled bridge keeps the profile reserved until its matching acknowledgement",
  { timeout: 6000 },
  async (t) => {
    const bridge = await startBridge(await directory(t));
    t.after(() => bridge.dispose());
    const socket = connect(bridge.address);
    t.after(() => {
      socket.destroy();
    });
    const frames: { type: string; id: string }[] = [];
    createInterface({ input: socket }).on("line", (line) =>
      frames.push(JSON.parse(line)),
    );
    const send = (packet: object) =>
      socket.write(JSON.stringify(packet) + "\n");
    send({ type: "hello", base: "codex", agent: "a" });
    await until(() => bridge.has("codex", "a"));
    const api = {
      config: { get: async () => ({ config: { providers: {} } }) },
      providers: {
        snapshot: async () => ({
          entries: [{ provider: "codex", launchWrap: true }],
        }),
      },
    } as unknown as Api;
    const c = new Coordinator(
      async () =>
        nextTurnSettings.schema.parse({
          profiles: { codex: { mode: "auto", bridge: true } },
        }),
      [inSessionBridge(() => bridge)],
      async () => ({
        agentId: "a",
        sessionId: "s",
        turnId: "t",
        profile: "codex",
        model: "m",
        users: ["Please check this"],
        answer: "Done.",
      }),
    );
    t.after(() => c.dispose());
    c.watch("a", "v", async () => {}, api);
    c.presence("a", "v", 180000, api);
    const first = c.request("a", api);
    await until(() => frames.length === 1);
    c.before("a");
    assert.equal(await first, false);
    await until(() => frames.length === 2);
    const id = frames[0].id;
    assert.deepEqual(frames[1], { type: "cancel", id });
    send({ type: "cancelled", id: "other" });
    send({ type: "progress", id });
    await wait(20);
    const second = c.request("a", api);
    await wait(30);
    assert.deepEqual(
      frames.map((f) => f.type),
      ["predict", "cancel"],
    );
    assert.equal(await second, false);
    assert.equal(c.diagnostics[0].reason, "busy");
    send({ type: "cancelled", id });
    await wait(20);
    const third = c.request("a", api);
    await until(() => frames.length === 3);
    send({
      type: "result",
      id: frames[2].id,
      text: "Please review the tests.",
    });
    assert.equal(await third, true);
  },
);

test("65 ack-only Codex cancellations leave capacity and suppress late frames", async (t) => {
  const f = await fixture(t, "codex", codex);
  for (let i = 1; i <= 65; i++) {
    const abort = new AbortController();
    const pending = f.predict("ack-only", abort.signal);
    await until(() => f.output().toString().split("held").length === i + 1);
    abort.abort();
    assert.equal(await pending, null);
  }
  assert.equal(await f.predict("late"), "late");
  f.child.stdin.end();
  await f.closed;
  assert.doesNotMatch(f.output().toString(), /late-private|nt-|32603/);
});

test("a Codex cancel reply alone settles the original request before the safety timeout", async (t) => {
  const f = await fixture(t, "codex", codex);
  const abort = new AbortController();
  const pending = f.predict("ack-only", abort.signal);
  await until(() => f.output().includes("held"));
  const start = Date.now();
  abort.abort();
  assert.equal(await pending, null);
  assert.ok(Date.now() - start < 1400);
  assert.equal(await f.predict("ok"), "ok");
  f.child.stdin.end();
  await f.closed;
});

test(
  "legacy IPC results, disconnect and unacknowledged cancellation all settle safely",
  { timeout: 6000 },
  async (t) => {
    const bridge = await startBridge(await directory(t));
    t.after(() => bridge.dispose());
    const socket = connect(bridge.address);
    t.after(() => {
      socket.destroy();
    });
    const lines = createInterface({ input: socket });
    socket.write(
      JSON.stringify({ type: "hello", agent: "a", base: "codex" }) + "\n",
    );
    await until(() => bridge.has("codex", "a"));
    const predict = (signal: AbortSignal) =>
      bridge.predict("codex", "a", "s", "t", "prompt", signal);
    const legacy = predict(new AbortController().signal);
    const { id } = JSON.parse((await once(lines, "line"))[0]);
    socket.write(JSON.stringify({ id, text: "legacy" }) + "\n");
    assert.equal(await legacy, "legacy");
    for (const close of [false, true]) {
      const abort = new AbortController();
      const pending = predict(abort.signal);
      await once(lines, "line");
      const start = Date.now();
      abort.abort();
      await once(lines, "line");
      if (close) socket.destroy();
      assert.equal(await pending, null);
      const elapsed = Date.now() - start;
      assert.ok(
        close ? elapsed < 1400 : elapsed >= 1490 && elapsed < 2500,
        String(elapsed),
      );
    }
  },
);
