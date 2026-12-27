export async function getBindAuthorizationExpiry(signal: AbortSignal): Promise<number | null> {
  const response = await fetch("/api/public/bind/ticket", {
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error("Failed to read bind authorization");
  const payload = await response.json().catch(() => null);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Failed to read bind authorization");
  }
  const remaining = (payload as { data?: { expires_in?: unknown } }).data?.expires_in;
  if (typeof remaining !== "number" || !Number.isFinite(remaining) || remaining <= 0) {
    return null;
  }
  return Date.now() + remaining * 1000;
}

export function formatTicketTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return "00:00";
  }
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
