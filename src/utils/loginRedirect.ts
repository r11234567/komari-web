const DEFAULT_ADMIN_RETURN_TO = "/admin/dashboard";
const DEFAULT_BIND_RETURN_TO = "/bind";

export function safeLoginReturnTo(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return DEFAULT_ADMIN_RETURN_TO;
  }

  if (
    value === "/terminal" ||
    value.startsWith("/terminal?") ||
    value.startsWith("/terminal#") ||
    value === "/bind" ||
    value.startsWith("/bind?") ||
    value.startsWith("/bind/") ||
    value === "/bind-login" ||
    value.startsWith("/bind-login?") ||
    value === "/enroll" ||
    value.startsWith("/enroll?")
  ) {
    return value;
  }

  return value === "/admin" || value.startsWith("/admin/")
    ? value
    : DEFAULT_ADMIN_RETURN_TO;
}

export function safeBindReturnTo(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return DEFAULT_BIND_RETURN_TO;
  }

  if (
    value === "/bind" ||
    value.startsWith("/bind?") ||
    value.startsWith("/bind/") ||
    value === "/enroll" ||
    value.startsWith("/enroll?") ||
    value === "/admin/enroll" ||
    value.startsWith("/admin/enroll?")
  ) {
    return value;
  }

  return DEFAULT_BIND_RETURN_TO;
}

export function safeOAuthRedirectUrl(value: unknown, fallback = "/api/oauth"): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes("\\")) return fallback;
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return fallback;
  }
  if (trimmed.startsWith("/")) {
    return trimmed.startsWith("//") ? fallback : trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? parsed.toString() : fallback;
  } catch {
    return fallback;
  }
}

export function adminLoginPath(pathname: string, search = "", hash = ""): string {
  const returnTo = `${pathname}${search}${hash}`;
  return `/login?returnTo=${encodeURIComponent(returnTo)}`;
}

export function bindLoginPath(pathname: string, search = "", hash = ""): string {
  const returnTo = `${pathname}${search}${hash}`;
  return `/bind-login?returnTo=${encodeURIComponent(returnTo)}`;
}
