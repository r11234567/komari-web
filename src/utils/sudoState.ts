const SUDO_SKEW_MS = 5_000;
const SUDO_OPTIMISTIC_MS = 3 * 60 * 1000;

let sudoExpiresAtMs = 0;

export function setSudoExpiresAt(value?: string | number | null): void {
  if (typeof value === "number" && Number.isFinite(value)) {
    sudoExpiresAtMs = value;
    return;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) {
      sudoExpiresAtMs = parsed;
      return;
    }
  }
  sudoExpiresAtMs = 0;
}

export function grantOptimisticSudo(durationMs = SUDO_OPTIMISTIC_MS): void {
  sudoExpiresAtMs = Math.max(sudoExpiresAtMs, Date.now() + durationMs);
}

export function clearSudo(): void {
  sudoExpiresAtMs = 0;
}

export function isSudoActive(now = Date.now()): boolean {
  return sudoExpiresAtMs > now + SUDO_SKEW_MS;
}

export function isStrictFreshAction(action: string, resource?: string): boolean {
  if (action === "privileged:confirm") return true;
  if (!resource) return false;
  return (
    resource.startsWith("account:password:") ||
    resource === "login-settings:unlock" ||
    resource === "rest:POST:/api/admin/2fa/disable" ||
    resource === "rest:POST:/api/admin/agent-upgrades" ||
    resource === "rest:POST:/api/admin/upload/backup" ||
    resource === "rest:POST:/api/admin/upload/init"
  );
}

export function isSudoFallbackAuthError(reason: unknown): boolean {
  const message = reason instanceof Error ? reason.message : String(reason ?? "");
  return /401|403|unauthor|unauthent|two[- ]?factor|2fa|credential|verify this administrative action|verification|permission denied|step[- ]?up|authorization/i.test(
    message,
  );
}
