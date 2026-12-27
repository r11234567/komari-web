import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { resolveBindConfirmTarget } from "../src/utils/bindTarget.ts";
import { runReturnRouteBatchCreate } from "../src/utils/returnRouteBatch.ts";
import { resolveActiveThemeShort } from "../src/utils/themeConfiguration.ts";

const OperationState = {
  UNSPECIFIED: 0,
  QUEUED: 1,
  RUNNING: 2,
  CANCEL_REQUESTED: 3,
  CANCELLED: 4,
  DEADLINE_EXCEEDED: 5,
  FAILED: 6,
  SUCCEEDED: 7,
} as const;

function loadExecTaskStatus() {
  const code = ts.transpileModule(
    readFileSync(new URL("../src/utils/execTaskStatus.ts", import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const exports: Record<string, any> = {};
  vm.runInNewContext(code, {
    exports,
    require(name: string) {
      if (name === "@komari/proto/komari/common/v1/common_pb") {
        return { OperationState };
      }
      throw new Error(`Unexpected import ${name}`);
    },
  });
  return exports.resolveExecTaskStatus as typeof import("../src/utils/execTaskStatus.ts").resolveExecTaskStatus;
}

const resolveExecTaskStatus = loadExecTaskStatus();

test("M-39: resolveBindConfirmTarget resolves name and UUID across migration, candidate, and manual paths", () => {
  const candidates = [{ agentId: "cand-1", name: "Recommended Node" }];
  const allServers = [{ uuid: "manual-1", name: "Manual Node" }, { uuid: "cand-1", name: "Fallback Name" }];

  assert.deepEqual(
    resolveBindConfirmTarget("cand-1", "", candidates, allServers),
    { agentId: "cand-1", name: "Recommended Node" },
  );
  assert.deepEqual(
    resolveBindConfirmTarget("", "cand-1", candidates, allServers),
    { agentId: "cand-1", name: "Recommended Node" },
  );
  assert.deepEqual(
    resolveBindConfirmTarget("", "manual-1", candidates, allServers),
    { agentId: "manual-1", name: "Manual Node" },
  );
  assert.deepEqual(
    resolveBindConfirmTarget("", "unknown-uuid", candidates, allServers),
    { agentId: "unknown-uuid", name: "unknown-uuid" },
  );
  assert.equal(resolveBindConfirmTarget("", "   ", candidates, allServers), null);
});

test("M-41: resolveExecTaskStatus surfaces stream disconnection only on non-terminal tasks", () => {
  assert.deepEqual(
    { ...resolveExecTaskStatus(OperationState.RUNNING, null, null, "stream reset") },
    { status: "disconnected", color: "orange" },
  );
  assert.deepEqual(
    { ...resolveExecTaskStatus(OperationState.QUEUED, null, null, "EOF") },
    { status: "disconnected", color: "orange" },
  );
  assert.deepEqual(
    { ...resolveExecTaskStatus(OperationState.CANCEL_REQUESTED, null, null, "network lost") },
    { status: "disconnected", color: "orange" },
  );
  // Terminal states remain authoritative even if a late stream error was recorded.
  assert.deepEqual(
    { ...resolveExecTaskStatus(OperationState.SUCCEEDED, "2026-12-27T00:00:00Z", 0, "closed") },
    { status: "success", color: "green" },
  );
  assert.deepEqual(
    { ...resolveExecTaskStatus(OperationState.FAILED, "2026-12-27T00:00:00Z", 1, "closed") },
    { status: "failed", color: "red" },
  );
  assert.deepEqual(
    { ...resolveExecTaskStatus(OperationState.CANCELLED, "2026-12-27T00:00:00Z", 0, "closed") },
    { status: "cancelled", color: "gray" },
  );
  // Empty streamError keeps running state intact.
  assert.deepEqual(
    { ...resolveExecTaskStatus(OperationState.RUNNING, null, null, "") },
    { status: "running", color: "blue" },
  );
});

test("M-45: resolveActiveThemeShort falls back to default when theme is empty or disallowed", () => {
  assert.equal(resolveActiveThemeShort(undefined, { panel_isolation_mode: "split" }), "default");
  assert.equal(resolveActiveThemeShort("", { panel_isolation_mode: "single_origin" }), "default");
  assert.equal(resolveActiveThemeShort("   ", { shared_origin_themes_enabled: true }), "default");
  assert.equal(resolveActiveThemeShort("custom-theme", { panel_isolation_mode: "single_origin" }), "default");
  assert.equal(resolveActiveThemeShort("custom-theme", { panel_isolation_mode: "split" }), "custom-theme");
  assert.equal(resolveActiveThemeShort("custom-theme", { shared_origin_themes_enabled: true }), "custom-theme");
});

test("M-148: runReturnRouteBatchCreate isolates partial failures for safe retry", async () => {
  const calls: string[] = [];
  const firstRun = await runReturnRouteBatchCreate(["a", "b", "c"], async (client) => {
    calls.push(client);
    if (client === "b") {
      throw new Error("temporary failure");
    }
    return { dispatched: client === "a" };
  });
  assert.deepEqual(calls, ["a", "b", "c"]);
  assert.deepEqual(firstRun.succeeded, ["a", "c"]);
  assert.equal(firstRun.dispatched, 1);
  assert.deepEqual(firstRun.failed.map((item) => item.client), ["b"]);

  const retryCalls: string[] = [];
  const retryRun = await runReturnRouteBatchCreate(
    firstRun.failed.map((item) => item.client),
    async (client) => {
      retryCalls.push(client);
      return { dispatched: true };
    },
  );
  assert.deepEqual(retryCalls, ["b"]);
  assert.deepEqual(retryRun.succeeded, ["b"]);
  assert.equal(retryRun.failed.length, 0);
  assert.equal(retryRun.dispatched, 1);
});

test("Wave 4A source invariants for M-38/M-42/M-43/M-46/M-47/M-48/M-51/M-106", () => {
  const bind = readFileSync(new URL("../src/pages/bind.tsx", import.meta.url), "utf8");
  assert.match(bind, /actionInFlightRef/);
  assert.match(bind, /disabled=\{actionBusy\}/);
  assert.match(bind, /resolveBindConfirmTarget/);

  const exec = readFileSync(new URL("../src/pages/admin/exec.tsx", import.meta.url), "utf8");
  assert.match(exec, /capabilitiesState === "ready" && executionCapableNodes\.has/);
  assert.match(exec, /startWatchExecution/);
  assert.match(exec, /executionControllersRef\.current\.get\(executionId\) === controller/);

  const signOn = readFileSync(new URL("../src/pages/admin/settings/sign-on.tsx", import.meta.url), "utf8");
  assert.match(signOn, /providerCatalogError/);
  assert.match(signOn, /providerFieldsError/);
  assert.match(signOn, /providerSaveError/);
  assert.doesNotMatch(signOn, /if \(providerError\)/);

  const theme = readFileSync(new URL("../src/pages/admin/settings/theme.tsx", import.meta.url), "utf8");
  assert.match(theme, /const loading = themesLoading \|\| settingsLoading;/);
  assert.match(theme, /importPreviewUrl/);
  assert.match(theme, /trimmedUrl !== importPreviewUrl/);
  assert.match(theme, /updateTheme = async \(themeShort: string\): Promise<boolean>/);

  const metrics = readFileSync(new URL("../src/pages/admin/settings/metrics.tsx", import.meta.url), "utf8");
  assert.match(metrics, /succeededNames: Set<string>; failedNames: Set<string>/);
  assert.match(metrics, /setBatchMetricNames\(Array\.from\(result\.failedNames\)\)/);

  const pingTask = readFileSync(new URL("../src/pages/admin/pingTask_Task.tsx", import.meta.url), "utf8");
  assert.match(pingTask, /if \(editSaving\) return;/);
  assert.match(pingTask, /Number\.isInteger\(newForm\.interval\) \|\| newForm\.interval < 1/);
  assert.match(pingTask, /if \(rollbackForm\) setForm\(rollbackForm\);/);

  const useSensitive = readFileSync(new URL("../src/hooks/useSensitiveSetting.ts", import.meta.url), "utf8");
  assert.match(useSensitive, /onSuccess\?\.\(\)/);

  const reverseProxy = readFileSync(new URL("../src/pages/admin/settings/reverse-proxy.tsx", import.meta.url), "utf8");
  assert.match(reverseProxy, /throw new Error\(localizedError\(error\)\);/);
  assert.doesNotMatch(reverseProxy, /onClose=\{\(\) => \{ action\.close\(\); setPeers\(undefined\); \}\}/);
  assert.doesNotMatch(reverseProxy, /onClose=\{\(\) => \{ action\.close\(\); setOrigin\(undefined\); \}\}/);

  const sessions = readFileSync(new URL("../src/pages/admin/sessions.tsx", import.meta.url), "utf8");
  assert.match(sessions, /onClick=\{fetchSessions\}/);

  const log = readFileSync(new URL("../src/pages/admin/log.tsx", import.meta.url), "utf8");
  assert.match(log, /\[page, limit, reloadNonce\]/);
  assert.match(log, /setError\(null\)/);

  const account = readFileSync(new URL("../src/contexts/AccountContext.tsx", import.meta.url), "utf8");
  assert.match(account, /clearSudo\(\);/);
  assert.match(account, /requestIdRef/);

  const api = readFileSync(new URL("../src/lib/api.ts", import.meta.url), "utf8");
  assert.match(api, /settingsRequestId/);
  assert.match(api, /void reloadGlobalSettings\(\)\.catch\(\(\) => \{\}\);/);
});
