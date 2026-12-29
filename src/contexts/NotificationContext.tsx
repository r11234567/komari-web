import React from "react";
import { getAdminCache, setAdminCache } from "@/utils/adminCache";

const OFFLINE_NOTIFICATIONS_CACHE_KEY = "admin:offline-notifications";

export type OfflineNotification = {
  client: string;
  enable: boolean;
  cooldown: number;
  grace_period: number;
  last_notified: string;
};

interface OfflineNotificationContextType {
  offlineNotification: OfflineNotification[]
  loading?: boolean;
  error?: Error | null;
  refresh: () => Promise<void>;
}

const NotificationContext = React.createContext<OfflineNotificationContextType | undefined>(undefined);

export const OfflineNotificationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialCache = getAdminCache<OfflineNotification[]>(OFFLINE_NOTIFICATIONS_CACHE_KEY);
  const [offlineNotification, setOfflineNotification] = React.useState<OfflineNotification[]>(() => initialCache ?? []);
  const [loading, setLoading] = React.useState<boolean>(initialCache === undefined);
  const firstLoad = React.useRef(initialCache === undefined);
  const mountedRef = React.useRef(true);
  const requestIdRef = React.useRef(0);
  const [error, setError] = React.useState<Error | null>(null);

  const refresh = React.useCallback(async () => {
    const requestId = ++requestIdRef.current;
    if (firstLoad.current && mountedRef.current) setLoading(true);
    try {
      const response = await fetch("/api/admin/notification/offline");
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        const message =
          data && typeof data === "object" && typeof data.message === "string" && data.message
            ? data.message
            : "Failed to fetch offline notifications";
        throw new Error(message);
      }
      if (!mountedRef.current || requestIdRef.current !== requestId) return;
      const next = data && typeof data === "object" && Array.isArray(data.data) ? data.data : [];
      setAdminCache(OFFLINE_NOTIFICATIONS_CACHE_KEY, next);
      setOfflineNotification(next);
      setError(null);
    } catch (error) {
      console.error("Error fetching offline notifications:", error);
      if (!mountedRef.current || requestIdRef.current !== requestId) return;
      setError(error instanceof Error ? error : new Error(String(error)));
    } finally {
      if (mountedRef.current && requestIdRef.current === requestId && firstLoad.current) {
        setLoading(false);
        firstLoad.current = false;
      }
    }
  }, []);

  React.useEffect(() => {
    mountedRef.current = true;
    void refresh();
    return () => {
      mountedRef.current = false;
    };
  }, [refresh]);

  return (
    <NotificationContext.Provider value={{ offlineNotification, refresh, loading, error }}>
      {children}
    </NotificationContext.Provider>
  );
}
export const useOfflineNotification = () => {
  const context = React.useContext(NotificationContext);
  if (!context) {
    throw new Error("useOfflineNotification must be used within a OfflineNotificationProvider");
  }
  return context;
}