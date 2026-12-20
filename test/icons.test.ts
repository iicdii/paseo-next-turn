import { readFileSync } from "node:fs";
import { findSvgIconProblem } from "@getpaseo/plugin";
import assert from "node:assert/strict";
import test from "node:test";
import { icon } from "../client/icons.ts";
test("glyph and PNG are valid packaged assets", () => {
  assert.equal(icon.svg, readFileSync("assets/glyph.svg", "utf8").trim());
  assert.equal(findSvgIconProblem(icon.svg), null);
  assert.equal(
    readFileSync("assets/icon.png").subarray(1, 4).toString(),
    "PNG",
  );
});
