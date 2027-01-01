import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  clearSudo,
  getGateRemainingMs,
  grantOptimisticSudo,
  isGateVerified,
  markGateVerified,
} from "../src/utils/sudoState.ts";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walkSourceFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

test("P1-A: offline and traffic report notification tables use visible-set select-all and warn on hidden selections", () => {
  for (const rel of [
    "src/pages/admin/notification/offline.tsx",
    "src/pages/admin/notification/traffic_report.tsx",
  ]) {
    const source = readFileSync(path.join(rootDir, rel), "utf8");
    assert.match(source, /const visibleCount = filtered\.filter\(\(n\) => selectedSet\.has\(n\.uuid\)\)\.length;/, rel);
    assert.match(source, /disabled=\{visible\.size === 0\}/, rel);
    assert.match(source, /visibleCount === 0[\s\S]*?: visibleCount === visible\.size/, rel);
    assert.match(source, /\[\.\.\.new Set\(\[\.\.\.selectedSet, \.\.\.visible\]\)\]/, rel);
    assert.match(source, /selected\.filter\(\(id\) => !visible\.has\(id\)\)/, rel);
    assert.match(source, /snapshot\.hidden/, rel);
    assert.match(source, /snapshot\.clearHidden/, rel);
    assert.doesNotMatch(source, /selected\.length === filtered\.length/, rel);
  }
});

test("P1-B: NodeListContext immediately loads nodes when leaving /login without waiting for polling tick", () => {
  const source = readFileSync(path.join(rootDir, "src/contexts/NodeListContext.tsx"), "utf8");
  assert.match(source, /function isAuthOnlyPath\(/);
  assert.match(source, /useInRouterContext/);
  assert.match(source, /function RouterPathSync\(/);
  assert.match(source, /!isAuthOnlyPath\(pathname\)\s*&&\s*nodeListRef\.current === null\s*&&\s*!activeRequest\.current/);
  assert.match(source, /\{inRouter \? <RouterPathSync onPathChange=\{handleRouteChange\} \/> : null\}/);
});

test("P1-C: navigator.clipboard.writeText is only used inside src/utils/clipboard.ts", () => {
  const srcFiles = walkSourceFiles(path.join(rootDir, "src"));
  const offenders: string[] = [];
  for (const file of srcFiles) {
    const rel = path.relative(rootDir, file).replace(/\\/g, "/");
    if (rel === "src/utils/clipboard.ts") continue;
    const content = readFileSync(file, "utf8");
    if (content.includes("navigator.clipboard.writeText")) {
      offenders.push(rel);
    }
  }
  assert.deepEqual(offenders, [], `Found bare navigator.clipboard.writeText calls in: ${offenders.join(", ")}`);
});

test("P2-A: returnRoute stores tasks and summary in adminCache with no bare module Maps", () => {
  const source = readFileSync(path.join(rootDir, "src/pages/admin/returnRoute.tsx"), "utf8");
  assert.doesNotMatch(source, /returnRouteTaskSnapshots/);
  assert.doesNotMatch(source, /returnRouteSummarySnapshots/);
  assert.match(source, /admin:return-route:tasks:/);
  assert.match(source, /admin:return-route:summary:/);
  assert.match(source, /getAdminCache<TaskPage>\(taskSnapshotKey\)/);
  assert.match(source, /setAdminCache\(taskSnapshotKey,\s*next\)/);
  assert.match(source, /getAdminCache<SummaryData>\(summaryCacheKey\)/);
  assert.match(source, /setAdminCache\(summaryCacheKey,\s*next\)/);
});

test("P2-B: getGateRemainingMs tracks true remaining TTL and sign-on uses it instead of resetting 10m", () => {
  clearSudo();
  const base = 1_700_000_000_000;
  const origNow = Date.now;
  try {
    Date.now = () => base;
    markGateVerified("/api/admin/2fa/sign-on", 10 * 60_000);
    // 5s clock skew margin is subtracted
    assert.equal(getGateRemainingMs("/api/admin/2fa/sign-on", base), 10 * 60_000 - 5_000);
    // At minute 9, only ~55s remain (never extended back to 10m)
    assert.equal(getGateRemainingMs("/api/admin/2fa/sign-on", base + 9 * 60_000), 60_000 - 5_000);
    assert.equal(isGateVerified("/api/admin/2fa/sign-on", base + 9 * 60_000), true);
    // After expiry it returns 0 and clears the entry
    assert.equal(getGateRemainingMs("/api/admin/2fa/sign-on", base + 10 * 60_000), 0);
    assert.equal(isGateVerified("/api/admin/2fa/sign-on", base + 10 * 60_000), false);

    // /api/admin/2fa/verify is clamped to sudoExpiresAtMs
    grantOptimisticSudo(60_000);
    markGateVerified("/api/admin/2fa/verify", 10 * 60_000);
    assert.equal(getGateRemainingMs("/api/admin/2fa/verify", base), 60_000 - 5_000);
  } finally {
    Date.now = origNow;
    clearSudo();
  }

  const signOnSource = readFileSync(path.join(rootDir, "src/pages/admin/settings/sign-on.tsx"), "utf8");
  assert.match(signOnSource, /getGateRemainingMs\("\/api\/admin\/2fa\/sign-on"\)/);
  assert.match(signOnSource, /setTimeout\(\(\) => setVerified\(false\),\s*remainingMs\)/);
  assert.doesNotMatch(signOnSource, /setTimeout\(\(\) => setVerified\(false\),\s*10 \* 60 \* 1000\)/);
});

test("P3-A: AgentUpgradeDialog provides a retry button enabled when stale && !fetching", () => {
  const source = readFileSync(path.join(rootDir, "src/components/admin/AgentUpgradeDialog.tsx"), "utf8");
  assert.match(source, /return \{ loading: loading \|\| stale, fetching: loading, stale, data, load \};/);
  const retryMatches = source.match(/disabled=\{fetching\} onClick=\{\(\) => void load\(false\)\}/g) ?? [];
  assert.equal(retryMatches.length, 2, "Expected retry button in both single and batch upgrade dialogs");
  assert.doesNotMatch(source, /disabled=\{loading\} onClick=\{\(\) => void load\(false\)\}/);
});
