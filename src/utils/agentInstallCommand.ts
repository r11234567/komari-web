import { quotePowerShellArg, quoteShellArg } from "./shellQuote.ts";
import agentRelease from "../config/agent-release.json" with { type: "json" };

export type InstallPlatform = "linux" | "macos" | "windows";

export const pinnedAgentQgaAvailable = agentRelease.qgaAvailable;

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

export function agentInstallCommand(platform: InstallPlatform, endpoint: string, prepareQga = false): string {
  const qga = platform === "linux" && prepareQga && pinnedAgentQgaAvailable;
  const base = `https://raw.githubusercontent.com/r11234567/komari-agent/${agentRelease.sha}`;
  if (platform === "windows") {
    const install = [
      `Invoke-WebRequest -UseBasicParsing -ErrorAction Stop -Uri '${base}/install.ps1' -OutFile $installer.FullName`,
      `if ((Get-FileHash -LiteralPath $installer.FullName -Algorithm SHA256).Hash -ne '${agentRelease.windowsInstallerSHA256}') { throw 'Installer SHA-256 mismatch' }`,
      `& ([scriptblock]::Create((Get-Content -LiteralPath $installer.FullName -Raw))) -e ${quotePowerShellArg(endpoint)} --install-version ${quotePowerShellArg(agentRelease.tag)}`,
    ].join("; ");
    return `$installer = New-TemporaryFile; try { ${install} } finally { Remove-Item -LiteralPath $installer.FullName -Force }`;
  }
  const checksumCommand = platform === "macos" ? "shasum -a 256" : "sha256sum";
  return [
    "( installer=$(mktemp) && trap 'rm -f -- \"$installer\"' EXIT",
    `curl -fsSL '${base}/install.sh' -o "$installer"`,
    `printf '%s  %s\\n' '${agentRelease.unixInstallerSHA256}' "$installer" | ${checksumCommand} -c -`,
    `sudo bash "$installer" -e ${quoteShellArg(endpoint)} --install-version ${quoteShellArg(agentRelease.tag)}${qga ? " --install-qga-audit" : ""} )`,
  ].join(" && ");
}
