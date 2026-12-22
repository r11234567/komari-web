import { credentialHeader } from "./credentialHeader.ts";

export function buildEnableTwoFactorRequest(
  code: string,
  credentialToken?: string,
  signal?: AbortSignal,
): { url: string; init: RequestInit } {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (credentialToken) {
    headers[credentialHeader] = credentialToken;
  }
  return {
    url: "/api/admin/2fa/enable",
    init: {
      method: "POST",
      credentials: "same-origin",
      signal,
      headers,
      body: JSON.stringify({ code: code.trim() }),
    },
  };
}
