import assert from "node:assert/strict";
import { test } from "node:test";
import { background, contrast, parse, type Rgb, SHEET, text } from "../src/app/darken.ts";

test("in dark mode an email's text stays readable on whatever is behind it", () => {
  const steps = [0, 51, 102, 153, 204, 255];
  const colours = steps.flatMap((r) => steps.flatMap((g) => steps.map((b): Rgb => [r, g, b])));
  for (const bg of [SHEET, ...colours.map(background)]) for (const c of colours) assert.ok(contrast(text(c, bg), bg) >= 4.4, `${c} on ${bg}`);
});

test("white pages turn dark, while buttons and good contrast are left alone", () => {
  assert.deepEqual(background([255, 255, 255]), SHEET);
  assert.ok(contrast(background([245, 245, 245]), [255, 255, 255]) > 12);
  assert.deepEqual(background([0, 96, 223]), [0, 96, 223]);
  assert.deepEqual(text([255, 255, 255], [0, 96, 223]), [255, 255, 255]);
  assert.ok(contrast(text([0, 0, 0], SHEET), SHEET) > 12); // black becomes near white, not a faint grey
  assert.deepEqual(parse("rgba(0, 0, 0, 0)"), { rgb: [0, 0, 0], alpha: 0 });
});
