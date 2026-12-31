import { AccountLoadError } from "@/components/AccountLoadError";
import { useEffect, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { AccountProvider, useAccount } from "@/contexts/AccountContext";
import { RootRouteFallback } from "@/components/admin/AdminLoading";
import { preloadAdminRoute } from "@/utils/adminPreload";
import { adminLoginPath } from "@/utils/loginRedirect";

function SessionGate({ children }: { children: ReactNode }) {
  const { account, loading, error, refresh } = useAccount();
  const { pathname, search, hash } = useLocation();

  useEffect(() => {
    void preloadAdminRoute(pathname);
  }, [pathname]);

  if (loading) return <RootRouteFallback />;
  if (error) return <AccountLoadError error={error} retry={refresh} />;
  if (!account?.logged_in) {
    return <Navigate to={adminLoginPath(pathname, search, hash)} replace />;
  }
  return children;
}

export default function RequireAdminSession({ children }: { children: ReactNode }) {
  return <AccountProvider><SessionGate>{children}</SessionGate></AccountProvider>;
}
