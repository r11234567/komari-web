import { useEffect, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { AccountProvider, useAccount } from "@/contexts/AccountContext";
import { useDelayedFlag } from "@/components/admin/AdminLoading";
import Loading from "@/components/loading";
import { preloadAdminRoute } from "@/utils/adminPreload";
import { adminLoginPath } from "@/utils/loginRedirect";

function SessionGate({ children }: { children: ReactNode }) {
  const { account, loading } = useAccount();
  const { pathname, search, hash } = useLocation();
  const showLoading = useDelayedFlag(loading, 150);

  useEffect(() => {
    void preloadAdminRoute(pathname);
  }, [pathname]);

  if (loading) return showLoading ? <Loading /> : <div className="min-h-screen" />;
  if (!account?.logged_in) {
    return <Navigate to={adminLoginPath(pathname, search, hash)} replace />;
  }
  return children;
}

export default function RequireAdminSession({ children }: { children: ReactNode }) {
  return <AccountProvider><SessionGate>{children}</SessionGate></AccountProvider>;
}
