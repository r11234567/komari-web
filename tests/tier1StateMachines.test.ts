import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import {
  RECONNECT_INITIAL_DELAY_MS,
  RECONNECT_MAX_DELAY_MS,
  computeReconnectDelayMs,
  waitWithBackoff,
} from "../src/utils/reconnectBackoff.ts";
import type { Record as LiveRecord } from "../src/types/LiveData.ts";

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

const AgentStatus = {
  UNSPECIFIED: 0,
  ONLINE: 1,
  OFFLINE: 2,
} as const;

function loadModule(relPath: string, mocks: Record<string, unknown>) {
  const code = ts.transpileModule(
    readFileSync(new URL(relPath, import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const exports: Record<string, any> = {};
  vm.runInNewContext(code, {
    exports,
    require(name: string) {
      if (name in mocks) return mocks[name];
      throw new Error(`Unexpected import ${name}`);
    },
  });
  return exports;
}

const { resolveExecTaskStatus } = loadModule("../src/utils/execTaskStatus.ts", {
  "@komari/proto/komari/common/v1/common_pb": { OperationState },
});

const { applyAgentStatusUpdate } = loadModule("../src/utils/liveStatusUpdate.ts", {
  "@komari/proto/komari/browser/v1/browser_pb": { AgentStatus },
});

function makeRecord(cpuUsage = 10): LiveRecord {
  return {
    cpu: { usage: cpuUsage },
    ram: { used: 100 },
    swap: { used: 0 },
    load: { load1: 0.1, load5: 0.2, load15: 0.3 },
    disk: { used: 500 },
    network: { up: 1, down: 2, totalUp: 10, totalDown: 20 },
    connections: { tcp: 5, udp: 1 },
    uptime: 60,
    process: 12,
    message: "",
    updated_at: "2026-12-25T00:00:00Z",
  };
}

test("resolveExecTaskStatus does not treat proto3 zero exit_code on CANCELLED/FAILED as success", () => {
  assert.deepEqual(
    { ...resolveExecTaskStatus(OperationState.CANCELLED, "2026-12-25T00:00:00Z", 0) },
    { status: "cancelled", color: "gray" },
  );
  assert.deepEqual(
    { ...resolveExecTaskStatus(OperationState.FAILED, "2026-12-25T00:00:00Z", 0) },
    { status: "failed", color: "red" },
  );
  assert.deepEqual(
    { ...resolveExecTaskStatus(OperationState.DEADLINE_EXCEEDED, "2026-12-25T00:00:00Z", 0) },
    { status: "timeout", color: "orange" },
  );
  assert.deepEqual(
    { ...resolveExecTaskStatus(OperationState.SUCCEEDED, "2026-12-25T00:00:00Z", 1) },
    { status: "success", color: "green" },
  );
  assert.deepEqual(
    { ...resolveExecTaskStatus(OperationState.CANCEL_REQUESTED, null, 0) },
    { status: "cancelling", color: "orange" },
  );
  assert.deepEqual(
    { ...resolveExecTaskStatus(OperationState.QUEUED, null, null) },
    { status: "running", color: "blue" },
  );
  assert.deepEqual(
    { ...resolveExecTaskStatus(OperationState.RUNNING, null, null) },
    { status: "running", color: "blue" },
  );
  assert.deepEqual(
    { ...resolveExecTaskStatus(undefined, "2026-12-25T00:00:00Z", 0) },
    { status: "success", color: "green" },
  );
  assert.deepEqual(
    { ...resolveExecTaskStatus(undefined, "2026-12-25T00:00:00Z", 2) },
    { status: "failed", color: "red" },
  );
});

test("computeReconnectDelayMs scales exponentially with bounded jitter and ceiling", () => {
  assert.equal(computeReconnectDelayMs(1, () => 0.5), RECONNECT_INITIAL_DELAY_MS);
  assert.equal(computeReconnectDelayMs(2, () => 0.5), 1000);
  assert.equal(computeReconnectDelayMs(3, () => 0.5), 2000);
  assert.equal(computeReconnectDelayMs(20, () => 0.5), RECONNECT_MAX_DELAY_MS);

  // Jitter extremes stay clamped inside [initial, max].
  assert.equal(computeReconnectDelayMs(1, () => 0), RECONNECT_INITIAL_DELAY_MS);
  assert.equal(computeReconnectDelayMs(2, () => 0), 750);
  assert.equal(computeReconnectDelayMs(2, () => 1), 1250);
  assert.equal(computeReconnectDelayMs(20, () => 1), RECONNECT_MAX_DELAY_MS);
});

test("waitWithBackoff resolves early when aborted", async () => {
  const controller = new AbortController();
  const started = Date.now();
  const promise = waitWithBackoff(controller.signal, 5_000);
  controller.abort();
  await promise;
  assert.ok(Date.now() - started < 1_000);
});

test("applyAgentStatusUpdate handles online, offline, and tombstone frames", () => {
  const initial = { online: [] as string[], data: {} as Record<string, LiveRecord> };

  const online = applyAgentStatusUpdate(
    initial,
    { agentId: "a1", status: AgentStatus.ONLINE },
    {} as never,
    () => makeRecord(42),
  );
  assert.equal(online.changed, true);
  assert.deepEqual([...online.online], ["a1"]);
  assert.equal(online.data.a1.cpu.usage, 42);

  // Offline removes from online list but keeps last known telemetry record.
  const offline = applyAgentStatusUpdate(
    online,
    { agentId: "a1", status: AgentStatus.OFFLINE },
    {} as never,
    () => makeRecord(42),
  );
  assert.equal(offline.changed, true);
  assert.deepEqual([...offline.online], []);
  assert.equal(offline.data.a1.cpu.usage, 42);

  // Tombstone (UNSPECIFIED with no report) removes from both online and data.
  const tombstoned = applyAgentStatusUpdate(
    online,
    { agentId: "a1", status: AgentStatus.UNSPECIFIED },
    undefined,
    () => makeRecord(0),
  );
  assert.equal(tombstoned.changed, true);
  assert.deepEqual([...tombstoned.online], []);
  assert.equal("a1" in tombstoned.data, false);

  // Repeated tombstone for already-absent agent is a no-op.
  const repeated = applyAgentStatusUpdate(
    tombstoned,
    { agentId: "a1", status: AgentStatus.UNSPECIFIED },
    undefined,
    () => makeRecord(0),
  );
  assert.equal(repeated.changed, false);
});
