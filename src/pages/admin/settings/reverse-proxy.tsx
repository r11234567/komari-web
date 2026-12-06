import { startForegroundPolling } from "@/utils/foregroundPolling";
import SettingsPageSkeleton from "@/components/admin/SettingsPageSkeleton";
import SensitiveActionDialog, { type SensitiveAction } from "@/components/SensitiveActionDialog";
import { restCredentialResource } from "@/utils/credentialAction";
import {
  SettingCard,
  SettingCardLabel,
} from "@/components/admin/SettingCard";
import { updateSettingsWithToast, useSettings } from "@/lib/api";
import { useSensitiveSetting } from "@/hooks/useSensitiveSetting";
import { useAccount } from "@/contexts/AccountContext";
import {
  CLOUDFLARED_STOP_CONFIRM_TEXT,
  getCloudflaredStatus,
  removeCloudflaredToken,
  startCloudflared,
  stopCloudflared,
  type CloudflaredStatus,
} from "@/lib/cloudflared";
import {
  buildHTTPFallbackURL,
  buildHTTPSRedirectURL,
  getHTTPSSettings,
  classifyHTTPSError,
  reloadHTTPSCertificate,
  updateHTTPSSettings,
  type HTTPSSettings,
  type HTTPSStatus,
} from "@/lib/https";
import {
  Badge,
  Button,
  Callout,
  Heading,
  Dialog,
  Flex,
  IconButton,
  Switch,
  Tabs,
  Text,
  TextArea,
  TextField,
} from "@radix-ui/themes";
import {
  Cloud,
  ExternalLink,
  Eye,
  EyeOff,
  LockKeyhole,
  Play,
  RefreshCw,
  Save,
  Square,
  Trash2,
} from "lucide-react";
import React from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";

type ReverseProxyTab = "https" | "cloudflare";

export default function GeneralConnectivitySettings() {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = React.useState<ReverseProxyTab>("https");

  return (
    <Flex direction="column" gap="3">
      <div>
        <SettingCardLabel>
          {t("settings.reverse_proxy.title", "网络接入")}
        </SettingCardLabel>
        <Text as="p" size="2" color="gray" className="mt-1">
          {t(
            "settings.reverse_proxy.page_description",
            "管理反向代理、Agent 和 Passkey 接入，以及内置 HTTPS 与 Cloudflare Tunnel。",
          )}
        </Text>
      </div>
      <section className="grid min-w-0 gap-2" aria-labelledby="network-proxy">
        <Heading id="network-proxy" as="h3" size="3">{t("settings.reverse_proxy.proxy_group", "Reverse proxy")}</Heading>
        <TrustedProxySetting />
      </section>
      <section className="grid min-w-0 gap-2" aria-labelledby="network-agent">
        <Heading id="network-agent" as="h3" size="3">{t("settings.reverse_proxy.agent_group", "Agent connectivity")}</Heading>
        <AgentTransportSetting />
        <AgentCloudflareProxySetting />
      </section>
      <section className="grid min-w-0 gap-2" aria-labelledby="network-passkey">
        <Heading id="network-passkey" as="h3" size="3">Passkey</Heading>
        <PasskeyOriginSetting />
        <SyncedPasskeySetting />
      </section>
      <ScriptPrivateNetworkSetting />
      <Tabs.Root
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as ReverseProxyTab)}
      >
        <div className="w-full overflow-x-auto pb-1">
          <Tabs.List className="w-max min-w-full">
            <Tabs.Trigger value="https" className="min-w-[9rem] flex-1">
              <LockKeyhole size={15} />
              {t("settings.reverse_proxy.https_tab", "Built-in HTTPS")}
            </Tabs.Trigger>
            <Tabs.Trigger value="cloudflare" className="min-w-[9rem] flex-1">
              <Cloud size={15} />
              {t(
                "settings.reverse_proxy.cloudflare_title",
                "Cloudflare Tunnel",
              )}
            </Tabs.Trigger>
          </Tabs.List>
        </div>
        <Tabs.Content value="https" className="pt-3">
          {activeTab === "https" ? <HTTPSPanel /> : null}
        </Tabs.Content>
        <Tabs.Content value="cloudflare" className="pt-3">
          {activeTab === "cloudflare" ? <CloudflareTunnelPanel /> : null}
        </Tabs.Content>
      </Tabs.Root>
    </Flex>
  );
}

function ScriptPrivateNetworkSetting() {
  const { t } = useTranslation();
  const { settings, loading } = useSettings();
  const action = useSensitiveSetting();
  const saved = settings.js_sender_private_targets?.javascript ?? "";
  const [draft, setDraft] = React.useState<string>();
  const targets = draft ?? saved;
  const disabled = loading || !!action.request;
  const fieldId = React.useId();
  const title = t("settings.reverse_proxy.script_private_network_title", "JavaScript notifier access to private networks");

  return (
    <SettingCard title={title}>
      <Flex direction="column" gap="2" className="w-full max-w-2xl pt-1 pb-2">
        <Text as="label" htmlFor={fieldId} size="2" weight="medium">
          {t("settings.reverse_proxy.script_private_network_addresses", "Allowed addresses")}
        </Text>
        <TextArea
          id={fieldId}
          aria-describedby={`${fieldId}-help`}
          className="w-full font-mono"
          rows={3}
          resize="vertical"
          placeholder="192.168.1.10:8443"
          spellCheck={false}
          value={targets}
          onChange={(event) => setDraft(event.target.value)}
          disabled={disabled}
        />
        <Text id={`${fieldId}-help`} size="2" color="gray">
          {t("settings.reverse_proxy.script_private_network_help", "Enter one IP address and port per line. Clear the list and save to revoke access.")}
        </Text>
        <Flex align="center" justify="between" wrap="wrap" gap="3" className="mt-2">
          <Button
            disabled={disabled || targets.trim() === saved}
            onClick={() => action.save("js_sender_private_targets", `javascript\n${targets.trim()}`, title)}
          >
            <Save size={14} aria-hidden="true" />
            {t("settings.reverse_proxy.script_private_network_save", "Save allowed addresses")}
          </Button>
          <Link to="/admin/plugins" className="text-sm text-[var(--accent-11)] hover:underline">
            {t("settings.reverse_proxy.plugin_private_network_link", "Manage plugin network access")}
          </Link>
        </Flex>
      </Flex>
      <SensitiveActionDialog request={action.request} onClose={action.close} />
    </SettingCard>
  );
}

function TrustedProxySetting() {
  const { settings, loading } = useSettings();
  const action = useSensitiveSetting();
  const saved = settings.trusted_proxy_peers ?? "";
  const [peers, setPeers] = React.useState<string>();
  const value = peers ?? saved;
  return (
    <div id="trusted-proxies">
      <SettingCard title="受信任的反向代理" description="填写直接连接 Komari 的代理 IP 或 CIDR，以逗号分隔。留空恢复仅信任本机代理，填 none 可禁用代理信任。保存后重启 Komari。">
        <div className="w-full min-w-0 space-y-2 pt-2">
          {settings.untrusted_https_proxy && (
            <Callout.Root color="orange" size="1">
              <Callout.Text className="wrap-anywhere">当前代理 {settings.untrusted_https_proxy} 提供的 HTTPS 转发头已被忽略。请核对地址，仅将实际代理加入信任列表。</Callout.Text>
            </Callout.Root>
          )}
          <Text as="p" size="2" color="gray" className="wrap-anywhere">
            {settings.trusted_proxy_locked ? "由启动配置管理" : "当前生效"} · {settings.trusted_proxy_addresses?.join(", ") || "无"}
          </Text>
          {settings.trusted_proxy_restart_required && <Text as="p" size="2" color="orange">已保存新列表，重启 Komari 后生效。</Text>}
          {!settings.trusted_proxy_locked && (
            <Flex gap="2" wrap="wrap" className="max-w-2xl">
              <TextField.Root className="w-full min-w-0 sm:flex-1" aria-label="受信任的代理地址" placeholder="127.0.0.1,::1,172.20.0.3" value={value}
                disabled={loading} onChange={(event) => setPeers(event.target.value)} />
              <Button disabled={loading || !!action.request || value.trim() === saved}
                onClick={() => action.save("trusted_proxy_peers", value.trim(), "修改受信任的代理")}>保存</Button>
            </Flex>
          )}
        </div>
        <SensitiveActionDialog request={action.request} onClose={() => { action.close(); setPeers(undefined); }} />
      </SettingCard>
    </div>
  );
}

function OriginSetting({ setting, label, detail, locked }: {
  setting: "agent_https_origin" | "passkey_https_origin";
  label: string;
  detail: string;
  locked?: boolean;
}) {
  const { settings, loading } = useSettings();
  const action = useSensitiveSetting();
  const saved = settings[setting] ?? "";
  const [origin, setOrigin] = React.useState<string>();
  const value = origin ?? saved;
  const disabled = loading || locked || !!action.request;
  return (
    <div className="w-full min-w-0 max-w-2xl space-y-2 pt-2">
      <Text as="p" size="2" color="gray">{detail}</Text>
      {locked ? (
        <Text as="p" size="2" color="gray" className="wrap-anywhere">由启动配置管理 · {saved || "未设置"}</Text>
      ) : (
        <Flex gap="2" wrap="wrap">
          <TextField.Root className="w-full min-w-0 sm:flex-1" type="url" aria-label={label} placeholder="https://panel.example.com" value={value}
            disabled={disabled} onChange={(event) => setOrigin(event.target.value)} />
          <Button disabled={disabled || !value.trim() || value.trim() === saved}
            onClick={() => action.save(setting, value.trim(), label)}>保存</Button>
          <Button variant="soft" disabled={disabled || !saved} onClick={() => action.save(setting, "", "恢复自动检测")}>恢复自动检测</Button>
        </Flex>
      )}
      <SensitiveActionDialog request={action.request} onClose={() => { action.close(); setOrigin(undefined); }} />
    </div>
  );
}

function PasskeyOriginSetting() {
  const { settings } = useSettings();
  return (
    <SettingCard title="Passkey HTTPS 地址">
      <OriginSetting setting="passkey_https_origin" label="修改 Passkey HTTPS 地址" locked={settings.passkey_https_origin_locked}
        detail="更换域名时请先确认备用登录方式可用。新域名若超出原 RP ID 的范围，请在新地址重新登记 Passkey。原有凭据会保留。" />
    </SettingCard>
  );
}

function AgentTransportSetting() {
  const { t } = useTranslation();
  const { settings, loading } = useSettings();
  const action = useSensitiveSetting();
  const label = t("settings.reverse_proxy.agent_legacy_transport", "兼容传统 Agent");
  const count = settings.agent_legacy_count;
  return (
    <SettingCard
      title={label}
      description={t("settings.reverse_proxy.agent_legacy_transport_help", "后量子传输默认开启。关闭兼容后，尚未迁移的传统 Agent 将断开。")}
    >
      <SettingCard.Action>
        <Switch
          aria-label={label}
          checked={settings.agent_legacy_transport === true}
          disabled={loading || !!action.request}
          onCheckedChange={(value) => action.save("agent_legacy_transport", value, label)}
        />
      </SettingCard.Action>
      {typeof count === "number" && count > 0 && (
        <Text as="p" size="2" color="orange" className="w-full pt-2">{t("settings.reverse_proxy.agent_legacy_count", "尚未迁移的节点数")} · {count}</Text>
      )}
      <OriginSetting setting="agent_https_origin" label="修改 Agent HTTPS 地址" locked={settings.agent_https_origin_locked}
        detail="未设地址时，首次打开并授权 /bind 会记录当前 HTTPS 地址。修改地址前请安排存量节点迁移到新域名。" />
      <SensitiveActionDialog request={action.request} onClose={action.close} />
    </SettingCard>
  );
}

function SyncedPasskeySetting() {
  const { t } = useTranslation();
  const { settings, loading } = useSettings();
  const { account } = useAccount();
  const action = useSensitiveSetting();
  const [pendingValue, setPendingValue] = React.useState<boolean>();
  const [password, setPassword] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const label = t("settings.reverse_proxy.passkey_allow_synced", "允许同步型 Passkey");

  async function confirmSetup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingValue === undefined || !password || saving) return;
    setSaving(true);
    try {
      await updateSettingsWithToast({ passkey_allow_synced: pendingValue }, t, { passkeySetupPassword: password });
      setPendingValue(undefined);
    } catch {
      // The settings helper displays the verification error.
    } finally {
      setPassword("");
      setSaving(false);
    }
  }

  return (
    <SettingCard
      title={label}
      description={t("settings.reverse_proxy.passkey_allow_synced_help", "允许同步型 Passkey 用于此面板。更改前请确认仍有可用的登录方式。")}
    >
      <SettingCard.Action>
        <Switch
          aria-label={label}
          checked={settings.passkey_allow_synced === true}
          disabled={loading || !!action.request || pendingValue !== undefined}
          onCheckedChange={(value) => {
            if (account?.passkey_synced_password_confirmation) {
              setPendingValue(value);
              return;
            }
            action.save("passkey_allow_synced", value, label);
          }}
        />
      </SettingCard.Action>
      <SensitiveActionDialog request={action.request} onClose={action.close} />
      <Dialog.Root open={pendingValue !== undefined} onOpenChange={(open) => { if (!open && !saving) { setPendingValue(undefined); setPassword(""); } }}>
        <Dialog.Content maxWidth="440px">
          <Dialog.Title>{label}</Dialog.Title>
          <Dialog.Description>{t("settings.reverse_proxy.passkey_setup_confirm", "Confirm your current password to change the synced passkey setting before registering your first key.")}</Dialog.Description>
          <form onSubmit={(event) => void confirmSetup(event)}>
            <Flex direction="column" gap="3" mt="3">
              <TextField.Root type="password" autoComplete="current-password" aria-label={t("login.password")} value={password} onChange={(event) => setPassword(event.target.value)} disabled={saving} />
              <Flex gap="2" justify="end">
                <Button type="button" variant="soft" onClick={() => { setPendingValue(undefined); setPassword(""); }} disabled={saving}>{t("common.cancel")}</Button>
                <Button type="submit" disabled={!password || saving}>{t("common.confirm", "Confirm")}</Button>
              </Flex>
            </Flex>
          </form>
        </Dialog.Content>
      </Dialog.Root>
    </SettingCard>
  );
}

function AgentCloudflareProxySetting() {
  const { t } = useTranslation();
  const { settings, loading } = useSettings();
  const [saving, setSaving] = React.useState(false);
  const label = t("settings.reverse_proxy.agent_cloudflare_proxy");

  async function save(enabled: boolean) {
    setSaving(true);
    try {
      await updateSettingsWithToast({ agent_cloudflare_proxy: enabled }, t);
    } catch {
      // The shared settings helper displays the save error.
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingCard
      title={label}
      description={t("settings.reverse_proxy.agent_cloudflare_proxy_help")}
    >
      <SettingCard.Action>
        <Switch
          aria-label={label}
          checked={settings.agent_cloudflare_proxy === true}
          disabled={loading || saving}
          onCheckedChange={(value) => void save(value)}
        />
      </SettingCard.Action>
      <div className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pt-2">
        <a
          className="text-sm text-[var(--accent-11)] underline"
          href="https://github.com/r11234567/komari/blob/main/docs/guides/deployment/cloudflare.md"
          target="_blank"
          rel="noreferrer"
        >
          {t("settings.reverse_proxy.agent_cloudflare_proxy_docs")}
        </a>
        {!loading && (
          <Text size="2" color="gray">旧版 WebSocket 远控 · {settings.legacy_remote_compat ? "已启用" : "已关闭"}</Text>
        )}
      </div>
    </SettingCard>
  );
}

const emptyHTTPSSettings: HTTPSSettings = {
  https_enabled: false,
  https_listen: ":35938",
  https_redirect_http: false,
  https_certificate_path: "./data/tls/server.crt",
  https_private_key_path: "./data/tls/server.key",
};

const emptyHTTPSStatus: HTTPSStatus = {
  enabled: false,
  running: false,
  ready: false,
  listener_ipv4: false,
  listener_ipv6: false,
  listener_ipv4_available: true,
  listener_ipv6_available: true,
  listener_probe_done: true,
  listen: ":35938",
  domains: [],
};

function extractListenPort(listen: string): string {
  const match = listen.trim().match(/:(\d+)$/);
  return match?.[1] ?? "35938";
}

function HTTPSPanel() {
  const [sensitiveAction, setSensitiveAction] = React.useState<SensitiveAction | null>(null);
  const { t, i18n } = useTranslation();
  const [settings, setSettings] = React.useState(emptyHTTPSSettings);
  const [status, setStatus] = React.useState(emptyHTTPSStatus);
  const [port, setPort] = React.useState("35938");
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [reloading, setReloading] = React.useState(false);

  const localizedError = React.useCallback((error: unknown) => {
    const key = classifyHTTPSError(error);
    const messages = {
      certificate_required: t(
        "settings.reverse_proxy.https_certificate_required",
        "请先配置有效的证书和私钥，再启用内置 HTTPS。",
      ),
      certificate_invalid: t(
        "settings.reverse_proxy.https_certificate_invalid",
        "证书或私钥无效，请检查文件是否匹配。",
      ),
      certificate_expired: t(
        "settings.reverse_proxy.https_certificate_expired",
        "证书已过期，请更换有效证书。",
      ),
      port_unavailable: t(
        "settings.reverse_proxy.https_port_unavailable",
        "HTTPS 端口不可用，请检查端口格式或占用情况。",
      ),
      apply_failed: t(
        "settings.reverse_proxy.https_apply_failed",
        "HTTPS 配置未能生效，请检查证书、私钥和监听端口。",
      ),
    };
    return messages[key];
  }, [t]);

  const refresh = React.useCallback(async (silent = false, syncForm = false) => {
    try {
      const payload = await getHTTPSSettings();
      setStatus(payload.status);
      if (syncForm) {
        setSettings(payload.settings);
        setPort(extractListenPort(payload.settings.https_listen));
      }
    } catch (error) {
      if (!silent) {
        toast.error(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setLoading(false);
    }
  }, [t]);

  React.useEffect(() => {
    let initial = true;
    return startForegroundPolling(() => {
      const first = initial;
      initial = false;
      return first ? refresh(false, true) : refresh(true);
    }, 5000);
  }, [refresh]);

  const save = () => {
    const numericPort = Number.parseInt(port, 10);
    if (!Number.isInteger(numericPort) || numericPort < 1 || numericPort > 65535) {
      toast.error(
        t("settings.reverse_proxy.invalid_https_port", "Invalid HTTPS port"),
      );
      return;
    }
    const draft = { ...settings, https_listen: `:${numericPort}` };
    setSensitiveAction({
      action: "https:edit",
      targets: [String(draft.https_enabled), draft.https_listen, String(draft.https_redirect_http), draft.https_certificate_path, draft.https_private_key_path],
      title: t("settings.reverse_proxy.https_status", "HTTPS status"),
      execute: (token, signal) => applySettings(draft, token, signal),
    });
  };

  const applySettings = async (draft: HTTPSSettings, token: string, signal: AbortSignal) => {
    setSaving(true);
    try {
      const payload = await updateHTTPSSettings(draft, token, signal);
      setSettings(payload.settings);
      setStatus(payload.status);
      setPort(extractListenPort(payload.settings.https_listen));
      toast.success(t("settings.settings_saved"));
      const fallbackURL = buildHTTPFallbackURL(
        payload.http_origin,
        window.location,
      );
      if (!payload.settings.https_enabled && fallbackURL) {
        window.location.replace(fallbackURL);
        return;
      }
      const secureURL = buildHTTPSRedirectURL(
        payload.https_origin,
        window.location,
      );
      if (
        payload.settings.https_enabled &&
        payload.settings.https_redirect_http &&
        payload.status.running &&
        payload.status.ready &&
        secureURL
      ) {
        window.location.replace(secureURL);
      }
    } catch (error) {
      console.error(error);
      toast.error(localizedError(error));
    } finally {
      setSaving(false);
    }
  };

  const reloadCertificate = () => setSensitiveAction({
    action: "https:reload",
    targets: [],
    resource: restCredentialResource("POST", "/api/admin/settings/https/reload"),
    title: t("settings.reverse_proxy.reload_certificate", "Reload certificate"),
    execute: (token, signal) => applyReload(token, signal),
  });

  const applyReload = async (token: string, signal: AbortSignal) => {
    setReloading(true);
    try {
      setStatus(await reloadHTTPSCertificate(token, signal));
      toast.success(
        t(
          "settings.reverse_proxy.certificate_reload_success",
          "Certificate reloaded",
        ),
      );
    } catch (error) {
      console.error(error);
      toast.error(localizedError(error));
    } finally {
      setReloading(false);
    }
  };

  if (loading) {
    return <SettingsPageSkeleton />;
  }

  const date = (value?: string) => {
    if (!value) return t("common.none", "None");
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime()) || parsed.getUTCFullYear() <= 1) {
      return t("common.none", "None");
    }
    return new Intl.DateTimeFormat(i18n.language, {
      dateStyle: "medium",
      timeStyle: "medium",
    }).format(parsed);
  };

  const listenPort = status.listen.match(/:(\d+)$/)?.[1] ?? status.listen;
  const listenerBadge = (family: "IPv4" | "IPv6", active: boolean) => {
    if (active) {
      return (
        <Badge key={family} variant="soft" color="green">
          {t("settings.reverse_proxy.listener_ready", "{{family}} listening", { family })}
        </Badge>
      );
    }
    if (status.running && !status.listener_probe_done) {
      return (
        <Badge key={family} variant="soft" color="gray">
          {t("settings.reverse_proxy.listener_checking", "Checking {{family}}", { family })}
        </Badge>
      );
    }
    return (
      <Badge key={family} variant="soft" color={status.running ? "orange" : "gray"}>
        {t("settings.reverse_proxy.listener_unavailable", "{{family}} not listening", { family })}
      </Badge>
    );
  };

  return (
    <Flex direction="column" gap="3">
      <SettingCard
        title={t("settings.reverse_proxy.https_status", "HTTPS status")}
        description={t(
          "settings.reverse_proxy.https_status_description",
          "Runtime and certificate status",
        )}
        direction="column"
      >
        <Flex direction="column" gap="3" className="w-full pt-3">
          <Flex gap="2" wrap="wrap">
            <Badge variant="soft" color={status.running ? "green" : "gray"}>
              {status.running
                ? t("settings.reverse_proxy.running", "Running")
                : t("settings.reverse_proxy.stopped", "Stopped")}
            </Badge>
            <Badge
              variant="soft"
              color={status.ready ? (status.running ? "green" : "blue") : "orange"}
            >
              {status.ready
                ? status.running
                  ? t("settings.reverse_proxy.certificate_ready", "Certificate ready")
                  : t("settings.reverse_proxy.certificate_pending_enable", "Certificate ready to enable")
                : t("settings.reverse_proxy.certificate_waiting", "Certificate not configured")}
            </Badge>
            {status.listener_ipv4_available
              ? listenerBadge("IPv4", status.listener_ipv4)
              : null}
            {status.listener_ipv6_available
              ? listenerBadge("IPv6", status.listener_ipv6)
              : null}
            {status.listen ? (
              <Badge variant="soft">
                {t("settings.reverse_proxy.listener_port", "Port {{port}}", { port: listenPort })}
              </Badge>
            ) : null}
          </Flex>
          {status.error ? (
            <Callout.Root color="red" size="1">
              <Callout.Text>{localizedError(status.error)}</Callout.Text>
            </Callout.Root>
          ) : null}
          <div className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
            <StatusValue
              label={t("settings.reverse_proxy.certificate_domains", "Domains")}
              value={status.domains?.join(", ") || t("common.none", "None")}
            />
            <StatusValue
              label={t("settings.reverse_proxy.certificate_issuer", "Issuer")}
              value={status.issuer || t("common.none", "None")}
            />
            <StatusValue
              label={t("settings.reverse_proxy.certificate_expires", "Expires")}
              value={date(status.expires_at)}
            />
            <StatusValue
              label={t("settings.reverse_proxy.last_certificate_check", "Last check")}
              value={date(status.last_checked_at)}
            />
          </div>
        </Flex>
      </SettingCard>

      <SettingCard
        title={t("settings.reverse_proxy.enable_https", "Enable built-in HTTPS")}
        description={t(
          "settings.reverse_proxy.enable_https_description",
          "When enabled, Komari provides HTTPS access for both the web UI and Agent APIs.",
        )}
      >
        <SettingCard.Action>
          <Switch
            checked={settings.https_enabled}
            onCheckedChange={(checked) =>
              setSettings((current) => ({ ...current, https_enabled: checked }))
            }
          />
        </SettingCard.Action>
      </SettingCard>

      <SettingCard
        title={t("settings.reverse_proxy.https_port", "HTTPS port")}
        description={t(
          "settings.reverse_proxy.https_port_description",
          "Docker deployments can map a public port to this port.",
        )}
      >
        <SettingCard.Action>
          <TextField.Root
            type="number"
            min="1"
            max="65535"
            value={port}
            onChange={(event) => setPort(event.target.value)}
            className="w-28"
          />
        </SettingCard.Action>
      </SettingCard>

      <SettingCard
        title={t(
          "settings.reverse_proxy.redirect_http",
          "Redirect HTTP to HTTPS",
        )}
        description={t(
          "settings.reverse_proxy.redirect_http_description",
          "Redirect only after HTTPS and its certificate are ready. Enable this after testing is complete.",
        )}
      >
        <SettingCard.Action>
          <Switch
            checked={settings.https_redirect_http}
            onCheckedChange={(checked) =>
              setSettings((current) => ({
                ...current,
                https_redirect_http: checked,
              }))
            }
          />
        </SettingCard.Action>
      </SettingCard>

      <SettingCard
        title={t("settings.reverse_proxy.certificate_paths", "Certificate paths")}
        description={t(
          "settings.reverse_proxy.certificate_paths_description",
          "Komari reads the certificate and private key from the server. Docker users should mount the certificate directory first and enter its path inside the container.",
        )}
        direction="column"
      >
        <Flex direction="column" gap="3" className="w-full pt-3">
          <Field
            label={t("settings.reverse_proxy.certificate_path", "Certificate path")}
            value={settings.https_certificate_path}
            onChange={(value) =>
              setSettings((current) => ({
                ...current,
                https_certificate_path: value,
              }))
            }
          />
          <Field
            label={t("settings.reverse_proxy.private_key_path", "Private key path")}
            value={settings.https_private_key_path}
            onChange={(value) =>
              setSettings((current) => ({
                ...current,
                https_private_key_path: value,
              }))
            }
          />
          <Flex>
            <Button
              variant="soft"
              disabled={reloading || !status.running}
              onClick={() => void reloadCertificate()}
            >
              <RefreshCw size={16} className={reloading ? "animate-spin" : ""} />
              {t("settings.reverse_proxy.reload_certificate", "Reload certificate")}
            </Button>
          </Flex>
        </Flex>
      </SettingCard>

      <Flex justify="end">
        <Button disabled={saving} onClick={() => void save()}>
          <Save size={16} />
          {t("common.save", "Save")}
        </Button>
      </Flex>
      <SensitiveActionDialog request={sensitiveAction} onClose={() => setSensitiveAction(null)} />
    </Flex>
  );
}

function StatusValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <Text size="1" color="gray" className="block">
        {label}
      </Text>
      <Text size="2" weight="medium" className="block break-words">
        {value}
      </Text>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: "text" | "email";
}) {
  return (
    <div>
      <label className="mb-2 block text-sm font-medium">{label}</label>
      <TextField.Root
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

const emptyStatus: CloudflaredStatus = {
  installed: false,
  running: false,
  message: "",
  errorMessage: "",
  logs: [],
  tokenStored: false,
  envTokenPresent: false,
};

function CloudflareTunnelPanel() {
  const { t } = useTranslation();
  const { settings, loading: settingsLoading, error: settingsError } =
    useSettings();
  const [status, setStatus] = React.useState<CloudflaredStatus>(emptyStatus);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [token, setToken] = React.useState("");
  const [showToken, setShowToken] = React.useState(false);
  const [stopDialogOpen, setStopDialogOpen] = React.useState(false);
  const [currentPassword, setCurrentPassword] = React.useState("");
  const [confirmText, setConfirmText] = React.useState("");
  const [sensitiveAction, setSensitiveAction] = React.useState<SensitiveAction | null>(null);

  const refreshStatus = React.useCallback(async (silent = false) => {
    if (!silent) {
      setRefreshing(true);
    }
    try {
      const nextStatus = await getCloudflaredStatus();
      setStatus({
        ...nextStatus,
        logs: Array.isArray(nextStatus.logs) ? nextStatus.logs : [],
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : t(
              "settings.reverse_proxy.fetch_status_failed",
              "Failed to fetch cloudflared status"
            );
      if (!silent) {
        toast.error(message);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  React.useEffect(() => {
    let initial = true;
    return startForegroundPolling(async () => {
      const first = initial;
      initial = false;
      await refreshStatus(!first);
    }, 5000);
  }, [refreshStatus]);

  const withSubmit = async (
    task: () => Promise<CloudflaredStatus>,
    successMessage: string
  ) => {
    setSubmitting(true);
    try {
      const nextStatus = await task();
      setStatus({
        ...nextStatus,
        logs: Array.isArray(nextStatus.logs) ? nextStatus.logs : [],
      });
      setToken("");
      setShowToken(false);
      toast.success(successMessage);
      return nextStatus;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : t("settings.settings_save_failed");
      toast.error(message);
      throw error;
    } finally {
      setSubmitting(false);
    }
  };

  const verifyTunnelChange = (
    operation: "start" | "stop" | "remove-token",
    title: string,
    success: string,
    task: (options: { authorization: string; signal: AbortSignal }) => Promise<CloudflaredStatus>,
  ) => setSensitiveAction({
    action: `cloudflared:${operation}`,
    targets: [],
    title,
    execute: async (authorization, signal) => {
      await withSubmit(() => task({ authorization, signal }), success);
    },
  });

  if (settingsLoading || loading) {
    return <SettingsPageSkeleton />;
  }

  if (settingsError) {
    return <Text color="red">{settingsError}</Text>;
  }

  const disablePasswordDoubleCheck = Boolean(settings.disable_password_login);
  const canStart =
    status.installed && (status.tokenStored || token.trim().length > 0);
  const stopConfirmSatisfied = disablePasswordDoubleCheck
    ? confirmText.trim() === CLOUDFLARED_STOP_CONFIRM_TEXT
    : currentPassword.trim().length > 0;
  const localizedStatusMessage =
    status.message === "cloudflared is not running"
      ? t("settings.reverse_proxy.stopped", "stopped")
      : status.message === "cloudflared is running"
        ? t("settings.reverse_proxy.running", "running")
        : status.message;

  return (
    <Flex direction="column" gap="4">
      <SettingCard
        title={t("settings.reverse_proxy.cloudflare_overview", "运行概览")}
        description={t(
          "settings.reverse_proxy.cloudflare_overview_description",
          "集中查看 cloudflared、Tunnel 与令牌状态，并管理连接。"
        )}
        direction="column"
      >
        <Flex direction="column" gap="4" className="w-full pt-3">
          <div className="grid grid-cols-1 divide-y divide-[var(--gray-a5)] border-y border-[var(--gray-a5)] bg-[var(--color-panel-solid)] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <StatusLine
              label={t(
                "settings.reverse_proxy.cloudflared_label",
                "cloudflared"
              )}
              ok={status.installed}
              okText={t(
                "settings.reverse_proxy.installed",
                "installed"
              )}
              failText={t(
                "settings.reverse_proxy.not_installed",
                "not installed"
              )}
            />
            <StatusLine
              label={t("settings.reverse_proxy.status_label", "status")}
              ok={status.running}
              okText={t("settings.reverse_proxy.running", "running")}
              failText={t("settings.reverse_proxy.stopped", "stopped")}
            />
            <StatusLine
              label={t("settings.reverse_proxy.token_status", "连接令牌")}
              ok={status.tokenStored || status.envTokenPresent}
              okText={t("settings.reverse_proxy.token_ready", "已配置")}
              failText={t("settings.reverse_proxy.token_missing", "未配置")}
            />
          </div>

          {status.binaryPath || status.pid ? (
            <div className="min-w-0 space-y-1 px-1 text-sm leading-6 text-muted-foreground">
              {status.binaryPath ? (
                <p>
                  {t("settings.reverse_proxy.binary_label", "Binary")}:{" "}
                  <code className="break-all text-foreground">{status.binaryPath}</code>
                </p>
              ) : null}
              {status.pid ? <p>PID: {status.pid}</p> : null}
            </div>
          ) : null}

          {status.envTokenPresent ? (
            <Text size="2" color="gray">
              {t(
                "settings.reverse_proxy.env_token_hint",
                "Environment variable `KOMARI_CLOUDFLARED_TOKEN` is present. Komari will try to restore cloudflared automatically on restart."
              )}
            </Text>
          ) : null}

          <div className="border-t border-[var(--gray-a5)] pt-4">
            <label
              className="mb-2 block text-base font-semibold leading-6"
              htmlFor="cloudflareTunnelToken"
            >
              {t(
                "settings.reverse_proxy.cloudflare_token",
                "Cloudflare Tunnel Token"
              )}
            </label>
            <TextField.Root
              id="cloudflareTunnelToken"
              type={showToken ? "text" : "password"}
              value={token}
              placeholder={
                status.tokenStored
                  ? t(
                      "settings.reverse_proxy.cloudflare_token_stored_placeholder",
                      "•••••••••••••••• (stored securely, not returned to the browser)"
                    )
                  : t(
                      "settings.reverse_proxy.cloudflare_token_placeholder",
                      "Paste your Cloudflare Tunnel token"
                    )
              }
              onChange={(event) => {
                setToken(event.target.value);
              }}
              autoComplete="new-password"
              disabled={status.running}
            >
              <TextField.Slot side="right">
                <IconButton
                  type="button"
                  variant="ghost"
                  onClick={() => setShowToken((prev) => !prev)}
                >
                  {showToken ? <EyeOff size={16} /> : <Eye size={16} />}
                </IconButton>
              </TextField.Slot>
            </TextField.Root>
            <div className="mt-3 flex flex-col gap-2">
              <Text size="2" color="gray" className="block leading-6">
                {t(
                  "settings.reverse_proxy.cloudflare_token_help",
                  "The saved token is encrypted on the server side. The frontend only receives whether a token is stored, never the raw token."
                )}
              </Text>
              <Text size="2" color="gray" className="block leading-6">
                <a
                  href="https://github.com/louislam/uptime-kuma/wiki/Reverse-Proxy-with-Cloudflare-Tunnel"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-[var(--accent-11)] underline underline-offset-2"
                >
                  {t("settings.reverse_proxy.token_guide", "查看令牌获取说明")}
                  <ExternalLink size={14} aria-hidden="true" />
                </a>
              </Text>
            </div>
          </div>

          <Flex gap="2" wrap="wrap">
            {!status.running ? (
              <Button
                disabled={submitting || !canStart}
                className="w-full sm:w-auto"
                onClick={() =>
                  verifyTunnelChange(
                    "start",
                    t("settings.reverse_proxy.start_cloudflared", "Start cloudflared"),
                    t(
                      "settings.reverse_proxy.start_success",
                      "cloudflared started"
                    ),
                    (options) => startCloudflared(token.trim(), options),
                  )
                }
              >
                <Play size={16} />
                {t(
                  "settings.reverse_proxy.start_cloudflared",
                  "Start cloudflared"
                )}
              </Button>
            ) : (
              <Button
                color="red"
                disabled={submitting}
                className="w-full sm:w-auto"
                onClick={() => setStopDialogOpen(true)}
              >
                <Square size={16} />
                {t(
                  "settings.reverse_proxy.stop_cloudflared",
                  "Stop cloudflared"
                )}
              </Button>
            )}

            <Button
              variant="soft"
              color="gray"
              disabled={refreshing}
              className="w-full sm:w-auto"
              onClick={() => void refreshStatus()}
            >
              <RefreshCw size={16} className={refreshing ? "animate-spin" : ""} />
              {t("common.refresh", "Refresh")}
            </Button>
            {status.tokenStored && !status.running ? (
              <Button
                variant="soft"
                color="red"
                disabled={submitting}
                className="w-full sm:w-auto"
                onClick={() =>
                  verifyTunnelChange(
                    "remove-token",
                    t("settings.reverse_proxy.remove_token", "Remove the stored token"),
                    t(
                      "settings.reverse_proxy.remove_token_success",
                      "Cloudflare Tunnel token removed"
                    ),
                    removeCloudflaredToken,
                  )
                }
              >
                <Trash2 size={16} />
                {t(
                  "settings.reverse_proxy.remove_token",
                  "Remove the stored token"
                )}
              </Button>
            ) : null}
          </Flex>

          {status.message || status.errorMessage || status.logs.length > 0 ? (
            <div className="border-t border-[var(--gray-a5)] pt-4">
              <h3 className="text-base font-semibold leading-6 text-foreground">
                {t("settings.reverse_proxy.runtime_records", "运行记录")}
              </h3>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                {t(
                  "settings.reverse_proxy.runtime_records_description",
                  "查看最近状态、错误与 cloudflared 输出。"
                )}
              </p>
            </div>
          ) : null}

          {status.message ? (
            <Text size="2" color="gray">
              {t("settings.reverse_proxy.latest_status", "Latest status")}:{" "}
              {localizedStatusMessage}
            </Text>
          ) : null}

          {status.errorMessage ? (
            <div>
              <label className="mb-2 block text-sm font-medium">
                {t(
                  "settings.reverse_proxy.error_message",
                  "Error message"
                )}
              </label>
              <Callout.Root color="red" role="alert">
                <Callout.Text>{status.errorMessage}</Callout.Text>
              </Callout.Root>
            </div>
          ) : null}

          {status.logs.length > 0 ? (
            <div>
              <label className="mb-2 block text-sm font-medium">
                {t("settings.reverse_proxy.recent_logs", "Recent logs")}
              </label>
              <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border border-[var(--gray-a5)] bg-[var(--gray-a2)] p-3 font-mono text-xs leading-5 text-foreground">
                {status.logs.join("\n")}
              </pre>
            </div>
          ) : null}

          {!status.installed ? (
            <Text size="2" color="gray">
              {t(
                "settings.reverse_proxy.install_hint",
                "In non-Docker deployments, install cloudflared manually or set `KOMARI_CLOUDFLARED_BIN` to the cloudflared binary path."
              )}
            </Text>
          ) : null}
        </Flex>
      </SettingCard>

      <Dialog.Root
        open={stopDialogOpen}
        onOpenChange={(open) => {
          setStopDialogOpen(open);
          if (!open) {
            setCurrentPassword("");
            setConfirmText("");
          }
        }}
      >
        <Dialog.Content maxWidth="520px">
          <Dialog.Title>
            {t(
              "settings.reverse_proxy.stop_dialog_title",
              "Stop cloudflared"
            )}
          </Dialog.Title>
          <Dialog.Description>
            {t(
              "settings.reverse_proxy.stop_dialog_description",
              "If you are currently accessing Komari through this tunnel, stopping cloudflared may immediately disconnect your session."
            )}
          </Dialog.Description>

          {!disablePasswordDoubleCheck ? (
            <Flex direction="column" gap="2" className="mt-4">
              <label
                className="text-sm font-medium"
                htmlFor="cloudflaredCurrentPassword"
              >
                {t(
                  "settings.reverse_proxy.current_password",
                  "Current password"
                )}
              </label>
              <TextField.Root
                id="cloudflaredCurrentPassword"
                type="password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
              />
            </Flex>
          ) : (
            <Flex direction="column" gap="2" className="mt-4">
              <label
                className="text-sm font-medium"
                htmlFor="cloudflaredStopConfirmText"
              >
                {t(
                  "settings.reverse_proxy.confirmation_text",
                  "Confirmation text"
                )}
              </label>
              <Text size="2" color="gray">
                {t(
                  "settings.reverse_proxy.confirmation_help",
                  "Password login is disabled. Type `STOP CLOUDFLARED` to confirm."
                )}
              </Text>
              <TextField.Root
                id="cloudflaredStopConfirmText"
                value={confirmText}
                onChange={(event) => setConfirmText(event.target.value)}
                autoComplete="off"
              />
            </Flex>
          )}

          <Flex justify="end" gap="2" className="mt-6">
            <Dialog.Close>
              <Button variant="soft">{t("cancel", "Cancel")}</Button>
            </Dialog.Close>
            <Button
              color="red"
              disabled={submitting || !stopConfirmSatisfied}
              onClick={() => {
                verifyTunnelChange(
                  "stop",
                  t("settings.reverse_proxy.stop_cloudflared", "Stop cloudflared"),
                  t(
                    "settings.reverse_proxy.stop_success",
                    "cloudflared stopped"
                  ),
                  (options) => stopCloudflared(currentPassword, confirmText, options),
                );
                setCurrentPassword("");
                setConfirmText("");
                setStopDialogOpen(false);
              }}
            >
              {t(
                "settings.reverse_proxy.stop_cloudflared",
                "Stop cloudflared"
              )}
            </Button>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>
      <SensitiveActionDialog request={sensitiveAction} onClose={() => setSensitiveAction(null)} />
    </Flex>
  );
}

function StatusLine({
  label,
  ok,
  okText,
  failText,
}: {
  label: string;
  ok: boolean;
  okText: string;
  failText: string;
}) {
  return (
    <div className="min-w-0 px-4 py-3">
      <div className="text-xs leading-5 text-muted-foreground">{label}</div>
      <div className="mt-0.5 flex min-w-0 items-center gap-2">
        <span
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: ok ? "var(--green-9)" : "var(--gray-8)" }}
          aria-hidden="true"
        />
        <strong className="truncate text-sm font-semibold leading-6 text-foreground">
          {ok ? okText : failText}
        </strong>
      </div>
    </div>
  );
}
