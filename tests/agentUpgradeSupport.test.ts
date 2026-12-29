import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildManualUpgradeCommand,
  classifyAgentUpgradeSupport,
  classifyAgentUpgradeTarget,
  recommendedBatchTargetVersion,
  recommendedTargetVersion,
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
  const releaseTimes = {
    "1.3.0": "2026-12-28T12:00:00Z",
    "1.3.1": "2026-12-28T12:00:00Z",
  };
  assert.deepEqual(classifyAgentUpgradeTarget("1.3.0", "Snapshot-2612290514", releaseTimes), {
    ok: true,
    note: "stable_to_snapshot_legacy_host",
  });
  assert.deepEqual(classifyAgentUpgradeTarget("1.3.1", "Snapshot-2612290514", releaseTimes), {
    ok: true,
    note: "stable_to_snapshot",
  });
  assert.deepEqual(classifyAgentUpgradeTarget("1.3.0", "Snapshot-2612270514", releaseTimes), {
    ok: false,
    reason: "downgrade",
  });
  assert.equal(
    buildManualUpgradeCommand("sync_allow_downgrade", "/etc/komari/services/custom.json"),
    "sudo komari-host sync-panel-upgrade --manifest /etc/komari/services/custom.json --allow-downgrade",
  );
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
  assert.deepEqual(classifyAgentUpgradeTarget("Snapshot-2612251144", "1.2.100"), { ok: false, reason: "legacy_target" });
  assert.deepEqual(classifyAgentUpgradeTarget("Snapshot-2612251144", "v1.2.98"), { ok: false, reason: "legacy_target" });
});

test("classifyAgentUpgradeSupport honors observed backend readiness matrix", () => {
  const baseNode = { os: "Debian GNU/Linux 12", version: "1.2.101", virtualization: "kvm" };
  const baseReadiness = {
    ready: true,
    reason: "ok",
    online: true,
    host_tool_present: true,
    trust_configured: true,
    timer_installed: true,
    timer_active: true,
    observed: true,
  };

  assert.deepEqual(classifyAgentUpgradeSupport(baseNode, baseReadiness), { supported: true });
  assert.deepEqual(
    classifyAgentUpgradeSupport(baseNode, { ...baseReadiness, online: false, ready: false, reason: "offline" }),
    { supported: false, reason: "offline" },
  );
  for (const reason of [
    "missing_manifest",
    "missing_host_tool",
    "missing_trust",
    "missing_timer",
    "timer_inactive",
    "non_systemd",
    "container",
  ] as const) {
    assert.deepEqual(
      classifyAgentUpgradeSupport(baseNode, { ...baseReadiness, ready: false, reason }),
      { supported: false, reason },
    );
  }
  assert.deepEqual(
    classifyAgentUpgradeSupport(
      { os: "Windows Server 2022", version: "1.2.101" },
      { ...baseReadiness, ready: false, reason: "unknown_future_reason", observed: false },
    ),
    { supported: false, reason: "non_linux" },
  );
  assert.deepEqual(
    classifyAgentUpgradeSupport(baseNode, { ...baseReadiness, ready: true, reason: "unobserved", observed: false }),
    { supported: true },
  );
});

test("recommendedTargetVersion picks snapshot vs stable intelligently", () => {
  assert.equal(
    recommendedTargetVersion("Snapshot-2612230953", "1.2.105", "Snapshot-2612261200", "1.2.100"),
    "Snapshot-2612261200",
  );
  assert.equal(
    recommendedTargetVersion("Snapshot-2612261200", "1.2.105", "Snapshot-2612261200", "1.2.100"),
    "1.2.105",
  );
  assert.equal(
    recommendedTargetVersion("Snapshot-2612261200", "", "Snapshot-2612250900", "1.2.100"),
    "Snapshot-2612250900",
  );
  assert.equal(
    recommendedTargetVersion("1.2.101", "1.2.105", "Snapshot-2612261200", "1.2.100"),
    "1.2.105",
  );
  assert.equal(
    recommendedTargetVersion("1.2.101", "", "Snapshot-2612261200", "1.2.102"),
    "1.2.102",
  );
  assert.equal(
    recommendedTargetVersion("Snapshot-2612230953", "1.2.105", "", "1.2.100", "Snapshot-2612261200"),
    "Snapshot-2612261200",
  );
  assert.equal(
    recommendedTargetVersion("Snapshot-2612251144", "1.2.100", "Snapshot-2612260428", "1.2.100"),
    "Snapshot-2612260428",
  );
  assert.equal(
    recommendedTargetVersion("Snapshot-2612260428", "1.2.100", "Snapshot-2612260428", "1.2.100"),
    "Snapshot-2612260428",
  );
  assert.equal(
    recommendedTargetVersion("1.2.101", "1.2.100", "Snapshot-2612260428", "1.2.100"),
    "",
  );
});

test("recommendedBatchTargetVersion protects pure Snapshot batches from stable downgrade", () => {
  assert.equal(
    recommendedBatchTargetVersion(
      [{ version: "Snapshot-2612230953" }, { version: "Snapshot-2612240900" }],
      "1.2.105",
      "Snapshot-2612261200",
      "1.2.100",
    ),
    "Snapshot-2612261200",
  );
  assert.equal(
    recommendedBatchTargetVersion(
      [{ version: "Snapshot-2612230953" }],
      "1.2.105",
      "",
      "1.2.100",
      "Snapshot-2612261200",
    ),
    "Snapshot-2612261200",
  );
  assert.equal(
    recommendedBatchTargetVersion(
      [{ version: "1.2.101" }, { version: "1.2.102" }],
      "1.2.105",
      "Snapshot-2612261200",
      "1.2.100",
    ),
    "1.2.105",
  );
  assert.equal(
    recommendedBatchTargetVersion(
      [{ version: "Snapshot-2612230953" }, { version: "1.2.101" }],
      "1.2.105",
      "Snapshot-2612261200",
      "1.2.100",
    ),
    "1.2.105",
  );
});

test("buildManualUpgradeCommand resolves manifest, serviceName, and default fallbacks", () => {
  assert.equal(
    buildManualUpgradeCommand("sync", "/etc/komari/services/custom.json", "ignored"),
    "sudo komari-host sync-panel-upgrade --manifest /etc/komari/services/custom.json",
  );
  assert.equal(
    buildManualUpgradeCommand("enable_timer", undefined, "komari-edge"),
    "sudo komari-host renew-panel-trust --manifest /etc/komari/services/komari-edge.json --enable-timer",
  );
  assert.equal(
    buildManualUpgradeCommand("sync"),
    "sudo komari-host sync-panel-upgrade --manifest /etc/komari/services/komari-agent.json",
  );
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

test("AgentUpgradeDialog shows both explicit channels with direct update buttons and never auto-fills manual input", () => {
  const source = readFileSync(new URL("../src/components/admin/AgentUpgradeDialog.tsx", import.meta.url), "utf8");
  assert.ok(!source.includes("recommendedTargetVersion("), "single-node dialog must not auto-fill targetVersion");
  assert.ok(!source.includes("recommendedBatchTargetVersion("), "batch dialog must not auto-fill targetVersion");
  assert.equal((source.match(/agent_upgrade\.latest_stable_channel/g) ?? []).length, 2, "both dialogs must show latest stable channel row");
  assert.equal((source.match(/agent_upgrade\.latest_snapshot_channel/g) ?? []).length, 2, "both dialogs must show latest Snapshot channel row");
  assert.equal((source.match(/agent_upgrade\.update_now/g) ?? []).length, 2, "single-node dialog must render direct update buttons for both channels");
  assert.equal((source.match(/agent_upgrade\.batch_update_now/g) ?? []).length, 2, "batch dialog must render direct update buttons for both channels");
  assert.equal((source.match(/agent_upgrade\.custom_version_placeholder/g) ?? []).length, 2, "both dialogs must use manual custom version placeholder");
});
