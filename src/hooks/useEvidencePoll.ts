import { useCallback, useEffect, useState } from "react";
import { adminCacheUpdatedAt, getAdminCache, setAdminCache } from "@/utils/adminCache";
import { startForegroundPolling } from "@/utils/foregroundPolling";

export function useEvidencePoll<T>(
  load: (signal: AbortSignal) => Promise<T>,
  delay = 10_000,
  cacheKey?: string,
) {
  const [state, setState] = useState<{ data?: T; error?: boolean; updatedAt?: number }>(() => {
    const cached = cacheKey ? getAdminCache<T>(cacheKey) : undefined;
    return cached !== undefined ? { data: cached, updatedAt: cacheKey ? adminCacheUpdatedAt(cacheKey) : undefined } : {};
  });
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((n) => n + 1), []);

  useEffect(() => {
    if (!cacheKey) return;
    const cached = getAdminCache<T>(cacheKey);
    setState(cached !== undefined ? { data: cached, updatedAt: cacheKey ? adminCacheUpdatedAt(cacheKey) : undefined } : {});
  }, [cacheKey]);

  useEffect(() => {
    let failures = 0;
    return startForegroundPolling(async (signal) => {
      try {
        const data = await load(signal);
        if (signal.aborted) return;
        if (cacheKey) setAdminCache(cacheKey, data);
        setState({ data, updatedAt: Date.now() });
        failures = 0;
      } catch {
        if (signal.aborted) return;
        setState((old) => ({ ...old, error: true }));
        failures++;
      }
    }, () => Math.min(delay * 2 ** failures, 60_000));
  }, [cacheKey, delay, load, revision]);

  return { ...state, refresh };
}
