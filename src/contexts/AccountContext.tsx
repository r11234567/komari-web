import React from "react";
import { clearAdminCache, setAdminCacheScope } from "@/utils/adminCache";
import { clearSudo, setStrictFreshPolicy, setSudoExpiresAt, type StrictFreshPolicy } from "@/utils/sudoState";

// 账户数据类型
type Account = {
  logged_in: boolean;
  sso_id: string;
  sso_type: string;
  username: string;
  uuid: string;
  "2fa_enabled": boolean;
  trusted_2fa_enabled?: boolean;
  passkey_setup_available?: boolean;
  passkey_untrusted_proxy?: boolean;
  passkey_synced_password_confirmation?: boolean;
  sudo_expires_at?: string;
  sudo_strict_fresh?: StrictFreshPolicy;
};

type BootAccountPrefetch = {
  settled: boolean;
  account: Account | null;
  error: Error | null;
  promise: Promise<void>;
};

let bootPrefetch: BootAccountPrefetch | null = null;

function applyAccountSideEffects(data: Account): void {
  if (data.logged_in) {
    setAdminCacheScope(data.uuid || data.username || "authenticated");
  } else {
    clearAdminCache();
  }
  setSudoExpiresAt(data.sudo_expires_at ?? null);
  setStrictFreshPolicy(data.sudo_strict_fresh ?? null);
}

function clearAccountSideEffects(): void {
  clearAdminCache();
  clearSudo();
  setStrictFreshPolicy(null);
}

export function prefetchAccount(): Promise<void> {
  if (bootPrefetch) {
    return bootPrefetch.promise;
  }
  const entry: BootAccountPrefetch = {
    settled: false,
    account: null,
    error: null,
    promise: Promise.resolve(),
  };
  entry.promise = fetch("/api/me")
    .then(async (response) => {
      if (!response.ok) {
        throw new Error("Failed to fetch account data");
      }
      const data: Account = await response.json();
      if (bootPrefetch === entry) {
        applyAccountSideEffects(data);
      }
      entry.account = data;
      entry.error = null;
      entry.settled = true;
    })
    .catch((err) => {
      if (bootPrefetch === entry) {
        clearAccountSideEffects();
      }
      entry.account = null;
      entry.error = err instanceof Error ? err : new Error(String(err));
      entry.settled = true;
    });
  bootPrefetch = entry;
  return entry.promise;
}

export function resetAccountPrefetchForTest(): void {
  bootPrefetch = null;
}

// Context
interface AccountContextType {
  account: Account | null;
  loading: boolean;
  error: Error | null;
  refresh: () => Promise<void>;
}

// 创建Context
const AccountContext = React.createContext<AccountContextType | undefined>(undefined);

// Provider组件
export const AccountProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialBootRef = React.useRef<BootAccountPrefetch | null | undefined>(undefined);
  if (initialBootRef.current === undefined) {
    initialBootRef.current = bootPrefetch;
  }
  const initialEntry = initialBootRef.current;

  const [account, setAccount] = React.useState<Account | null>(() =>
    initialEntry?.settled ? initialEntry.account : null,
  );
  const [loading, setLoading] = React.useState<boolean>(() => !initialEntry?.settled);
  const [error, setError] = React.useState<Error | null>(() =>
    initialEntry?.settled ? initialEntry.error : null,
  );
  const requestIdRef = React.useRef(0);
  const abortRef = React.useRef<AbortController | null>(null);

  const refresh = React.useCallback(async () => {
    bootPrefetch = null;
    initialBootRef.current = null;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/me", { signal: controller.signal });
      if (!response.ok) {
        throw new Error("Failed to fetch account data");
      }
      const data: Account = await response.json();
      if (requestId !== requestIdRef.current || controller.signal.aborted) return;
      applyAccountSideEffects(data);
      setAccount(data);
    } catch (err) {
      if (requestId !== requestIdRef.current || controller.signal.aborted) return;
      setAccount(null);
      clearAdminCache();
      clearSudo();
      setStrictFreshPolicy(null);
      setError(err as Error);
    } finally {
      if (requestId === requestIdRef.current && !controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  React.useEffect(() => {
    const entry = initialBootRef.current;
    if (entry) {
      if (bootPrefetch === entry) {
        bootPrefetch = null;
      }
      if (entry.settled) {
        setAccount(entry.account);
        setError(entry.error);
        setLoading(false);
        return;
      }
      const requestId = ++requestIdRef.current;
      let active = true;
      void entry.promise.then(() => {
        if (!active || requestId !== requestIdRef.current) return;
        setAccount(entry.account);
        setError(entry.error);
        setLoading(false);
      });
      return () => {
        active = false;
      };
    }

    void refresh();
    return () => {
      abortRef.current?.abort();
    };
  }, [refresh]);

  return (
    <AccountContext.Provider value={{ account, loading, error, refresh }}>
      {children}
    </AccountContext.Provider>
  );
};

// 自定义Hook
export const useAccount = () => {
  const context = React.useContext(AccountContext);
  if (!context) {
    throw new Error("useAccount must be used within an AccountProvider");
  }
  return context;
};
