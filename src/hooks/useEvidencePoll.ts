import { useCallback, useEffect, useState } from "react";
import { startForegroundPolling } from "@/utils/foregroundPolling";

export function useEvidencePoll<T>(load: (signal: AbortSignal) => Promise<T>, delay = 10_000) {
  const [state, setState] = useState<{ data?: T; error?: boolean }>({});
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((n) => n + 1), []);
  useEffect(() => {
    let failures = 0;
    return startForegroundPolling(async (signal) => {
      try {
        const data = await load(signal);
        if (signal.aborted) return;
        setState({ data });
        failures = 0;
      } catch {
        if (signal.aborted) return;
        setState((old) => ({ ...old, error: true }));
        failures++;
      }
    }, () => Math.min(delay * 2 ** failures, 60_000));
  }, [delay, load, revision]);
  return { ...state, refresh };
}
