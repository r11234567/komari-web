import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Callout, Card, Checkbox, Dialog, Flex, Switch, Text } from "@radix-ui/themes";
import { ExecutionTier, type LegacyPluginDataAccess, type PluginPackage } from "@komari/proto/komari/plugin/v1/plugin_pb";
import { connectClients } from "@/api/connect/client";
import SensitiveActionDialog, { type SensitiveAction } from "@/components/SensitiveActionDialog";
import ConfirmActionDialog, { type ConfirmAction } from "@/components/ConfirmActionDialog";
import {
  canEditPackageExecutionTier,
  currentPackageExecutionTier,
  isLegacyV1Package,
  isPackageExecutionTierChanged,
  needsExecutionTierApproval,
  pluginPackageSource,
  pluginPackageTargets,
  pluginPermissionChanges,
} from "@/utils/pluginPackagePolicy";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

interface Props { short?: string; digest?: string; compact?: boolean; refreshKey?: number; onChanged: () => void | Promise<void>; onDataAccessChanged?: () => void | Promise<void> }
const accessFields = ["privateMonitoring", "publicAddresses"] as const;
type AccessField = typeof accessFields[number];
const executionTiers = [
  ExecutionTier.SANDBOX_OFFLINE,
  ExecutionTier.SANDBOX_NETWORK,
  ExecutionTier.HOST_UNSANDBOXED,
] as const;

const executionTierMeta = (tier: ExecutionTier) => {
  switch (tier) {
    case ExecutionTier.SANDBOX_OFFLINE:
      return { color: "green" as const, key: "tier_0" };
    case ExecutionTier.SANDBOX_NETWORK:
      return { color: "orange" as const, key: "tier_1" };
    case ExecutionTier.HOST_UNSANDBOXED:
      return { color: "red" as const, key: "tier_2" };
    default:
      return { color: "gray" as const, key: "unspecified" };
  }
};

export default function PluginPackageManager({ short, digest, compact = false, refreshKey = 0, onChanged, onDataAccessChanged = onChanged }: Props) {
  const { t, i18n } = useTranslation();
  const [reviews, setReviews] = useState<PluginPackage[]>([]);
  const [accessDrafts, setAccessDrafts] = useState<Record<string, LegacyPluginDataAccess>>({});
  const [enableDrafts, setEnableDrafts] = useState<Record<string, boolean>>({});
  const [tierDrafts, setTierDrafts] = useState<Record<string, ExecutionTier>>({});
  const [allReadyDrafts, setAllReadyDrafts] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [action, setAction] = useState<SensitiveAction | null>(null);
  const [confirmation, setConfirmation] = useState<ConfirmAction | null>(null);
  const [open, setOpen] = useState(false);
  const busy = loading || !!action || !!confirmation;
  const reload = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const result = await connectClients.plugin.listPluginPackages({}, { signal });
      if (!signal?.aborted) { setReviews(result.packages); setError(""); }
    } catch (cause) { if (!signal?.aborted) setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { if (!signal?.aborted) setLoading(false); }
  }, []);
  useEffect(() => { const controller = new AbortController(); void reload(controller.signal); return () => controller.abort(); }, [reload, refreshKey]);
  const decide = async (review: PluginPackage, decision: "activate" | "revoke" | "discard") => {
    const draft = accessDrafts[review.digest];
    const available = review.activationDataAccess;
    const defaultTier = currentPackageExecutionTier(review);
    const selectedTier = tierDrafts[review.digest] ?? defaultTier;
    const tierChanged = isPackageExecutionTierChanged(review, selectedTier);
    const needsTierApproval = needsExecutionTierApproval(review);
    const needsActivationOptions = review.status !== "ready" && (review.status !== "approved" || tierChanged || needsTierApproval);
    const enableAllReadyTargets = selectedTier === ExecutionTier.SANDBOX_NETWORK
      ? (allReadyDrafts[review.digest] ?? true)
      : false;
    const activation = decision === "activate" && needsActivationOptions ? {
      enable: review.status === "approved" ? true : (enableDrafts[review.digest] ?? true),
      legacyDataAccess: review.status !== "approved" && available && draft?.revision === available.revision &&
        accessFields.some(field => draft[field] !== available[field]) ? draft : undefined,
      executionTier: selectedTier || ExecutionTier.UNSPECIFIED,
      enableAllReadyTargets,
    } : undefined;
    const input = { shortName: review.plugin!.shortName, digest: review.digest, expectedCurrentDigest: review.currentDigest, action: decision, activation };
    const execute = async (signal: AbortSignal, authorizationToken?: string) => {
      await connectClients.plugin.decidePluginPackage({ ...input, twoFactor: authorizationToken ? { authorizationToken } : undefined }, { signal });
      if (!signal.aborted) {
        setAccessDrafts(drafts => {
          const next = { ...drafts };
          delete next[review.digest];
          return next;
        });
        setEnableDrafts(drafts => {
          const next = { ...drafts };
          delete next[review.digest];
          return next;
        });
        setTierDrafts(drafts => {
          const next = { ...drafts };
          delete next[review.digest];
          return next;
        });
        setAllReadyDrafts(drafts => {
          const next = { ...drafts };
          delete next[review.digest];
          return next;
        });
        await reload(signal);
        await onChanged();
      }
    };
    if (decision !== "activate") {
      setConfirmation({ title: t(`plugin.package_review.${decision}`),
        description: t(`plugin.package_review.confirm_${decision}`, { name: input.shortName, version: review.plugin!.version }),
        label: t(`plugin.package_review.${decision}`), execute });
      return;
    }
    if ((review.status === "ready" || review.status === "approved") && !tierChanged && !needsTierApproval) {
      setLoading(true);
      try { await execute(AbortSignal.timeout(30_000)); }
      catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
      finally { setLoading(false); }
      return;
    }
    setAction({ action: "plugin-package:activate", targets: pluginPackageTargets(review, activation),
      title: t("plugin.package_review.authorize_title", { name: input.shortName, version: review.plugin!.version }),
      execute: (authorizationToken, signal) => execute(signal, authorizationToken) });
  };
  const editDataAccess = (review: PluginPackage, field: AccessField, value: boolean) => {
    const current = review.activationDataAccess ?? review.legacyDataAccess;
    if (!current) return;
    setAccessDrafts(drafts => {
      const prior = drafts[review.digest];
      const base = prior?.revision === current.revision ? prior : current;
      return { ...drafts, [review.digest]: { ...base, [field]: value } };
    });
  };
  const saveDataAccess = (review: PluginPackage, access: LegacyPluginDataAccess) => {
    if (!review.legacyDataAccess || !review.plugin) return;
    const { shortName } = review.plugin;
    if (access.revision !== review.legacyDataAccess.revision) return;
    const changes = accessFields.filter(field => access[field] !== review.legacyDataAccess![field]);
    if (!changes.length) return;
    const granted = changes.filter(field => access[field]);
    const describe = (fields: AccessField[]) => fields.map(field => t(`plugin.package_review.data_access.${field}`)).join(" · ");
    const execute = async (signal: AbortSignal, authorizationToken?: string) => {
      await connectClients.plugin.setLegacyPluginDataAccess({
        shortName, digest: review.digest, access,
        twoFactor: authorizationToken ? { authorizationToken } : undefined,
      }, { signal });
      if (!signal.aborted) {
        setAccessDrafts(drafts => {
          const next = { ...drafts };
          delete next[review.digest];
          return next;
        });
        await reload(signal);
        await onDataAccessChanged();
        toast.success(t("plugin.package_review.data_access.updated", "Plugin data access updated"));
      }
    };
    if (granted.length) {
      setAction({
        action: "plugin-data:set-access",
        targets: [shortName, review.digest, String(access.revision), String(access.privateMonitoring), String(access.publicAddresses)],
        title: t("plugin.package_review.data_access.authorize", { name: shortName, capability: describe(granted) }),
        execute: (token, signal) => execute(signal, token),
      });
      return;
    }
    setConfirmation({
      title: t("plugin.package_review.data_access.revoke", { name: shortName, capability: describe(changes) }),
      description: t("plugin.package_review.data_access.package_scope"),
      label: t("plugin.package_review.revoke"),
      execute: (signal) => execute(signal),
    });
  };
  const visible = reviews.filter(review => review.plugin && (!short || review.plugin.shortName === short) &&
    (!digest || review.digest === digest));
  const removable = visible.filter(review => review.digest !== review.currentDigest &&
    (review.status === "retained" || review.status === "revoked" || review.status === "ready" && review.approvedAtUnix > 0n));
  const selectedDigests = removable.map(review => review.digest).filter(digest => selected.includes(digest));
  const discardSelected = () => {
    const count = selectedDigests.length;
    setConfirmation({
      title: t("plugin.package_review.discard_selected", "Discard selected versions"),
      description: t("plugin.package_review.confirm_discard_selected", "Remove {{count}} old package versions?", { count }),
      label: t("plugin.package_review.discard"),
      execute: async (signal) => {
        await connectClients.plugin.discardPluginPackages({ digests: selectedDigests }, { signal });
        if (!signal.aborted) {
          setSelected([]);
          await reload(signal);
          await onChanged();
        }
      },
    });
  };
  const content = <Flex direction="column" gap="2">
    <Flex justify="end" gap="2" wrap="wrap">
      {compact && removable.length > 0 && <>
        <Button size="1" variant="soft" disabled={busy} onClick={() => setSelected(selectedDigests.length === removable.length ? [] : removable.map(review => review.digest))}>
          {selectedDigests.length === removable.length ? t("plugin.package_review.clear_selection", "Clear selection") : t("plugin.package_review.select_old", "Select old versions")}
        </Button>
        <Button size="1" color="red" variant="soft" disabled={busy || !selectedDigests.length} onClick={discardSelected}>
          {t("plugin.package_review.discard_selected", "Discard selected versions")}{selectedDigests.length > 0 && ` (${selectedDigests.length})`}
        </Button>
      </>}
      <Button size="1" variant="ghost" disabled={busy} onClick={() => void reload()}>{t("common.refresh")}</Button>
    </Flex>
    {error && <Text role="alert" size="2" color="red">{error}</Text>}
    {!loading && !visible.length && <Text size="2" color="gray">{t("plugin.package_review.empty")}</Text>}
    <div style={{ maxHeight: "min(65vh, 600px)", overflowY: "auto", paddingRight: "4px" }}>
      <Flex direction="column" gap="2">
        {visible.map(review => {
        const current = reviews.find(item => item.plugin?.shortName === review.plugin!.shortName && item.digest === review.currentDigest);
        const changes = pluginPermissionChanges(current?.plugin?.permissions, review.plugin?.permissions);
        const source = pluginPackageSource(review.source);
        const draft = accessDrafts[review.digest];
        const baseAccess = review.activationDataAccess ?? review.legacyDataAccess;
        const activeDraft = draft?.revision === baseAccess?.revision ? draft : undefined;
        const access = activeDraft ?? baseAccess;
        const needsTierApproval = needsExecutionTierApproval(review);
        const needsApproval = (review.status !== "ready" && review.status !== "approved") || needsTierApproval;
        const isLegacyV1 = isLegacyV1Package(review);
        const currentTier = currentPackageExecutionTier(review);
        const activeTier = tierDrafts[review.digest] ?? currentTier;
        const canEditTier = canEditPackageExecutionTier(review);
        const tierChanged = isPackageExecutionTierChanged(review, activeTier);
        const statusKey = ["pending", "ready", "approved", "retained", "installed", "revoked"].includes(review.status) ? review.status : "unknown";
        const date = (seconds: bigint) => new Date(Number(seconds) * 1000).toLocaleString(i18n.resolvedLanguage);
        return <Card key={review.digest} size="1" style={{ flexShrink: 0 }}><Flex direction="column" gap="2">
          <Flex gap="2" align="center" wrap="wrap">
            {compact && removable.includes(review) && <Checkbox
              aria-label={`${review.plugin!.shortName} ${review.plugin!.version}`}
              checked={selectedDigests.includes(review.digest)} disabled={busy}
              onCheckedChange={checked => setSelected(current => checked === true ? [...current, review.digest] : current.filter(digest => digest !== review.digest))}
            />}
            <Text size="2" weight="bold" style={{ overflowWrap: "anywhere" }}>{review.plugin!.shortName}</Text>
            <Text size="1" color="gray">{current && current.plugin!.version !== review.plugin!.version ? `${current.plugin!.version} → ` : ""}{review.plugin!.version}</Text>
            <Badge color={review.status === "approved" ? "green" : review.revoked ? "red" : "orange"}>{t(`plugin.package_review.status.${statusKey}`)}</Badge>
          </Flex>
          <details open={short && needsApproval ? true : undefined} style={{ fontSize: "var(--font-size-1)" }}><summary>{t("plugin.package_review.details")}</summary><Flex direction="column" gap="2" mt="2">
            <Text size="1" style={{ overflowWrap: "anywhere" }}>SHA-256: {review.digest}</Text>
            <Text size="1" style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>{t("plugin.package_review.source")}: {t(`plugin.package_review.sources.${source.kind}`)}{source.detail && ` · ${source.detail}`}</Text>
            <Text size="1">{t("plugin.package_review.created")}: {date(review.createdAtUnix)}</Text>
            {review.approvedAtUnix > 0n && <Text size="1" style={{ overflowWrap: "anywhere" }}>{t("plugin.package_review.approved")}: {date(review.approvedAtUnix)} · {review.approvedBy}</Text>}
            <Text size="1" weight="medium">{t("plugin.package_review.permissions")}</Text>
            {changes.map(item => {
              const value = (raw: string) => raw === "true" ? t("plugin.package_review.allowed") : raw === "false" ? t("plugin.package_review.denied") : raw;
              return <Text key={item.field} size="1" color={item.changed ? "orange" : "gray"}>{t(`plugin.package_review.capabilities.${item.field}`)}: {review.currentDigest && !current ? t("common.unknown") : value(item.before)} → {value(item.after)}</Text>;
            })}
            {(review.plugin?.agentTasks?.length || review.plugin?.legacyAgentTasks?.length || review.plugin?.agentExports?.length) ? <Flex direction="column" gap="1">
              {!!review.plugin?.agentTasks?.length && <Flex gap="1" wrap="wrap" align="center">
                <Text size="1" color="gray">{t("plugin.package_review.agent_tasks", "Agent tasks")}:</Text>
                {review.plugin.agentTasks.map(task => <Badge key={task} size="1" variant="soft">{task}</Badge>)}
              </Flex>}
              {!!review.plugin?.legacyAgentTasks?.length && <Flex gap="1" wrap="wrap" align="center">
                <Text size="1" color="gray">{t("plugin.package_review.legacy_agent_tasks", "Legacy Agent tasks")}:</Text>
                {review.plugin.legacyAgentTasks.map(task => <Badge key={task} size="1" color="orange" variant="soft">{task}</Badge>)}
              </Flex>}
              {!!review.plugin?.agentExports?.length && <Flex gap="1" wrap="wrap" align="center">
                <Text size="1" color="gray">{t("plugin.package_review.agent_exports", "Agent exports")}:</Text>
                {review.plugin.agentExports.map(name => <Badge key={name} size="1" variant="outline">{name}</Badge>)}
              </Flex>}
            </Flex> : null}
            {review.plugin?.requiresSplitPublicOrigin && <Text size="1" color="orange">
              {t("plugin.split_origin_required", "Some declared features require split public origin mode (KOMARI_PANEL_LISTEN): {{caps}}", {
                caps: review.plugin.splitOriginCapabilities.join(", "),
              })}
            </Text>}
            <Text size="1" color="gray">{t("plugin.package_review.defaults")}</Text>
          </Flex></details>
          {(review.recommendedExecutionTier !== ExecutionTier.UNSPECIFIED || review.approvedExecutionTier !== ExecutionTier.UNSPECIFIED) && (() => {
            const recommended = review.recommendedExecutionTier;
            const approvedTier = review.approvedExecutionTier;
            const activeMeta = executionTierMeta(activeTier);
            const recMeta = executionTierMeta(recommended);
            return <Flex direction="column" gap="2">
              <Flex gap="2" align="center" wrap="wrap">
                <Text size="1" weight="medium">{t("plugin.package_review.execution_tier.title", "Execution tier")}:</Text>
                {recommended !== ExecutionTier.UNSPECIFIED && <Badge size="1" color={recMeta.color} variant="soft">
                  {t("plugin.package_review.execution_tier.recommended", "Recommended")}: {t(`plugin.package_review.execution_tier.${recMeta.key}`)}
                </Badge>}
                {!needsApproval && approvedTier !== ExecutionTier.UNSPECIFIED && <Badge size="1" color={activeMeta.color}>
                  {t(`plugin.package_review.execution_tier.${activeMeta.key}`)}
                </Badge>}
              </Flex>
              {canEditTier && <Flex gap="1" wrap="wrap">
                {executionTiers.map(tier => {
                  const meta = executionTierMeta(tier);
                  const chosen = activeTier === tier;
                  return <Button key={tier} type="button" size="1" variant={chosen ? "solid" : "soft"} color={meta.color} disabled={busy}
                    onClick={() => setTierDrafts(drafts => ({ ...drafts, [review.digest]: tier }))}>
                    {t(`plugin.package_review.execution_tier.${meta.key}`)}
                  </Button>;
                })}
              </Flex>}
              {!isLegacyV1 && <Text size="1" color="gray">
                {t("plugin.package_review.execution_tier.v2_fixed_tier", "Execution tier is declared by this V2 plugin manifest.")}
              </Text>}
              {tierChanged && <Text size="1" color="orange">
                {t("plugin.package_review.execution_tier.update_tier_hint", "Changing execution tier clears existing node selections; re-select nodes in Targets after saving.")}
              </Text>}
              {(needsApproval || tierChanged) && activeTier === ExecutionTier.SANDBOX_NETWORK && <>
                <Callout.Root color="orange" size="1">
                  <Callout.Text>{t("plugin.package_review.execution_tier.tier_1_notice", "Sandboxed outbound HTTP/HTTPS only (ports 80/443, rate-limited, private/metadata IPs blocked). Covered automatically unless opted out on a node via deny-sandbox-egress.")}</Callout.Text>
                </Callout.Root>
                <Flex asChild align="center" gap="2">
                  <label>
                    <Checkbox checked={allReadyDrafts[review.digest] ?? true} disabled={busy}
                      onCheckedChange={checked => setAllReadyDrafts(drafts => ({ ...drafts, [review.digest]: checked === true }))} />
                    <Text size="2">{t("plugin.package_review.execution_tier.enable_all_ready_targets", "Enable on all ready sandbox nodes in this same approval (Auto)")}</Text>
                  </label>
                </Flex>
              </>}
              {activeTier === ExecutionTier.HOST_UNSANDBOXED && <Callout.Root color="red" size="1">
                <Callout.Text>{t("plugin.package_review.execution_tier.tier_2_warning", "HIGH RISK: Commands run directly on the host without sandboxing. Every node requires root-authenticated SSH approval pinned to this exact SHA-256, and upgrades will not inherit approval.")}</Callout.Text>
              </Callout.Root>}
            </Flex>;
          })()}
          {access && (review.activationDataAccess || compact) && <Flex direction="column" gap="2">
            <Text size="1" color="gray">{t("plugin.package_review.data_access.package_scope")}</Text>
            {accessFields.map(field => (
              <Flex key={field} asChild align="center" gap="2">
                <label>
                  <Switch size="1" checked={access[field]} disabled={busy}
                    onCheckedChange={checked => editDataAccess(review, field, checked)} />
                  <Text size="2">{t(`plugin.package_review.data_access.${field}`)}</Text>
                </label>
              </Flex>
            ))}
            {!review.activationDataAccess && <Flex>
              <Button size="1" variant="soft" disabled={busy || !activeDraft || !accessFields.some(field => access[field] !== review.legacyDataAccess?.[field])}
                onClick={() => saveDataAccess(review, access)}>{t("common.save")}</Button>
            </Flex>}
          </Flex>}
          {needsApproval && <Flex asChild align="center" gap="2">
            <label>
              <Checkbox checked={enableDrafts[review.digest] ?? true} disabled={busy}
                onCheckedChange={checked => setEnableDrafts(drafts => ({ ...drafts, [review.digest]: checked === true }))} />
              <Text size="2">{t("plugin.package_review.enable_after_approval", "Enable immediately after approval")}</Text>
            </label>
          </Flex>}
          <Flex gap="2" wrap="wrap">
            {review.status !== "approved" && <Button size="1" disabled={busy} onClick={() => void decide(review, "activate")}>{t(review.status === "ready" ? "plugin.package_review.apply_update" : "plugin.package_review.activate")}</Button>}
            {review.status === "approved" && (tierChanged || needsTierApproval) && <Button size="1" disabled={busy} onClick={() => void decide(review, "activate")}>{t("plugin.package_review.execution_tier.update_tier", "Verify 2FA and update execution tier")}</Button>}
            {!review.revoked && <Button size="1" color="red" variant="soft" disabled={busy} onClick={() => void decide(review, "revoke")}>{t("plugin.package_review.revoke")}</Button>}
            {review.digest !== review.currentDigest && <Button size="1" color="gray" variant="soft" disabled={busy} onClick={() => void decide(review, "discard")}>{t("plugin.package_review.discard")}</Button>}
          </Flex>
        </Flex></Card>;
        })}
      </Flex>
    </div>
    <SensitiveActionDialog request={action} onClose={() => setAction(null)} />
    <ConfirmActionDialog request={confirmation} onClose={() => setConfirmation(null)} />
  </Flex>;
  if (!compact) return content;
  const pending = visible.filter(review => review.status === "pending" || review.status === "installed" || needsExecutionTierApproval(review)).length;
  return <Dialog.Root open={open} onOpenChange={setOpen}><Dialog.Trigger><Button variant="soft" color={pending ? "orange" : undefined}>{t("plugin.package_review.history")}{pending > 0 && <Badge color="orange">{pending}</Badge>}</Button></Dialog.Trigger><Dialog.Content maxWidth="620px" size="3"><Dialog.Title>{t("plugin.package_review.title")}</Dialog.Title><Dialog.Description size="2">{t("plugin.package_review.description")}</Dialog.Description>{content}<Flex justify="end" mt="3"><Dialog.Close><Button size="2" variant="soft">{t("common.close")}</Button></Dialog.Close></Flex></Dialog.Content></Dialog.Root>;
}

export function PluginPackageApprovalDialog({ short, digest, onClose, onChanged }: { short: string | null; digest?: string; onClose: () => void; onChanged: () => void | Promise<void> }) {
  const { t } = useTranslation();
  return <Dialog.Root open={!!short} onOpenChange={open => { if (!open) onClose(); }}><Dialog.Content maxWidth="620px" size="3"><Dialog.Title>{t("plugin.package_review.title")}</Dialog.Title><Dialog.Description size="2">{t("plugin.package_review.description")}</Dialog.Description>{short && <PluginPackageManager short={short} digest={digest} onChanged={async () => { await onChanged(); onClose(); }} onDataAccessChanged={onChanged} />}<Flex justify="end" mt="3"><Dialog.Close><Button size="2" variant="soft">{t("common.close")}</Button></Dialog.Close></Flex></Dialog.Content></Dialog.Root>;
}
