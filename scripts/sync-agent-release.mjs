import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const tag = process.argv[2]?.trim();
if (!tag || !/^\d+\.\d+\.\d+$/.test(tag)) {
  console.error("Usage: node scripts/sync-agent-release.mjs <agent-release-tag>");
  process.exit(1);
}

const repo = "r11234567/komari-agent";

function ghApi(args, encoding = "utf8") {
  return execFileSync("gh", ["api", ...args], { encoding });
}

function resolveTagCommitSha(releaseTag) {
  const ref = JSON.parse(ghApi([`repos/${repo}/git/ref/tags/${encodeURIComponent(releaseTag)}`]));
  if (ref.object?.type === "tag" && ref.object?.sha) {
    const annotated = JSON.parse(ghApi([`repos/${repo}/git/tags/${ref.object.sha}`]));
    if (annotated.object?.sha) return annotated.object.sha;
  }
  if (ref.object?.sha) return ref.object.sha;
  throw new Error(`Unable to resolve commit SHA for tag ${releaseTag}`);
}

function fetchRawSha256(filePath, sha) {
  const raw = execFileSync(
    "gh",
    ["api", "-H", "Accept: application/vnd.github.raw+json", `repos/${repo}/contents/${filePath}?ref=${sha}`],
    { encoding: "buffer" },
  );
  return createHash("sha256").update(raw).digest("hex");
}

function writeJsonAtomic(filePath, value) {
  const tmp = `${filePath}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", "utf8");
  renameSync(tmp, filePath);
}

const sha = resolveTagCommitSha(tag);
if (!/^[a-f0-9]{40}$/.test(sha)) {
  throw new Error(`Resolved invalid commit SHA: ${sha}`);
}

const unixInstallerSHA256 = fetchRawSha256("install.sh", sha);
const windowsInstallerSHA256 = fetchRawSha256("install.ps1", sha);

const releasePath = resolve("src/config/agent-release.json");
const pqPath = resolve("src/config/agent-pq-installer.json");
const existingRelease = JSON.parse(readFileSync(releasePath, "utf8"));

writeJsonAtomic(releasePath, {
  tag,
  sha,
  unixInstallerSHA256,
  windowsInstallerSHA256,
  qgaAvailable: Boolean(existingRelease.qgaAvailable),
});

writeJsonAtomic(pqPath, {
  sha,
  unixInstallerSHA256,
  windowsInstallerSHA256,
});

console.log(`Synced agent-release.json and agent-pq-installer.json to ${tag} (${sha})`);
