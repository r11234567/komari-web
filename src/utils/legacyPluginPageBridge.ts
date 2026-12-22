import { useEffect, useRef, useState } from "react";

type BridgeReady = {
  type: "komari:v1-page-ready";
  nonce: string;
  generation: string;
  token: string;
};

const RESERVED_KOMARI_HEADERS = new Set([
  "x-komari-step-up",
  "x-komari-principal",
  "x-komari-signature",
  "x-komari-timestamp",
  "x-komari-nonce",
  "x-komari-body-mode",
  "x-komari-session",
]);

const BLOCKED_BRIDGE_HEADERS = new Set([
  "x-real-ip",
  "x-bind-ticket",
  "x-install-token",
]);

const BLOCKED_BRIDGE_HEADER_PREFIXES = [
  "x-forwarded-",
  "x-original-",
  "x-auth-",
  "x-api-key",
  "x-2fa-",
  "x-two-factor-",
  "x-otp",
  "x-csrf-",
  "x-xsrf-",
];

function isOwnPluginKomariHeader(normalized: string, pluginShort?: string): boolean {
  if (!pluginShort) return false;
  const short = pluginShort.trim().toLowerCase();
  if (!short || !/^[a-z0-9-]+$/.test(short)) return false;
  const prefix = `x-${short}`;
  return normalized === prefix || normalized.startsWith(`${prefix}-`);
}

export function sanitizeBridgeHttpHeaders(raw: unknown, pluginShort?: string): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length === 0 || entries.length > 16) return undefined;
  const result: Record<string, string> = {};
  for (const [key, val] of entries) {
    const normalized = key.trim().toLowerCase();
    if (!/^x-[a-z0-9-]{1,62}$/.test(normalized)) return undefined;
    if (
      BLOCKED_BRIDGE_HEADERS.has(normalized) ||
      RESERVED_KOMARI_HEADERS.has(normalized) ||
      BLOCKED_BRIDGE_HEADER_PREFIXES.some((prefix) => normalized.startsWith(prefix))
    ) {
      return undefined;
    }
    if (normalized.startsWith("x-komari-") && !isOwnPluginKomariHeader(normalized, pluginShort)) {
      return undefined;
    }
    if (typeof val !== "string" || val.length > 256 || /[\r\n\0]/.test(val)) return undefined;
    result[normalized] = val;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

export function useLegacyPluginPageBridge(short: string | null, file: string | null) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const [bridge, setBridge] = useState<{ short: string; file: string; nonce: string }>();
  const [renewalIssue, setRenewalIssue] = useState<{ nonce: string; expired: boolean }>();
  const retryRenewal = useRef<() => void>(undefined);

  useEffect(() => {
    if (!short || !file || !globalThis.crypto?.getRandomValues) return;
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    const controller = new AbortController();
    let port: MessagePort | undefined;
    let inFlight = 0;
    let renewal: ReturnType<typeof setTimeout> | undefined;

    function connect(event: MessageEvent<BridgeReady>) {
      const message = event.data;
      if (port || event.origin !== "null" || event.source !== iframe.current?.contentWindow ||
          message?.type !== "komari:v1-page-ready" || message.nonce !== nonce ||
          typeof message.generation !== "string" || !/^[1-9][0-9]{0,19}$/.test(message.generation)) return;
      if (typeof message.token !== "string" || !/^[A-Za-z0-9._~-]{1,256}$/.test(message.token)) {
        console.warn("Plugin page bridge rejected an invalid session token");
        return;
      }
      const channel = new MessageChannel();
      port = channel.port1;
      let token = message.token;
      let renewing: Promise<boolean> | undefined;
      let expired = false;
      function scheduleRenewal(delay: number) {
        clearTimeout(renewal);
        renewal = setTimeout(() => { void renew(); }, delay);
      }
      function renew(): Promise<boolean> {
        if (expired || controller.signal.aborted) return Promise.resolve(false);
        if (renewing) return renewing;
        clearTimeout(renewal);
        renewing = (async () => {
          try {
            const result = await fetch("/api/admin/plugin-page/bridge", {
              method: "POST", credentials: "same-origin", redirect: "error",
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ short, file, generation: message.generation, token, renew: true }),
            });
            if (result.status === 401 || result.status === 403) {
              expired = true;
              if (!controller.signal.aborted) setRenewalIssue({ nonce, expired });
              return false;
            }
            if (!result.ok) throw new Error("Unable to renew plugin page");
            const response = await result.json() as { token?: unknown; expiresInSeconds?: unknown };
            if (typeof response.token !== "string" || !/^[A-Za-z0-9._~-]{1,256}$/.test(response.token) ||
                response.token === token) throw new Error("Invalid renewal");
            if (controller.signal.aborted) return false;
            token = response.token;
            const ttl = typeof response.expiresInSeconds === "number" && Number.isFinite(response.expiresInSeconds)
              ? response.expiresInSeconds : 1800;
            setRenewalIssue(undefined);
            scheduleRenewal(Math.max(30, Math.min(1500, ttl - 300)) * 1000);
            return true;
          } catch {
            if (!controller.signal.aborted) {
              setRenewalIssue({ nonce, expired: false });
              scheduleRenewal(30_000);
            }
            return false;
          }
        })().finally(() => { renewing = undefined; });
        return renewing;
      }
      retryRenewal.current = () => { void renew(); };
      scheduleRenewal(25 * 60_000);
      port.onmessage = async ({ data }) => {
        const id = data?.id;
        if (!Number.isSafeInteger(id)) return;
        const http = data.http;
        const fail = (status: number, message: string) => {
          if (controller.signal.aborted) return;
          channel.port1.postMessage({ id, response: http
            ? { status, bodyBase64: btoa(JSON.stringify({ error: message })), contentType: "application/json" }
            : { jsonrpc: "2.0", id, error: { code: -32000, message } } });
        };
        if (inFlight >= 8) {
          fail(429, "Too many plugin page requests");
          return;
        }
        if (http) {
          if (typeof http.method !== "string" || http.method.length > 8 ||
              typeof http.target !== "string" || http.target.length > 8192 ||
              typeof http.bodyBase64 !== "string" || http.bodyBase64.length > 109_228 ||
              typeof http.contentType !== "string" || http.contentType.length > 512) {
            fail(400, "Invalid plugin page request");
            return;
          }
          if (http.headers !== undefined && sanitizeBridgeHttpHeaders(http.headers, short ?? undefined) === undefined) {
            fail(400, "Invalid plugin page headers");
            return;
          }
        } else if (typeof data.body !== "string" || data.body.length > 120_000) {
          fail(400, "Invalid plugin page request");
          return;
        }
        inFlight += 1;
        let response: unknown;
        try {
          const safeHeaders = http?.headers ? sanitizeBridgeHttpHeaders(http.headers, short ?? undefined) : undefined;
          const operation = http
            ? { http: { method: http.method, target: http.target, bodyBase64: http.bodyBase64, contentType: http.contentType, ...(safeHeaders ? { headers: safeHeaders } : {}) } }
            : { request: JSON.parse(data.body) as unknown };
          const send = (sessionToken: string) => fetch("/api/admin/plugin-page/bridge", {
            method: "POST",
            credentials: "same-origin",
            redirect: "error",
            signal: controller.signal,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ short, file, generation: message.generation, token: sessionToken, ...operation }),
          });
          const sentToken = token;
          let result = await send(sentToken);
          if (result.headers.get("X-Komari-Plugin-Session") === "invalid") {
            // The server rejected the token before dispatch. Only this response
            // can be retried safely for writes.
            if (sentToken !== token || await renew()) result = await send(token);
            if (result.headers.get("X-Komari-Plugin-Session") === "invalid") {
              fail(403, "Plugin page session unavailable. Use the session notice above the page.");
              return;
            }
          }
          if (!result.ok) {
            fail(result.status, "Plugin page bridge rejected the request");
            return;
          }
          response = await result.json();
        } catch {
          fail(502, "Plugin page bridge unavailable");
          return;
        } finally {
          inFlight -= 1;
        }
        if (!controller.signal.aborted) channel.port1.postMessage({ id, response });
      };
      iframe.current?.contentWindow?.postMessage({ type: "komari:v1-page-port", nonce }, "*", [channel.port2]);
    }

    window.addEventListener("message", connect);
    setBridge({ short, file, nonce });
    return () => {
      window.removeEventListener("message", connect);
      controller.abort();
      clearTimeout(renewal);
      retryRenewal.current = undefined;
      port?.close();
    };
  }, [short, file]);

  const nonce = bridge?.short === short && bridge.file === file ? bridge.nonce : undefined;
  return { iframe, nonce, renewalIssue: renewalIssue?.nonce === nonce ? renewalIssue : undefined,
    retryRenewal: () => retryRenewal.current?.() };
}
