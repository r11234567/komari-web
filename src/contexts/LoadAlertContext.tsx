import React from "react";
import { getAdminCache, setAdminCache } from "@/utils/adminCache";

const LOAD_ALERTS_CACHE_KEY = "admin:load-alerts";

export interface LoadAlert {
  id?: number;
  name?: string;
  clients?: string[];
  metric?: "cpu" | "ram" | "disk" | "net_in" | "net_out";
  threshold?: number;
  ratio?: number;
  interval?: number;
  last_notified?: string;
  [property: string]: any;
}

interface Response {
  data: LoadAlert[];
  message: string;
  status: string;
  [property: string]: any;
}

interface LoadAlertContextType {
  loadAlerts: LoadAlert[] | null;
  isLoading: boolean;
  error: string | null;
  refresh: () => void;
}

const LoadAlertContext = React.createContext<LoadAlertContextType | undefined>(
  undefined
);

export const LoadAlertProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const initialCache = getAdminCache<LoadAlert[]>(LOAD_ALERTS_CACHE_KEY);
  const [loadAlerts, setLoadAlerts] = React.useState<LoadAlert[] | null>(() => initialCache ?? null);
  const [isLoading, setIsLoading] = React.useState<boolean>(initialCache === undefined);
  const [error, setError] = React.useState<string | null>(null);
  const mountedRef = React.useRef(true);
  const requestIdRef = React.useRef(0);

  const refresh = React.useCallback(() => {
    const requestId = ++requestIdRef.current;
    setError(null);
    fetch("/api/admin/notification/load")
      .then(async (response) => {
        const resp = (await response.json().catch(() => null)) as Response | null;
        if (!response.ok) {
          throw new Error(resp?.message || "Failed to fetch notification tasks");
        }
        return resp;
      })
      .then((resp) => {
        if (!mountedRef.current || requestIdRef.current !== requestId) return;
        const next = resp && Array.isArray(resp.data) ? resp.data : [];
        setAdminCache(LOAD_ALERTS_CACHE_KEY, next);
        setLoadAlerts(next);
      })
      .catch((err) => {
        if (mountedRef.current && requestIdRef.current === requestId) {
          setError(err.message || "An error occurred while fetching load alerts");
        }
      })
      .finally(() => {
        if (mountedRef.current && requestIdRef.current === requestId) {
          setIsLoading(false);
        }
      });
  }, []);

  React.useEffect(() => {
    mountedRef.current = true;
    if (getAdminCache<LoadAlert[]>(LOAD_ALERTS_CACHE_KEY) === undefined) {
      setIsLoading(true);
    }
    refresh();
    return () => {
      mountedRef.current = false;
    };
  }, [refresh]);

  return (
    <LoadAlertContext.Provider value={{ loadAlerts, isLoading, error, refresh }}>
      {children}
    </LoadAlertContext.Provider>
  );
};

export const useLoadAlert = () => {
  const context = React.useContext(LoadAlertContext);
  if (!context) {
    throw new Error("useLoadAlert must be used within a LoadAlertProvider");
  }
  return context;
};
