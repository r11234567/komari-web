export type UpgradeUnsupportedReason =
  | "non_linux"
  | "container"
  | "legacy_version"
  | "offline"
  | "missing_manifest"
  | "missing_host_tool"
  | "missing_trust"
  | "missing_timer"
  | "timer_inactive"
  | "non_systemd";

export interface NodeUpgradeReadiness {
  ready: boolean;
  reason: string;
  online: boolean;
  host_tool_present: boolean;
  trust_configured: boolean;
  timer_installed: boolean;
  timer_active: boolean;
  service_manifest?: string;
  service_name?: string;
  observed: boolean;
}

export type UpgradeSupportResult =
  | { supported: true }
  | { supported: false; reason: UpgradeUnsupportedReason };

const NON_LINUX_OS_RE = /(windows|win32|win64|darwin|macos|mac os|freebsd|openbsd|netbsd)/i;
const CONTAINER_VIRT_RE = /^(docker|podman|containerd|cri-o)$/i;
const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const SNAPSHOT_RE = /^Snapshot-(\d{8,})$/i;
const RELEASE_TAG_RE = /^[A-Za-z0-9._+-]{1,100}$/;

export type UpgradeTargetWarningReason =
  | "same_version"
  | "downgrade"
  | "stable_to_snapshot"
  | "legacy_target"
  | "invalid_target";

export type UpgradeTargetCheck =
  | { ok: true; note?: "snapshot_to_snapshot" | "stable_to_snapshot" | "stable_to_snapshot_legacy_host" }
  | { ok: false; reason: UpgradeTargetWarningReason };

type ParsedSemver = {
  major: number;
  minor: number;
  patch: number;
  pre: string[];
};

function parseSemver(version: string): ParsedSemver | null {
  const match = version.trim().match(SEMVER_RE);
  if (!match) return null;
  const pre = match[4] ? match[4].split(".") : [];
  if (pre.some((id) => !id)) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre,
  };
}

function compareSemver(a: ParsedSemver, b: ParsedSemver): number {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  if (a.pre.length === 0 && b.pre.length === 0) return 0;
  if (a.pre.length === 0) return 1;
  if (b.pre.length === 0) return -1;
  const limit = Math.min(a.pre.length, b.pre.length);
  for (let i = 0; i < limit; i++) {
    if (a.pre[i] === b.pre[i]) continue;
    const aNum = /^\d+$/.test(a.pre[i]);
    const bNum = /^\d+$/.test(b.pre[i]);
    if (aNum && bNum) return BigInt(a.pre[i]) < BigInt(b.pre[i]) ? -1 : 1;
    if (aNum) return -1;
    if (bNum) return 1;
    return a.pre[i] < b.pre[i] ? -1 : 1;
  }
  if (a.pre.length !== b.pre.length) return a.pre.length < b.pre.length ? -1 : 1;
  return 0;
}

function parseSnapshotTimestamp(version: string): bigint | null {
  const match = version.trim().match(SNAPSHOT_RE);
  if (!match) return null;
  return BigInt(match[1]);
}

function parseSnapshotDate(version: string): Date | null {
  const match = version.trim().match(SNAPSHOT_RE);
  if (!match) return null;
  const digits = match[1];
  let year: number, month: number, day: number, hour: number, minute: number, second = 0;
  if (digits.length === 10) {
    year = 2000 + Number(digits.slice(0, 2));
    month = Number(digits.slice(2, 4));
    day = Number(digits.slice(4, 6));
    hour = Number(digits.slice(6, 8));
    minute = Number(digits.slice(8, 10));
  } else if (digits.length === 12) {
    year = Number(digits.slice(0, 4));
    month = Number(digits.slice(4, 6));
    day = Number(digits.slice(6, 8));
    hour = Number(digits.slice(8, 10));
    minute = Number(digits.slice(10, 12));
  } else if (digits.length === 14) {
    year = Number(digits.slice(0, 4));
    month = Number(digits.slice(4, 6));
    day = Number(digits.slice(6, 8));
    hour = Number(digits.slice(8, 10));
    minute = Number(digits.slice(10, 12));
    second = Number(digits.slice(12, 14));
  } else {
    return null;
  }
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  const dt = new Date(ms);
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day ||
    dt.getUTCHours() !== hour ||
    dt.getUTCMinutes() !== minute ||
    dt.getUTCSeconds() !== second
  ) {
    return null;
  }
  return dt;
}

export function isLegacyStableHostVersion(version: string | undefined): boolean {
  const parsed = parseSemver(version ?? "");
  if (!parsed) return false;
  if (parsed.major !== 1) return parsed.major < 1;
  if (parsed.minor !== 3) return parsed.minor < 3;
  return parsed.patch <= 0;
}

export function isSnapshotVersion(version: string | undefined): boolean {
  return parseSnapshotTimestamp(version ?? "") !== null;
}

export function isReturnToStable(current: string | undefined, target: string): boolean {
  return isSnapshotVersion(current) && parseSemver(target) !== null;
}

export function upgradeVersionDate(version: string, times?: Record<string, string>): Date | null {
  const raw = times?.[normalizeVersion(version)];
  if (raw && Number.isFinite(Date.parse(raw))) return new Date(raw);
  return parseSnapshotDate(version);
}

function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/, "");
}

function isLegacySemver(version: string): boolean {
  const parsed = parseSemver(version);
  if (!parsed) return false;
  // Panel-triggered komari-host upgrades were introduced after 1.2.100.
  // Non-semver builds (e.g., Snapshot-* / dev-*) are supported by P1-3.
  if (parsed.major !== 1) return parsed.major < 1;
  if (parsed.minor !== 2) return parsed.minor < 2;
  return parsed.patch <= 100;
}

export function classifyAgentUpgradeTarget(
  currentVersion: string | undefined,
  targetVersion: string,
  releaseTimes?: Record<string, string>,
): UpgradeTargetCheck {
  const target = targetVersion.trim();
  if (!target) return { ok: true };
  if (target === "latest" || target === "." || target.includes("..") || !RELEASE_TAG_RE.test(target)) {
    return { ok: false, reason: "invalid_target" };
  }
  const targetSemver = parseSemver(target);
  const targetSnap = parseSnapshotTimestamp(target);
  if (!targetSemver && targetSnap === null) {
    return { ok: false, reason: "invalid_target" };
  }
  if (targetSemver && isLegacySemver(target)) {
    return { ok: false, reason: "legacy_target" };
  }

  const current = (currentVersion ?? "").trim();
  if (!current) return { ok: true };
  if (normalizeVersion(target) === normalizeVersion(current)) {
    return { ok: false, reason: "same_version" };
  }

  const curSemver = parseSemver(current);
  const curSnap = parseSnapshotTimestamp(current);
  if (targetSemver && curSemver) {
    const cmp = compareSemver(targetSemver, curSemver);
    if (cmp === 0) return { ok: false, reason: "same_version" };
    if (cmp < 0) return { ok: false, reason: "downgrade" };
    return { ok: true };
  }
  if (targetSnap !== null && curSnap !== null) {
    if (targetSnap === curSnap) return { ok: false, reason: "same_version" };
    if (targetSnap < curSnap) return { ok: false, reason: "downgrade" };
    return { ok: true, note: "snapshot_to_snapshot" };
  }
  if (curSemver && targetSnap !== null) {
    const publishedRaw = releaseTimes?.[normalizeVersion(current)];
    const publishedMs = publishedRaw ? Date.parse(publishedRaw) : NaN;
    const snapDate = parseSnapshotDate(target);
    if (Number.isFinite(publishedMs) && snapDate) {
      if (snapDate.getTime() > publishedMs) {
        return {
          ok: true,
          note: isLegacyStableHostVersion(current) ? "stable_to_snapshot_legacy_host" : "stable_to_snapshot",
        };
      }
      return { ok: false, reason: "downgrade" };
    }
    return { ok: false, reason: "stable_to_snapshot" };
  }
  if (!curSemver && targetSemver) {
    return { ok: true };
  }
  return { ok: false, reason: "invalid_target" };
}

const KNOWN_UNSUPPORTED_REASONS = new Set<UpgradeUnsupportedReason>([
  "non_linux",
  "container",
  "legacy_version",
  "offline",
  "missing_manifest",
  "missing_host_tool",
  "missing_trust",
  "missing_timer",
  "timer_inactive",
  "non_systemd",
]);

function mapReadinessReason(reason: string): UpgradeUnsupportedReason | null {
  const normalized = reason.trim();
  if (KNOWN_UNSUPPORTED_REASONS.has(normalized as UpgradeUnsupportedReason)) {
    return normalized as UpgradeUnsupportedReason;
  }
  return null;
}

export function classifyAgentUpgradeSupport(
  node: {
    os?: string;
    version?: string;
    virtualization?: string;
  },
  readiness?: NodeUpgradeReadiness,
): UpgradeSupportResult {
  if (readiness) {
    if (!readiness.online) {
      return { supported: false, reason: "offline" };
    }
    if (!readiness.ready) {
      const mapped = mapReadinessReason(readiness.reason);
      if (mapped) {
        return { supported: false, reason: mapped };
      }
      return classifyStaticAgentUpgradeSupport(node);
    }
    return { supported: true };
  }
  return classifyStaticAgentUpgradeSupport(node);
}

function classifyStaticAgentUpgradeSupport(node: {
  os?: string;
  version?: string;
  virtualization?: string;
}): UpgradeSupportResult {
  const os = (node.os ?? "").trim();
  if (os && NON_LINUX_OS_RE.test(os)) {
    return { supported: false, reason: "non_linux" };
  }
  const virt = (node.virtualization ?? "").trim();
  if (virt && CONTAINER_VIRT_RE.test(virt)) {
    return { supported: false, reason: "container" };
  }
  const version = (node.version ?? "").trim();
  if (version && isLegacySemver(version)) {
    return { supported: false, reason: "legacy_version" };
  }
  return { supported: true };
}

function usableStableVersion(version: string | undefined): string {
  const trimmed = (version ?? "").trim();
  if (!trimmed || isLegacySemver(trimmed)) return "";
  return trimmed;
}

export function recommendedTargetVersion(
  currentVersion: string | undefined,
  latestStable: string | undefined,
  latestSnapshot: string | undefined,
  fallback: string | undefined,
  fallbackSnapshot?: string | undefined,
): string {
  const stable = usableStableVersion(latestStable);
  const snapshot = (latestSnapshot ?? "").trim();
  const fb = usableStableVersion(fallback);
  const fbSnap = (fallbackSnapshot ?? "").trim();
  const curSnap = parseSnapshotTimestamp(currentVersion ?? "");
  if (curSnap !== null) {
    const snapTs = parseSnapshotTimestamp(snapshot);
    if (snapTs !== null && snapTs > curSnap) {
      return snapshot;
    }
    const fbSnapTs = parseSnapshotTimestamp(fbSnap);
    if (fbSnapTs !== null && fbSnapTs > curSnap) {
      return fbSnap;
    }
    return stable || snapshot || fb || fbSnap;
  }
  return stable || fb;
}

export function recommendedBatchTargetVersion(
  nodes: Array<{ version?: string }>,
  latestStable: string | undefined,
  latestSnapshot: string | undefined,
  fallbackStable: string | undefined,
  fallbackSnapshot?: string | undefined,
): string {
  const stable = usableStableVersion(latestStable);
  const snapshot = (latestSnapshot ?? "").trim();
  const fbStable = usableStableVersion(fallbackStable);
  const fbSnap = (fallbackSnapshot ?? "").trim();
  let snapshotCount = 0;
  let stableCount = 0;
  for (const node of nodes) {
    const ver = (node.version ?? "").trim();
    if (!ver) continue;
    if (parseSnapshotTimestamp(ver) !== null) {
      snapshotCount++;
    } else if (parseSemver(ver) !== null) {
      stableCount++;
    }
  }
  if (snapshotCount > 0 && stableCount === 0) {
    return snapshot || fbSnap || stable || fbStable;
  }
  return stable || fbStable;
}

export function buildManualUpgradeCommand(
  kind: "sync" | "sync_allow_downgrade" | "enable_timer",
  manifest?: string,
  serviceName?: string,
): string {
  const resolvedManifest =
    manifest?.trim() ||
    (serviceName?.trim()
      ? `/etc/komari/services/${serviceName.trim()}.json`
      : "/etc/komari/services/komari-agent.json");
  if (kind === "enable_timer") {
    return `sudo komari-host renew-panel-trust --manifest ${resolvedManifest} --enable-timer`;
  }
  if (kind === "sync_allow_downgrade") {
    return `sudo komari-host sync-panel-upgrade --manifest ${resolvedManifest} --allow-downgrade`;
  }
  return `sudo komari-host sync-panel-upgrade --manifest ${resolvedManifest}`;
}
