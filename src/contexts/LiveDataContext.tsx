import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { reportToLiveRecord } from "@/api/connect/public";
import { applyAgentStatusUpdate } from "@/utils/liveStatusUpdate";
import type { LiveDataResponse } from "../types/LiveData";
import { useConnect } from "./ConnectContext";

interface LiveDataContextType {
  live_data: LiveDataResponse | null;
  showCallout: boolean;
  onRefresh: (callback: (data: LiveDataResponse) => void) => () => void;
}

const LiveDataContext = createContext<LiveDataContextType>({
  live_data: null,
  showCallout: true,
  onRefresh: () => () => {},
});

const LIVE_DATA_CHANNEL = "komari:live-data-channel";
const LIVE_DATA_LOCK = "komari:live-stream-leader-lock";
const INITIAL_BACKOFF_MS = 1_500;
const MAX_BACKOFF_MS = 30_000;

export const LiveDataProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [live_data, setLiveData] = useState<LiveDataResponse | null>(null);
  const liveDataRef = useRef<LiveDataResponse | null>(null);
  const [showCallout, setShowCallout] = useState(true);
  const refreshCallbacksRef = useRef<Set<(data: LiveDataResponse) => void>>(
    new Set(),
  );
  const { browser } = useConnect();

  const onRefresh = useCallback((callback: (data: LiveDataResponse) => void) => {
    refreshCallbacksRef.current.add(callback);
    return () => refreshCallbacksRef.current.delete(callback);
  }, []);

  const notifyRefreshCallbacks = useCallback((data: LiveDataResponse) => {
    refreshCallbacksRef.current.forEach((callback) => callback(data));
  }, []);

  useEffect(() => {
    const rootController = new AbortController();
    const rootSignal = rootController.signal;
    let channel: BroadcastChannel | null = null;

    try {
      if (typeof BroadcastChannel !== "undefined") {
        channel = new BroadcastChannel(LIVE_DATA_CHANNEL);
        channel.onmessage = (event) => {
          if (event.data?.type === "LIVE_DATA_UPDATE" && event.data.payload) {
            const next = event.data.payload as LiveDataResponse;
            liveDataRef.current = next;
            setLiveData(next);
            notifyRefreshCallbacks(next);
            setShowCallout(true);
          }
        };
      }
    } catch {
      // BroadcastChannel unavailable; proceed with direct connection
    }

    const broadcastUpdate = (next: LiveDataResponse) => {
      try {
        channel?.postMessage({
          type: "LIVE_DATA_UPDATE",
          payload: next,
        });
      } catch {
        // Channel post failed; ignore
      }
    };

    let backoffMs = INITIAL_BACKOFF_MS;
    let afterEventId = "";

    const waitWithBackoff = (signal: AbortSignal) =>
      new Promise<void>((resolve) => {
        if (signal.aborted) {
          resolve();
          return;
        }

        // If tab is hidden, pause reconnecting until it becomes visible
        const computeDelay = () => {
          const jitter = (Math.random() - 0.5) * 0.4; // +/- 20%
          const delay = Math.min(MAX_BACKOFF_MS, Math.round(backoffMs * (1 + jitter)));
          backoffMs = Math.min(MAX_BACKOFF_MS, Math.round(backoffMs * 1.8));
          return Math.max(1_000, delay);
        };

        let timer: number | null = null;

        const cleanup = () => {
          if (timer !== null) {
            window.clearTimeout(timer);
            timer = null;
          }
          document.removeEventListener("visibilitychange", onVisibilityChange);
          signal.removeEventListener("abort", onAbort);
        };

        const onAbort = () => {
          cleanup();
          resolve();
        };

        const onVisibilityChange = () => {
          if (document.visibilityState === "visible") {
            // Wake up immediately upon tab becoming visible
            cleanup();
            resolve();
          }
        };

        if (typeof document !== "undefined" && document.visibilityState === "hidden") {
          document.addEventListener("visibilitychange", onVisibilityChange);
          signal.addEventListener("abort", onAbort, { once: true });
          return;
        }

        signal.addEventListener("abort", onAbort, { once: true });
        document.addEventListener("visibilitychange", onVisibilityChange);
        timer = window.setTimeout(() => {
          cleanup();
          resolve();
        }, computeDelay());
      });

    const runStreamLoop = async (signal: AbortSignal) => {
      while (!signal.aborted) {
        // Exit loop and release Web Lock when tab is hidden so visible tabs can take over
        if (typeof document !== "undefined" && document.visibilityState === "hidden") {
          break;
        }

        const streamController = new AbortController();
        const onVisChange = () => {
          if (document.visibilityState === "hidden") {
            streamController.abort(new DOMException("Tab hidden, releasing lock", "AbortError"));
          }
        };
        const onParentAbort = () => streamController.abort();
        if (typeof document !== "undefined") {
          document.addEventListener("visibilitychange", onVisChange);
        }
        signal.addEventListener("abort", onParentAbort, { once: true });

        try {
          const stream = browser.watchAgentStatus(
            { agentIds: [], afterEventId },
            { signal: streamController.signal, timeoutMs: 0, headers: { "X-Komari-Stream-Heartbeat": "1" } },
          );
          setShowCallout(true);
          for await (const event of stream) {
            if (signal.aborted) break;
            if (typeof document !== "undefined" && document.visibilityState === "hidden") break;
            const agent = event.agent;
            if (!agent) continue;

            // Reset backoff on receiving live events
            backoffMs = INITIAL_BACKOFF_MS;
            afterEventId = agent.eventId || afterEventId;

            const previous = liveDataRef.current?.data ?? {
              online: [],
              data: {},
            };
            const updated = applyAgentStatusUpdate(
              previous,
              agent,
              event.latestReport,
              reportToLiveRecord,
            );
            const live: LiveDataResponse =
              liveDataRef.current && !updated.changed
                ? liveDataRef.current
                : { data: { online: updated.online, data: updated.data }, status: "ok" };

            if (live !== liveDataRef.current) {
              liveDataRef.current = live;
              setLiveData(live);
              notifyRefreshCallbacks(live);
              broadcastUpdate(live);
            }
            setShowCallout(true);
          }
        } catch (error: any) {
          if (signal.aborted || streamController.signal.aborted) return;
          console.error("Connect status stream encountered error, backing off:", error);
          setShowCallout(false);
        } finally {
          if (typeof document !== "undefined") {
            document.removeEventListener("visibilitychange", onVisChange);
          }
          signal.removeEventListener("abort", onParentAbort);
        }

        if (typeof document !== "undefined" && document.visibilityState === "hidden") {
          break;
        }

        if (!signal.aborted) {
          await waitWithBackoff(signal);
        }
      }
    };

    // Leader election via Web Locks API (or direct streaming fallback)
    let isElectionActive = false;
    let resumeAfterElection = false;
    const startLeaderElection = async () => {
      if (rootSignal.aborted || isElectionActive) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      isElectionActive = true;
      try {
        if (typeof navigator !== "undefined" && "locks" in navigator) {
          try {
            await navigator.locks.request(LIVE_DATA_LOCK, { signal: rootSignal }, async () => {
              if (rootSignal.aborted) return;
              if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
              await runStreamLoop(rootSignal);
            });
            return;
          } catch (err: any) {
            if (err?.name === "AbortError") return;
            // Fall back to direct stream loop if lock request failed
          }
        }
        await runStreamLoop(rootSignal);
      } finally {
        isElectionActive = false;
        if (resumeAfterElection) {
          resumeAfterElection = false;
          void startLeaderElection();
        }
      }
    };

    const handleGlobalVisibility = () => {
      if (document.visibilityState === "visible") {
        if (isElectionActive) resumeAfterElection = true;
        else void startLeaderElection();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleGlobalVisibility);
    }

    void startLeaderElection();

    return () => {
      rootController.abort(new DOMException("Provider unmounted", "AbortError"));
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleGlobalVisibility);
      }
      try {
        channel?.close();
      } catch {
        // Channel close safe ignore
      }
      refreshCallbacksRef.current.clear();
    };
  }, [browser, notifyRefreshCallbacks]);

  const contextValue = useMemo(
    () => ({ live_data, showCallout, onRefresh }),
    [live_data, showCallout, onRefresh],
  );

  return (
    <LiveDataContext.Provider value={contextValue}>
      {children}
    </LiveDataContext.Provider>
  );
};

export const useLiveData = () => useContext(LiveDataContext);

export default LiveDataContext;
