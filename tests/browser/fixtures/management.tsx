import { createRoot } from "react-dom/client";
import { Theme } from "@radix-ui/themes";
import { PrivilegedDeliveryPanel } from "../../../src/components/admin/PrivilegedDeliveryPanel";
import { GetNodeConfigStateResponseSchema } from "@komari/proto/komari/config/v1/config_pb";
import { HostAction } from "@komari/proto/komari/host/v1/host_pb";
import "@radix-ui/themes/styles.css";
import { create } from "@bufbuild/protobuf";
import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import en from "../../../src/i18n/locales/en.json";
import zh from "../../../src/i18n/locales/zh_CN.json";
import { connectClients } from "../../../src/api/connect/client";
import { GetPluginConfigurationResponseSchema, ListPluginPackagesResponseSchema, ListPluginsResponseSchema, PluginPackageSchema } from "@komari/proto/komari/plugin/v1/plugin_pb";
import { ListApiTokensResponseSchema } from "@komari/proto/komari/admin/v1/api_token_pb";
import { ListAgentsResponseSchema } from "@komari/proto/komari/browser/v1/browser_pb";
import PluginPackageManager from "../../../src/components/admin/PluginPackageManager";
import ApiTokenManager from "../../../src/components/admin/ApiTokenManager";
import { HistoryExportCard } from "../../../src/components/admin/HistoryExportCard";
import AboutPage from "../../../src/pages/admin/about";
import ForensicArchives from "../../../src/pages/admin/forensic-archives";
import { AccountProvider } from "../../../src/contexts/AccountContext";
import { ConnectProvider } from "../../../src/contexts/ConnectContext";
import { NodeListProvider } from "../../../src/contexts/NodeListContext";
import { MemoryRouter } from "react-router-dom";
import PluginConfigPage from "../../../src/pages/admin/plugin_config";
import PluginConfigDialog from "../../../src/components/admin/PluginConfigDialog";
import GeneralConnectivitySettings from "../../../src/pages/admin/settings/reverse-proxy";

// This harness never connects to a real panel. All identities/data are synthetic.
const params = new URLSearchParams(location.search);
const state = { calls: [] as { action: string; proof: boolean }[], tokenRevoked: false };
Object.assign(window, { managementAudit: state });
const packages = ["example-otp", "example-passkey"].map((shortName, i) => create(PluginPackageSchema, {
  plugin: { shortName, version: "1.0.0", permissions: { allowRoutes: true } },
  digest: String(i + 1).repeat(64), currentDigest: String(i + 1).repeat(64),
  source: i ? "https://catalog.example/v1.json\nhttps://download.example/package.zip" : "Existing installation snapshot",
  status: "approved", approvedAtUnix: 1793680000n, createdAtUnix: 1793679900n, approvedBy: "synthetic-operator",
}));
connectClients.plugin.listPluginPackages = async () => create(ListPluginPackagesResponseSchema, { packages });
connectClients.plugin.decidePluginPackage = async request => {
  state.calls.push({ action: request.action ?? "", proof: !!request.twoFactor });
  const row = packages.find(item => item.digest === request.digest)!;
  row.revoked = true; row.status = "revoked";
  return {} as Awaited<ReturnType<typeof connectClients.plugin.decidePluginPackage>>;
};
const pagedTokens = params.has("paged");
connectClients.apiToken.listApiTokens = async request => {
  const page = request.page ?? 1;
  const token = { id: "synthetic-token", name: "Fixture reader", scopes: ["nodes:read"], allAgents: true, expiresAt: { seconds: 2000000000n } };
  const firstPage = Array.from({ length: 25 }, (_, i) => ({ ...token, id: `token-${i}`, name: `Reader ${i + 1}` }));
  return create(ListApiTokensResponseSchema, {
    total: (pagedTokens ? 25 : 0) + Number(!state.tokenRevoked), page,
    tokens: pagedTokens && page === 1 ? firstPage : state.tokenRevoked ? [] : [token],
  });
};
connectClients.browser.listAgents = async () => create(ListAgentsResponseSchema, { agents: [{ agentId: "synthetic-node", name: "Fixture node" }] });
connectClients.apiToken.revokeApiToken = async request => {
  state.calls.push({ action: "revoke-token", proof: !!request.twoFactor }); state.tokenRevoked = true;
  return {} as Awaited<ReturnType<typeof connectClients.apiToken.revokeApiToken>>;
};

await i18next.use(initReactI18next).init({ lng: params.get("lng") || "zh-CN", fallbackLng: "en", resources: { en: { translation: en }, "zh-CN": { translation: zh } } });
const screen = params.get("screen");
if (screen === "plugin-config" || screen === "plugin-config-dialog") {
  const configuration = { type: "managed", items: [
    { type: "textbox", name: { fallback: '<div style="display:none"><b>前置提示</b><br><a href="https://example.com/docs" target="_blank">插件文档</a><a href="javascript:void(0)">无效链接</a><input type="text"></div>' } },
    { type: "textbox", name: { fallback: "CPU < 90%\n保持两行" } },
    { key: "grace", type: "number", name: { fallback: "节点断连宽限期" } },
  ] };
  connectClients.plugin.listPlugins = async () => create(ListPluginsResponseSchema, {
    plugins: [{ shortName: "history", name: { fallback: "节点在线率历史" }, configuration }],
  });
  connectClients.plugin.getPluginConfiguration = async () => create(GetPluginConfigurationResponseSchema, { configuration });
}
if (screen === "qga") {
  connectClients.privilegedDelivery.getNodeConfigState = async () => create(GetNodeConfigStateResponseSchema, {
    protocolVersion: 2, supportedHostActions: params.has("legacy") ? [] : [HostAction.INSTALL_QGA_AUDIT],
    desired: {revision: 1n, privileged: {requiredPrivilegeMode: 1}}, appliedRevision: 1n,
  });
}
if (["exports", "qga-history", "plugin-config", "plugin-config-dialog", "network-settings"].includes(screen ?? "")) {
  await import("../../../src/global.css");
}
createRoot(document.getElementById("root")!).render(<Theme><div style={{ maxWidth: 1000, margin: "32px auto" }}>
  {screen === "qga" ? <PrivilegedDeliveryPanel agentId="fixture" operatingSystem="linux" /> : screen === "qga-history" ? <ForensicArchives /> : screen === "exports" ? (
    <ConnectProvider><AccountProvider><NodeListProvider><HistoryExportCard /></NodeListProvider></AccountProvider></ConnectProvider>
  ) : screen === "plugin-config" || screen === "plugin-config-dialog" ? (
    <ConnectProvider><NodeListProvider><MemoryRouter initialEntries={["/?short=history"]}>
      {screen === "plugin-config" ? <PluginConfigPage /> : <PluginConfigDialog
        plugin={{ short: "history", name: "节点在线率历史", version: "1", enabled: false }}
        onClose={() => {}} onSaved={() => {}}
      />}
    </MemoryRouter></NodeListProvider></ConnectProvider>
  ) : screen === "network-settings" ? (
    <MemoryRouter><AccountProvider><GeneralConnectivitySettings /></AccountProvider></MemoryRouter>
  ) : screen === "tokens" ? <ApiTokenManager /> : screen === "about" ? <AboutPage /> : <PluginPackageManager compact onChanged={() => {}} />}
</div></Theme>);
if (params.has("open")) setTimeout(() => document.querySelector<HTMLButtonElement>("button")?.click(), 500);
