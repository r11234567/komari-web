import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  classifyMaintenanceOutcome,
  formatMaintenanceFailures,
} from "../src/utils/databaseMaintenanceOutcome.ts";
import {
  isValidTelemetryFieldValue,
  telemetryFields,
} from "../src/utils/telemetrySettings.ts";

test("DatabaseMaintenanceCard shows cold archive and traffic evidence rows", () => {
  const card = readFileSync(
    new URL("../src/components/admin/DatabaseMaintenanceCard.tsx", import.meta.url),
    "utf8",
  );
  const api = readFileSync(
    new URL("../src/api/connect/maintenance.ts", import.meta.url),
    "utf8",
  );
  assert.ok(api.includes("traffic_evidence_bytes"), "maintenance API must expose traffic_evidence_bytes");
  assert.ok(api.includes("traffic_evidence:"), "maintenance API must expose traffic_evidence outcome");
  assert.ok(api.includes("deferred:"), "maintenance API must expose deferred flags");
  assert.ok(card.includes("settings.database.cold_archive"), "card must display cold archive breakdown");
  assert.ok(card.includes("settings.database.traffic_evidence"), "card must display traffic evidence breakdown");
  assert.ok(card.includes("deriveColdArchiveBytes"), "card must derive cold archive bytes cleanly");
  assert.ok(card.includes("classifyMaintenanceOutcome"), "card must distinguish deferred vacuum from hard failure");
  assert.ok(card.includes('color={lastNotice.kind === "deferred" ? "amber" : "red"}'), "card must render deferred notice in amber, not red");
});

test("classifyMaintenanceOutcome never turns empty failedItems into false deferred", () => {
  assert.equal(
    classifyMaintenanceOutcome({
      all_succeeded: true,
      main: { success: true },
      monitoring: { success: true },
      traffic_evidence: { success: true },
    }),
    "success",
  );

  // Classic [].every() regression: all_succeeded=false with main/monitoring ok and missing traffic_evidence.
  assert.equal(
    classifyMaintenanceOutcome({
      all_succeeded: false,
      deferred: false,
      main: { success: true },
      monitoring: { success: true },
    }),
    "error",
  );

  // Explicit traffic_evidence hard failure must be error with its reason preserved.
  const evidenceHardFail = {
    all_succeeded: false,
    deferred: false,
    main: { success: true },
    monitoring: { success: true },
    traffic_evidence: { success: false, deferred: false, error: "disk full" },
  };
  assert.equal(classifyMaintenanceOutcome(evidenceHardFail), "error");
  assert.equal(
    formatMaintenanceFailures(evidenceHardFail, {
      main: "Main",
      monitoring: "Monitoring",
      trafficEvidence: "Traffic Evidence",
      fallbackError: "Operation failed",
    }),
    "Traffic Evidence: disk full",
  );

  // All failures deferred via structured flag or legacy error string.
  assert.equal(
    classifyMaintenanceOutcome({
      all_succeeded: false,
      deferred: true,
      main: { success: true },
      monitoring: { success: true },
      traffic_evidence: { success: false, deferred: true, error: "busy" },
    }),
    "deferred",
  );
  assert.equal(
    classifyMaintenanceOutcome({
      all_succeeded: false,
      deferred: true,
      main: { success: true },
      monitoring: { success: true },
    }),
    "deferred",
  );
  assert.equal(
    classifyMaintenanceOutcome({
      all_succeeded: false,
      main: { success: false, error: "vacuum deferred: active readers hold WAL snapshot" },
      monitoring: { success: true },
    }),
    "deferred",
  );
});

test("DownsamplingCard archive max MiB validation matches backend bounds", () => {
  const field = telemetryFields.find((f) => f.key === "metric_archive_max_mib");
  assert.ok(field, "metric_archive_max_mib field must be exposed");
  assert.equal(field.fallback, 512);
  for (const ok of [0, 64, 512, 1048576]) {
    assert.equal(isValidTelemetryFieldValue(field, ok), true, `expected ${ok} valid`);
  }
  for (const bad of [-1, 1, 63, 1048577, 128.5, Number.NaN]) {
    assert.equal(isValidTelemetryFieldValue(field, bad), false, `expected ${bad} invalid`);
  }
});

test("settings.database and settings.telemetry keys exist across all 5 locales", () => {
  const locales = ["en", "id_ID", "ja_JP", "zh_CN", "zh_TW"];
  const dbKeys = [
    "cold_archive",
    "cold_archive_description",
    "traffic_evidence",
    "traffic_evidence_description",
    "local_total_description",
    "maintenance_deferred",
    "maintenance_deferred_hint",
  ];
  const telemetryKeys = [
    "title",
    "description",
    "hot",
    "archive",
    "archive_max_mib",
    "archive_max_mib_hint",
    "budget",
    "minutes",
    "days",
    "mib",
    "invalid",
    "precision",
    "retention_notice",
  ];
  for (const locale of locales) {
    const json = JSON.parse(
      readFileSync(new URL(`../src/i18n/locales/${locale}.json`, import.meta.url), "utf8"),
    );
    const dbSection = json?.settings?.database as Record<string, string>;
    for (const key of dbKeys) {
      assert.equal(typeof dbSection?.[key], "string", `${locale}: settings.database.${key}`);
      assert.ok(dbSection[key].trim(), `${locale}: settings.database.${key}`);
    }
    const telemetrySection = json?.settings?.telemetry as Record<string, string>;
    for (const key of telemetryKeys) {
      assert.equal(typeof telemetrySection?.[key], "string", `${locale}: settings.telemetry.${key}`);
      assert.ok(telemetrySection[key].trim(), `${locale}: settings.telemetry.${key}`);
    }
  }
});
