import type { GetNodeConfigStateResponse, PrivilegedRevision } from "@komari/proto/komari/config/v1/config_pb";

// History pages must never determine the active snapshot or approval target.
export function appliedSnapshot(state: GetNodeConfigStateResponse) {
  return state.appliedRevision > 0n && state.applied?.revision === state.appliedRevision
    ? state.applied : undefined;
}

export function confirmationStillCurrent(expected: PrivilegedRevision, current: PrivilegedRevision | undefined, needsConfirmation: number) {
  return current?.state === needsConfirmation && current.revision === expected.revision &&
    current.configHash === expected.configHash && current.approvalGeneration === expected.approvalGeneration;
}

export function acceptState(current: GetNodeConfigStateResponse | undefined, next: GetNodeConfigStateResponse) {
  return !current || next.updateSequence >= current.updateSequence;
}

export function boundedRemoteSettings<T extends { remoteControlEnabled?: boolean; websshEnabled?: boolean; executionEnabled?: boolean; rootExecutionAllowed?: boolean }>(settings: T): T {
  return { ...settings, websshEnabled: !!settings.remoteControlEnabled && !!settings.websshEnabled,
    executionEnabled: !!settings.remoteControlEnabled && !!settings.executionEnabled,
    rootExecutionAllowed: !!settings.remoteControlEnabled && !!settings.rootExecutionAllowed };
}

export function rescueIsInstalled(state: GetNodeConfigStateResponse) {
  return state.rescueInstalled ?? state.observation?.helperInstalled ?? false;
}

export function needsRescueInstall(state: GetNodeConfigStateResponse) {
  return !!state.desired?.privileged?.rescueHelperEnabled && !rescueIsInstalled(state);
}

export function needsRootExecutionApproval(state: GetNodeConfigStateResponse) {
  const target = state.desired?.privileged;
  const applied = appliedSnapshot(state)?.privileged;
  return !!target?.rootExecutionAllowed && (!applied?.rootExecutionAllowed ||
    !!target.websshEnabled && !applied.websshEnabled ||
    !!target.executionEnabled && !applied.executionEnabled);
}
