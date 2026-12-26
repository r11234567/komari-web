import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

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
  assert.ok(card.includes("settings.database.cold_archive"), "card must display cold archive breakdown");
  assert.ok(card.includes("settings.database.traffic_evidence"), "card must display traffic evidence breakdown");
  assert.ok(card.includes("deriveColdArchiveBytes"), "card must derive cold archive bytes cleanly");
  assert.ok(card.includes("classifyMaintenanceOutcome"), "card must distinguish deferred vacuum from hard failure");
  assert.ok(card.includes('color={lastNotice.kind === "deferred" ? "amber" : "red"}'), "card must render deferred notice in amber, not red");
});

test("settings.database breakdown and deferred keys exist across all 5 locales", () => {
  const locales = ["en", "id_ID", "ja_JP", "zh_CN", "zh_TW"];
  const keys = [
    "cold_archive",
    "cold_archive_description",
    "traffic_evidence",
    "traffic_evidence_description",
    "local_total_description",
    "maintenance_deferred",
    "maintenance_deferred_hint",
  ];
  for (const locale of locales) {
    const json = JSON.parse(
      readFileSync(new URL(`../src/i18n/locales/${locale}.json`, import.meta.url), "utf8"),
    );
    const section = json?.settings?.database as Record<string, string>;
    for (const key of keys) {
      assert.equal(typeof section?.[key], "string", `${locale}: settings.database.${key}`);
      assert.ok(section[key].trim(), `${locale}: settings.database.${key}`);
    }
  }
});
