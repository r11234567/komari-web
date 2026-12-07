import assert from "node:assert/strict";
import test from "node:test";
import type { PluginJobTarget } from "@komari/proto/komari/pluginjob/v1/pluginjob_pb";
import {
  AvailabilityValue,
  SandboxDiagnosticValue,
  TaskDiagnosticValue,
  buildOneShotPrepareCommand,
  buildPreparationCommands,
  describeTaskStatus,
  hasPreparationCommands,
  selectDiagnosticDetail,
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
    describeTaskStatus(AvailabilityValue.TASK_UNSUPPORTED, TaskDiagnosticValue.HOST_TOOL_OUTDATED).key,
    "plugin.agent_targets.task_host_tool_outdated",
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

test("buildPreparationCommands hides setup-plugin-sandbox when unfixable by setup command", () => {
  const digest = "a".repeat(64);
  for (const diag of [
    SandboxDiagnosticValue.HOST_TOOL_OUTDATED,
    SandboxDiagnosticValue.UNTRUSTED_PATH,
    SandboxDiagnosticValue.NON_SYSTEMD,
  ]) {
    const blockedTarget = {
      agentId: "node-blocked",
      sandboxDiagnostic: diag,
      tasks: [{
        task: "cpuSteal.sample",
        version: 1,
        availability: AvailabilityValue.SANDBOX_UNAVAILABLE,
        sandboxDiagnostic: diag,
      }],
    } as PluginJobTarget;
    assert.equal(hasPreparationCommands(blockedTarget), false);
    assert.deepEqual(
      buildPreparationCommands(blockedTarget, "'/etc/komari/services/komari-agent.json'", "cpu-steal", digest),
      [],
    );
  }

  for (const diag of [
    SandboxDiagnosticValue.BWRAP_MISSING,
    SandboxDiagnosticValue.USERNS_RESTRICTED,
  ]) {
    const fixableTarget = {
      agentId: "node-bwrap",
      supportsPreparePlugin: true,
      sandboxDiagnostic: diag,
      tasks: [{
        task: "cpuSteal.sample",
        version: 1,
        availability: AvailabilityValue.SANDBOX_UNAVAILABLE,
        sandboxDiagnostic: diag,
      }],
    } as PluginJobTarget;
    assert.equal(hasPreparationCommands(fixableTarget), true);
    assert.deepEqual(
      buildPreparationCommands(fixableTarget, "'/etc/komari/services/komari-agent.json'", "cpu-steal", digest),
      [{
        key: "setup-plugin-sandbox",
        command: "sudo komari-host setup-plugin-sandbox --manifest '/etc/komari/services/komari-agent.json'",
      }],
    );
    assert.equal(
      buildOneShotPrepareCommand(fixableTarget, "'/etc/komari/services/komari-agent.json'", "cpu-steal", digest),
      "sudo komari-host prepare-plugin --manifest '/etc/komari/services/komari-agent.json' --plugin cpu-steal --sha256 " + digest + " --task cpuSteal.sample --version 1",
    );
    const legacyTarget = { ...fixableTarget, supportsPreparePlugin: false } as PluginJobTarget;
    assert.equal(
      buildOneShotPrepareCommand(legacyTarget, "'/etc/komari/services/komari-agent.json'", "cpu-steal", digest),
      undefined,
    );
  }
});

test("buildPreparationCommands includes --preset ai for mediaUnlock and sync-ipqa-export for ipqa.readArchive", () => {
  const digest = "a".repeat(64);
  const mediaTarget = {
    agentId: "node-1",
    supportsPreparePlugin: true,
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
      command: "sudo komari-host install-media-unlock --manifest '/etc/komari/services/komari-agent.json' --preset all",
    }],
  );
  assert.equal(
    buildOneShotPrepareCommand(mediaTarget, "'/etc/komari/services/komari-agent.json'", "unlock-test", digest),
    "sudo komari-host prepare-plugin --manifest '/etc/komari/services/komari-agent.json' --plugin unlock-test --sha256 " + digest + " --task mediaUnlock.probe --version 1 --media-preset all",
  );

  const ipqaTarget = {
    agentId: "node-2",
    supportsPreparePlugin: true,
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
  assert.equal(
    buildOneShotPrepareCommand(ipqaTarget, "'/etc/komari/services/komari-agent.json'", "ipqa-alert-report", digest),
    "sudo komari-host prepare-plugin --manifest '/etc/komari/services/komari-agent.json' --plugin ipqa-alert-report --sha256 " + digest + " --task ipqa.readArchive --version 1 --ipqa-source ~/.ipqa/data --ipqa-timer install",
  );
  assert.equal(
    buildOneShotPrepareCommand({
      agentId: "node-fresh-bwrap",
      supportsPreparePlugin: true,
      sandboxDiagnostic: SandboxDiagnosticValue.BWRAP_MISSING,
      tasks: [
        {
          task: "mediaUnlock.probe",
          version: 1,
          availability: AvailabilityValue.SANDBOX_UNAVAILABLE,
          sandboxDiagnostic: SandboxDiagnosticValue.BWRAP_MISSING,
        },
        {
          task: "ipqa.readArchive",
          version: 1,
          availability: AvailabilityValue.SANDBOX_UNAVAILABLE,
          sandboxDiagnostic: SandboxDiagnosticValue.BWRAP_MISSING,
        },
      ],
    } as PluginJobTarget, "'/etc/komari/services/komari-agent.json'", "bundle-plugin", digest),
    "sudo komari-host prepare-plugin --manifest '/etc/komari/services/komari-agent.json' --plugin bundle-plugin --sha256 " + digest + " --task-ref mediaUnlock.probe@1 --task-ref ipqa.readArchive@1 --media-preset all --ipqa-source ~/.ipqa/data --ipqa-timer install",
  );
  assert.equal(
    buildOneShotPrepareCommand({
      agentId: "node-blocked",
      sandboxDiagnostic: SandboxDiagnosticValue.HOST_TOOL_OUTDATED,
      tasks: [{
        task: "cpuSteal.sample",
        version: 1,
        availability: AvailabilityValue.SANDBOX_UNAVAILABLE,
        sandboxDiagnostic: SandboxDiagnosticValue.HOST_TOOL_OUTDATED,
      }],
    } as PluginJobTarget, "'/etc/komari/services/komari-agent.json'", "cpu-steal", digest),
    undefined,
  );

  assert.equal(
    selectDiagnosticDetail(
      AvailabilityValue.TASK_UNSUPPORTED,
      TaskDiagnosticValue.CHECK_FAILED,
      "exit status 2",
      "ignored sandbox detail",
    ),
    "exit status 2",
  );
  assert.equal(
    selectDiagnosticDetail(
      AvailabilityValue.SANDBOX_UNAVAILABLE,
      TaskDiagnosticValue.UNSPECIFIED,
      "",
      "bwrap: setting up uid map: Permission denied",
    ),
    "bwrap: setting up uid map: Permission denied",
  );
});

test("buildPreparationCommands omits egress commands by default for Tier 1, emits authorize-sandbox-egress only on opt-out, and emits sha256 authorize-plugin-job for Tier 2", () => {
  const digest = "b".repeat(64);
  const path = "'/etc/komari/services/komari-agent.json'";
  const tier1DefaultTarget = {
    agentId: "node-tier1-default",
    supportsPreparePlugin: true,
    sandboxEgressDenied: false,
    tasks: [{
      task: "sandbox.execNet",
      version: 1,
      availability: AvailabilityValue.READY,
      locallyApproved: true,
    }],
  } as PluginJobTarget;
  assert.equal(hasPreparationCommands(tier1DefaultTarget), false);
  assert.deepEqual(buildPreparationCommands(tier1DefaultTarget, path, "net-plugin", digest), []);

  const tier1OptOutTarget = {
    agentId: "node-tier1-opted-out",
    supportsPreparePlugin: true,
    sandboxEgressDenied: true,
    tasks: [{
      task: "sandbox.execNet",
      version: 1,
      availability: AvailabilityValue.READY,
      diagnostic: TaskDiagnosticValue.EGRESS_APPROVAL_REQUIRED,
      locallyApproved: false,
    }],
  } as PluginJobTarget;
  assert.equal(hasPreparationCommands(tier1OptOutTarget), true);
  assert.deepEqual(
    buildPreparationCommands(tier1OptOutTarget, path, "net-plugin", digest),
    [{
      key: "authorize-sandbox-egress",
      command: `sudo komari-host authorize-sandbox-egress --manifest ${path}`,
    }],
  );
  assert.equal(
    buildOneShotPrepareCommand(tier1OptOutTarget, path, "net-plugin", digest),
    `sudo komari-host authorize-sandbox-egress --manifest ${path}`,
  );
  assert.equal(
    describeTaskStatus(AvailabilityValue.READY, TaskDiagnosticValue.EGRESS_APPROVAL_REQUIRED).key,
    "plugin.agent_targets.task_egress_approval_required",
  );

  const tier2Target = {
    agentId: "node-tier2",
    supportsPreparePlugin: true,
    tasks: [{
      task: "host.exec",
      version: 1,
      availability: AvailabilityValue.READY,
      locallyApproved: false,
    }],
  } as PluginJobTarget;
  assert.equal(hasPreparationCommands(tier2Target), true);
  assert.deepEqual(
    buildPreparationCommands(tier2Target, path, "host-plugin", digest),
    [{
      key: "authorize-plugin-job",
      command: `sudo komari-host authorize-plugin-job --manifest ${path} --plugin host-plugin --sha256 ${digest} --task host.exec --version 1`,
    }],
  );
});
