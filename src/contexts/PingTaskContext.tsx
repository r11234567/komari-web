import React from "react";
import { listPingTasks } from "@/api/connect/ping";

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
  const [pingTasks, setPingTasks] = React.useState<PingTask[] | null>(null);
  const [isLoading, setIsLoading] = React.useState<boolean>(true);
  const [error, setError] = React.useState<string | null>(null);
  const mountedRef = React.useRef(true);
  const requestIdRef = React.useRef(0);

  const refresh = React.useCallback(() => {
    const requestId = ++requestIdRef.current;
    setError(null);
    listPingTasks()
      .then((tasks) => {
        if (mountedRef.current && requestIdRef.current === requestId) {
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
    setIsLoading(true);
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
