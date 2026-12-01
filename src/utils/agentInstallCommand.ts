import { quotePowerShellArg, quoteShellArg } from "./shellQuote.ts";

export type InstallPlatform = "linux" | "macos" | "windows";

const installerRevision = "f355da00e39552a9d24bd6125753ef4c0d68b861";
const unixInstallerSHA256 = "add86b1237546c1bafc9a6bb9655938f13f4269f7866f67948be34b20dee65d1";
const windowsInstallerSHA256 = "b158cee2521eccc2f878619028cc22aff219d572ae6167e5e055a7af5c7d5815";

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
  const qga = platform === "linux" && prepareQga;
  const base = `https://raw.githubusercontent.com/r11234567/komari-agent/${installerRevision}`;
  if (platform === "windows") {
    const install = [
      `Invoke-WebRequest -UseBasicParsing -ErrorAction Stop -Uri '${base}/install.ps1' -OutFile $installer.FullName`,
      `if ((Get-FileHash -LiteralPath $installer.FullName -Algorithm SHA256).Hash -ne '${windowsInstallerSHA256}') { throw 'Installer SHA-256 mismatch' }`,
      `& ([scriptblock]::Create((Get-Content -LiteralPath $installer.FullName -Raw))) -e ${quotePowerShellArg(endpoint)}`,
    ].join("; ");
    return `$installer = New-TemporaryFile; try { ${install} } finally { Remove-Item -LiteralPath $installer.FullName -Force }`;
  }
  const checksumCommand = platform === "macos" ? "shasum -a 256" : "sha256sum";
  return [
    "( installer=$(mktemp) && trap 'rm -f -- \"$installer\"' EXIT",
    `curl -fsSL '${base}/install.sh' -o "$installer"`,
    `printf '%s  %s\\n' '${unixInstallerSHA256}' "$installer" | ${checksumCommand} -c -`,
    `sudo bash "$installer" -e ${quoteShellArg(endpoint)}${qga ? " --install-qga-audit" : ""} )`,
  ].join(" && ");
}
