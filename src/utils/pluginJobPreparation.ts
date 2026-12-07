import type {
  Availability,
  PluginJobTarget,
  PluginJobTaskStatus,
  SandboxDiagnostic,
  TaskDiagnostic,
} from "@komari/proto/komari/pluginjob/v1/pluginjob_pb";

export const AvailabilityValue = {
  UNSPECIFIED: 0,
  READY: 1,
  ROOT_REQUIRED: 2,
  HOST_SETUP_REQUIRED: 3,
  SANDBOX_UNAVAILABLE: 4,
  TASK_UNSUPPORTED: 5,
  PROBES_DISABLED: 6,
  PANEL_KEY_REQUIRED: 7,
  EXPORT_REQUIRED: 8,
} as const satisfies Record<string, Availability>;

export const SandboxDiagnosticValue = {
  UNSPECIFIED: 0,
  BWRAP_MISSING: 1,
  USERNS_RESTRICTED: 2,
  HOST_TOOL_OUTDATED: 3,
  UNTRUSTED_PATH: 4,
  NON_SYSTEMD: 5,
  CHECK_FAILED: 6,
} as const satisfies Record<string, SandboxDiagnostic>;

export const TaskDiagnosticValue = {
  UNSPECIFIED: 0,
  READY: 1,
  AGENT_TOO_OLD: 2,
  MISSING_ARTIFACT: 3,
  MISSING_POLICY: 4,
  MISSING_EXPORT: 5,
  MISSING_CA_BUNDLE: 6,
  BWRAP_UNSUPPORTED: 7,
  PLATFORM_UNSUPPORTED: 8,
  CHECK_FAILED: 9,
  HOST_TOOL_OUTDATED: 10,
  EGRESS_APPROVAL_REQUIRED: 11,
} as const satisfies Record<string, TaskDiagnostic>;

export const isSandboxCommandFixable = (availability: Availability, sandboxDiagnostic?: SandboxDiagnostic) => {
  if (availability !== AvailabilityValue.HOST_SETUP_REQUIRED && availability !== AvailabilityValue.SANDBOX_UNAVAILABLE) {
    return false;
  }
  switch (sandboxDiagnostic) {
    case SandboxDiagnosticValue.HOST_TOOL_OUTDATED:
    case SandboxDiagnosticValue.UNTRUSTED_PATH:
    case SandboxDiagnosticValue.NON_SYSTEMD:
      return false;
    default:
      return true;
  }
};

export const needsSandbox = (task: PluginJobTaskStatus, targetSandboxDiagnostic?: SandboxDiagnostic) =>
  isSandboxCommandFixable(task.availability, task.sandboxDiagnostic || targetSandboxDiagnostic);

export const needsMedia = (task: PluginJobTaskStatus) =>
  task.task === "mediaUnlock.probe" && (
    task.diagnostic === TaskDiagnosticValue.MISSING_ARTIFACT ||
    task.diagnostic === TaskDiagnosticValue.MISSING_POLICY ||
    (task.diagnostic === TaskDiagnosticValue.UNSPECIFIED && task.availability === AvailabilityValue.TASK_UNSUPPORTED)
  );

export const needsIPQA = (task: PluginJobTaskStatus) =>
  task.task === "ipqa.readArchive" && (
    task.diagnostic === TaskDiagnosticValue.MISSING_EXPORT ||
    (task.diagnostic === TaskDiagnosticValue.UNSPECIFIED && task.availability === AvailabilityValue.TASK_UNSUPPORTED)
  );

export const needsEgressApproval = (task: PluginJobTaskStatus, sandboxEgressDenied?: boolean) =>
  Boolean(sandboxEgressDenied) && task.task === "sandbox.execNet";

export const needsApproval = (task: PluginJobTaskStatus) =>
  task.availability === AvailabilityValue.READY && !task.locallyApproved && task.task !== "sandbox.execNet";

export const hasPreparationCommands = (target: PluginJobTarget) =>
  target.tasks.some(task =>
    needsSandbox(task, target.sandboxDiagnostic) || needsMedia(task) || needsIPQA(task) || needsEgressApproval(task, target.sandboxEgressDenied) || needsApproval(task));

export function buildOneShotPrepareCommand(
  target: PluginJobTarget,
  path: string | undefined,
  short: string,
  digest: string,
): string | undefined {
  if (!target.supportsPreparePlugin || !path || !/^[a-f0-9]{64}$/.test(digest) || !/^[A-Za-z0-9_-]{1,64}$/.test(short)) {
    return undefined;
  }
  const unfixableSandbox = target.tasks.some(task =>
    (task.availability === AvailabilityValue.HOST_SETUP_REQUIRED || task.availability === AvailabilityValue.SANDBOX_UNAVAILABLE) &&
    !needsSandbox(task, target.sandboxDiagnostic));
  if (unfixableSandbox) {
    return undefined;
  }
  const tasksToPrepare = target.tasks.filter(task =>
    (needsSandbox(task, target.sandboxDiagnostic) || needsMedia(task) || needsIPQA(task) || needsEgressApproval(task, target.sandboxEgressDenied) || needsApproval(task)) &&
    /^[A-Za-z0-9_.-]{1,96}$/.test(task.task) && task.version > 0);
  if (tasksToPrepare.length === 0) {
    return undefined;
  }
  const egressOnly = tasksToPrepare.every(task => needsEgressApproval(task, target.sandboxEgressDenied) && !needsSandbox(task, target.sandboxDiagnostic));
  if (egressOnly) {
    return `sudo komari-host authorize-sandbox-egress --manifest ${path}`;
  }
  const parts = [
    `sudo komari-host prepare-plugin --manifest ${path} --plugin ${short} --sha256 ${digest}`,
  ];
  if (tasksToPrepare.length === 1) {
    parts.push(`--task ${tasksToPrepare[0].task} --version ${tasksToPrepare[0].version}`);
  } else {
    parts.push(tasksToPrepare.map(task => `--task-ref ${task.task}@${task.version}`).join(" "));
  }
  if (tasksToPrepare.some(task => needsMedia(task) || (task.task === "mediaUnlock.probe" && needsSandbox(task, target.sandboxDiagnostic)))) {
    parts.push("--media-preset all");
  }
  if (tasksToPrepare.some(task => needsIPQA(task) || (task.task === "ipqa.readArchive" && needsSandbox(task, target.sandboxDiagnostic)))) {
    parts.push("--ipqa-source ~/.ipqa/data --ipqa-timer install");
  }
  return parts.join(" ");
}

export function buildPreparationCommands(target: PluginJobTarget, path: string | undefined, short: string, digest: string) {
  if (!path) return [];
  const setup = target.tasks.some(task => needsSandbox(task, target.sandboxDiagnostic));
  const media = target.tasks.some(needsMedia);
  const ipqa = target.tasks.some(needsIPQA);
  const egress = target.tasks.some(task => needsEgressApproval(task, target.sandboxEgressDenied));
  const taskRefs = target.tasks.filter(task => needsApproval(task) && /^[A-Za-z0-9_.-]{1,96}$/.test(task.task) && task.version > 0);
  const commands: { key: string; command: string }[] = [];
  if (setup) commands.push({ key: "setup-plugin-sandbox", command: `sudo komari-host setup-plugin-sandbox --manifest ${path}` });
  if (egress) commands.push({ key: "authorize-sandbox-egress", command: `sudo komari-host authorize-sandbox-egress --manifest ${path}` });
  if (media) commands.push({ key: "install-media-unlock", command: `sudo komari-host install-media-unlock --manifest ${path} --preset all` });
  if (ipqa) commands.push({ key: "sync-ipqa-export", command: `sudo komari-host sync-ipqa-export --manifest ${path} --source ~/.ipqa/data --timer install` });
  if (taskRefs.length > 0 && /^[a-f0-9]{64}$/.test(digest) && /^[A-Za-z0-9_-]{1,64}$/.test(short)) {
    const base = `sudo komari-host authorize-plugin-job --manifest ${path} --plugin ${short} --sha256 ${digest}`;
    const scopes = taskRefs.length === 1
      ? `--task ${taskRefs[0].task} --version ${taskRefs[0].version}`
      : taskRefs.map(task => `--task-ref ${task.task}@${task.version}`).join(" ");
    commands.push({ key: "authorize-plugin-job", command: `${base} ${scopes}` });
  }
  return commands;
}

export function selectDiagnosticDetail(
  availability: Availability,
  diagnostic?: TaskDiagnostic,
  diagnosticDetail?: string,
  sandboxDiagnosticDetail?: string,
): string | undefined {
  if (diagnostic && diagnostic !== TaskDiagnosticValue.READY) {
    return diagnosticDetail || undefined;
  }
  if (availability === AvailabilityValue.SANDBOX_UNAVAILABLE || availability === AvailabilityValue.HOST_SETUP_REQUIRED) {
    return sandboxDiagnosticDetail || diagnosticDetail || undefined;
  }
  return undefined;
}

export function describeTaskStatus(
  availability: Availability,
  diagnostic?: TaskDiagnostic,
  sandboxDiagnostic?: SandboxDiagnostic,
): { key: string; fallback: string } {
  switch (diagnostic) {
    case TaskDiagnosticValue.MISSING_ARTIFACT:
      return { key: "plugin.agent_targets.task_missing_artifact", fallback: "MediaUnlockTest binary is not installed" };
    case TaskDiagnosticValue.MISSING_POLICY:
      return { key: "plugin.agent_targets.task_missing_policy", fallback: "Media unlock destination allowlist (.media-unlock.json) is missing" };
    case TaskDiagnosticValue.MISSING_EXPORT:
      return { key: "plugin.agent_targets.task_missing_export", fallback: "IPQA export directory is missing (run sync-ipqa-export)" };
    case TaskDiagnosticValue.MISSING_CA_BUNDLE:
      return { key: "plugin.agent_targets.task_missing_ca_bundle", fallback: "System CA certificate bundle not found" };
    case TaskDiagnosticValue.BWRAP_UNSUPPORTED:
      return { key: "plugin.agent_targets.task_bwrap_unsupported", fallback: "Bubblewrap is too old (--ro-bind-fd unsupported)" };
    case TaskDiagnosticValue.PLATFORM_UNSUPPORTED:
      return { key: "plugin.agent_targets.task_platform_unsupported", fallback: "Linux Agent required" };
    case TaskDiagnosticValue.AGENT_TOO_OLD:
      return { key: "plugin.agent_targets.task_unsupported", fallback: "Task unsupported by this Agent" };
    case TaskDiagnosticValue.HOST_TOOL_OUTDATED:
      return { key: "plugin.agent_targets.task_host_tool_outdated", fallback: "komari-host helper is outdated for this task; upgrade Agent and helper" };
    case TaskDiagnosticValue.CHECK_FAILED:
      return { key: "plugin.agent_targets.task_check_failed", fallback: "Task readiness check failed (see Agent log)" };
    case TaskDiagnosticValue.EGRESS_APPROVAL_REQUIRED:
      return { key: "plugin.agent_targets.task_egress_approval_required", fallback: "Sandbox egress was disabled locally on this node (deny-sandbox-egress)" };
  }
  if (availability === AvailabilityValue.SANDBOX_UNAVAILABLE || availability === AvailabilityValue.HOST_SETUP_REQUIRED) {
    switch (sandboxDiagnostic) {
      case SandboxDiagnosticValue.BWRAP_MISSING:
        return { key: "plugin.agent_targets.sandbox_bwrap_missing", fallback: "Bubblewrap (bwrap) is not installed" };
      case SandboxDiagnosticValue.USERNS_RESTRICTED:
        return { key: "plugin.agent_targets.sandbox_userns_restricted", fallback: "Unprivileged user namespaces blocked (AppArmor/kernel/container)" };
      case SandboxDiagnosticValue.HOST_TOOL_OUTDATED:
        return { key: "plugin.agent_targets.sandbox_host_tool_outdated", fallback: "komari-host helper is outdated; upgrade Agent and helper" };
      case SandboxDiagnosticValue.UNTRUSTED_PATH:
        return { key: "plugin.agent_targets.sandbox_untrusted_path", fallback: "Agent/helper path has non-root write permissions" };
      case SandboxDiagnosticValue.NON_SYSTEMD:
        return { key: "plugin.agent_targets.sandbox_non_systemd", fallback: "Linux systemd Agent installation required" };
      case SandboxDiagnosticValue.CHECK_FAILED:
        return { key: "plugin.agent_targets.sandbox_check_failed", fallback: "Sandbox self-check failed (see Agent log)" };
    }
  }
  switch (availability) {
    case AvailabilityValue.READY:
      return { key: "plugin.agent_targets.approval_required", fallback: "Local approval required" };
    case AvailabilityValue.ROOT_REQUIRED:
      return { key: "plugin.agent_targets.root_required", fallback: "Linux root required" };
    case AvailabilityValue.HOST_SETUP_REQUIRED:
      return { key: "plugin.agent_targets.host_setup_required", fallback: "Host setup required" };
    case AvailabilityValue.SANDBOX_UNAVAILABLE:
      return { key: "plugin.agent_targets.sandbox_unavailable", fallback: "Sandbox unavailable" };
    case AvailabilityValue.PROBES_DISABLED:
      return { key: "plugin.agent_targets.probes_disabled", fallback: 'Set "enable_plugin_probes": true in the Linux Agent configuration.' };
    case AvailabilityValue.PANEL_KEY_REQUIRED:
      return { key: "plugin.agent_targets.panel_key_required", fallback: "Use the normal Agent enrollment flow to pin the panel’s ML-DSA-65 key." };
    case AvailabilityValue.EXPORT_REQUIRED:
      return { key: "plugin.agent_targets.export_required", fallback: 'Check these names in "plugin_exports" and ensure Agent can read the directories: {{names}}.' };
    case AvailabilityValue.TASK_UNSUPPORTED:
      return { key: "plugin.agent_targets.task_unsupported", fallback: "Task unsupported by this Agent" };
    default:
      return { key: "plugin.agent_targets.offline", fallback: "Offline or unsupported" };
  }
}
