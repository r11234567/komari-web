import assert from "node:assert/strict";
import test from "node:test";
import type { PluginPackage, PluginPermissions } from "@komari/proto/komari/plugin/v1/plugin_pb";
import { pluginPackageSource, pluginPackageTargets, pluginPermissionChanges } from "../src/utils/pluginPackagePolicy.ts";

test("plugin package approval binds identity, bytes, version, full permissions and current revision", () => {
  const review = { plugin: { shortName: "example", version: "1.0.0" }, digest: "package-a", permissionsHash: "permissions-a", currentDigest: "active-a" } as PluginPackage;
  const original = pluginPackageTargets(review);
  for (const field of ["digest", "permissionsHash", "currentDigest"] as const) {
    assert.notDeepEqual(pluginPackageTargets({ ...review, [field]: "changed" }), original);
  }
  for (const field of ["shortName", "version"] as const) {
    assert.notDeepEqual(pluginPackageTargets({ ...review, plugin: { ...review.plugin!, [field]: "changed" } }), original);
  }
});

test("permission review includes execution/injection privileges and runtime settings", () => {
  const before = {} as PluginPermissions;
  const after = { allowHtmlInject: true, allowExec: true, timeoutSeconds: 60, maxHttpBodyBytes: 10n } as PluginPermissions;
  const changes = pluginPermissionChanges(before, after).filter(item => item.changed);
  assert.deepEqual(changes.map(item => item.field).sort(), ["allowExec", "allowHtmlInject", "maxHttpBodyBytes", "timeoutSeconds"].sort());
  assert.equal(pluginPermissionChanges(before, before).some(item => item.changed), false);
});

test("package proof covers immediate start and both optional data permissions", () => {
  const review = { plugin: { shortName: "example", version: "1" }, digest: "new", permissionsHash: "hash", currentDigest: "" } as PluginPackage;
  const access = { $typeName: "komari.plugin.v1.LegacyPluginDataAccess" as const, privateMonitoring: true, publicAddresses: false, revision: 7n };
  assert.deepEqual(pluginPackageTargets(review, { enable: false, legacyDataAccess: access }).slice(5), ["false", "7", "true", "false"]);
  assert.deepEqual(pluginPackageTargets(review, { enable: true }).slice(5), ["true"]);
  assert.deepEqual(pluginPackageTargets(review, { enable: true, executionTier: 3 }).slice(5), ["true", "3"]);
});

test("package sources use translatable categories without rewriting URLs or uploaded names", () => {
  assert.deepEqual(pluginPackageSource("Existing installation snapshot"), { kind: "existing", detail: "" });
  assert.deepEqual(pluginPackageSource("Direct upload"), { kind: "direct", detail: "" });
  assert.deepEqual(pluginPackageSource("Chunked upload: 插件.zip"), { kind: "chunked", detail: "插件.zip" });
  const source = "https://catalog.example/v1.json\nhttps://download.example/plugin.zip";
  assert.deepEqual(pluginPackageSource(source), { kind: "catalog", detail: source });
});
