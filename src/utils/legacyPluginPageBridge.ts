import { useEffect, useRef, useState } from "react";

type BridgeReady = {
  type: "komari:v1-page-ready";
  nonce: string;
  generation: string;
  token: string;
};

export function useLegacyPluginPageBridge(short: string | null, file: string | null) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const [bridge, setBridge] = useState<{ short: string; file: string; nonce: string }>();
  const [expiredNonce, setExpiredNonce] = useState<string>();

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
      function scheduleRenewal() {
        const expires = Number(token.split(".", 1)[0]) * 1000;
        if (!Number.isFinite(expires)) return;
        renewal = setTimeout(async () => {
          try {
            const result = await fetch("/api/admin/plugin-page/bridge", {
              method: "POST", credentials: "same-origin", redirect: "error",
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ short, file, generation: message.generation, token, renew: true }),
            });
            if (result.status === 401 || result.status === 403) {
              if (!controller.signal.aborted) setExpiredNonce(nonce);
              return;
            }
            if (!result.ok) throw new Error("Unable to renew plugin page");
            const response = await result.json() as { token?: unknown };
            if (typeof response.token !== "string" || !/^[A-Za-z0-9._~-]{1,256}$/.test(response.token)) throw new Error("Invalid renewal");
            if (!controller.signal.aborted) {
              token = response.token;
              scheduleRenewal();
            }
          } catch {
            if (!controller.signal.aborted) setExpiredNonce(nonce);
          }
        }, Math.max(0, Math.min(27 * 60_000, expires - Date.now() - 2 * 60_000)));
      }
      scheduleRenewal();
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
        } else if (typeof data.body !== "string" || data.body.length > 120_000) {
          fail(400, "Invalid plugin page request");
          return;
        }
        inFlight += 1;
        let response: unknown;
        try {
          const operation = http
            ? { http: { method: http.method, target: http.target, bodyBase64: http.bodyBase64, contentType: http.contentType } }
            : { request: JSON.parse(data.body) as unknown };
          const result = await fetch("/api/admin/plugin-page/bridge", {
            method: "POST",
            credentials: "same-origin",
            redirect: "error",
            signal: controller.signal,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ short, file, generation: message.generation, token, ...operation }),
          });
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
      port?.close();
    };
  }, [short, file]);

  return { iframe, nonce: bridge?.short === short && bridge.file === file ? bridge.nonce : undefined,
    renewalFailed: !!expiredNonce && expiredNonce === bridge?.nonce };
}
