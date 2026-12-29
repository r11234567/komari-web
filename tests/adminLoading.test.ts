import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  clearAdminCache,
  getAdminCache,
  invalidateAdminCache,
  setAdminCache,
  setAdminCacheScope,
} from "../src/utils/adminCache.ts";
import {
  clearSudo,
  grantOptimisticSudo,
  isGateVerified,
  markGateVerified,
} from "../src/utils/sudoState.ts";

test("adminCache isolates entries by account scope and clears on logout", () => {
  clearAdminCache();
  setAdminCacheScope("admin-a");
  setAdminCache("admin:node-details", [{ uuid: "1" }]);
  setAdminCache("admin:plugins", [{ short: "demo" }]);
  setAdminCache("traffic-evidence:overview", { nodes: [] });

  assert.deepEqual(getAdminCache("admin:node-details"), [{ uuid: "1" }]);

  // Same scope retains cached values.
  setAdminCacheScope("admin-a");
  assert.deepEqual(getAdminCache("admin:plugins"), [{ short: "demo" }]);

  // Prefix invalidation removes only matching entries.
  invalidateAdminCache("admin:");
  assert.equal(getAdminCache("admin:node-details"), undefined);
  assert.equal(getAdminCache("admin:plugins"), undefined);
  assert.deepEqual(getAdminCache("traffic-evidence:overview"), { nodes: [] });

  // Switching scope clears previous user's cache.
  setAdminCacheScope("admin-b");
  assert.equal(getAdminCache("traffic-evidence:overview"), undefined);

  setAdminCache("admin:sessions", { data: [] });
  clearAdminCache();
  assert.equal(getAdminCache("admin:sessions"), undefined);
});

test("sudoState tracks verified 2FA gates and clears them with sudo", () => {
  clearSudo();
  assert.equal(isGateVerified("/api/admin/2fa/verify"), false);
  assert.equal(isGateVerified("/api/admin/2fa/sign-on"), false);

  // Account entry gate requires active sudo.
  markGateVerified("/api/admin/2fa/verify", 60_000);
  assert.equal(isGateVerified("/api/admin/2fa/verify"), false);

  grantOptimisticSudo(60_000);
  markGateVerified("/api/admin/2fa/verify", 60_000);
  assert.equal(isGateVerified("/api/admin/2fa/verify"), true);
  assert.equal(isGateVerified("/api/admin/2fa/verify", Date.now() + 65_000), false);

  // Sign-on gate keeps its own 10-minute grant window.
  markGateVerified("/api/admin/2fa/sign-on", 10 * 60 * 1000);
  assert.equal(isGateVerified("/api/admin/2fa/sign-on"), true);
  assert.equal(isGateVerified("/api/admin/2fa/sign-on", Date.now() + 11 * 60 * 1000), false);

  // Clearing sudo clears both gates.
  clearSudo();
  assert.equal(isGateVerified("/api/admin/2fa/verify"), false);
  assert.equal(isGateVerified("/api/admin/2fa/sign-on"), false);
});

test("admin layout keeps sidebar mounted with Suspense boundary and shared NodeDetailsProvider", () => {
  const layoutSource = readFileSync(
    new URL("../src/pages/admin/_layout.tsx", import.meta.url),
    "utf8",
  );
  assert.match(layoutSource, /<NodeDetailsProvider>/);
  assert.match(layoutSource, /<Suspense\s+fallback=\{<AdminRouteFallback\s*\/>\}>/);
  assert.match(layoutSource, /<Outlet\s*\/>/);
});

test("account and sign-on pages reuse outer AccountContext without duplicate AccountProvider", () => {
  for (const rel of ["../src/pages/admin/account.tsx", "../src/pages/admin/settings/sign-on.tsx"]) {
    const source = readFileSync(new URL(rel, import.meta.url), "utf8");
    assert.doesNotMatch(source, /<AccountProvider>/, `${rel} should not mount a duplicate AccountProvider`);
    assert.match(source, /isGateVerified\(/, `${rel} should initialize gate state from sudoState`);
  }
});

test("admin subpages do not mount duplicate NodeDetailsProvider wrappers", () => {
  const pages = [
    "../src/pages/admin/index.tsx",
    "../src/pages/admin/exec.tsx",
    "../src/pages/admin/pingTask.tsx",
    "../src/pages/admin/rescue.tsx",
    "../src/pages/admin/returnRoute.tsx",
    "../src/pages/admin/notification/load.tsx",
    "../src/pages/admin/notification/offline.tsx",
    "../src/pages/admin/notification/ping_loss.tsx",
    "../src/pages/admin/notification/traffic_report.tsx",
  ];
  for (const rel of pages) {
    const source = readFileSync(new URL(rel, import.meta.url), "utf8");
    assert.doesNotMatch(source, /<NodeDetailsProvider>/, `${rel} should reuse NodeDetailsProvider from AdminLayout`);
  }
});

test("dashboard caches traffic trend and starts requests without waiting on settingsLoading", () => {
  const dashboardSource = readFileSync(
    new URL("../src/pages/admin/dashboard.tsx", import.meta.url),
    "utf8",
  );
  assert.match(dashboardSource, /getDashboardTrafficTrendSnapshot/);
  assert.match(dashboardSource, /requestDashboardTrafficTrend/);
  assert.doesNotMatch(dashboardSource, /if\s*\(\s*accountLoading\s*\|\|\s*settingsLoading/);
});

test("admin pages contain no legacy joke loading strings or full-page Loading spinners", () => {
  const pages = [
    "../src/pages/admin/settings/general.tsx",
    "../src/pages/admin/notification/offline.tsx",
    "../src/pages/admin/index.tsx",
    "../src/pages/admin/pingTask.tsx",
    "../src/pages/admin/sessions.tsx",
    "../src/pages/admin/plugins.tsx",
    "../src/pages/admin/log.tsx",
    "../src/pages/admin/returnRoute.tsx",
  ];
  for (const rel of pages) {
    const source = readFileSync(new URL(rel, import.meta.url), "utf8");
    assert.doesNotMatch(source, /creeper\?/);
    assert.doesNotMatch(source, /\(o゜▽゜\)o☆/);
    assert.doesNotMatch(source, /<Loading\b/);
  }
});

test("system UI boots with parallel account/route prefetch, eager AdminLayout, and single root progress bar", () => {
  const mainSource = readFileSync(new URL("../src/main.tsx", import.meta.url), "utf8");
  assert.match(mainSource, /<AdminTopProgressBar\s*\/>/);
  assert.match(mainSource, /<Suspense\s+fallback=\{<RootRouteFallback\s*\/>\}>/);
  assert.doesNotMatch(mainSource, /<Loading\b/);
  assert.match(mainSource, /prefetchAccount\(\)/);
  assert.match(mainSource, /preloadAdminRoute\(initialPath\)/);
  assert.match(mainSource, /initialPath === "\/login"/);
  assert.doesNotMatch(mainSource, /startsWith\("\/login/);

  const routesSource = readFileSync(new URL("../src/routes.ts", import.meta.url), "utf8");
  assert.match(routesSource, /import\s+AdminLayout\s+from\s+["']\.\/pages\/admin\/_layout["']/);
  assert.doesNotMatch(routesSource, /const\s+AdminLayout\s*=\s*lazy\(/);

  const preloadSource = readFileSync(new URL("../src/utils/adminPreload.ts", import.meta.url), "utf8");
  assert.match(preloadSource, /"\/admin":/);
  assert.match(preloadSource, /"\/terminal":/);

  const requireSessionSource = readFileSync(new URL("../src/components/RequireAdminSession.tsx", import.meta.url), "utf8");
  assert.match(requireSessionSource, /<RootRouteFallback\s*\/>/);
  assert.doesNotMatch(requireSessionSource, /<Loading\b/);

  const loginSource = readFileSync(new URL("../src/pages/login.tsx", import.meta.url), "utf8");
  assert.match(loginSource, /<RootRouteFallback\s*\/>/);
  assert.doesNotMatch(loginSource, /<Loading\b/);
  assert.doesNotMatch(loginSource, /adminPreload/, "login.tsx is shared with public-routes.ts and must not pull admin chunks");
  assert.match(mainSource, /preloadAdminRoute\("\/admin\/dashboard"\)/);

  const accountContextSource = readFileSync(new URL("../src/contexts/AccountContext.tsx", import.meta.url), "utf8");
  assert.match(accountContextSource, /export function prefetchAccount\(/);
  assert.match(accountContextSource, /bootPrefetch/);

  const adminPanelBarSource = readFileSync(new URL("../src/components/admin/AdminPanelBar.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(adminPanelBarSource, /<AdminTopProgressBar\b/);

  const cssSource = readFileSync(new URL("../src/global.css", import.meta.url), "utf8");
  assert.match(cssSource, /\.km-admin-progress-bar\s*\{[^}]*position:\s*fixed/);
});
