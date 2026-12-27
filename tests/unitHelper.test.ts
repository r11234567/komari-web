import assert from "node:assert/strict";
import test from "node:test";
import { formatBytes } from "../src/utils/unitHelper.ts";

test("formatBytes handles non-finite, zero, fractional, negative, and huge values", () => {
  assert.equal(formatBytes(Number.NaN), "0 B");
  assert.equal(formatBytes(Number.POSITIVE_INFINITY), "0 B");
  assert.equal(formatBytes(Number.NEGATIVE_INFINITY), "0 B");
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(0.5), "1 B");
  assert.equal(formatBytes(-0.5), "-1 B");
  assert.equal(formatBytes(1024), "1.00 KB");
  assert.equal(formatBytes(-1024), "-1.00 KB");
  assert.equal(formatBytes(-2 * 1024 ** 3), "-2.00 GB");
  assert.equal(formatBytes(100 * 1024), "100.0 KB");
  assert.equal(formatBytes(1e30), `${(1e30 / 1024 ** 5).toFixed(2)} PB`);
});
