import assert from "node:assert/strict";
import test from "node:test";
import { acceptState, appliedSnapshot, confirmationStillCurrent, boundedRemoteSettings, needsHostApproval, needsPanelTwoFactor, needsRescueInstall, needsRootExecutionApproval } from "../src/utils/privilegedDelivery.ts";

test("pending desired never becomes the applied snapshot, even when history is truncated", () => {
  const desired = { revision: 22n } as any;
  assert.equal(appliedSnapshot({ desired, appliedRevision: 0n } as any), undefined);
  const applied = { revision: 1n } as any;
  assert.equal(appliedSnapshot({ desired, appliedRevision: 1n, applied } as any), applied);
  assert.equal(appliedSnapshot({ desired, appliedRevision: 2n, applied } as any), undefined);
});
test("confirmation is bound to the current approval target and state", () => {
  const revision = { revision: 1n, state: 1, configHash: "hash", approvalGeneration: 0n } as any;
  assert.equal(confirmationStillCurrent(revision, { ...revision }, 1), true);
  for (const changes of [{ revision: 2n }, { state: 6 }, { configHash: "other" }, { approvalGeneration: 1n }]) {
    assert.equal(confirmationStillCurrent(revision, { ...revision, ...changes }, 1), false);
  }
});
test("out-of-order polls cannot replace a newer summary", () => {
  assert.equal(acceptState({ updateSequence: 10n } as any, { updateSequence: 9n } as any), false);
  assert.equal(acceptState({ updateSequence: 10n } as any, { updateSequence: 11n } as any), true);
});

test("master bounds child grants independently of root identity", () => {
  const draft = { remoteControlEnabled: false, websshEnabled: true, executionEnabled: true, rootExecutionAllowed: true };
  assert.deepEqual(boundedRemoteSettings(draft), { remoteControlEnabled: false, websshEnabled: false, executionEnabled: false, rootExecutionAllowed: false });
  assert.deepEqual(boundedRemoteSettings({ ...draft, remoteControlEnabled: true, executionEnabled: false }),
    { remoteControlEnabled: true, websshEnabled: true, executionEnabled: false, rootExecutionAllowed: true });
});

test("rescue installation is pending until independently observed, without changing Agent identity", () => {
  const state = { desired: { privileged: { rescueHelperEnabled: true, requiredPrivilegeMode: 2 } },
    observation: { helperInstalled: false } } as any;
  assert.equal(needsRescueInstall(state), true);
  assert.equal(state.desired.privileged.requiredPrivilegeMode, 2);
  assert.equal(needsRescueInstall({ ...state, observation: undefined }), true);
  assert.equal(needsRescueInstall({ ...state, rescueInstalled: true }), false);
  assert.equal(needsRescueInstall({ ...state, rescueInstalled: false, observation: { helperInstalled: true } } as any), true);
  assert.equal(needsRescueInstall({ ...state, observation: { helperInstalled: true } } as any), false);
  assert.equal(needsRescueInstall({ desired: { privileged: { rescueHelperEnabled: false } } } as any), false);
});

test("an existing root Agent with rescue and WebSSH still needs local approval for remote root", () => {
  const privileged = { requiredPrivilegeMode: 1, websshEnabled: true, rescueHelperEnabled: true, rootExecutionAllowed: false };
  const state = {
    appliedRevision: 1n,
    applied: { revision: 1n, privileged },
    desired: { revision: 2n, privileged: { ...privileged, rootExecutionAllowed: true } },
    observation: { helperInstalled: true },
  } as any;
  assert.equal(needsRescueInstall(state), false);
  assert.equal(needsRootExecutionApproval(state), true);
  assert.equal(needsRootExecutionApproval({ ...state, desired: { revision: 2n, privileged } }), false);
  state.applied.privileged = { ...privileged, rootExecutionAllowed: true };
  assert.equal(needsRootExecutionApproval(state), false);
  state.desired.privileged.executionEnabled = true;
  assert.equal(needsRootExecutionApproval(state), true);
});

test("panel 2FA is skipped for PAM-gated, low-risk, and narrowing changes and required only for direct-apply risk widening", () => {
  const base = { requiredPrivilegeMode: 2, remoteControlEnabled: false, websshEnabled: false, executionEnabled: false, rootExecutionAllowed: false, enableGpu: false, rescueHelperEnabled: false, qgaAuditEnabled: false, trafficMonitoringEnabled: false };
  const makeState = (desiredPriv: any, appliedPriv: any, extra: any = {}) => ({
    appliedRevision: 1n,
    applied: { revision: 1n, privileged: appliedPriv },
    desired: { revision: 2n, privileged: desiredPriv },
    observation: { privilegeMode: appliedPriv.requiredPrivilegeMode, helperInstalled: appliedPriv.rescueHelperEnabled },
    ...extra,
  }) as any;

  // Identity change (non-root -> root) requires host PAM, not panel 2FA.
  const idSwitch = makeState({ ...base, requiredPrivilegeMode: 1 }, base);
  assert.equal(needsHostApproval(idSwitch), true);
  assert.equal(needsPanelTwoFactor(idSwitch), false);

  // Rescue install / remove requires host PAM, not panel 2FA.
  const rescueInstall = makeState({ ...base, rescueHelperEnabled: true }, base);
  assert.equal(needsHostApproval(rescueInstall), true);
  assert.equal(needsPanelTwoFactor(rescueInstall), false);
  const rescueRemove = makeState(base, { ...base, rescueHelperEnabled: true });
  assert.equal(needsHostApproval(rescueRemove), true);
  assert.equal(needsPanelTwoFactor(rescueRemove), false);

  // Root execution increase requires host PAM, not panel 2FA.
  const rootBase = { ...base, requiredPrivilegeMode: 1, remoteControlEnabled: true, websshEnabled: true };
  const rootExecIncrease = makeState({ ...rootBase, rootExecutionAllowed: true }, rootBase);
  assert.equal(needsHostApproval(rootExecIncrease), true);
  assert.equal(needsPanelTwoFactor(rootExecIncrease), false);

  // First-time QGA audit without local consent requires host PAM, not panel 2FA.
  const qgaInstall = makeState({ ...base, requiredPrivilegeMode: 1, qgaAuditEnabled: true }, { ...base, requiredPrivilegeMode: 1 }, { qgaAuditAuthorized: false });
  assert.equal(needsHostApproval(qgaInstall), true);
  assert.equal(needsPanelTwoFactor(qgaInstall), false);

  // Low-risk GPU / traffic monitoring toggles do not require PAM or panel 2FA.
  const gpuOnly = makeState({ ...base, enableGpu: true }, base);
  assert.equal(needsHostApproval(gpuOnly), false);
  assert.equal(needsPanelTwoFactor(gpuOnly), false);
  const trafficOnly = makeState({ ...base, requiredPrivilegeMode: 1, trafficMonitoringEnabled: true }, { ...base, requiredPrivilegeMode: 1 });
  assert.equal(needsHostApproval(trafficOnly), false);
  assert.equal(needsPanelTwoFactor(trafficOnly), false);

  // Privilege reduction does not require panel 2FA.
  const shrink = makeState(base, { ...base, remoteControlEnabled: true, websshEnabled: true, executionEnabled: true });
  assert.equal(needsHostApproval(shrink), false);
  assert.equal(needsPanelTwoFactor(shrink), false);

  // Direct-apply widening on both root and non-root nodes requires panel 2FA.
  for (const mode of [1, 2]) {
    const modeBase = { ...base, requiredPrivilegeMode: mode };
    const widenRC = makeState({ ...modeBase, remoteControlEnabled: true }, modeBase);
    assert.equal(needsHostApproval(widenRC), false);
    assert.equal(needsPanelTwoFactor(widenRC), true);
    const widenSSH = makeState({ ...modeBase, remoteControlEnabled: true, websshEnabled: true }, { ...modeBase, remoteControlEnabled: true });
    assert.equal(needsHostApproval(widenSSH), false);
    assert.equal(needsPanelTwoFactor(widenSSH), true);
    const widenExec = makeState({ ...modeBase, remoteControlEnabled: true, executionEnabled: true }, { ...modeBase, remoteControlEnabled: true });
    assert.equal(needsHostApproval(widenExec), false);
    assert.equal(needsPanelTwoFactor(widenExec), true);
  }
});
