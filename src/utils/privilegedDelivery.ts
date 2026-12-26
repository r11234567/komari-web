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

// Mirrors komari.host.v1.HostAction without importing generated runtime modules
// so pure Node tests can import this utility directly.
export const HOST_ACTION = {
  SET_SERVICE_IDENTITY: 1,
  INSTALL_RESCUE_HELPER: 2,
  REMOVE_RESCUE_HELPER: 3,
  ENABLE_ROOT_EXECUTION: 4,
  INSTALL_QGA_AUDIT: 5,
} as const;

export function requiredHostActions(state: GetNodeConfigStateResponse): number[] {
  const target = state.desired?.privileged;
  if (!target) return [];
  const actions: number[] = [];
  const installedMode = state.observation?.privilegeMode || state.desired?.plan?.fromPrivilegeMode || 0;
  if (installedMode !== 0 && target.requiredPrivilegeMode !== 0 && target.requiredPrivilegeMode !== installedMode) {
    actions.push(HOST_ACTION.SET_SERVICE_IDENTITY);
  }
  const installedRescue = rescueIsInstalled(state);
  if (target.rescueHelperEnabled && !installedRescue) {
    actions.push(HOST_ACTION.INSTALL_RESCUE_HELPER);
  }
  if (!target.rescueHelperEnabled && installedRescue) {
    actions.push(HOST_ACTION.REMOVE_RESCUE_HELPER);
  }
  if (needsRootExecutionApproval(state)) {
    actions.push(HOST_ACTION.ENABLE_ROOT_EXECUTION);
  }
  if (target.qgaAuditEnabled && !state.qgaAuditAuthorized) {
    actions.push(HOST_ACTION.INSTALL_QGA_AUDIT);
  }
  return actions;
}

export function supportsRequiredHostActions(state: GetNodeConfigStateResponse): boolean {
  const actions = requiredHostActions(state);
  if (actions.length === 0) return true;
  const supported = state.supportedHostActions ?? [];
  return actions.every((action) => supported.includes(action));
}

export function needsHostApproval(state: GetNodeConfigStateResponse) {
  return requiredHostActions(state).length > 0;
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
