export type UpgradeUnsupportedReason = "non_linux" | "container" | "legacy_version";

export type UpgradeSupportResult =
  | { supported: true }
  | { supported: false; reason: UpgradeUnsupportedReason };

const NON_LINUX_OS_RE = /(windows|win32|win64|darwin|macos|mac os|freebsd|openbsd|netbsd)/i;
const CONTAINER_VIRT_RE = /^(docker|podman|containerd|cri-o)$/i;
const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function parseThreePartSemver(version: string): [number, number, number] | null {
  const match = version.trim().match(SEMVER_RE);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function isLegacySemver(version: string): boolean {
  const parsed = parseThreePartSemver(version);
  if (!parsed) return false;
  const [maj, min, pat] = parsed;
  // Panel-triggered komari-host upgrades were introduced after 1.2.100.
  // Non-semver builds (e.g., Snapshot-* / dev-*) are supported by P1-3.
  if (maj !== 1) return maj < 1;
  if (min !== 2) return min < 2;
  return pat <= 100;
}

export function classifyAgentUpgradeSupport(node: {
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
