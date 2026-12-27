import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

test("Wave 5 P3 invariants hold across admin, terminal, and public components", () => {
  // M-50: case-insensitive .zip check
  assert.match(read("src/pages/admin/plugins.tsx"), /file\.name\.toLowerCase\(\)\.endsWith\("\.zip"\)/);

  // M-109: site.tsx guards non-JSON responses before checking response.ok/data
  const site = read("src/pages/admin/settings/site.tsx");
  assert.match(site, /response\.json\(\)\.catch\(\(\) => null\)/);
  assert.match(site, /result\.data === undefined/);

  // M-139: returnRoute.tsx tracks & cleans up probe timers and defers URL.revokeObjectURL
  const rr = read("src/pages/admin/returnRoute.tsx");
  assert.match(rr, /probeTimersRef/);
  assert.match(rr, /clearTimeout\(previousTimers\.clear\)/);
  assert.match(rr, /setTimeout\(\(\) => URL\.revokeObjectURL\(url\), 1000\)/);
  assert.match(read("src/pages/terminal/useTerminalPage.ts"), /setTimeout\(\(\) => URL\.revokeObjectURL\(url\), 1000\)/);

  // M-140: ping_loss NaN guards, bind-login intent clearing, NotificationContext error clear
  const pingLoss = read("src/pages/admin/notification/ping_loss.tsx");
  assert.match(pingLoss, /!Number\.isFinite\(form\.windowMinutes\)/);
  assert.match(pingLoss, /!Number\.isFinite\(form\.lossThreshold\)/);
  assert.match(pingLoss, /Number\.isFinite\(latency\.fixedBaseline\)/);
  assert.match(read("src/pages/bind-login.tsx"), /sessionStorage\.removeItem\(BIND_LOGIN_INTENT_KEY\)/);
  assert.match(read("src/contexts/NotificationContext.tsx"), /setError\(null\)/);

  // M-141: NodeDisplay falls back to 'all' for stale group; TerminalSession checks grant before re-enabling stdin
  assert.match(read("src/components/NodeDisplay.tsx"), /const effectiveSelectedGroup =/);
  const term = read("src/pages/terminal/TerminalSession.tsx");
  assert.match(term, /if \(currentGrant && workspaceState\.valid\(currentGrant\)\)/);

  // M-152: SettingCard drops duplicate defaultValue & uses unique sanitized collapse ID; AdminPanelBar refreshes menu on language change
  const sc = read("src/components/admin/SettingCard.tsx");
  assert.doesNotMatch(sc, /<TextArea[\s\S]{0,120}defaultValue=\{defaultValue\}[\s\S]{0,120}value=\{value\}/);
  assert.match(sc, /const contentId = `collapsible-content-\$\{React\.useId\(\)\.replace\(\/\[\^a-zA-Z0-9_-\]\/g, ""\)\}`/);
  assert.match(read("src/components/admin/AdminPanelBar.tsx"), /\[currentTheme, refreshVersion, currentLanguage\]/);
});
