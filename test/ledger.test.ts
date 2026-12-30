import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { Ledger, registeredSessions } from "../server/ledger.ts";
import type { Api } from "../server/route.ts";
test("only an exact recorded, unowned, individually previewed ID can be cleaned", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "next-turn-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const active = randomUUID(),
    safe = randomUUID(),
    other = randomUUID(),
    bad = randomUUID();
  const calls: string[][] = [];
  const ledger = new Ledger(
    root,
    async () => new Set([active]),
    async (args) => {
      calls.push(args);
      return "Matched 1 " + (args[1] === safe ? safe : args[1] + " " + other);
    },
  );
  for (const id of ["", " ", "../bad", "--all"])
    await assert.rejects(ledger.record(id));
  for (const id of [safe, active, bad]) await ledger.record(id);
  await writeFile(join(root, "next-turn", "sessions", other), bad);
  await ledger.recover();
  await ledger.recover();
  ledger.dispose();
  assert.deepEqual(
    calls.filter((args) => args[0] === "-y"),
    [["-y", safe]],
  );
  assert.ok(calls.some((args) => args[0] === "--dry-run" && args[1] === safe));
  assert.ok(!calls.flat().includes(active) && !calls.flat().includes(other));
});
test("active inventory covers every page and refuses broken pagination", async () => {
  const api = {
    agents: {
      list: async ({ page }: { page: { cursor?: string } }) => ({
        entries: [
          { agent: { runtimeInfo: { sessionId: page.cursor ?? "first" } } },
        ],
        pageInfo: { hasMore: !page.cursor, nextCursor: "second" },
      }),
    },
  } as unknown as Api;
  assert.deepEqual(await registeredSessions(api), new Set(["first", "second"]));
  await assert.rejects(
    registeredSessions({
      agents: {
        list: async () => ({ entries: [], pageInfo: { hasMore: true } }),
      },
    } as unknown as Api),
  );
});

test("dry run requires exactly one positive count, matching UUID and successful exit", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "next-turn-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const id = randomUUID();
  const deletions: string[] = [];
  let preview = "";
  const ledger = new Ledger(
    root,
    async () => new Set(),
    async ([flag, target]) => {
      if (flag === "-y") deletions.push(target);
      if (!preview) throw Error("cleanup_failed");
      return preview;
    },
  );
  await ledger.record(id);
  for (preview of [
    "",
    id,
    "Matched 0 " + id,
    "Matched 10 " + id,
    "Matched 1 " + randomUUID(),
    "Matched 1\nMatched 2 " + id,
    "Matched 1 " + id + " " + id,
    "Matched 1/2\n" + id,
    "Matched 1 conversation\nTotal to delete: 2\n" + id,
    "Matched 1 conversation\nMATCHED 2\n" + id,
    "Matched 1 conversation\nFound 0\n" + id,
    "Matched 1 conversation\n2 selected\n" + id,
    "Matched 1 conversation\nSelected: 1/2\n" + id,
    "Matched 1 conversation\nTotal to delete:\n2\n" + id,
  ]) {
    await ledger.recover();
    assert.deepEqual(deletions, [], preview);
  }
  preview = "Matched 1 conversation\n" + id;
  await ledger.recover();
  assert.deepEqual(deletions, [id]);
});

test("runtime, persisted and previous session IDs require a complete non-aborted listing", async () => {
  const abort = new AbortController();
  const agent = {
    runtimeInfo: { sessionId: "LIVE" },
    persistence: { sessionId: "SAVED", previousSessions: [{ sessionId: "OLDER" }] },
    previousSessions: [{ sessionId: "PREVIOUS" }],
  };
  const source = (pageInfo: object, after = () => {}) => ({
    agents: { list: async () => {
      after();
      return { entries: [{ agent }], pageInfo };
    } },
  }) as unknown as Api;
  assert.deepEqual(await registeredSessions(source({ hasMore: false })),
    new Set(["live", "saved", "older", "previous"]));
  for (const page of [{ hasMore: false, searchTruncated: true }, { hasMore: true, nextCursor: " " },
    { hasMore: true, nextCursor: "loop" }, { hasMore: true, nextCursor: 1 }])
    await assert.rejects(registeredSessions(source(page)));
  await assert.rejects(registeredSessions(source({ hasMore: false }, () => abort.abort()), abort.signal));
  await assert.rejects(registeredSessions(source({ hasMore: false }), abort.signal));
  const { readFile } = await import("node:fs/promises");
  assert.doesNotMatch(await readFile("index.server.ts", "utf8"), /new Ledger|\.recover\(/);
});
