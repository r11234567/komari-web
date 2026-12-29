import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { canonicalWorkloadKey, formatWorkloadDisplayName, formatWorkloadHeadline, sortProgramEntries } from "../src/utils/localExchanges.ts";
import { socketProgramTotals } from "../src/utils/socketPrograms.ts";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("formatWorkloadDisplayName maps unknown and legacy cgroup labels cleanly", () => {
  const unknown = "Unknown workload";
  assert.equal(formatWorkloadDisplayName("cgroup-unknown", unknown), unknown);
  assert.equal(formatWorkloadDisplayName("cgroup-12345", unknown), unknown);
  assert.equal(formatWorkloadDisplayName("cgroup-12345:custom-pool", unknown), "custom-pool");
  assert.equal(formatWorkloadDisplayName("cgroup-custom-pool", unknown), "custom-pool");
  assert.equal(formatWorkloadDisplayName("komari-agent.service", unknown), "komari-agent.service");

  const containerId = "a".repeat(64);
  const scope = `docker-${containerId}.scope`;
  assert.equal(formatWorkloadDisplayName(scope, unknown), `docker:${containerId.slice(0, 12)}`);
  assert.equal(
    formatWorkloadDisplayName(scope, unknown, new Map([[containerId, "nginx"]])),
    "docker:nginx",
  );
});

test("canonicalWorkloadKey and socketProgramTotals collapse duplicate unknown cgroups", () => {
  assert.equal(canonicalWorkloadKey("cgroup-unknown"), "cgroup-unknown");
  assert.equal(canonicalWorkloadKey("cgroup-12345"), "cgroup-unknown");
  assert.equal(canonicalWorkloadKey("cgroup-98765"), "cgroup-unknown");
  assert.equal(canonicalWorkloadKey("cgroup-12345:custom-pool"), "cgroup-custom-pool");
  assert.equal(canonicalWorkloadKey("komari-agent.service"), "komari-agent.service");

  const totals = socketProgramTotals([
    {
      socketProgramState: "healthy",
      socketPrograms: [
        { workload: "cgroup-12345", comm: "komari-host", bytes: { rxBytes: 100n, txBytes: 200n } },
        { workload: "cgroup-67890", comm: "komari-host", bytes: { rxBytes: 50n, txBytes: 25n } },
        { workload: "cgroup-unknown", comm: "komari-host", bytes: { rxBytes: 10n, txBytes: 5n } },
        { workload: "komari-agent.service", comm: "komari-agent", bytes: { rxBytes: 1n, txBytes: 2n } },
      ],
    } as never,
  ]);
  assert.deepEqual([...totals.groups.keys()].sort(), ["cgroup-unknown", "komari-agent.service"]);
  assert.deepEqual(totals.groups.get("cgroup-unknown")?.get("komari-host"), { rx: 160n, tx: 230n });
});

test("canonicalWorkloadKey, friendly labels, and formatWorkloadHeadline work across dynamic units", () => {
  assert.equal(canonicalWorkloadKey("session-12.scope"), "session-user.scope");
  assert.equal(canonicalWorkloadKey("run-r12ab34.scope"), "systemd-run.scope");
  assert.equal(canonicalWorkloadKey("run-p123-i456.scope"), "systemd-run.scope");
  assert.equal(canonicalWorkloadKey("sshd@12-1.2.3.4:22-5.6.7.8:1234.service"), "sshd@.service");
  assert.equal(canonicalWorkloadKey("systemd-coredump@0-123-0.service"), "systemd-coredump@.service");
  assert.equal(canonicalWorkloadKey("xray@hk.service"), "xray@hk.service");

  const labels = {
    userSessions: "User sessions",
    uidSessions: (uid: string) => `User ${uid} sessions`,
    systemdRun: "Transient tasks (systemd-run)",
  };
  assert.equal(formatWorkloadDisplayName("session-12.scope", "Unknown", undefined, labels), "User sessions");
  assert.equal(formatWorkloadDisplayName("user-1000:sessions", "Unknown", undefined, labels), "User 1000 sessions");
  assert.equal(formatWorkloadDisplayName("run-rdeadbeef.scope", "Unknown", undefined, labels), "Transient tasks (systemd-run)");

  const groups = new Map([
    [
      "cgroup-unknown",
      new Map([
        ["curl", { rx: 10n, tx: 20n }],
        ["komari-host", { rx: 100n, tx: 200n }],
        ["git", { rx: 50n, tx: 40n }],
        ["apt-http", { rx: 5n, tx: 5n }],
      ]),
    ],
  ]);
  assert.equal(
    formatWorkloadHeadline("cgroup-unknown", "Unknown workload", groups),
    "Unknown workload (komari-host, git, curl…)",
  );
  assert.deepEqual(
    sortProgramEntries(
      new Map([
        ["zeta", { rx: 10n, tx: 10n }],
        ["alpha", { rx: 10n, tx: 10n }],
        ["big", { rx: 50n, tx: 50n }],
      ]),
    ).map(([comm]) => comm),
    ["big", "alpha", "zeta"],
  );
  assert.equal(formatWorkloadHeadline("nginx.service", "nginx.service", groups), "nginx.service");

  for (const locale of ["en.json", "zh_CN.json", "zh_TW.json", "ja_JP.json", "id_ID.json"]) {
    const parsed = JSON.parse(readFileSync(path.join(rootDir, "src/i18n/locales", locale), "utf8"));
    for (const key of ["userSessions", "uidSessions", "systemdRun"]) {
      assert.ok(parsed.trafficEvidence?.[key], `${locale} missing trafficEvidence.${key}`);
    }
  }
});

test("storage_update and common.cancel i18n keys exist without mojibake", () => {
  const expectedPhases = [
    "preparing",
    "normalizing_series",
    "normalizing_points",
    "normalizing_rollups",
    "encoding_points",
    "encoding_rollups",
    "sharing_point_axes",
    "handoff_tiers",
    "merging_ping_series",
    "upgrading_rollup_blocks",
    "encoding_digests",
    "validating",
    "committing",
    "reclaiming",
    "traffic_ledger",
    "telemetry_history",
    "completed",
  ];
  for (const locale of ["en.json", "zh_CN.json"]) {
    const raw = readFileSync(path.join(rootDir, "src/i18n/locales", locale), "utf8");
    const parsed = JSON.parse(raw);
    assert.ok(parsed.common?.cancel, `${locale} missing common.cancel`);
    assert.ok(parsed.storage_update, `${locale} missing storage_update`);
    const serialized = JSON.stringify(parsed.storage_update);
    assert.doesNotMatch(serialized, /\?{3,}/, `${locale} storage_update contains mojibake`);
    for (const phase of expectedPhases) {
      assert.ok(
        parsed.storage_update.phases?.[phase],
        `${locale} missing storage_update.phases.${phase}`,
      );
    }
  }
});
