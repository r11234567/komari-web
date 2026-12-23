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

export function needsHostApproval(state: GetNodeConfigStateResponse) {
  const target = state.desired?.privileged;
  if (!target) return false;
  const installedMode = state.observation?.privilegeMode || state.desired?.plan?.fromPrivilegeMode || 0;
  if (installedMode !== 0 && target.requiredPrivilegeMode !== 0 && target.requiredPrivilegeMode !== installedMode) {
    return true;
  }
  if (Boolean(target.rescueHelperEnabled) !== rescueIsInstalled(state)) {
    return true;
  }
  if (needsRootExecutionApproval(state)) {
    return true;
  }
  return Boolean(target.qgaAuditEnabled) && !state.qgaAuditAuthorized;
}

export function needsPanelTwoFactor(state: GetNodeConfigStateResponse) {
  const target = state.desired?.privileged;
  if (!target || needsHostApproval(state)) return false;
  const previous = appliedSnapshot(state)?.privileged;
  return (Boolean(target.remoteControlEnabled) && !previous?.remoteControlEnabled) ||
    (Boolean(target.websshEnabled) && !previous?.websshEnabled) ||
    (Boolean(target.executionEnabled) && !previous?.executionEnabled) ||
    (Boolean(target.rootExecutionAllowed) && !previous?.rootExecutionAllowed);
}
