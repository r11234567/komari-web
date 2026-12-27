const DEFAULT_ADMIN_RETURN_TO = "/admin/dashboard";
const DEFAULT_BIND_RETURN_TO = "/bind";

export function safeLoginReturnTo(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return DEFAULT_ADMIN_RETURN_TO;
  }

  let parsed: URL;
  try {
    parsed = new URL(value, "https://komari.invalid");
  } catch {
    return DEFAULT_ADMIN_RETURN_TO;
  }
  if (parsed.origin !== "https://komari.invalid") {
    return DEFAULT_ADMIN_RETURN_TO;
  }

  const p = parsed.pathname;
  if (
    p === "/terminal" ||
    p === "/bind" ||
    p.startsWith("/bind/") ||
    p === "/bind-login" ||
    p === "/enroll" ||
    p === "/admin" ||
    p.startsWith("/admin/")
  ) {
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  }

  return DEFAULT_ADMIN_RETURN_TO;
}

export function safeBindReturnTo(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return DEFAULT_BIND_RETURN_TO;
  }

  let parsed: URL;
  try {
    parsed = new URL(value, "https://komari.invalid");
  } catch {
    return DEFAULT_BIND_RETURN_TO;
  }
  if (parsed.origin !== "https://komari.invalid") {
    return DEFAULT_BIND_RETURN_TO;
  }

  const p = parsed.pathname;
  if (
    p === "/bind" ||
    p.startsWith("/bind/") ||
    p === "/enroll" ||
    p === "/admin/enroll"
  ) {
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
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
    return parsed.protocol === "https:" && parsed.username === "" && parsed.password === ""
      ? parsed.toString()
      : fallback;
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
