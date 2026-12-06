import assert from "node:assert/strict";
import test from "node:test";
import type { PluginJobTarget } from "@komari/proto/komari/pluginjob/v1/pluginjob_pb";
import {
  AvailabilityValue,
  SandboxDiagnosticValue,
  TaskDiagnosticValue,
  buildPreparationCommands,
  describeTaskStatus,
  hasPreparationCommands,
} from "../src/utils/pluginJobPreparation.ts";

test("describeTaskStatus prioritizes structured task and sandbox diagnostics", () => {
  assert.equal(
    describeTaskStatus(AvailabilityValue.TASK_UNSUPPORTED, TaskDiagnosticValue.MISSING_POLICY).key,
    "plugin.agent_targets.task_missing_policy",
  );
  assert.equal(
    describeTaskStatus(AvailabilityValue.TASK_UNSUPPORTED, TaskDiagnosticValue.MISSING_EXPORT).key,
    "plugin.agent_targets.task_missing_export",
  );
  assert.equal(
    describeTaskStatus(
      AvailabilityValue.SANDBOX_UNAVAILABLE,
      TaskDiagnosticValue.UNSPECIFIED,
      SandboxDiagnosticValue.USERNS_RESTRICTED,
    ).key,
    "plugin.agent_targets.sandbox_userns_restricted",
  );
  assert.equal(
    describeTaskStatus(AvailabilityValue.TASK_UNSUPPORTED, TaskDiagnosticValue.UNSPECIFIED).key,
    "plugin.agent_targets.task_unsupported",
  );
});

test("buildPreparationCommands includes --preset ai for mediaUnlock and sync-ipqa-export for ipqa.readArchive", () => {
  const digest = "a".repeat(64);
  const mediaTarget = {
    agentId: "node-1",
    tasks: [{
      task: "mediaUnlock.probe",
      version: 1,
      availability: AvailabilityValue.TASK_UNSUPPORTED,
      diagnostic: TaskDiagnosticValue.MISSING_POLICY,
    }],
  } as PluginJobTarget;
  assert.equal(hasPreparationCommands(mediaTarget), true);
  assert.deepEqual(
    buildPreparationCommands(mediaTarget, "'/etc/komari/services/komari-agent.json'", "unlock-test", digest),
    [{
      key: "install-media-unlock",
      command: "sudo komari-host install-media-unlock --manifest '/etc/komari/services/komari-agent.json' --preset ai",
    }],
  );

  const ipqaTarget = {
    agentId: "node-2",
    tasks: [{
      task: "ipqa.readArchive",
      version: 1,
      availability: AvailabilityValue.TASK_UNSUPPORTED,
      diagnostic: TaskDiagnosticValue.MISSING_EXPORT,
    }],
  } as PluginJobTarget;
  assert.equal(hasPreparationCommands(ipqaTarget), true);
  assert.deepEqual(
    buildPreparationCommands(ipqaTarget, "'/etc/komari/services/komari-agent.json'", "ipqa-alert-report", digest),
    [{
      key: "sync-ipqa-export",
      command: "sudo komari-host sync-ipqa-export --manifest '/etc/komari/services/komari-agent.json' --source ~/.ipqa/data --timer install",
    }],
  );
});
