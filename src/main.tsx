import React, { StrictMode, Suspense, useMemo } from "react";
import { createRoot } from "react-dom/client";
import "./global.css";
import { Theme } from "@radix-ui/themes";
import "@radix-ui/themes/styles.css";
import {
  ThemeContext,
  THEME_DEFAULTS,
  type Appearance,
  type Colors,
} from "./contexts/ThemeContext";
import { useLocalStorage } from "./hooks/useLocalStorage";
import { useSystemTheme } from "./hooks/useSystemTheme";
import { BrowserRouter, useLocation, useRoutes } from "react-router-dom";
// Ensure i18n is initialized before any component renders
import "./i18n/config";
import ErrorBoundary from "./components/ErrorBoundary";
import { routes } from "./routes";
import { AdminTopProgressBar, RootRouteFallback } from "./components/admin/AdminLoading";
import { prefetchAccount } from "./contexts/AccountContext";
import { PublicInfoProvider } from "./contexts/PublicInfoContext";
import { PWAUpdatePrompt } from "./components/PWAUpdatePrompt";
import { OfflineIndicator } from "./components/OfflineIndicator";
import { Toaster } from "./components/ui/sonner";
import { NodeListProvider } from "./contexts/NodeListContext";
import { ConnectProvider } from "./contexts/ConnectContext";
import { preloadAdminRoute } from "./utils/adminPreload";

const RESTRICTED_GUIDE_ROUTES = [
  "/admin/database-migration",
  "/admin/update/1.2.7",
  "/admin/update/storage-v4",
  "/install",
  "/database-recovery",
];

if (typeof window !== "undefined") {
  const initialPath = window.location.pathname.replace(/\/$/, "") || "/";
  if (!RESTRICTED_GUIDE_ROUTES.includes(initialPath)) {
    const isAdminRoute = initialPath === "/admin" || initialPath.startsWith("/admin/");
    const isTerminalRoute = initialPath === "/terminal";
    if (isAdminRoute || isTerminalRoute || initialPath === "/login") {
      void prefetchAccount();
    }
    if (isAdminRoute || isTerminalRoute) {
      void preloadAdminRoute(initialPath);
    } else if (initialPath === "/login") {
      void preloadAdminRoute("/admin/dashboard");
    }
  }
}

const App = () => {
  const restrictedPath = useLocation().pathname.replace(/\/$/, "");
  const isRestrictedGuideRoute = RESTRICTED_GUIDE_ROUTES.includes(restrictedPath);
  const [appearance, setAppearance] = useLocalStorage<Appearance>(
    "appearance",
    THEME_DEFAULTS.appearance,
  );
  const [color, setColor] = useLocalStorage<Colors>(
    "color",
    THEME_DEFAULTS.color,
  );

  // Use the system theme hook to resolve "system" to actual theme
  const resolvedAppearance = useSystemTheme(appearance);

  React.useEffect(() => {
    const isDark = resolvedAppearance === "dark";
    document.documentElement.classList.toggle("dark", isDark);
  }, [resolvedAppearance]);

  const themeContextValue = useMemo(
    () => ({
      appearance,
      setAppearance,
      color,
      setColor,
    }),
    [appearance, setAppearance, color, setColor],
  );
  const routing = useRoutes(routes);
  return (
    <ThemeContext.Provider value={themeContextValue}>
      <Theme
        appearance={resolvedAppearance}
        accentColor={color}
        scaling="110%"
        className="theme-root"
        style={{
          backgroundColor: "transparent",
          minHeight: "100vh",
        }}
      >
        <AdminTopProgressBar />
        {isRestrictedGuideRoute ? (
          <>
            <Toaster />
            <Suspense fallback={<RootRouteFallback />}>
              {routing}
            </Suspense>
          </>
        ) : (
          <ConnectProvider>
            <PublicInfoProvider>
              <NodeListProvider>
                <Toaster />
                <OfflineIndicator />
                <Suspense fallback={<RootRouteFallback />}>
                  {routing}
                </Suspense>
                <PWAUpdatePrompt />
              </NodeListProvider>
            </PublicInfoProvider>
          </ConnectProvider>
        )}
      </Theme>
    </ThemeContext.Provider>
  );
};

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>
  </ErrorBoundary>,
);
