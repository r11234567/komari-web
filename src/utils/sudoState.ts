const SUDO_SKEW_MS = 5_000;
const SUDO_OPTIMISTIC_MS = 3 * 60 * 1000;

export type StrictFreshResourcePattern = {
  prefix: string;
  suffix: string;
};

export type StrictFreshPolicy = {
  actions: string[];
  resources: string[];
  resource_prefixes: string[];
  resource_patterns: StrictFreshResourcePattern[];
};

export const DEFAULT_STRICT_FRESH_POLICY: StrictFreshPolicy = {
  actions: [
    "privileged:confirm",
    "api-token:create",
    "rescue:create",
    "enrollment:revoke",
    "execution:create",
    "plugin-package:activate",
  ],
  resources: [
    "rest:POST:/api/admin/2fa/disable",
    "rest:POST:/api/admin/2fa/enable",
    "rest:POST:/api/admin/2fa/generate",
    "rest:POST:/api/admin/oauth2/bind",
    "rest:POST:/api/admin/oauth2/unbind",
    "rest:POST:/api/admin/upload/backup",
    "rest:POST:/api/admin/upload/init",
    "rest:POST:/api/admin/agent-credentials/policy",
  ],
  resource_prefixes: ["account:password:"],
  resource_patterns: [
    { prefix: "rest:POST:/api/admin/agent-credentials/", suffix: "/reapprove" },
  ],
};

function clonePolicy(policy: StrictFreshPolicy): StrictFreshPolicy {
  return {
    actions: [...policy.actions],
    resources: [...policy.resources],
    resource_prefixes: [...policy.resource_prefixes],
    resource_patterns: policy.resource_patterns.map((pattern) => ({
      prefix: pattern.prefix,
      suffix: pattern.suffix,
    })),
  };
}

let sudoExpiresAtMs = 0;
const verifiedGates = new Map<string, number>();
let activeStrictFreshPolicy: StrictFreshPolicy = clonePolicy(DEFAULT_STRICT_FRESH_POLICY);
const sudoListeners = new Set<() => void>();

function notifySudoListeners(): void {
  for (const listener of sudoListeners) {
    listener();
  }
}

export function subscribeSudoState(listener: () => void): () => void {
  sudoListeners.add(listener);
  return () => {
    sudoListeners.delete(listener);
  };
}

export function getSudoExpiresAt(): number {
  return sudoExpiresAtMs;
}

export function setSudoExpiresAt(value?: string | number | null): void {
  let next = 0;
  if (typeof value === "number" && Number.isFinite(value)) {
    next = value;
  } else if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) {
      next = parsed;
    }
  }
  if (next !== sudoExpiresAtMs) {
    sudoExpiresAtMs = next;
    notifySudoListeners();
  }
}

export function setStrictFreshPolicy(policy?: Partial<StrictFreshPolicy> | null): void {
  if (!policy) {
    activeStrictFreshPolicy = clonePolicy(DEFAULT_STRICT_FRESH_POLICY);
    return;
  }
  const actions = Array.isArray(policy.actions)
    ? policy.actions.filter((item): item is string => typeof item === "string" && item.length > 0)
    : DEFAULT_STRICT_FRESH_POLICY.actions;
  const resources = Array.isArray(policy.resources)
    ? policy.resources.filter((item): item is string => typeof item === "string" && item.length > 0)
    : DEFAULT_STRICT_FRESH_POLICY.resources;
  const resourcePrefixes = Array.isArray(policy.resource_prefixes)
    ? policy.resource_prefixes.filter((item): item is string => typeof item === "string" && item.length > 0)
    : DEFAULT_STRICT_FRESH_POLICY.resource_prefixes;
  const resourcePatterns = Array.isArray(policy.resource_patterns)
    ? policy.resource_patterns.filter(
        (item): item is StrictFreshResourcePattern =>
          Boolean(item) && typeof item.prefix === "string" && typeof item.suffix === "string" && (item.prefix.length > 0 || item.suffix.length > 0),
      )
    : DEFAULT_STRICT_FRESH_POLICY.resource_patterns;
  activeStrictFreshPolicy = {
    actions: [...actions],
    resources: [...resources],
    resource_prefixes: [...resourcePrefixes],
    resource_patterns: resourcePatterns.map((pattern) => ({
      prefix: pattern.prefix,
      suffix: pattern.suffix,
    })),
  };
}

export function getStrictFreshPolicy(): StrictFreshPolicy {
  return clonePolicy(activeStrictFreshPolicy);
}

export function grantOptimisticSudo(durationMs = SUDO_OPTIMISTIC_MS): void {
  const next = Math.max(sudoExpiresAtMs, Date.now() + durationMs);
  if (next !== sudoExpiresAtMs) {
    sudoExpiresAtMs = next;
    notifySudoListeners();
  }
}

export function clearSudo(): void {
  verifiedGates.clear();
  if (sudoExpiresAtMs !== 0) {
    sudoExpiresAtMs = 0;
    notifySudoListeners();
  }
}

export type TwoFactorGateEndpoint = "/api/admin/2fa/verify" | "/api/admin/2fa/sign-on";

export function markGateVerified(endpoint: TwoFactorGateEndpoint, durationMs?: number): void {
  const now = Date.now();
  if (endpoint === "/api/admin/2fa/verify") {
    verifiedGates.set(endpoint, Math.max(sudoExpiresAtMs, now + (durationMs ?? SUDO_OPTIMISTIC_MS)));
    return;
  }
  verifiedGates.set(endpoint, now + (durationMs ?? 10 * 60 * 1000));
}

export function getGateRemainingMs(endpoint: TwoFactorGateEndpoint, now = Date.now()): number {
  const expiresAt = verifiedGates.get(endpoint) ?? 0;
  const effectiveExpiresAt =
    endpoint === "/api/admin/2fa/verify"
      ? Math.min(expiresAt, sudoExpiresAtMs)
      : expiresAt;
  const remaining = effectiveExpiresAt - now - SUDO_SKEW_MS;
  if (remaining <= 0) {
    verifiedGates.delete(endpoint);
    return 0;
  }
  return remaining;
}

export function isGateVerified(endpoint: TwoFactorGateEndpoint, now = Date.now()): boolean {
  return getGateRemainingMs(endpoint, now) > 0;
}

export function isSudoActive(now = Date.now()): boolean {
  return sudoExpiresAtMs > now + SUDO_SKEW_MS;
}

export function isStrictFreshAction(action: string, resource?: string): boolean {
  if (activeStrictFreshPolicy.actions.includes(action)) return true;
  if (!resource) return false;
  if (activeStrictFreshPolicy.resources.includes(resource)) return true;
  if (activeStrictFreshPolicy.resource_prefixes.some((prefix) => resource.startsWith(prefix))) {
    return true;
  }
  return activeStrictFreshPolicy.resource_patterns.some(
    (pattern) =>
      resource.length > pattern.prefix.length + pattern.suffix.length &&
      resource.startsWith(pattern.prefix) &&
      resource.endsWith(pattern.suffix),
  );
}

export function isStrictFreshRequiredError(reason: unknown): boolean {
  const message = reason instanceof Error ? reason.message : String(reason ?? "");
  return /fresh\s+(?:scoped\s+|trusted\s+|step[- ]?up\s+)?(?:2fa|two[- ]?factor|credential|verification|authorization)/i.test(
    message,
  );
}

export function isSudoFallbackAuthError(reason: unknown): boolean {
  if (isStrictFreshRequiredError(reason)) return true;
  const message = reason instanceof Error ? reason.message : String(reason ?? "");
  return /401|403|unauthor|unauthent|two[- ]?factor|2fa|credential|verify this administrative action|verification|permission denied|step[- ]?up|authorization/i.test(
    message,
  );
}

export function shouldSuppressSudoFallbackToast(
  hasToken: boolean,
  isTokenFlow: boolean,
  reason: unknown,
): boolean {
  return isTokenFlow && !hasToken && isSudoFallbackAuthError(reason);
}
