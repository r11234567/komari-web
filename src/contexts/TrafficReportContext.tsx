import React from "react";
import { useTranslation } from "react-i18next";
import { getAdminCache, setAdminCache } from "@/utils/adminCache";

const TRAFFIC_REPORT_CACHE_KEY = "admin:traffic-report-notifications";

export type TrafficReportNotification = {
  client: string;
  enable: boolean;
  daily: boolean;
  weekly: boolean;
  monthly: boolean;
  include_traffic: boolean;
  include_billing: boolean;
};

interface TrafficReportNotificationContextType {
  trafficReportNotification: TrafficReportNotification[];
  loading?: boolean;
  error?: Error | null;
  refresh: () => Promise<void>;
}

const TrafficReportContext = React.createContext<
  TrafficReportNotificationContextType | undefined
>(undefined);

export const TrafficReportNotificationProvider: React.FC<{
  children: React.ReactNode;
}> = ({ children }) => {
  const { t } = useTranslation();
  const initialCache = getAdminCache<TrafficReportNotification[]>(TRAFFIC_REPORT_CACHE_KEY);
  const [trafficReportNotification, setTrafficReportNotification] =
    React.useState<TrafficReportNotification[]>(() => initialCache ?? []);
  const [loading, setLoading] = React.useState<boolean>(initialCache === undefined);
  const firstLoad = React.useRef(initialCache === undefined);
  const mountedRef = React.useRef(true);
  const requestIdRef = React.useRef(0);
  const [error, setError] = React.useState<Error | null>(null);

  const refresh = React.useCallback(async () => {
    const requestId = ++requestIdRef.current;
    if (firstLoad.current && mountedRef.current) setLoading(true);
    try {
      if (mountedRef.current && requestIdRef.current === requestId) {
        setError(null);
      }
      const response = await fetch("/api/admin/notification/traffic-report/");
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        const message =
          data && typeof data === "object" && typeof data.message === "string" && data.message
            ? data.message
            : t("notification.traffic_report.errors.fetch_failed");
        throw new Error(message);
      }
      if (!mountedRef.current || requestIdRef.current !== requestId) return;
      const next = data && typeof data === "object" && Array.isArray(data.data) ? data.data : [];
      setAdminCache(TRAFFIC_REPORT_CACHE_KEY, next);
      setTrafficReportNotification(next);
      setError(null);
    } catch (err) {
      console.error("Error fetching traffic report notifications:", err);
      if (!mountedRef.current || requestIdRef.current !== requestId) return;
      setError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      if (mountedRef.current && requestIdRef.current === requestId && firstLoad.current) {
        setLoading(false);
        firstLoad.current = false;
      }
    }
  }, [t]);

  React.useEffect(() => {
    mountedRef.current = true;
    void refresh();
    return () => {
      mountedRef.current = false;
    };
  }, [refresh]);

  return (
    <TrafficReportContext.Provider
      value={{ trafficReportNotification, refresh, loading, error }}
    >
      {children}
    </TrafficReportContext.Provider>
  );
};

export const useTrafficReportNotification = () => {
  const context = React.useContext(TrafficReportContext);
  if (!context) {
    throw new Error(
      "useTrafficReportNotification must be used within a TrafficReportNotificationProvider"
    );
  }
  return context;
};
