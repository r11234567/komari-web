import React from "react";
import { Badge, Button, Callout, Dialog, Flex, IconButton, Text, TextField } from "@radix-ui/themes";
import { ArrowUpCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import SensitiveActionDialog, { type SensitiveAction } from "@/components/SensitiveActionDialog";
import { credentialHeader } from "@/utils/credentialHeader";
import { restCredentialResource } from "@/utils/credentialAction";

type UpgradeIntent = {
  agent_id: string;
  target_version: string;
  issued_at: string;
  expires_at: string;
  algorithm?: string;
};

type UpgradeListResponse = {
  intents: UpgradeIntent[];
  latest_version?: string;
  latest_checked_at?: string;
};

export function AgentUpgradeDialog({
  agentId,
  agentName,
  currentVersion,
}: {
  agentId: string;
  agentName: string;
  currentVersion?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [latestVersion, setLatestVersion] = React.useState("");
  const [targetVersion, setTargetVersion] = React.useState("");
  const [pending, setPending] = React.useState<UpgradeIntent | null>(null);
  const [action, setAction] = React.useState<SensitiveAction | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/agent-upgrades", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const payload = (await response.json()) as { data?: UpgradeListResponse };
      const data = payload.data;
      const found = data?.intents?.find((item) => item.agent_id === agentId) ?? null;
      setPending(found);
      const latest = data?.latest_version ?? "";
      setLatestVersion(latest);
      setTargetVersion((current) => current || found?.target_version || latest);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, [agentId]);

  React.useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const schedule = () => {
    const version = targetVersion.trim();
    if (!version) return;
    setAction({
      action: "agent:upgrade",
      targets: [agentId, version],
      resource: restCredentialResource("POST", "/api/admin/agent-upgrades"),
      title: t("agent_upgrade.confirm_title", "下发签名升级指令"),
      execute: async (token, signal) => {
        setBusy(true);
        try {
          const response = await fetch("/api/admin/agent-upgrades", {
            method: "POST",
            credentials: "same-origin",
            signal,
            headers: {
              "Content-Type": "application/json",
              ...(token ? { [credentialHeader]: token } : {}),
            },
            body: JSON.stringify({
              agent_ids: [agentId],
              target_version: version,
            }),
          });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) {
            throw new Error(payload?.message || `HTTP ${response.status}`);
          }
          toast.success(t("agent_upgrade.scheduled", "已签发升级指令，等待 komari-host 拉取执行"));
          await load();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const cancel = async () => {
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/agent-upgrades/${encodeURIComponent(agentId)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.message || `HTTP ${response.status}`);
      }
      toast.success(t("agent_upgrade.cancelled", "已取消待执行的升级指令"));
      setPending(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger>
          <IconButton variant="ghost" title={t("agent_upgrade.title", "签名升级")}>
            <ArrowUpCircle size="18" />
          </IconButton>
        </Dialog.Trigger>
        <Dialog.Content maxWidth="500px">
          <Dialog.Title>{t("agent_upgrade.title", "签名升级")} · {agentName}</Dialog.Title>
          <Dialog.Description>
            {t("agent_upgrade.description", "签发一个 24 小时有效的升级指令。已安装 komari-host 的 Linux systemd 节点会在约 10 分钟内自动拉取、验签并原子替换回滚。")}
          </Dialog.Description>
          <Flex direction="column" gap="3" mt="4">
            <Flex align="center" gap="2" wrap="wrap">
              <Text size="2" color="gray">{t("agent_upgrade.current_version", "当前版本")}:</Text>
              <Badge variant="soft">{currentVersion || "unknown"}</Badge>
              {latestVersion && (
                <>
                  <Text size="2" color="gray">{t("agent_upgrade.latest_version", "最新版本")}:</Text>
                  <Badge color="green" variant="soft">{latestVersion}</Badge>
                </>
              )}
            </Flex>
            {pending && (
              <Callout.Root color="amber" size="1">
                <Callout.Text>
                  {t("agent_upgrade.pending", "已下发目标版本 {{version}}（过期时间：{{expires}}）", {
                    version: pending.target_version,
                    expires: new Date(pending.expires_at).toLocaleString(),
                  })}
                </Callout.Text>
              </Callout.Root>
            )}
            <label className="block space-y-1">
              <Text as="span" size="2" weight="medium">{t("agent_upgrade.target_version", "目标发布标签")}</Text>
              <TextField.Root
                value={targetVersion}
                placeholder="v2.4.11"
                disabled={loading || busy}
                onChange={(event) => setTargetVersion(event.target.value)}
              />
            </label>
            <Callout.Root size="1" color="gray">
              <Callout.Text>
                {t("agent_upgrade.manual_hint", "如需立即生效，可在目标机器执行：")}
                <code className="block mt-1 text-xs break-all">
                  sudo komari-host sync-panel-upgrade --manifest /etc/komari/services/&lt;service&gt;.json
                </code>
              </Callout.Text>
            </Callout.Root>
            <Flex justify="end" gap="2" wrap="wrap">
              {pending && (
                <Button variant="soft" color="red" disabled={busy || loading} onClick={() => void cancel()}>
                  {t("agent_upgrade.cancel", "取消升级")}
                </Button>
              )}
              <Dialog.Close>
                <Button variant="soft" color="gray">{t("common.cancel")}</Button>
              </Dialog.Close>
              <Button disabled={busy || loading || !targetVersion.trim()} onClick={schedule}>
                {t("agent_upgrade.schedule", "下发升级")}
              </Button>
            </Flex>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>
      <SensitiveActionDialog request={action} onClose={() => setAction(null)} />
    </>
  );
}
