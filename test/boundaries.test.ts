import { readFileSync, readdirSync } from "node:fs";
import { join, relative, dirname, resolve } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
  );
}
const read = (p: string) => readFileSync(p, "utf8");
test("shared cannot reach runtime-specific libraries or local modules outside shared", () => {
  for (const file of files("shared")) {
    const { importedFiles } = ts.preProcessFile(read(file), true, true);
    for (const { fileName: name } of importedFiles) {
      if (name === "zod" || name === "@getpaseo/plugin") continue;
      assert.ok(
        name.startsWith(".") &&
          !relative("shared", resolve(dirname(file), name)).startsWith(".."),
        name,
      );
    }
  }
});
test("mobile compiler, no automatic sends, no permanent records or direct subprocess calls", () => {
  assert.deepEqual(JSON.parse(read("tsconfig.json")).compilerOptions.lib, [
    "ES2023",
  ]);
  assert.equal(JSON.parse(read("package.json")).dependencies, undefined);
  for (const f of [
    ...files("server"),
    ...files("client"),
    ...files("shared"),
    "index.client.tsx",
    "index.server.ts",
  ]) {
    if (f !== join("server", "bridge", "cli.ts"))
      assert.doesNotMatch(read(f), /(?:node:)?child_process|\bspawn\s*\(/, f);
    if (
      (f.startsWith("client") || f === "index.client.tsx") &&
      f !== join("client", "dom", "host.ts")
    )
      assert.doesNotMatch(
        read(f),
        /\b(?:window|document|HTMLElement|HTMLTextAreaElement|querySelector|MutationObserver)\b/,
        f,
      );
    assert.doesNotMatch(
      read(f),
      /reference lib=.dom|\.send\(|timeline\.append|\.setMetadata\(|__reactFiber|__reactProps|\.paseo\/config\.json/i,
    );
  }
});
