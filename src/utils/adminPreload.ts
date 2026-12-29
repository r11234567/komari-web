const routePreloaders: Record<string, () => Promise<unknown>> = {
  "/admin": () => import("@/pages/admin/dashboard"),
  "/admin/dashboard": () => import("@/pages/admin/dashboard"),
  "/terminal": () => import("@/pages/terminal"),
  "/admin/servers": () => import("@/pages/admin"),
  "/admin/billing": () => import("@/pages/admin/billing"),
  "/admin/traffic-evidence": () => import("@/pages/admin/traffic-evidence"),
  "/admin/forensic-archives": () => import("@/pages/admin/forensic-archives"),
  "/admin/plugins": () => import("@/pages/admin/plugins"),
  "/admin/plugins/config": () => import("@/pages/admin/plugin_config"),
  "/admin/plugin-page": () => import("@/pages/admin/plugin_page"),
  "/admin/sessions": () => import("@/pages/admin/sessions"),
  "/admin/account": () => import("@/pages/admin/account"),
  "/admin/ping": () => import("@/pages/admin/pingTask"),
  "/admin/return-route": () => import("@/pages/admin/returnRoute"),
  "/admin/exec": () => import("@/pages/admin/exec"),
  "/admin/rescue": () => import("@/pages/admin/rescue"),
  "/admin/logs": () => import("@/pages/admin/log"),
  "/admin/pprof": () => import("@/pages/admin/pprof"),
  "/admin/about": () => import("@/pages/admin/about"),
  "/admin/theme_managed": () => import("@/pages/admin/theme_managed"),
  "/admin/theme_raw": () => import("@/pages/admin/theme_raw"),
  "/admin/market/themes": () => import("@/pages/admin/market/themes"),
  "/admin/market/plugins": () => import("@/pages/admin/market/plugins"),
  "/admin/settings/site": () => import("@/pages/admin/settings/site"),
  "/admin/settings/dashboard": () => import("@/pages/admin/settings/dashboard"),
  "/admin/settings/theme": () => import("@/pages/admin/settings/theme"),
  "/admin/settings/custom": () => import("@/pages/admin/settings/custom"),
  "/admin/settings/sign-on": () => import("@/pages/admin/settings/sign-on"),
  "/admin/settings/notification": () => import("@/pages/admin/settings/notification"),
  "/admin/settings/general": () => import("@/pages/admin/settings/general"),
  "/admin/settings/xtermjs": () => import("@/pages/admin/settings/xtermjs"),
  "/admin/settings/metrics": () => import("@/pages/admin/settings/metrics"),
  "/admin/notification/offline": () => import("@/pages/admin/notification/offline"),
  "/admin/notification/load": () => import("@/pages/admin/notification/load"),
  "/admin/notification/general": () => import("@/pages/admin/notification/general"),
  "/admin/notification/traffic-report": () => import("@/pages/admin/notification/traffic_report"),
  "/admin/notification/ping-loss": () => import("@/pages/admin/notification/ping_loss"),
};

function pathname(target: string) {
  return target.split(/[?#]/, 1)[0].replace(/\/$/, "") || "/";
}

export async function preloadAdminRoute(target: string): Promise<void> {
  const path = pathname(target);
  if (path === "/admin/billing") {
    void import("@/utils/billing").then((module) => module.prefetchBillingCenter()).catch(() => undefined);
  }
  await (routePreloaders[path]?.() ?? Promise.resolve());
}

export function scheduleAdminWarmup(currentPath: string): () => void {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (connection?.saveData || connection?.effectiveType === "2g" || connection?.effectiveType === "slow-2g") return () => undefined;
  const targets = [
    "/admin/dashboard",
    "/admin/servers",
    "/admin/billing",
    "/admin/traffic-evidence",
    "/admin/ping",
    "/admin/return-route",
    "/admin/account",
    "/admin/settings/site",
    "/admin/settings/sign-on",
  ].filter((item) => item !== currentPath);
  let stopped = false;
  const timer = window.setTimeout(() => {
    const warm = async () => {
      for (const target of targets) {
        if (stopped) return;
        await preloadAdminRoute(target).catch(() => undefined);
      }
    };
    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
    };
    if (idleWindow.requestIdleCallback) {
      idleWindow.requestIdleCallback(() => void warm(), { timeout: 4000 });
    } else {
      void warm();
    }
  }, 1500);
  return () => { stopped = true; window.clearTimeout(timer); };
}
