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

  useEffect(() => {
    if (!short || !file || !globalThis.crypto?.getRandomValues) return;
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    const controller = new AbortController();
    let port: MessagePort | undefined;
    let inFlight = 0;

    function connect(event: MessageEvent<BridgeReady>) {
      const message = event.data;
      if (port || event.origin !== "null" || event.source !== iframe.current?.contentWindow ||
          message?.type !== "komari:v1-page-ready" || message.nonce !== nonce ||
          typeof message.generation !== "string" || !/^[1-9][0-9]{0,19}$/.test(message.generation) ||
          typeof message.token !== "string" || !/^[A-Z2-7]{26}$/.test(message.token)) return;
      const channel = new MessageChannel();
      port = channel.port1;
      port.onmessage = async ({ data }) => {
        const id = data?.id;
        if (!Number.isSafeInteger(id) || inFlight >= 8) return;
        const http = data.http;
        if (http) {
          if (typeof http.method !== "string" || http.method.length > 8 ||
              typeof http.target !== "string" || http.target.length > 8192 ||
              typeof http.body !== "string" || http.body.length > 120_000) return;
        } else if (typeof data.body !== "string" || data.body.length > 120_000) return;
        inFlight += 1;
        let response: unknown;
        try {
          const operation = http
            ? { http: { method: http.method, target: http.target, body: http.body } }
            : { request: JSON.parse(data.body) as unknown };
          const result = await fetch("/api/admin/plugin-page/bridge", {
            method: "POST",
            credentials: "same-origin",
            redirect: "error",
            signal: controller.signal,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ short, file, generation: message.generation, token: message.token, ...operation }),
          });
          if (http) {
            const body = result.headers.get("Content-Type")?.startsWith("application/json") ? await result.text() : "{}";
            response = { status: result.status, body };
          } else {
            if (!result.ok) throw new Error("Plugin page bridge unavailable");
            response = await result.json();
          }
        } catch {
          const message = "Plugin page bridge unavailable";
          response = http
            ? { status: 502, body: JSON.stringify({ error: message }) }
            : { jsonrpc: "2.0", id, error: { code: -32000, message } };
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
      port?.close();
    };
  }, [short, file]);

  return { iframe, nonce: bridge?.short === short && bridge.file === file ? bridge.nonce : undefined };
}
