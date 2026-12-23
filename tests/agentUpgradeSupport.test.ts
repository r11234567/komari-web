import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  classifyAgentUpgradeSupport,
  classifyAgentUpgradeTarget,
} from "../src/utils/agentUpgradeSupport.ts";

test("classifyAgentUpgradeSupport filters unsupported platforms, containers, and legacy versions", () => {
  assert.deepEqual(
    classifyAgentUpgradeSupport({ os: "Debian GNU/Linux 12", version: "1.2.101", virtualization: "kvm" }),
    { supported: true },
  );
  assert.deepEqual(
    classifyAgentUpgradeSupport({ os: "Ubuntu 24.04", version: "Snapshot-2612230953", virtualization: "kvm" }),
    { supported: true },
  );
  assert.deepEqual(
    classifyAgentUpgradeSupport({ os: "Windows Server 2022", version: "1.2.101" }),
    { supported: false, reason: "non_linux" },
  );
  assert.deepEqual(
    classifyAgentUpgradeSupport({ os: "macOS 15", version: "1.2.101" }),
    { supported: false, reason: "non_linux" },
  );
  assert.deepEqual(
    classifyAgentUpgradeSupport({ os: "Alpine Linux", version: "1.2.101", virtualization: "docker" }),
    { supported: false, reason: "container" },
  );
  assert.deepEqual(
    classifyAgentUpgradeSupport({ os: "Debian 12", version: "1.2.100", virtualization: "kvm" }),
    { supported: false, reason: "legacy_version" },
  );
});

test("classifyAgentUpgradeTarget validates semver, snapshot, and invalid targets", () => {
  assert.deepEqual(classifyAgentUpgradeTarget("1.2.101", ""), { ok: true });
  assert.deepEqual(classifyAgentUpgradeTarget("1.2.101", "1.2.102"), { ok: true });
  assert.deepEqual(classifyAgentUpgradeTarget("1.2.101", "v1.2.101"), { ok: false, reason: "same_version" });
  assert.deepEqual(classifyAgentUpgradeTarget("1.2.102", "1.2.101"), { ok: false, reason: "downgrade" });
  assert.deepEqual(classifyAgentUpgradeTarget("1.2.102-rc.1", "1.2.102"), { ok: true });
  assert.deepEqual(classifyAgentUpgradeTarget("1.2.102", "1.2.102-rc.1"), { ok: false, reason: "downgrade" });
  assert.deepEqual(classifyAgentUpgradeTarget("1.2.101", "Snapshot-2612231230"), { ok: false, reason: "stable_to_snapshot" });
  assert.deepEqual(classifyAgentUpgradeTarget("Snapshot-2612230953", "1.2.101"), { ok: true });
  assert.deepEqual(classifyAgentUpgradeTarget("Snapshot-2612230953", "Snapshot-2612231230"), {
    ok: true,
    note: "snapshot_to_snapshot",
  });
  assert.deepEqual(classifyAgentUpgradeTarget("Snapshot-2612231230", "Snapshot-2612231230"), {
    ok: false,
    reason: "same_version",
  });
  assert.deepEqual(classifyAgentUpgradeTarget("Snapshot-2612231230", "Snapshot-2612230953"), {
    ok: false,
    reason: "downgrade",
  });
  assert.deepEqual(classifyAgentUpgradeTarget("1.2.101", "latest"), { ok: false, reason: "invalid_target" });
  assert.deepEqual(classifyAgentUpgradeTarget("1.2.101", "v1..2"), { ok: false, reason: "invalid_target" });
  assert.deepEqual(classifyAgentUpgradeTarget("1.2.101", "dev-abc123"), { ok: false, reason: "invalid_target" });
});

test("agent_upgrade translations exist with matching placeholders in all 5 locales", () => {
  const locales = ["en", "id_ID", "ja_JP", "zh_CN", "zh_TW"];
  const placeholders = (value: string) =>
    [...value.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();
  const read = (locale: string) =>
    JSON.parse(readFileSync(new URL(`../src/i18n/locales/${locale}.json`, import.meta.url), "utf8")).agent_upgrade as Record<string, string>;

  const zh = read("zh_CN");
  for (const locale of locales) {
    const messages = read(locale);
    for (const key of Object.keys(zh)) {
      assert.equal(typeof messages[key], "string", `${locale}: agent_upgrade.${key}`);
      assert.ok(messages[key].trim(), `${locale}: agent_upgrade.${key}`);
      assert.deepEqual(placeholders(messages[key]), placeholders(zh[key]), `${locale}: agent_upgrade.${key}`);
    }
  }
});
