import { quotePowerShellArg, quoteShellArg } from "./shellQuote.ts";
import pqInstaller from "../config/agent-pq-installer.json" with { type: "json" };
import agentRelease from "../config/agent-release.json" with { type: "json" };

export type InstallPlatform = "linux" | "macos" | "windows";

export function agentInstallEndpoint(configured: string, currentOrigin: string): string | null {
  const value = configured.trim() || currentOrigin;
  if (!value || /[\s\\@?#]/u.test(value) || value.includes("\u0000")) return null;

  const endpoint = value.includes("://") ? value : "https://" + value;
  if (!/^https:\/\/[^/]+\/?$/i.test(endpoint)) return null;
  try {
    return new URL(endpoint).origin;
  } catch {
    return null;
  }
}

export function genericAgentInstallCommand(platform: InstallPlatform, endpoint: string): string {
  const installer = pqInstaller;
  const base = `https://raw.githubusercontent.com/r11234567/komari-agent/${installer.sha}`;
  if (platform === "windows") {
    const install = [
      `Invoke-WebRequest -UseBasicParsing -ErrorAction Stop -Uri '${base}/install.ps1' -OutFile $installer.FullName`,
      `if ((Get-FileHash -LiteralPath $installer.FullName -Algorithm SHA256).Hash -ne '${installer.windowsInstallerSHA256}') { throw 'Installer SHA-256 mismatch' }`,
      `& ([scriptblock]::Create((Get-Content -LiteralPath $installer.FullName -Raw))) -e ${quotePowerShellArg(endpoint)}`,
    ].join("; ");
    return `$installer = New-TemporaryFile; try { ${install} } finally { Remove-Item -LiteralPath $installer.FullName -Force }`;
  }
  const checksumCommand = platform === "macos" ? "shasum -a 256" : "sha256sum";
  return [
    "( installer=$(mktemp) && trap 'rm -f -- \"$installer\"' EXIT",
    `curl -fsSL '${base}/install.sh' -o "$installer"`,
    `printf '%s  %s\\n' '${installer.unixInstallerSHA256}' "$installer" | ${checksumCommand} -c -`,
    `sudo bash "$installer" -e ${quoteShellArg(endpoint)} )`,
  ].join(" && ");
}

export function agentInstallCommand(
  platform: InstallPlatform,
  endpoint: string,
  fingerprint?: string,
  preauthToken?: string,
): string {
  if (fingerprint !== undefined && !/^[a-f0-9]{64}$/i.test(fingerprint)) {
    throw new Error("Invalid panel SHA-256 fingerprint");
  }
  if (preauthToken !== undefined && !/^[A-Za-z0-9_-]{16,128}$/.test(preauthToken)) {
    throw new Error("Invalid pre-authorization token");
  }
  const usePQ = Boolean(fingerprint || preauthToken);
  const installer = usePQ ? pqInstaller : agentRelease;
  const quote = platform === "windows" ? quotePowerShellArg : quoteShellArg;
  const parts: string[] = [];
  if (usePQ) {
    if (fingerprint) parts.push(`--panel-fingerprint ${quote(fingerprint)}`);
    if (preauthToken) parts.push(`--preauth-token ${quote(preauthToken)}`);
  } else {
    parts.push(`--install-version ${quote(agentRelease.tag)}`);
  }
  const installOptions = parts.join(" ");
  const base = `https://raw.githubusercontent.com/r11234567/komari-agent/${installer.sha}`;
  if (platform === "windows") {
    const install = [
      `Invoke-WebRequest -UseBasicParsing -ErrorAction Stop -Uri '${base}/install.ps1' -OutFile $installer.FullName`,
      `if ((Get-FileHash -LiteralPath $installer.FullName -Algorithm SHA256).Hash -ne '${installer.windowsInstallerSHA256}') { throw 'Installer SHA-256 mismatch' }`,
      `& ([scriptblock]::Create((Get-Content -LiteralPath $installer.FullName -Raw))) -e ${quotePowerShellArg(endpoint)} ${installOptions}`,
    ].join("; ");
    return `$installer = New-TemporaryFile; try { ${install} } finally { Remove-Item -LiteralPath $installer.FullName -Force }`;
  }
  const checksumCommand = platform === "macos" ? "shasum -a 256" : "sha256sum";
  return [
    "( installer=$(mktemp) && trap 'rm -f -- \"$installer\"' EXIT",
    `curl -fsSL '${base}/install.sh' -o "$installer"`,
    `printf '%s  %s\\n' '${installer.unixInstallerSHA256}' "$installer" | ${checksumCommand} -c -`,
    `sudo bash "$installer" -e ${quoteShellArg(endpoint)} ${installOptions} )`,
  ].join(" && ");
}
