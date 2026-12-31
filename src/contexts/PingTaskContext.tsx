import React from "react";
import { listPingTasks } from "@/api/connect/ping";
import { getAdminCache, setAdminCache } from "@/utils/adminCache";

const PING_TASKS_CACHE_KEY = "admin:ping-tasks";

export interface PingTask {
  clients?: string[];
  default_on?: boolean;
  id?: string;
  interval?: number;
  target?: string;
  type?: string;
  [property: string]: any;
}

interface PingTaskContextType {
  pingTasks: PingTask[] | null;
  isLoading: boolean;
  error: string | null;
  refresh: () => void;
}

const PingTaskContext = React.createContext<PingTaskContextType | undefined>(
  undefined
);

export const PingTaskProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const initialCache = getAdminCache<PingTask[]>(PING_TASKS_CACHE_KEY);
  const [pingTasks, setPingTasks] = React.useState<PingTask[] | null>(() => initialCache ?? null);
  const [isLoading, setIsLoading] = React.useState<boolean>(initialCache === undefined);
  const [error, setError] = React.useState<string | null>(null);
  const mountedRef = React.useRef(true);
  const requestIdRef = React.useRef(0);

  const refresh = React.useCallback(() => {
    const requestId = ++requestIdRef.current;
    setError(null);
    listPingTasks()
      .then((tasks) => {
        if (mountedRef.current && requestIdRef.current === requestId) {
          setAdminCache(PING_TASKS_CACHE_KEY, tasks);
          setPingTasks(tasks);
        }
      })
      .catch((err) => {
        if (mountedRef.current && requestIdRef.current === requestId) {
          setError(err.message || "An error occurred while fetching ping tasks");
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
    if (getAdminCache<PingTask[]>(PING_TASKS_CACHE_KEY) === undefined) {
      setIsLoading(true);
    }
    refresh();
    return () => {
      mountedRef.current = false;
    };
  }, [refresh]);

  return (
    <PingTaskContext.Provider value={{ pingTasks, isLoading, error, refresh }}>
      {children}
    </PingTaskContext.Provider>
  );
};

export const usePingTask = () => {
  const context = React.useContext(PingTaskContext);
  if (!context) {
    throw new Error("usePingTask must be used within a PingTaskProvider");
  }
  return context;
};
