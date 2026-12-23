import { getBuiltInIcon, resolvePluginIcon } from "../src/utils/iconHelper.ts";
import { createStreamOutputDecoder } from "../src/utils/streamOutput.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildPluginPageSrc } from "../src/utils/pluginPage.ts";
import { buildEnableTwoFactorRequest } from "../src/utils/accountTwoFactor.ts";
import { sanitizeBridgeHttpHeaders } from "../src/utils/legacyPluginPageBridge.ts";
import { SAFE_CHART_IDENT, buildChartStyleCss, sanitizeChartId } from "../src/utils/chartStyle.ts";

test("plugin iframe helpers drop allow-same-origin and reject traversal/query injection", () => {
  const adminPageSource = readFileSync(new URL("../src/pages/admin/plugin_page.tsx", import.meta.url), "utf8");
  const publicPageSource = readFileSync(new URL("../src/pages/plugin_page.tsx", import.meta.url), "utf8");

  assert.doesNotMatch(adminPageSource, /allow-same-origin/);
  assert.doesNotMatch(publicPageSource, /allow-same-origin/);
  assert.match(adminPageSource, /referrerPolicy="no-referrer"/);
  assert.match(publicPageSource, /referrerPolicy="no-referrer"/);

  assert.equal(
    buildPluginPageSrc("/api/admin/plugin", "demo-plugin", "/ui/index page.html"),
    "/api/admin/plugin/demo-plugin/ui/index%20page.html",
  );
  assert.equal(
    buildPluginPageSrc("/api/plugin", "demo_1.0", "public/status.html"),
    "/api/plugin/demo_1.0/public/status.html",
  );

  for (const [short, file] of [
    ["../secret", "index.html"],
    ["demo/evil", "index.html"],
    [".", "index.html"],
    ["..", "index.html"],
    ["demo", "../etc/passwd"],
    ["demo", "ui/../../secret.html"],
    ["demo", "ui\\index.html"],
    ["demo", "index.html?x=1"],
    ["demo", "index.html#frag"],
    ["demo", "index.html\n"],
    ["demo", "/"],
  ] as const) {
    assert.equal(buildPluginPageSrc("/api/admin/plugin", short, file), null, `expected rejection for ${short}/${file}`);
  }
});

test("enabling TOTP 2FA sends JSON body with same-origin credentials and wires step-up token for passkey/contact users", () => {
  const direct = buildEnableTwoFactorRequest(" 123456 ");
  assert.equal(direct.url, "/api/admin/2fa/enable");
  assert.equal(direct.init.method, "POST");
  assert.equal(direct.init.credentials, "same-origin");
  assert.equal(direct.init.body, JSON.stringify({ code: "123456" }));
  assert.deepEqual(direct.init.headers, { "Content-Type": "application/json" });

  const controller = new AbortController();
  const steppedUp = buildEnableTwoFactorRequest("654321", "cred-token-abc", controller.signal);
  assert.equal(steppedUp.url, "/api/admin/2fa/enable");
  assert.equal(steppedUp.init.method, "POST");
  assert.equal(steppedUp.init.credentials, "same-origin");
  assert.equal(steppedUp.init.signal, controller.signal);
  assert.equal(steppedUp.init.body, JSON.stringify({ code: "654321" }));
  assert.deepEqual(steppedUp.init.headers, {
    "Content-Type": "application/json",
    "X-Komari-Credential-Authorization": "cred-token-abc",
  });

  const accountSource = readFileSync(new URL("../src/pages/admin/account.tsx", import.meta.url), "utf8");
  assert.match(accountSource, /requiresStepUp=\{Boolean\(account\?\.trusted_2fa_enabled\)\}/);
  assert.match(accountSource, /restCredentialResource\("POST",\s*"\/api\/admin\/2fa\/enable"\)/);
});

test("plugin bridge header sanitizer blocks sensitive auth, 2FA, CSRF, and unknown x-komari-* headers", () => {
  assert.deepEqual(sanitizeBridgeHttpHeaders({ "x-komari-gfw": "1" }, "komari-gfw"), { "x-komari-gfw": "1" });
  assert.equal(sanitizeBridgeHttpHeaders({ "x-komari-gfw": "1" }), undefined);
  for (const header of [
    "x-2fa-code",
    "x-two-factor-code",
    "x-otp",
    "x-csrf-token",
    "x-xsrf-token",
    "x-bind-ticket",
    "x-install-token",
    "x-api-key",
    "x-forwarded-for",
    "x-real-ip",
    "x-komari-credential-authorization",
    "x-komari-workspace-grant",
    "x-komari-session",
    "x-komari-pq-get",
    "x-komari-future-internal",
  ]) {
    assert.equal(sanitizeBridgeHttpHeaders({ [header]: "val" }, "komari-gfw"), undefined, `expected ${header} to be blocked`);
  }
});

test("plugin icon sources stay inside their package and names resolve only own icons", () => {
  assert.ok(getBuiltInIcon("Home"));
  assert.equal(getBuiltInIcon("__proto__"), undefined);
  assert.equal(getBuiltInIcon("constructor"), undefined);
  assert.equal(resolvePluginIcon("fixture", "./icons/service icon.svg"), "/api/admin/plugin-icon/fixture/icons/service%20icon.svg");
  for (const icon of ["//example.invalid/icon.svg", "/admin", "https://example.invalid/icon.svg", "../icon.svg", "icons/../x", "%2e%2e/x"]) {
    assert.equal(resolvePluginIcon("fixture", icon), "");
  }
});

test("execution output decodes multibyte characters across interleaved stdout and stderr frames", () => {
  const stream = createStreamOutputDecoder();
  const bytes = new TextEncoder().encode("\u4E2D\u6587");
  assert.equal(stream.decode(1, bytes.subarray(0, 2)), "");
  assert.equal(stream.decode(2, new TextEncoder().encode("stderr")), "stderr");
  assert.equal(stream.decode(1, bytes.subarray(2)), "\u4E2D\u6587");
  assert.equal(stream.decode(2, bytes.subarray(0, 1)), "");
  assert.equal(stream.finish(), "\uFFFD");
  assert.equal(stream.finish(), "");
});

test("index.html uses external appearance init assets instead of inline script or style blocks", () => {
  const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.doesNotMatch(indexHtml, /<style\b/i);
  const scriptTags = indexHtml.match(/<script\b[^>]*>/gi) ?? [];
  assert.ok(scriptTags.length >= 2, "expected external script tags in index.html");
  for (const tag of scriptTags) {
    assert.match(tag, /\bsrc=["'][^"']+["']/i, `expected external src on script tag: ${tag}`);
  }
  assert.match(indexHtml, /<script\s+src="%BASE_URL%appearance-init\.js"><\/script>/);
  assert.match(indexHtml, /<link\s+rel="stylesheet"\s+href="%BASE_URL%appearance-init\.css"\s*\/>/);
});

test("ChartContainer sanitizes React 19 useId values and safely emits CSS variables", () => {
  assert.equal(sanitizeChartId("«r1»"), "chart-r1");
  assert.equal(sanitizeChartId(":r2:"), "chart-r2");
  assert.equal(sanitizeChartId("_r_3_"), "chart-_r_3_");
  for (const unsafe of ["«r1»;body{}", "foo/bar?x=1", "«»"]) {
    const sanitized = sanitizeChartId(unsafe);
    assert.match(sanitized, SAFE_CHART_IDENT, `expected safe chart id for ${unsafe}`);
  }

  const css = buildChartStyleCss("chart-r1", {
    average: { color: "var(--accent-9)" },
    up: { color: "var(--accent-9)" },
    down: { color: "var(--orange-9)" },
    nested: { color: "hsl(var(--chart-1))" },
    mixed: { color: "color-mix(in srgb, var(--accent-9) 80%, transparent)" },
    "bad;key": { color: "#fff" },
    injected: { color: "red; } body { display:none" },
    external: { color: "url(https://evil.test/x)" },
  });
  assert.ok(css, "expected generated CSS string");
  assert.match(css, /\[data-chart=chart-r1\]/);
  assert.match(css, /--color-average:\s*var\(--accent-9\);/);
  assert.match(css, /--color-up:\s*var\(--accent-9\);/);
  assert.match(css, /--color-down:\s*var\(--orange-9\);/);
  assert.match(css, /--color-nested:\s*hsl\(var\(--chart-1\)\);/);
  assert.match(css, /--color-mixed:\s*color-mix\(in srgb, var\(--accent-9\) 80%, transparent\);/);
  assert.doesNotMatch(css, /bad;key|display:none|url\(/);
  assert.equal(buildChartStyleCss("chart-«r1»", { up: { color: "#fff" } }), null);
  assert.equal(buildChartStyleCss("chart-r1", { injected: { color: "url(https://evil.test/x)" } }), null);
});

test("Login.tsx sanitizes React 19 useId and instance page ignores canceled fetches", () => {
  const loginSource = readFileSync(new URL("../src/components/Login.tsx", import.meta.url), "utf8");
  assert.match(loginSource, /React\.useId\(\)\.replace\(\/\[\^a-zA-Z0-9_-\]\/g,\s*""\)/);
  assert.doesNotMatch(loginSource, /React\.useId\(\)\.replace\(\/:\//);

  const instanceSource = readFileSync(new URL("../src/pages/instance/index.tsx", import.meta.url), "utf8");
  assert.match(instanceSource, /!controller\.signal\.aborted\s*&&\s*!isAbortError\(err\)/);
  assert.match(instanceSource, /console\.error\("Failed to fetch recent data:", err\)/);
});
