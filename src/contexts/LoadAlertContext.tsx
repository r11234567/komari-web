import React from "react";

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
  const [loadAlerts, setLoadAlerts] = React.useState<LoadAlert[] | null>(null);
  const [isLoading, setIsLoading] = React.useState<boolean>(true);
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
        if (resp && Array.isArray(resp.data)) {
          setLoadAlerts(resp.data);
        } else {
          setLoadAlerts([]);
        }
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
    setIsLoading(true);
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
