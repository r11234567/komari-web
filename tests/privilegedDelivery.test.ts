import assert from "node:assert/strict";
import test from "node:test";
import { acceptState, appliedSnapshot, confirmationStillCurrent, boundedRemoteSettings, needsRescueInstall, needsRootExecutionApproval } from "../src/utils/privilegedDelivery.ts";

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
