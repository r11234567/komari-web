import React, { useState } from "react";
import { billingRequest, expiryEditPayload, resetBillingCache, type BillingPolicy } from "@/utils/billing";
import {
    useNodeDetails,
    type NodeDetail
} from "@/contexts/NodeDetailsContext";
import {
    Flex,
    TextField,
    Button, Text,
    Dialog,
    IconButton, Callout
} from "@radix-ui/themes";
import {
    CircleDollarSign
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import Tips from "@/components/ui/tips";
import {
    SettingCardSwitch
} from "@/components/admin/SettingCard";
import { SelectOrInput } from "@/components/ui/select-or-input";


export function BillingNodeDialog({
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
  const [saving, setSaving] = useState(false);
  const [billingCycle, setBillingCycle] = React.useState<string>(
    (node.billing_cycle ?? 0).toString()
  );
  const [autoRenewal, setAutoRenewal] = React.useState<boolean>(
    node.auto_renewal || false
  );
  const [currency, setCurrency] = React.useState<string>(node.currency || "$");

  const [policy, setPolicy] = React.useState<BillingPolicy | null>(null);
  const [expiryLocal, setExpiryLocal] = React.useState("");
  const [expiryZone, setExpiryZone] = React.useState("Asia/Shanghai");
  const [policyError, setPolicyError] = React.useState("");
  React.useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setPolicy(null); setPolicyError("");
    setBillingCycle(String(node.billing_cycle ?? 0)); setCurrency(node.currency || "$"); setAutoRenewal(node.auto_renewal || false);
    void billingRequest<BillingPolicy>(`/api/admin/client/${node.uuid}/billing-policy`, { signal: controller.signal }).then((value) => {
      if (controller.signal.aborted) return;
      setPolicy(value); setExpiryLocal(value.expiry_local_datetime); setExpiryZone(value.expiry_timezone);
    }).catch((error) => { if (!controller.signal.aborted) setPolicyError(String(error)); });
    return () => controller.abort();
  }, [open, node.uuid, node.billing_cycle, node.currency, node.auto_renewal]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      const formData = new FormData(e.target as HTMLFormElement);
      const priceRaw = String(formData.get("price") ?? "").trim() || "0";
      const price = Number(priceRaw);

      if (!Number.isFinite(price) || (price < 0 && price !== -1)) {
        toast.error(t("admin.nodeTable.invalidPrice"));
        return;
      }
      const billingCycleRaw = String(formData.get("billingCycle") ?? "").trim() || "30";
      const billingCycleValue = /^-?\d+$/.test(billingCycleRaw) ? Number(billingCycleRaw) : Number.NaN;
      if (!Number.isSafeInteger(billingCycleValue) || (billingCycleValue < 0 && billingCycleValue !== -1)) {
        toast.error(t("common.invalid_input", "计费周期必须是大于等于 0 的整数，或 -1（一次性）"));
        return;
      }
      if (!policy) throw new Error("账单策略尚未加载");
      const currencyValue = (formData.get("currency") as string) || "$";

      const response = await fetch(`/api/admin/client/${node.uuid}/edit`, {
        method: "POST",
        body: JSON.stringify({
          price,
          billing_cycle: billingCycleValue,
          ...expiryEditPayload(policy, expiryLocal, expiryZone),
          currency: currencyValue,
          auto_renewal: autoRenewal,
        }),
        headers: {
          "Content-Type": "application/json",
        },
      });
      const result = (await response.json().catch(() => null)) as { status?: unknown; message?: unknown } | null;
      if (!response.ok || !result || typeof result !== "object" || result.status !== "success") {
        const message =
          result && typeof result === "object" && typeof result.message === "string" && result.message
            ? result.message
            : `HTTP ${response.status}`;
        throw new Error(message);
      }
      resetBillingCache();
      onRefresh?.();
      if (onSaved) {
        onSaved();
      } else {
        onOpenChange(false);
      }
    } catch (error) {
      toast.error("Failed to save billing information:" + error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Content>
        <Dialog.Title>{title || t("admin.nodeTable.billing", "账单")}</Dialog.Title>
        <form onSubmit={handleSave}>
          <Flex direction="column" gap="2">
            <label className="font-bold">
              <label>{t("admin.nodeTable.price")}</label>
              <label className="text-muted-foreground text-sm ml-1 font-medium">
                {t("admin.nodeTable.priceTips")}
              </label>
            </label>
            <TextField.Root name="price" defaultValue={node.price ?? 0} />

            <label className="font-bold">
              <label>{t("admin.nodeTable.currency", "货币")}</label>
              <label className="text-muted-foreground text-sm ml-1 font-medium">
                {t("admin.nodeTable.currencyTips")}
              </label>
            </label>
            <TextField.Root
              name="currency"
              defaultValue={currency}
              onChange={(e) => setCurrency(e.target.value)}
            />

            <label className="font-bold flex items-center gap-1">
              {t("admin.nodeTable.billingCycle")} <Tips><span dangerouslySetInnerHTML={{ __html: t("admin.nodeTable.billingCycleTips") }}></span></Tips>
            </label>
            <SelectOrInput
            options={[
              { label: t("common.monthly"), value: "30" },
              { label: t("common.quarterly"), value: "92" },
              { label: t("common.semi_annual"), value: "184" },
              { label: t("common.annual"), value: "365" },
              { label: t("common.biennial"), value: "730" },
              { label: t("common.triennial"), value: "1095" },
              { label: t("common.quinquennial"), value: "1825" },
              { label: t("common.once"), value: "-1" },
            ]}
            type="number"
            name="billingCycle"
            value={billingCycle === "0" ? "" : billingCycle}
            onChange={setBillingCycle}
          />

            <Flex gap="2" align="center">
              <label className="font-bold">
                {t("admin.nodeTable.expiredAt")}
              </label>
            </Flex>
            {policyError ? <Callout.Root color="red"><Callout.Text>{policyError}</Callout.Text></Callout.Root> : null}
            <TextField.Root name="expiredAt" type="datetime-local" step="1" value={expiryLocal} disabled={!policy || saving} onChange={(event) => setExpiryLocal(event.target.value)} />
            <TextField.Root aria-label="到期时区" placeholder="Asia/Shanghai" value={expiryZone} disabled={!policy || saving} onChange={(event) => setExpiryZone(event.target.value)} />
            <Text size="1" color="gray">到期时区（IANA，例如 Asia/Shanghai、UTC）。留空到期时间表示长期。</Text>
            <Button type="button" variant="soft" disabled={!policy || saving} onClick={() => setExpiryLocal("")}>{t("admin.nodeTable.setToLongTerm", "设置为长期")}</Button>
            <Flex gap="2" align="center"></Flex>
            <SettingCardSwitch
              title={t("admin.nodeTable.autoRenewal")}
              description={t("admin.nodeTable.autoRenewalDescription")}
              defaultChecked={node.auto_renewal || false}
              onChange={setAutoRenewal}
            />
            <Flex gap="2" justify="end" mt="2">
              {onSkip && (
                <Button type="button" variant="soft" color="gray" disabled={saving} onClick={onSkip}>
                  {skipLabel || t("common.skip", "跳过")}
                </Button>
              )}
              <Button type="submit" className={onSkip ? "flex-1" : "w-full"} disabled={saving || !policy || !expiryZone.trim()}>
                {saveLabel || t("common.save")}
              </Button>
            </Flex>
          </Flex>
        </form>
      </Dialog.Content>
    </Dialog.Root>
  );
}

export function BillingButton({ node }: { node: NodeDetail }) {
  const { t } = useTranslation();
  const { refresh } = useNodeDetails();
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton
        variant="ghost"
        title={t("admin.nodeTable.billing", "账单")}
        onClick={() => setOpen(true)}
      >
        <CircleDollarSign size="18" />
      </IconButton>
      <BillingNodeDialog node={node} open={open} onOpenChange={setOpen} onRefresh={refresh} />
    </>
  );
}
