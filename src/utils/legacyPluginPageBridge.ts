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
        if (!Number.isSafeInteger(id) || typeof data.body !== "string" || data.body.length > 120_000 || inFlight >= 8) return;
        inFlight += 1;
        let response: unknown;
        try {
          const request: unknown = JSON.parse(data.body);
          const result = await fetch("/api/admin/plugin-page/bridge", {
            method: "POST",
            credentials: "same-origin",
            signal: controller.signal,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ short, file, generation: message.generation, token: message.token, request }),
          });
          if (!result.ok) throw new Error("Plugin page bridge unavailable");
          response = await result.json();
        } catch {
          response = { jsonrpc: "2.0", id, error: { code: -32000, message: "Plugin page bridge unavailable" } };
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
