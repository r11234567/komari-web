import { BillingButton } from "./NodeBillingButton";
import React, { useState } from "react";
import { TrafficSettingsDialog } from "@/components/admin/TrafficSettingsDialog";
import {
    useNodeDetails,
    type NodeDetail
} from "@/contexts/NodeDetailsContext";
import {
    Flex,
    TextField,
    Button, Text,
    Dialog,
    IconButton,
    TextArea
} from "@radix-ui/themes";
import {
    Pencil, Terminal,
    Trash2Icon
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { isTrafficCountingType, parseTrafficQuota, trafficQuotaInput } from "@/utils/trafficQuota";
import Tips from "@/components/ui/tips";
import {
    SettingCardCollapse,
    SettingCardSelect,
    SettingCardShortTextInput,
    SettingCardSwitch,
} from "@/components/admin/SettingCard";
import { AgentDeploymentDialog } from "@/components/admin/AgentDeploymentDialog";
import { AgentUpgradeDialog } from "@/components/admin/AgentUpgradeDialog";


export const ActionButtons = ({ node }: { node: NodeDetail }) => {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-4">
      <AgentDeploymentDialog agentId={node.uuid} title="配置下发" />
      <AgentUpgradeDialog
        agentId={node.uuid}
        agentName={node.name || node.uuid}
        currentVersion={node.version}
        os={node.os}
        virtualization={node.virtualization}
      />
      <TrafficSettingsDialog uuid={node.uuid} name={node.name} hasQuota={node.traffic_limit > 0 && isTrafficCountingType(node.traffic_limit_type)} trafficLimit={node.traffic_limit} />
      <IconButton
        title={t("terminal.title")}
        variant="ghost"
        onClick={() => {
          window.open(`/terminal?uuid=${node.uuid}`, "_blank");
        }}
      >
        <Terminal size="18" />
      </IconButton>
      <EditButton node={node} />
      <BillingButton node={node} />
      <DeleteButton node={node} />
    </div>
  );
};


function DeleteButton({ node }: { node: NodeDetail }) {
  const { t } = useTranslation();
  const { refresh } = useNodeDetails();
  const [open, setOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const handleDelete = async () => {
    try {
      setDeleting(true);
      const response = await fetch(`/api/admin/client/${node.uuid}/remove`, {
        method: "POST",
      });
      if (!response.ok) {
        const text = await response.text();
        let message = "";
        if (text) {
          try {
            const parsed = JSON.parse(text) as { message?: string };
            if (typeof parsed?.message === "string") message = parsed.message;
          } catch {
            message = text;
          }
        }
        throw new Error(message || `HTTP ${response.status}`);
      }
      toast.success(`Delete ${node.name}`);
      setOpen(false);
      refresh();
    } catch (error) {
      toast.error(
        `Error: ${error instanceof Error ? error.message : String(error)}`
      );
    } finally {
      setDeleting(false);
    }
  };
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger>
        <IconButton variant="ghost" color="red" title={t("common.delete")}>
          <Trash2Icon size="18" />
        </IconButton>
      </Dialog.Trigger>
      <Dialog.Content>
        <Dialog.Title>{t("common.delete")}</Dialog.Title>
        <Dialog.Description>
          {t("common.confirm_delete")}
        </Dialog.Description>
        <Flex justify="end" gap="2" mt="4">
          <Dialog.Trigger>
            <Button variant="soft">{t("common.cancel")}</Button>
          </Dialog.Trigger>
          <Button disabled={deleting} color="red" onClick={handleDelete}>
            {t("common.confirm_delete")}
          </Button>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
  );
}
export function EditNodeDialog({
  node,
  open,
  onOpenChange,
  onRefresh,
  onSaved,
  onSkip,
  saveLabel,
  skipLabel,
  title,
}: {
  node: NodeDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRefresh?: () => void;
  onSaved?: () => void;
  onSkip?: () => void;
  saveLabel?: string;
  skipLabel?: string;
  title?: string;
}) {
  const { t } = useTranslation();
  const nameRef = React.useRef<HTMLInputElement>(null);
  const groupRef = React.useRef<HTMLInputElement>(null);
  const tagsRef = React.useRef<HTMLInputElement>(null);
  const publicRemarkRef = React.useRef<HTMLTextAreaElement>(null);
  const privateRemarkRef = React.useRef<HTMLTextAreaElement>(null);
  const [hidden, setHidden] = useState(false);
  const [saving, setSaving] = useState(false);
  const [trafficLimitText, setTrafficLimitText] = useState("0 GB");
  const [trafficLimitInvalid, setTrafficLimitInvalid] = useState(false);
  const [trafficLimitType, setTrafficLimitType] = useState("");
  const parsedLimit = parseTrafficQuota(trafficLimitText);
  const missingTrafficRule = parsedLimit !== null && parsedLimit > 0 && !trafficLimitType;
  const requiresTrafficRule = missingTrafficRule && parsedLimit !== node.traffic_limit;

  React.useEffect(() => {
    setHidden(Boolean(node.hidden));
    setTrafficLimitText(trafficQuotaInput(node.traffic_limit || 0));
    setTrafficLimitInvalid(false);
    setTrafficLimitType(node.traffic_limit > 0 && isTrafficCountingType(node.traffic_limit_type) ? node.traffic_limit_type : "");
  }, [node.uuid, node.hidden, node.traffic_limit, node.traffic_limit_type]);

  const save = async () => {
    if (parsedLimit === null) { setTrafficLimitInvalid(true); return; }
    if (requiresTrafficRule) return;
    try {
      setSaving(true);
      const response = await fetch(`/api/admin/client/${node.uuid}/edit`, {
        method: "POST",
        body: JSON.stringify({
          name: nameRef.current?.value,
          remark: privateRemarkRef.current?.value,
          public_remark: publicRemarkRef.current?.value,
          group: groupRef.current?.value,
          tags: tagsRef.current?.value,
          hidden,
          traffic_limit: parsedLimit,
          ...(parsedLimit > 0 && trafficLimitType && { traffic_limit_type: trafficLimitType }),
        }),
        headers: {
          "Content-Type": "application/json",
        },
      });
      if (!response.ok) throw new Error(await response.text());
      onRefresh?.();
      toast.success(t("admin.nodeEdit.saveSuccess", "保存成功"));
      if (onSaved) {
        onSaved();
      } else {
        onOpenChange(false);
      }
    } catch (error) {
      console.error("Error updating client:", error);
      toast.error(t("common.saveFailed", "保存失败"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Content>
        <Dialog.Title>{title || t("admin.nodeEdit.editInfo", "编辑信息")}</Dialog.Title>
        <div className="flex flex-col gap-4">
          <div>
            <label className="block mb-1 text-sm font-medium text-muted-foreground">
              {t("admin.nodeEdit.name", "名称")}
            </label>
            <TextField.Root
              key={`name-${node.uuid}`}
              defaultValue={node.name}
              placeholder={t("admin.nodeEdit.namePlaceholder", "请输入名称")}
              ref={nameRef}
            />
          </div>
          {node.token && (
            <div>
              <label className="block mb-1 text-sm font-medium text-muted-foreground">
                {t("admin.nodeEdit.token", "Token 令牌")}
              </label>
              <TextField.Root
                value={node.token}
                placeholder={t("admin.nodeEdit.tokenPlaceholder", "请输入 Token")}
                readOnly
              />
            </div>
          )}
          <div>
            <label className="mb-1 text-sm font-medium text-muted-foreground flex items-center">
              {t("common.tags")}
              <label className="text-muted-foreground ml-1 text-xs self-end">
                {t("common.tagsDescription")}
              </label>
              <Tips>
                <span
                  dangerouslySetInnerHTML={{ __html: t("common.tagsTips") }}
                />
              </Tips>
            </label>
            <TextField.Root key={`tags-${node.uuid}`} defaultValue={node.tags} ref={tagsRef} />
          </div>
          <div>
            <label className="block mb-1 text-sm font-medium text-muted-foreground">
              {t("common.group")}
            </label>
            <TextField.Root key={`group-${node.uuid}`} defaultValue={node.group} ref={groupRef} />
          </div>
          <div>
            <label className="block mb-1 text-sm font-medium text-muted-foreground">
              {t("admin.nodeEdit.remark", "私有备注")}
            </label>
            <TextArea
              key={`remark-${node.uuid}`}
              defaultValue={node.remark}
              ref={privateRemarkRef}
              resize={"vertical"}
              placeholder={t(
                "admin.nodeEdit.remarkPlaceholder",
                "请输入私有备注"
              )}
            />
          </div>
          <div>
            <label className="block mb-1 text-sm font-medium text-muted-foreground">
              {t("admin.nodeEdit.publicRemark", "公开备注")}
            </label>
            <TextArea
              key={`pubremark-${node.uuid}`}
              defaultValue={node.public_remark}
              resize={"vertical"}
              placeholder={t(
                "admin.nodeEdit.publicRemarkPlaceholder",
                "请输入公开备注"
              )}
              ref={publicRemarkRef}
            />
          </div>
          <div>
            <SettingCardSwitch
              title={t("admin.nodeEdit.hidden")}
              description={t("admin.nodeEdit.hidden_description")}
              defaultChecked={hidden}
              onChange={setHidden}
            />
          </div>
          <SettingCardCollapse title={t("admin.nodeEdit.trafficLimit")}>
            <SettingCardSelect
              bordless
              title={t("admin.nodeEdit.trafficLimitType")}
              value={trafficLimitType}
              options={[
                {
                  label: t("admin.nodeEdit.trafficLimitType_sum"),
                  value: "sum",
                },
                {
                  label: t("admin.nodeEdit.trafficLimitType_max"),
                  value: "max",
                },
                {
                  label: t("admin.nodeEdit.trafficLimitType_min"),
                  value: "min",
                },
                {
                  label: t("admin.nodeEdit.trafficLimitType_up"),
                  value: "up",
                },
                {
                  label: t("admin.nodeEdit.trafficLimitType_down"),
                  value: "down",
                },
              ]}
              OnSave={(value) => {
                setTrafficLimitType(value);
              }}
            />
            <SettingCardShortTextInput
              bordless
              title={t("admin.nodeEdit.trafficLimit")}
              description="流量额度：设为 GB/TB 按十进制 GB 显示，设为 GiB/TiB 按二进制 GiB 显示（例如 550 GB、1 TB、550 GiB、1 TiB）。"
              value={trafficLimitText}
              showSaveButton={false}
              onChange={(e) => {
                const text = e.currentTarget.value;
                setTrafficLimitText(text);
                const parsed = parseTrafficQuota(text);
                setTrafficLimitInvalid(parsed === null);
              }}
              onBlur={() => {
                const parsed = parseTrafficQuota(trafficLimitText);
                if (parsed !== null) setTrafficLimitText(trafficQuotaInput(parsed));
              }}
            ></SettingCardShortTextInput>
            {trafficLimitInvalid && <Text size="2" color="red" role="alert">请输入有效流量额度，例如 550 GB 或 512 GiB。</Text>}
            {missingTrafficRule && <Text size="2" color="red" role="alert">{t("admin.nodeEdit.trafficLimitRuleRequired", "请为月度流量限额选择计费规则。")}</Text>}
          </SettingCardCollapse>
        </div>
        <Flex gap="2" justify={"end"} className="mt-4">
          {onSkip && (
            <Button type="button" variant="soft" color="gray" disabled={saving} onClick={onSkip}>
              {skipLabel || t("common.skip", "跳过")}
            </Button>
          )}
          <Button
            type="submit"
            className={onSkip ? "flex-1" : "w-full"}
            disabled={saving || trafficLimitInvalid || requiresTrafficRule}
            onClick={save}
          >
            {saving
              ? t("admin.nodeEdit.waiting", "等待...")
              : (saveLabel || t("common.save", "保存"))}
          </Button>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
  );
}

function EditButton({ node }: { node: NodeDetail }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { refresh } = useNodeDetails();
  return (
    <>
      <IconButton
        variant="ghost"
        title={t("admin.nodeEdit.editInfo", "编辑信息")}
        onClick={() => setOpen(true)}
      >
        <Pencil size="18" />
      </IconButton>
      <EditNodeDialog node={node} open={open} onOpenChange={setOpen} onRefresh={refresh} />
    </>
  );
}
