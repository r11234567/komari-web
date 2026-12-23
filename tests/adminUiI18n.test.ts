import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { alertKinds } from "../src/utils/notificationRouting.ts";
import { rescueSpecDigest } from "../src/utils/credentialAction.ts";
import { temporarySSHHelpURL } from "../src/utils/temporarySSHHelp.ts";
import { forkReadmeRawURL, forkReadmeRelativeURL, forkReadmeURL } from "../src/utils/forkDocumentation.ts";

type Catalog = { [key: string]: string | Catalog };

const locales = ["en", "id_ID", "ja_JP", "zh_CN", "zh_TW"];
const catalog = (locale: string): Catalog =>
  JSON.parse(readFileSync(new URL("../src/i18n/locales/" + locale + ".json", import.meta.url), "utf8"));
const readKey = (messages: Catalog, key: string) => {
  let value: Catalog | string | undefined = messages;
  for (const part of key.split(".")) {
    value = typeof value === "object" ? value[part] : undefined;
  }
  return value;
};

const pages = [
  "components/admin/AgentCredentialLifecycle.tsx",
  "components/admin/PerformanceDiagnostics.tsx",
  "components/admin/RescueConsole.tsx",
  "pages/admin/billing.tsx",
  "pages/admin/rescue.tsx",
  "pages/admin/returnRoute.tsx",
  "pages/admin/settings/notification.tsx",
  "api/credentialLifecycle.ts",
];

test("the sidebar and README resolve to the published panel fork", () => {
  const { menu } = JSON.parse(readFileSync(new URL("../src/config/menuConfig.json", import.meta.url), "utf8"));
  const docs = menu.find((item: { labelKey: string }) => item.labelKey === "common.documentation");
  assert.equal(docs.path, "https://github.com/r11234567/komari/blob/main/docs/README.md");
  assert.equal(docs.newTab, true);
  assert.equal(docs.bottom, true);
  assert.equal(forkReadmeRelativeURL("docs/README.md", false), docs.path);
  assert.equal(forkReadmeRelativeURL("README_zh-cn.md", false), forkReadmeURL.replace("README.md", "README_zh-cn.md"));
  assert.equal(forkReadmeRelativeURL("docs/assets/icon.png", true), forkReadmeRawURL.replace("README.md", "docs/assets/icon.png"));
  assert.equal(forkReadmeRelativeURL("https://example.com", false), "https://example.com");
});

test("temporary SSH help follows the UI language and opens the matching diagnosis", () => {
  const root = "https://github.com/r11234567/komari/blob/main/docs/guides/operations/";
  for (const locale of ["zh_CN", "zh-TW"]) {
    assert.equal(temporarySSHHelpURL(locale, "SSH_CONFIG_MISSING"), `${root}temporary-ssh.zh-CN.md#ssh_config_missing`);
  }
  for (const locale of ["en", "id_ID", "ja_JP"]) {
    assert.equal(temporarySSHHelpURL(locale, "SSH_NFT_RULES_INVALID"), `${root}temporary-ssh.md#ssh_nft_rules_invalid`);
  }
  assert.equal(temporarySSHHelpURL("zh_CN"), `${root}temporary-ssh.zh-CN.md#申请并验证`);
  assert.equal(temporarySSHHelpURL("en", "UNKNOWN_CODE"), `${root}temporary-ssh.md#request-and-confirm-access`);
  for (const code of ["SSH_FIREWALL_UNSUPPORTED", "SSH_FIREWALL_CHECK_FAILED", "SSH_UFW_IPSET_MISSING", "SSH_UFW_CHECK_FAILED"]) {
    assert.equal(temporarySSHHelpURL("zh_CN", code), `${root}temporary-ssh.zh-CN.md#${code.toLowerCase()}`);
    assert.equal(temporarySSHHelpURL("en", code), `${root}temporary-ssh.md#${code.toLowerCase()}`);
  }
});

test("temporary SSH binds the fixed port, IPv6 source, prior grant and enrollment to its 2FA proof", async () => {
  const base = { timeoutSeconds: 300, maxOutputBytes: 262144 };
  const sshWindow = { sourceIp: "2001:db8::5", previousGrantId: "A".repeat(32), enrollmentKeyId: "enrollment-one" };
  const spec = { ...base, sshPort: 8658, sshWindow };
  const proof = await rescueSpecDigest(spec);
  assert.equal(proof, "spec:66a43c7f3021d669ee7c2269649a7f92990151ced25a2611c663c7eb008bf794");
  assert.notEqual(await rescueSpecDigest({ ...spec, sshPort: 22 }), proof);
  for (const change of [{ sourceIp: "2001:db8::6" }, { previousGrantId: "" }, { enrollmentKeyId: "enrollment-two" }]) {
    assert.notEqual(await rescueSpecDigest({ ...spec, sshWindow: { ...sshWindow, ...change } }), proof);
  }
  assert.equal(await rescueSpecDigest(base), "spec:b2e20441b364b97ae585eedfb992f562bebb76bb0ef268c97020bf7a645b74e4");
});

test("the localized admin pages have their own translations in all supported languages", () => {
  const used = new Set([
    ...alertKinds.map((kind) => "settings.notification.alert_" + kind),
    "admin_dashboard.cost_year",
    "admin_dashboard.remaining_value",
    "common.region_flag_alt",
  ]);
  for (const page of pages) {
    const source = readFileSync(new URL("../src/" + page, import.meta.url), "utf8");
    for (const [key] of source.matchAll(/"(?:agent_credentials|billing|common|rescue|return_route|settings\.notification)\.[\w.]+(?<!_)(?=")/g)) {
      used.add(key.slice(1));
    }
  }

  const source = catalog("zh_CN");
  // These groups also contain labels selected at runtime by status or action.
  for (const group of ["agent_credentials", "billing", "rescue", "return_route"]) {
    for (const key of Object.keys(source[group])) used.add(group + "." + key);
  }
  const placeholders = (value: string) =>
    [...value.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((match) => match[1]).sort();

  for (const locale of locales) {
    const messages = catalog(locale);
    for (const key of used) {
      const value = readKey(messages, key);
      const original = readKey(source, key);
      assert.ok(typeof value === "string" && value.trim(), locale + ": " + key);
      assert.equal(typeof original, "string", "zh_CN: " + key);
      assert.deepEqual(placeholders(value), placeholders(original as string), locale + ": " + key);
    }
  }
});

test("bind page and add-node dialog are fully localized and EULA dialog is not nested", () => {
  const flatten = (obj: Catalog, prefix = ""): string[] =>
    Object.entries(obj).flatMap(([k, v]) =>
      typeof v === "string" ? [prefix ? `${prefix}.${k}` : k] : flatten(v, prefix ? `${prefix}.${k}` : k),
    );
  const placeholders = (value: string) =>
    [...value.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((match) => match[1]).sort();

  const zh = catalog("zh_CN");
  const required = [
    ...flatten(zh.bind as Catalog, "bind"),
    ...flatten(((zh.admin as Catalog).nodeTable as Catalog).addDialog as Catalog, "admin.nodeTable.addDialog"),
    "admin.nodeTable.emptyGuide.title",
    "admin.nodeTable.emptyGuide.description",
  ];
  for (const locale of locales) {
    const messages = catalog(locale);
    for (const key of required) {
      const value = readKey(messages, key);
      const original = readKey(zh, key);
      assert.ok(typeof value === "string" && value.trim(), `${locale}: ${key}`);
      assert.deepEqual(placeholders(value), placeholders(original as string), `${locale}: ${key}`);
    }
    const emptyDesc = readKey(messages, "admin.nodeTable.emptyGuide.description") as string;
    assert.ok(!/auto discovery|自动发现|自動發現|自動検出|penemuan otomatis/i.test(emptyDesc), `${locale}: stale emptyGuide`);
  }

  const layout = readFileSync(new URL("../src/pages/admin/_layout.tsx", import.meta.url), "utf8");
  const dialogOpens = layout.match(/<Dialog\.Content\b/g) ?? [];
  assert.equal(dialogOpens.length, 1, "EULA dialog must not nest Dialog.Content");
  assert.match(layout, /<Dialog\.Content[^>]*>\s*<Dialog\.Title>/);
});
