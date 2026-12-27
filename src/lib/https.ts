import { credentialHeader } from "../utils/credentialHeader.ts";

export interface HTTPSSettings {
  https_enabled: boolean;
  https_listen: string;
  https_redirect_http: boolean;
  https_certificate_path: string;
  https_private_key_path: string;
}

export interface HTTPSStatus {
  enabled: boolean;
  running: boolean;
  ready: boolean;
  listener_ipv4: boolean;
  listener_ipv6: boolean;
  listener_ipv4_available: boolean;
  listener_ipv6_available: boolean;
  listener_probe_done: boolean;
  listen: string;
  domains: string[];
  issuer?: string;
  expires_at?: string;
  last_checked_at?: string;
  last_loaded_at?: string;
  fingerprint?: string;
  error?: string;
}

export interface HTTPSPayload {
  settings: HTTPSSettings;
  status: HTTPSStatus;
  http_origin?: string;
  https_origin?: string;
}

const defaultSettings: HTTPSSettings = {
  https_enabled: false,
  https_listen: ":35938",
  https_redirect_http: false,
  https_certificate_path: "./data/tls/server.crt",
  https_private_key_path: "./data/tls/server.key",
};

const defaultStatus: HTTPSStatus = {
  enabled: false,
  running: false,
  ready: false,
  listener_ipv4: false,
  listener_ipv6: false,
  listener_ipv4_available: true,
  listener_ipv6_available: true,
  listener_probe_done: true,
  listen: ":35938",
  domains: [],
};

export type HTTPSErrorKind =
  | "certificate_required"
  | "certificate_invalid"
  | "certificate_expired"
  | "port_unavailable"
  | "apply_failed";

export function classifyHTTPSError(error: unknown): HTTPSErrorKind {
  const message = String(error instanceof Error ? error.message : error).toLowerCase();
  if (/let'?s encrypt|read certificate|read private key|no such file|cannot find|paths are required/.test(message)) {
    return "certificate_required";
  }
  if (/expired/.test(message)) return "certificate_expired";
  if (/do not match|invalid.*certificate|parse certificate|chain is empty|private key/.test(message)) {
    return "certificate_invalid";
  }
  if (/listen on|address already in use|invalid https listen|invalid https.*port/.test(message)) {
    return "port_unavailable";
  }
  return "apply_failed";
}

async function parseResponse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => null);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`HTTP ${response.status}`);
  }
  const envelope = data as { status?: unknown; message?: unknown; data?: unknown };
  if (!response.ok || envelope.status === "error" || !envelope.data || typeof envelope.data !== "object") {
    const message = typeof envelope.message === "string" && envelope.message ? envelope.message : `HTTP ${response.status}`;
    throw new Error(message);
  }
  return envelope.data as T;
}

export async function getHTTPSSettings(): Promise<HTTPSPayload> {
  const response = await fetch("/api/admin/settings/https");
  const payload = await parseResponse<Partial<HTTPSPayload>>(response);
  return {
    settings: { ...defaultSettings, ...(payload.settings ?? {}) },
    status: { ...defaultStatus, ...(payload.status ?? {}) },
    http_origin: payload.http_origin,
    https_origin: payload.https_origin,
  };
}

export function buildHTTPFallbackURL(
  httpOrigin: string | undefined,
  location: Pick<Location, "protocol" | "pathname" | "search" | "hash">,
  recoveryToken = Date.now().toString(36),
): string | null {
  if (location.protocol !== "https:" || !httpOrigin) return null;
  try {
    const origin = new URL(httpOrigin);
    if (origin.protocol !== "http:") return null;
    const safePathname = `/${(location.pathname || "").replace(/^[/\\]+/, "")}`;
    const fallback = new URL(
      `${safePathname}${location.search}${location.hash}`,
      origin,
    );
    if (fallback.origin !== origin.origin) return null;
    fallback.searchParams.set("_komari_http_recovery", recoveryToken);
    return fallback.toString();
  } catch {
    return null;
  }
}

export function buildHTTPSRedirectURL(
  httpsOrigin: string | undefined,
  location: Pick<Location, "protocol" | "pathname" | "search" | "hash">,
): string | null {
  if (location.protocol !== "http:" || !httpsOrigin) return null;
  try {
    const origin = new URL(httpsOrigin);
    if (origin.protocol !== "https:") return null;
    const safePathname = `/${(location.pathname || "").replace(/^[/\\]+/, "")}`;
    const target = new URL(
      `${safePathname}${location.search}${location.hash}`,
      origin,
    );
    if (target.origin !== origin.origin) return null;
    return target.toString();
  } catch {
    return null;
  }
}

export async function updateHTTPSSettings(
  settings: HTTPSSettings,
  token: string,
  signal: AbortSignal,
): Promise<HTTPSPayload> {
  const response = await fetch("/api/admin/settings/https", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { [credentialHeader]: token } : {}) },
    signal,
    body: JSON.stringify(settings),
  });
  return parseResponse<HTTPSPayload>(response);
}

export async function reloadHTTPSCertificate(token: string, signal: AbortSignal): Promise<HTTPSStatus> {
  const response = await fetch("/api/admin/settings/https/reload", {
    method: "POST",
    headers: token ? { [credentialHeader]: token } : undefined,
    signal,
  });
  const payload = await parseResponse<{ status?: HTTPSStatus }>(response);
  if (!payload.status || typeof payload.status !== "object") {
    throw new Error("Invalid HTTPS reload response");
  }
  return payload.status;
}
