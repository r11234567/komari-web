export const RECONNECT_INITIAL_DELAY_MS = 500;
export const RECONNECT_MAX_DELAY_MS = 30_000;
export const RECONNECT_MAX_CONSECUTIVE_FAILURES = 10;

export function computeReconnectDelayMs(
  attempt: number,
  random: () => number = Math.random,
): number {
  const safeAttempt = Number.isFinite(attempt) ? attempt : 1;
  const exponent = Math.max(0, safeAttempt - 1);
  const base = Math.min(
    RECONNECT_MAX_DELAY_MS,
    RECONNECT_INITIAL_DELAY_MS * 2 ** exponent,
  );
  const rawRand = random();
  const safeRand = Number.isFinite(rawRand) ? Math.min(1, Math.max(0, rawRand)) : 0.5;
  const jitter = 0.75 + 0.5 * safeRand;
  return Math.min(
    RECONNECT_MAX_DELAY_MS,
    Math.max(RECONNECT_INITIAL_DELAY_MS, Math.round(base * jitter)),
  );
}

export function waitWithBackoff(
  signal: AbortSignal,
  delayMs: number,
): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  const safeDelay = Number.isFinite(delayMs) && delayMs >= 0 ? delayMs : RECONNECT_INITIAL_DELAY_MS;
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, safeDelay);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
  });
}
