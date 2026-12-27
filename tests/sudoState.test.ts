import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_STRICT_FRESH_POLICY,
  clearSudo,
  getStrictFreshPolicy,
  getSudoExpiresAt,
  grantOptimisticSudo,
  isStrictFreshAction,
  isStrictFreshRequiredError,
  isSudoActive,
  isSudoFallbackAuthError,
  setStrictFreshPolicy,
  setSudoExpiresAt,
  shouldSuppressSudoFallbackToast,
  subscribeSudoState,
} from "../src/utils/sudoState.ts";
import {
  HOST_ACTION,
  needsHostApproval,
  requiredHostActions,
  supportsRequiredHostActions,
} from "../src/utils/privilegedDelivery.ts";

test("default strict-fresh policy matches backend contract and drops obsolete entries", () => {
  setStrictFreshPolicy(null);
  assert.deepEqual(getStrictFreshPolicy(), DEFAULT_STRICT_FRESH_POLICY);

  for (const action of [
    "privileged:confirm",
    "api-token:create",
    "rescue:create",
    "enrollment:revoke",
    "execution:create",
    "plugin-package:activate",
  ]) {
    assert.equal(isStrictFreshAction(action), true, `expected ${action} to be strict-fresh`);
  }

  for (const resource of [
    "account:password:user-123",
    "rest:POST:/api/admin/2fa/disable",
    "rest:POST:/api/admin/2fa/enable",
    "rest:POST:/api/admin/2fa/generate",
    "rest:POST:/api/admin/oauth2/bind",
    "rest:POST:/api/admin/oauth2/unbind",
    "rest:POST:/api/admin/upload/backup",
    "rest:POST:/api/admin/upload/init",
    "rest:POST:/api/admin/agent-credentials/policy",
    "rest:POST:/api/admin/agent-credentials/node-1/reapprove",
  ]) {
    assert.equal(isStrictFreshAction("custom", resource), true, `expected ${resource} to be strict-fresh`);
  }

  // Obsolete entry removed: agent-upgrades no longer requires 2FA.
  assert.equal(
    isStrictFreshAction("agent-upgrade", "rest:POST:/api/admin/agent-upgrades"),
    false,
  );
  // Pattern must require a non-empty agent segment.
  assert.equal(
    isStrictFreshAction("custom", "rest:POST:/api/admin/agent-credentials//reapprove"),
    false,
  );

  // Non-strict operations allow the 3-minute sudo window.
  for (const [action, resource] of [
    ["https:edit", undefined],
    ["https:reload", "rest:POST:/api/admin/settings/https/reload"],
    ["forensics:export", undefined],
    ["account:entry", "account:entry"],
    ["sign-on:unlock", "login-settings:unlock"],
    ["settings:edit", undefined],
    ["maintenance:vacuum_database", undefined],
  ] as const) {
    assert.equal(isStrictFreshAction(action, resource), false, `expected ${action} to allow sudo`);
  }
});

test("setStrictFreshPolicy overrides dynamically and resets on null", () => {
  try {
    setStrictFreshPolicy({
      actions: ["custom:strict"],
      resources: ["rest:POST:/api/admin/custom"],
      resource_prefixes: ["custom:"],
      resource_patterns: [{ prefix: "rest:POST:/items/", suffix: "/lock" }],
    });
    assert.equal(isStrictFreshAction("custom:strict"), true);
    assert.equal(isStrictFreshAction("api-token:create"), false);
    assert.equal(isStrictFreshAction("x", "rest:POST:/api/admin/custom"), true);
    assert.equal(isStrictFreshAction("x", "custom:foo"), true);
    assert.equal(isStrictFreshAction("x", "rest:POST:/items/abc/lock"), true);
    assert.equal(isStrictFreshAction("x", "rest:POST:/items//lock"), false);

    setStrictFreshPolicy({ actions: ["only:one"] });
    assert.equal(isStrictFreshAction("only:one"), true);
    assert.equal(isStrictFreshAction("x", "rest:POST:/api/admin/2fa/disable"), true);

    setStrictFreshPolicy(null);
    assert.deepEqual(getStrictFreshPolicy(), DEFAULT_STRICT_FRESH_POLICY);
  } finally {
    setStrictFreshPolicy(null);
  }
});

test("strict-fresh errors are distinguished from expired sudo errors", () => {
  for (const msg of [
    "fresh 2FA verification is required",
    "fresh step-up verification is required for this action",
    "fresh scoped 2FA authorization is required for a new or expanded grant",
    "fresh trusted credential verification required",
  ]) {
    assert.equal(isStrictFreshRequiredError(new Error(msg)), true, msg);
    assert.equal(isSudoFallbackAuthError(new Error(msg)), true, msg);
  }

  for (const msg of [
    "HTTP 401",
    "2FA code is required",
    "verify this administrative action before continuing",
    "permission denied",
  ]) {
    assert.equal(isStrictFreshRequiredError(new Error(msg)), false, msg);
    assert.equal(isSudoFallbackAuthError(new Error(msg)), true, msg);
  }

  assert.equal(isSudoFallbackAuthError(new Error("network timeout")), false);
  clearSudo();
  assert.equal(isSudoActive(), false);
  grantOptimisticSudo(60_000);
  assert.equal(isSudoActive(), true);
  setSudoExpiresAt(null);
  assert.equal(isSudoActive(), false);
});

test("requiredHostActions and supportsRequiredHostActions cover all 5 host actions", () => {
  const baseState = {
    appliedRevision: 1n,
    qgaAuditAuthorized: false,
    rescueInstalled: false,
    supportedHostActions: [] as number[],
    observation: { privilegeMode: 3 },
    applied: {
      revision: 1n,
      privileged: {
        requiredPrivilegeMode: 3,
        rescueHelperEnabled: false,
        rootExecutionAllowed: false,
        websshEnabled: false,
        executionEnabled: false,
        qgaAuditEnabled: false,
      },
    },
    desired: {
      revision: 2n,
      privileged: {
        requiredPrivilegeMode: 3,
        rescueHelperEnabled: false,
        rootExecutionAllowed: false,
        websshEnabled: false,
        executionEnabled: false,
        qgaAuditEnabled: false,
      },
    },
  };

  assert.deepEqual(requiredHostActions(baseState as never), []);
  assert.equal(needsHostApproval(baseState as never), false);
  assert.equal(supportsRequiredHostActions(baseState as never), true);

  const identitySwitch = {
    ...baseState,
    desired: { ...baseState.desired, privileged: { ...baseState.desired.privileged, requiredPrivilegeMode: 2 } },
  };
  assert.deepEqual(requiredHostActions(identitySwitch as never), [HOST_ACTION.SET_SERVICE_IDENTITY]);
  assert.equal(supportsRequiredHostActions(identitySwitch as never), false);
  assert.equal(
    supportsRequiredHostActions({ ...identitySwitch, supportedHostActions: [HOST_ACTION.SET_SERVICE_IDENTITY] } as never),
    true,
  );

  const rescueInstall = {
    ...baseState,
    desired: { ...baseState.desired, privileged: { ...baseState.desired.privileged, rescueHelperEnabled: true } },
  };
  assert.deepEqual(requiredHostActions(rescueInstall as never), [HOST_ACTION.INSTALL_RESCUE_HELPER]);
  assert.equal(supportsRequiredHostActions(rescueInstall as never), false);

  const rescueRemove = {
    ...baseState,
    rescueInstalled: true,
    desired: { ...baseState.desired, privileged: { ...baseState.desired.privileged, rescueHelperEnabled: false } },
  };
  assert.deepEqual(requiredHostActions(rescueRemove as never), [HOST_ACTION.REMOVE_RESCUE_HELPER]);
  assert.equal(supportsRequiredHostActions(rescueRemove as never), false);
  assert.equal(
    supportsRequiredHostActions({ ...rescueRemove, supportedHostActions: [HOST_ACTION.REMOVE_RESCUE_HELPER] } as never),
    true,
  );

  const rootEnable = {
    ...baseState,
    desired: {
      ...baseState.desired,
      privileged: { ...baseState.desired.privileged, rootExecutionAllowed: true, websshEnabled: true },
    },
  };
  assert.deepEqual(requiredHostActions(rootEnable as never), [HOST_ACTION.ENABLE_ROOT_EXECUTION]);
  assert.equal(supportsRequiredHostActions(rootEnable as never), false);

  const qgaInstall = {
    ...baseState,
    desired: { ...baseState.desired, privileged: { ...baseState.desired.privileged, qgaAuditEnabled: true } },
  };
  assert.deepEqual(requiredHostActions(qgaInstall as never), [HOST_ACTION.INSTALL_QGA_AUDIT]);
  assert.equal(supportsRequiredHostActions(qgaInstall as never), false);
  assert.equal(
    supportsRequiredHostActions({ ...qgaInstall, supportedHostActions: [HOST_ACTION.INSTALL_QGA_AUDIT] } as never),
    true,
  );
});

test("sudo state subscription notifies on changes and toast suppression scopes to optimistic sudo", () => {
  clearSudo();
  const seen: number[] = [];
  const unsubscribe = subscribeSudoState(() => {
    seen.push(getSudoExpiresAt());
  });
  try {
    const expiry = Date.now() + 60_000;
    setSudoExpiresAt(expiry);
    setSudoExpiresAt(expiry); // duplicate must not emit
    grantOptimisticSudo(120_000);
    clearSudo();
    clearSudo(); // already zero must not emit
    assert.equal(seen.length, 3);
    assert.equal(seen[0], expiry);
    assert.ok(seen[1] > seen[0]);
    assert.equal(seen[2], 0);
  } finally {
    unsubscribe();
    clearSudo();
  }

  // After unsubscribe, no further notifications occur.
  setSudoExpiresAt(Date.now() + 60_000);
  assert.equal(seen.length, 3);
  clearSudo();

  // Toast suppression: only empty-token optimistic sudo + auth fallback error.
  assert.equal(shouldSuppressSudoFallbackToast(false, true, new Error("2FA code is required")), true);
  assert.equal(shouldSuppressSudoFallbackToast(true, true, new Error("2FA code is required")), false);
  assert.equal(shouldSuppressSudoFallbackToast(false, false, new Error("2FA code is required")), false);
  assert.equal(shouldSuppressSudoFallbackToast(false, true, new Error("network error")), false);
});
