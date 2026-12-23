import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { classifyAgentUpgradeSupport } from "../src/utils/agentUpgradeSupport.ts";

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
