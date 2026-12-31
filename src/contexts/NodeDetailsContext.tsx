import React from "react";
import { listAdminNodes } from "@/api/connect/admin";
import { adminCacheUpdatedAt, invalidateAdminCache, getAdminCache, setAdminCache } from "@/utils/adminCache";

const NODE_DETAILS_CACHE_KEY = "admin:node-details";

export type NodeDetail = {
  uuid: string;
  token: string;
  name: string;
  cpu_name: string;
  virtualization: string;
  arch: string;
  cpu_cores: number;
  os: string;
  gpu_name: string;
  ipv4: string;
  ipv6: string;
  region: string;
  mem_total: number;
  swap_total: number;
  disk_total: number;
  version: string;
  weight: number;
  price: number;
  remark: string | undefined;
  public_remark: string;
  group: string | undefined;
  billing_cycle: number;
  expired_at: string;
  created_at: string;
  updated_at: string;
  [key: string]: any; 
};

interface NodeDetailsContextType {
  nodeDetail: NodeDetail[];
  isLoading: boolean;
  error: string | null;
  refreshedAt?: number;
  saveOrder: (ordered: NodeDetail[]) => Promise<void>;
  refresh: () => void;
}
const NodeDetailsContext = React.createContext<NodeDetailsContextType | undefined>(undefined);
export const NodeDetailsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialCache = getAdminCache<NodeDetail[]>(NODE_DETAILS_CACHE_KEY);
  const [refreshedAt, setRefreshedAt] = React.useState(() => adminCacheUpdatedAt(NODE_DETAILS_CACHE_KEY));
  const [nodeDetail, setNodeDetail] = React.useState<NodeDetail[]>(() => initialCache ?? []);
  const [isLoading, setIsLoading] = React.useState<boolean>(initialCache === undefined);
  const [error, setError] = React.useState<string | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const hasLoadedRef = React.useRef<boolean>(initialCache !== undefined);

  const refresh = React.useCallback(async () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    if (!hasLoadedRef.current) {
      setIsLoading(true);
    }
    setError(null);

    try {
      const data = await listAdminNodes(controller.signal);
      if (controller.signal.aborted) return;
      setRefreshedAt(Date.now());
      setNodeDetail(data as NodeDetail[]);
      setAdminCache(NODE_DETAILS_CACHE_KEY, data as NodeDetail[]);
      hasLoadedRef.current = true;
    } catch (err: any) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : "Failed to load node list");
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  }, []);

  const mounted = React.useRef(false);
  const saveOrder = async (ordered: NodeDetail[]) => {
    const weights = Object.fromEntries(ordered.map((node, index) => [node.uuid, index]));
    const response = await fetch("/api/admin/client/order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(weights),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (!mounted.current) return;
    // Ignore reads started before the write. Preserve concurrent node edits.
    abortRef.current?.abort();
    setNodeDetail((current) => current.map((node) => ({
      ...node, weight: weights[node.uuid] ?? node.weight,
    })).sort((a, b) => a.weight - b.weight));
    invalidateAdminCache(NODE_DETAILS_CACHE_KEY);
    await refresh();
  };

  React.useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      mounted.current = false;
      abortRef.current?.abort();
    };
  }, [refresh]);
  return (
    <NodeDetailsContext.Provider value={{ nodeDetail, isLoading, error, refreshedAt, refresh, saveOrder }}>
      {children}
    </NodeDetailsContext.Provider>
  );
};

export const useNodeDetails = () => {
    const context = React.useContext(NodeDetailsContext);
    if (context === undefined) {
        throw new Error("useNodeDetails must be used within a NodeDetailsProvider");
    }
    return context;
};
