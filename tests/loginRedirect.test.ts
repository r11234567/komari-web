import assert from "node:assert/strict";
import test from "node:test";

import {
  adminLoginPath,
  bindLoginPath,
  safeBindReturnTo,
  safeLoginReturnTo,
  safeOAuthRedirectUrl,
} from "../src/utils/loginRedirect.ts";

test("admin login redirects retain only local admin destinations", () => {
  assert.equal(
    safeLoginReturnTo("/admin/servers?state=offline#node-1"),
    "/admin/servers?state=offline#node-1",
  );
  assert.equal(
    safeLoginReturnTo("/bind?code=ABCD-1234"),
    "/bind?code=ABCD-1234",
  );
  assert.equal(safeLoginReturnTo("/bind"), "/bind");
  assert.equal(
    safeLoginReturnTo("https://example.invalid/admin"),
    "/admin/dashboard",
  );
  assert.equal(safeLoginReturnTo("//example.invalid/admin"), "/admin/dashboard");
  assert.equal(safeLoginReturnTo("/administrator"), "/admin/dashboard");
  assert.equal(safeLoginReturnTo("/"), "/admin/dashboard");
});

test("admin routes use the dedicated login page", () => {
  assert.equal(
    adminLoginPath("/admin/servers", "?state=offline", "#node-1"),
    "/login?returnTo=%2Fadmin%2Fservers%3Fstate%3Doffline%23node-1",
  );
});

test("bind login redirects retain only local bind destinations", () => {
  assert.equal(safeBindReturnTo("/bind?code=ABCD-1234"), "/bind?code=ABCD-1234");
  assert.equal(safeBindReturnTo("/enroll"), "/enroll");
  assert.equal(safeBindReturnTo("https://example.invalid/admin"), "/bind");
  assert.equal(safeBindReturnTo("/admin/servers"), "/bind");
});

test("bind login path generates returnTo parameter", () => {
  assert.equal(
    bindLoginPath("/bind", "?code=XYZ-123", ""),
    "/bind-login?returnTo=%2Fbind%3Fcode%3DXYZ-123",
  );
});

test("terminal deep links return to the workbench after login", () => {
  const query = new URLSearchParams(adminLoginPath("/terminal", "?node=demo", "#tab").split("?")[1]);
  assert.equal(safeLoginReturnTo(query.get("returnTo")), "/terminal?node=demo#tab");
  assert.equal(safeLoginReturnTo("/terminal//example.invalid"), "/admin/dashboard");
  assert.equal(safeLoginReturnTo("/\\example.invalid"), "/admin/dashboard");
  assert.equal(safeBindReturnTo("/\\example.invalid"), "/bind");
});

test("OAuth redirect URL validation permits only local paths or HTTPS URLs", () => {
  assert.equal(safeOAuthRedirectUrl("/api/oauth"), "/api/oauth");
  assert.equal(safeOAuthRedirectUrl("/admin/account?ok=1"), "/admin/account?ok=1");
  assert.equal(safeOAuthRedirectUrl("https://github.com/login/oauth/authorize"), "https://github.com/login/oauth/authorize");
  for (const bad of ["javascript:alert(1)", "data:text/html,hi", "http://example.invalid/oauth", "//evil.invalid", "/\\evil.invalid", ""]) {
    assert.equal(safeOAuthRedirectUrl(bad), "/api/oauth", `expected fallback for ${bad}`);
  }
});
