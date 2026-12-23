import assert from "node:assert/strict";
import test from "node:test";
import { agentInstallCommand, agentInstallEndpoint, genericAgentInstallCommand } from "../src/utils/agentInstallCommand.ts";
import pqInstaller from "../src/config/agent-pq-installer.json" with { type: "json" };
import agentRelease from "../src/config/agent-release.json" with { type: "json" };
import { quotePowerShellArg, quoteShellArg } from "../src/utils/shellQuote.ts";

test("Agent installation normalizes an HTTPS origin and supports ports and IPv6", () => {
  assert.equal(agentInstallEndpoint("", "https://panel.example:8443"), "https://panel.example:8443");
  assert.equal(agentInstallEndpoint(" panel.example:8443/ ", ""), "https://panel.example:8443");
  assert.equal(agentInstallEndpoint("https://[2001:db8::1]:8443", ""), "https://[2001:db8::1]:8443");
});

test("Agent installation commands require a clean HTTPS origin", () => {
  for (const value of [
    "http://panel.example", "https://panel.example/path", "https://panel.example?",
    "https://user@panel.example", "https://panel.example#fragment", "https://panel.example/a/..",
    "https://panel .example", "https://panel.example\\\\alternate",
  ]) {
    assert.equal(agentInstallEndpoint(value, "https://panel.example"), null, value);
  }
});

test("installation commands quote the validated origin for each shell", () => {
  const endpoint = "https://[2001:db8::1]:8443";
  for (const platform of ["linux", "macos", "windows"] as const) {
    assert.ok(agentInstallCommand(platform, endpoint).includes(" -e '" + endpoint + "'"));
  }
  assert.equal(quoteShellArg("two words"), "'two words'");
  assert.equal(quotePowerShellArg("one’two'three"), "'one’’two''three'");
});

test("copyable commands pin the installer and verify it before execution", () => {
  const endpoint = "https://panel.example";
  const linux = agentInstallCommand("linux", endpoint);
  const macos = agentInstallCommand("macos", endpoint);
  const windows = agentInstallCommand("windows", endpoint);
  const revision = (command: string) => command.match(/komari-agent\/([a-f0-9]{40})\/install\./)?.[1];
  assert.equal(revision(macos), revision(linux));
  assert.equal(revision(windows), revision(linux));
  for (const command of [linux, macos, windows]) {
    assert.match(command, /komari-agent\/[a-f0-9]{40}\/install\.(?:sh|ps1)/);
    assert.ok(command.includes(`--install-version '${agentRelease.tag}'`));
    assert.doesNotMatch(command, /Snapshot-|--install-qga-audit/);
  }
  assert.match(linux, /sha256sum -c - && sudo bash/);
  assert.match(macos, /shasum -a 256 -c - && sudo bash/);
  assert.match(windows, /Get-FileHash.*throw 'Installer SHA-256 mismatch'.*\[scriptblock\]::Create/);
});

test("the authenticated binding command pins the PQ installer and passes the panel fingerprint", () => {
  const fingerprint = "a1".repeat(32);
  for (const platform of ["linux", "macos", "windows"] as const) {
    const command = agentInstallCommand(platform, "https://panel.example", fingerprint);
    assert.ok(command.includes(`komari-agent/${pqInstaller.sha}/install.`));
    assert.ok(command.includes(platform === "windows" ? pqInstaller.windowsInstallerSHA256 : pqInstaller.unixInstallerSHA256));
    assert.ok(command.includes(`--panel-fingerprint '${fingerprint}'`));
    assert.doesNotMatch(command, /--install-version|--legacy/);
  }
  assert.throws(() => agentInstallCommand("linux", "https://panel.example", "a".repeat(63)), /fingerprint/);
});

test("generic and pre-authorized commands use the updated PQ installer", () => {
  const endpoint = "https://panel.example";
  const fp = "b2".repeat(32);
  const preauth = "preauth_token_1234567890";
  for (const platform of ["linux", "macos", "windows"] as const) {
    const generic = genericAgentInstallCommand(platform, endpoint);
    assert.ok(generic.includes(`komari-agent/${pqInstaller.sha}/install.`));
    assert.doesNotMatch(generic, /--panel-fingerprint|--preauth-token|--install-version/);

    const cmd = agentInstallCommand(platform, endpoint, fp, preauth);
    assert.ok(cmd.includes(`--panel-fingerprint '${fp}'`));
    assert.ok(cmd.includes(`--preauth-token '${preauth}'`));
  }
  assert.throws(() => agentInstallCommand("linux", endpoint, fp, "bad token!"), /pre-authorization token/);
});
