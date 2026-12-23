import assert from "node:assert/strict";
import test from "node:test";
import { parseTrafficQuota, trafficQuotaInput, trafficUnitFromLimitBytes } from "../src/utils/trafficQuota.ts";

test("provider GB quotas are decimal and explicit GiB retains binary semantics", () => {
  assert.equal(parseTrafficQuota("550 GB"), 550_000_000_000);
  assert.equal(parseTrafficQuota("550 GiB"), 590_558_003_200);
  assert.equal(parseTrafficQuota("1.5 TB"), 1_500_000_000_000);
  assert.equal(parseTrafficQuota("1 TiB"), 1_099_511_627_776);
  assert.equal(parseTrafficQuota("512*2gb"), 1_024_000_000_000);
  assert.equal(parseTrafficQuota("0"), 0);
  assert.equal(parseTrafficQuota("1024"), 1024);
});
test("trafficUnitFromLimitBytes distinguishes GB/TB and GiB/TiB quotas", () => {
  assert.equal(trafficUnitFromLimitBytes(0), "GB");
  assert.equal(trafficUnitFromLimitBytes(550_000_000_000), "GB");
  assert.equal(trafficUnitFromLimitBytes(1_000_000_000_000), "GB");
  assert.equal(trafficUnitFromLimitBytes(1_024_000_000_000), "GB");
  assert.equal(trafficUnitFromLimitBytes(590_558_003_200), "GiB");
  assert.equal(trafficUnitFromLimitBytes(1_099_511_627_776), "GiB");
  assert.equal(trafficUnitFromLimitBytes(536_870_912), "GiB"); // 0.5 GiB
  assert.equal(trafficUnitFromLimitBytes(1_288_490_189), "GiB"); // 1.2 GiB
  assert.equal(trafficUnitFromLimitBytes(123_456_789_123), "GB");
});
test("existing quotas preserve base unit and exact bytes unless deliberately edited", () => {
  assert.equal(trafficQuotaInput(550_000_000_000), "550 GB");
  assert.equal(trafficQuotaInput(1_000_000_000_000), "1000 GB");
  assert.equal(trafficQuotaInput(590_558_003_200), "550 GiB");
  assert.equal(trafficQuotaInput(1_099_511_627_776), "1024 GiB");
  assert.equal(trafficQuotaInput(536_870_912), "0.5 GiB");
  assert.equal(trafficQuotaInput(1_288_490_189), "1.2 GiB");
  assert.equal(trafficQuotaInput(123_456_789_123), "123.456789123 GB");
  for (const bytes of [0, 1, 590_558_003_200, 1_099_511_627_776, 536_870_912, 1_288_490_189, 131_020_000_000, 123_456_789_123]) {
    assert.equal(parseTrafficQuota(trafficQuotaInput(bytes)), bytes);
  }
});
test("invalid input never silently resets a quota to zero or executes code", () => {
  for (const input of ["", "GB", "-1 GB", "Infinity", "NaN", "1e20 GB", "(() => 1)() GB", "1;globalThis.x=1", "550 unknown"]) assert.equal(parseTrafficQuota(input), null, input);
});
