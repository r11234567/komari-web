import { useEffect, useState } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import { Badge, Button, Callout, Checkbox, Dialog, Flex, ScrollArea, Text } from "@radix-ui/themes";
import { Availability, TargetMode, type GetPluginJobTargetsResponse, type PluginJobTarget } from "@komari/proto/komari/pluginjob/v1/pluginjob_pb";
import { useTranslation } from "react-i18next";
import { connectClients } from "@/api/connect/client";
import SensitiveActionDialog, { type SensitiveAction } from "@/components/SensitiveActionDialog";
import PluginJobTargetPreparation, { PluginJobTargetStatus } from "./PluginJobTargetPreparation";

const isReady = (target: PluginJobTarget) =>
  target.tasks.length > 0 && target.tasks.every(task => task.availability === Availability.READY && task.locallyApproved);

const MAX_TARGETS = 128;

export function PluginJobTargets({ short }: { short: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<GetPluginJobTargetsResponse | null>(null);
  const [readError, setReadError] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const [approval, setApproval] = useState<SensitiveAction | null>(null);
  const [draft, setDraft] = useState<{ scope: string; ids: string[] }>();
  const [modeDraft, setModeDraft] = useState<{ scope: string; mode: TargetMode }>();
  const [priorDraftIds, setPriorDraftIds] = useState<string[]>([]);
  const [showPreparation, setShowPreparation] = useState(false);
  const [expandedPausedId, setExpandedPausedId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    let fallback = false;
    const accept = (response: GetPluginJobTargetsResponse) => {
      if (signal.aborted) return;
      setSnapshot(response);
      setReadError("");
      setLoading(false);
    };
    const read = async () => {
      let retryMs = 1000;
      try {
        if (fallback) {
          retryMs = 2500;
          accept(await connectClients.pluginJob.getPluginJobTargets({ pluginId: short }, { signal, timeoutMs: 8000 }));
        } else {
          const stream = connectClients.pluginJob.watchPluginJobTargets({ pluginId: short }, { signal, timeoutMs: 125_000 });
          for await (const { snapshot } of stream) {
            if (snapshot) accept(snapshot);
          }
        }
      } catch (cause) {
        if (signal.aborted) return;
        const code = ConnectError.from(cause).code;
        if (!fallback && code === Code.Unimplemented) {
          fallback = true;
          retryMs = 0;
        } else if (fallback || code !== Code.DeadlineExceeded) {
          setReadError(cause instanceof Error ? cause.message : String(cause));
          setLoading(false);
        }
      }
      if (!signal.aborted) timer = window.setTimeout(() => void read(), retryMs);
    };
    setLoading(true);
    void read();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, short, revision]);

  const packageDigest = snapshot?.packageSha256 ?? "";
  useEffect(() => {
    if (!open || !packageDigest) {
      setPriorDraftIds([]);
      return;
    }
    const controller = new AbortController();
    void fetch(`/api/admin/plugin-target-draft/${encodeURIComponent(short)}?digest=${encodeURIComponent(packageDigest)}`, {
      credentials: "same-origin",
      signal: controller.signal,
    })
      .then(async res => res.ok ? await res.json() as { agentIds?: unknown } : null)
      .then(data => {
        if (!controller.signal.aborted && Array.isArray(data?.agentIds)) {
          setPriorDraftIds(data.agentIds.filter((id): id is string => typeof id === "string"));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setPriorDraftIds([]);
      });
    return () => controller.abort();
  }, [open, short, packageDigest]);

  const enabled = snapshot?.targets.filter(target => target.selected) ?? [];
  const eligible = snapshot?.targets.filter(target => !target.selected && isReady(target)) ?? [];
  const unavailableUnselected = snapshot?.targets.filter(target => !target.selected && !isReady(target)) ?? [];
  const readyTargets = snapshot?.targets.filter(isReady) ?? [];
  const unavailableAll = snapshot?.targets.filter(target => !isReady(target)) ?? [];
  const scope = snapshot ? `${short}:${snapshot.packageSha256}:${snapshot.revision}` : "";
  const isTier0 = snapshot?.executionTier === 1;
  const isTier1 = snapshot?.executionTier === 2;
  const allowAllReady = isTier0 || isTier1;
  const currentMode = snapshot ? (snapshot.targetMode || TargetMode.EXPLICIT) : TargetMode.EXPLICIT;
  const mode = allowAllReady
    ? (modeDraft?.scope === scope ? modeDraft.mode : currentMode)
    : TargetMode.EXPLICIT;
  const preparationTargets = mode === TargetMode.ALL_READY ? unavailableAll : unavailableUnselected;
  const selected = draft && draft.scope === scope ? draft.ids : enabled.map(target => target.agentId);
  const selectedIDs = new Set(selected);
  const additions = eligible.filter(target => selectedIDs.has(target.agentId));
  const reusableEligibleIds = eligible
    .filter(target => priorDraftIds.includes(target.agentId) && !selectedIDs.has(target.agentId))
    .map(target => target.agentId);
  const agentIds = [...enabled.filter(target => selectedIDs.has(target.agentId)), ...additions].map(target => target.agentId).sort();
  const modeChanged = !!snapshot && mode !== currentMode;
  const targetsChanged = mode === TargetMode.EXPLICIT && (additions.length > 0 || enabled.some(target => !selectedIDs.has(target.agentId)));
  const changed = modeChanged || targetsChanged;
  const effectiveAgentIds = mode === TargetMode.ALL_READY ? [] : agentIds;
  const selectionUnavailable = mode === TargetMode.EXPLICIT && agentIds.length !== selectedIDs.size;
  const busy = loading || saving || !!approval || !!readError;

  const toggle = (id: string, checked: boolean) => {
    setDraft(current => {
      const ids = current?.scope === scope ? current.ids : enabled.map(target => target.agentId);
      return { scope, ids: checked ? [...new Set([...ids, id])] : ids.filter(selectedId => selectedId !== id) };
    });
  };

  const renderTarget = (node: PluginJobTarget) => {
    const checked = selectedIDs.has(node.agentId);
    const paused = node.selected && !isReady(node);
    const pausedExpanded = paused && expandedPausedId === node.agentId;
    return <Flex key={node.agentId} direction="column" gap="1">
      <Flex asChild align="start" gap="2">
        <label>
          <Checkbox checked={checked} disabled={busy || (!checked && agentIds.length >= MAX_TARGETS)}
            onCheckedChange={value => toggle(node.agentId, value === true)} />
          <Flex direction="column" gap="1">
            <Text size="2">{node.name || node.agentId}</Text>
            {node.selected && (isReady(node)
              ? <Badge color="green">{t("plugin.agent_targets.active", "Active")}</Badge>
              : <Flex align="center" gap="2" wrap="wrap">
                <Text size="1" color="gray">{t("plugin.agent_targets.paused", "Paused")} · <PluginJobTargetStatus target={node} /></Text>
                <Button type="button" size="1" variant="ghost" onClick={event => {
                  event.preventDefault();
                  setExpandedPausedId(current => current === node.agentId ? null : node.agentId);
                }}>{pausedExpanded
                  ? t("plugin.agent_targets.hide_commands", "Hide commands")
                  : t("plugin.agent_targets.show_commands", "Setup commands")}</Button>
              </Flex>)}
          </Flex>
        </label>
      </Flex>
      {snapshot && pausedExpanded && <PluginJobTargetPreparation
        key={`paused-${snapshot.packageSha256}-${node.agentId}`}
        short={short}
        digest={snapshot.packageSha256}
        unavailable={[node]}
        focusedAgentId={node.agentId}
      />}
    </Flex>;
  };

  const save = async () => {
    if (!snapshot || !changed || selectionUnavailable || busy) return;
    setError("");
    const execute = async (signal: AbortSignal, authorizationToken?: string) => {
      try {
        await connectClients.pluginJob.setPluginJobTargets({
          pluginId: short,
          packageSha256: snapshot.packageSha256,
          agentIds: effectiveAgentIds,
          targetMode: mode,
          expectedRevision: snapshot.revision,
          twoFactor: authorizationToken ? { authorizationToken } : undefined,
        }, { signal, timeoutMs: 15000 });
        setDraft(undefined);
        setModeDraft(undefined);
      } finally {
        setLoading(true);
        setRevision(current => current + 1);
      }
    };
    const needs2FA = !isTier0 && (
      (mode === TargetMode.ALL_READY && modeChanged) ||
      (mode === TargetMode.EXPLICIT && currentMode !== TargetMode.ALL_READY && additions.length > 0)
    );
    if (needs2FA) {
      const approvalTargets = mode === TargetMode.ALL_READY
        ? [short, snapshot.packageSha256, String(snapshot.revision), "mode:all-ready"]
        : [short, snapshot.packageSha256, String(snapshot.revision), ...effectiveAgentIds];
      setApproval({
        action: "plugin-job:set-targets",
        targets: approvalTargets,
        title: t("plugin.agent_targets.authorize_selection", "Verify and save Agent selection"),
        execute: (token, signal) => execute(signal, token),
      });
      return;
    }
    setSaving(true);
    try {
      await execute(AbortSignal.timeout(15000));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  return <>
    <Dialog.Root open={open} onOpenChange={(next) => {
      if (next) {
        setDraft(undefined);
        setModeDraft(undefined);
        setShowPreparation(false);
        setExpandedPausedId(null);
        setSnapshot(null);
        setLoading(true);
        setError("");
        setReadError("");
      }
      setOpen(next);
    }}>
      <Dialog.Trigger>
        <Button variant="soft">{t("plugin.agent_targets.button", "Agent targets")}</Button>
      </Dialog.Trigger>
      <Dialog.Content maxWidth="620px" style={{ display: "flex", flexDirection: "column", maxHeight: "85vh" }}>
        <Dialog.Title>{t("plugin.agent_targets.title", "Plugin Agent targets")}</Dialog.Title>
        <Dialog.Description size="2">
          {t("plugin.agent_targets.description", "Select the eligible nodes to enable, then verify once to save. Enabled nodes pause when a required capability is lost.")}
        </Dialog.Description>
        <Flex direction="column" gap="3" mt="4" style={{ flex: 1, minHeight: 0 }}>
          {snapshot?.executionTier === 3 && <Callout.Root color="red" size="1">
            <Callout.Text>{t("plugin.agent_targets.host_exec_warning", "HIGH RISK: host.exec executes unsandboxed commands directly on the node and requires exact SHA-256 root authorization.")}</Callout.Text>
          </Callout.Root>}
          {(error || readError) && <Text color="red" size="2" role="alert">{error || readError}</Text>}
          {snapshot && selectionUnavailable && <Flex direction="column" gap="1" align="start">
            <Text color="orange" size="2" role="status">
              {t("plugin.agent_targets.selection_unavailable", "Some checked nodes are no longer available. Clear them to continue.")}
            </Text>
            <Button variant="soft" size="1" disabled={busy} onClick={() => setDraft({ scope, ids: agentIds })}>
              {t("plugin.agent_targets.clear_unavailable", "Clear unavailable selections")}
            </Button>
          </Flex>}
          {snapshot && <>
            {allowAllReady && <Flex direction="column" gap="2" style={{ flexShrink: 0 }}>
              <Flex gap="2" wrap="wrap">
                <Button
                  type="button"
                  size="1"
                  variant={mode === TargetMode.ALL_READY ? "solid" : "soft"}
                  disabled={busy}
                  onClick={() => setModeDraft({ scope, mode: TargetMode.ALL_READY })}
                >
                  {t("plugin.agent_targets.mode_all_ready", "All ready nodes (Auto)")}
                </Button>
                <Button
                  type="button"
                  size="1"
                  variant={mode === TargetMode.EXPLICIT ? "solid" : "soft"}
                  disabled={busy}
                  onClick={() => {
                    if (currentMode === TargetMode.ALL_READY && draft?.scope !== scope) {
                      setDraft({ scope, ids: readyTargets.map(target => target.agentId).slice(0, MAX_TARGETS) });
                    }
                    setModeDraft({ scope, mode: TargetMode.EXPLICIT });
                  }}
                >
                  {t("plugin.agent_targets.mode_explicit", "Explicit node selection")}
                </Button>
              </Flex>
              {mode === TargetMode.ALL_READY && <Callout.Root color={isTier0 ? "green" : "blue"} size="1">
                <Callout.Text>
                  {isTier0
                    ? t("plugin.agent_targets.mode_all_ready_tier0_help", "Runs automatically on every online node with a ready sandbox (including newly enrolled nodes). No per-node SSH required.")
                    : t("plugin.agent_targets.mode_all_ready_tier1_help", "Covers all online sandbox nodes unless opted out locally via komari-host deny-sandbox-egress. Confirm with 2FA to enable for all ready nodes.")}
                </Callout.Text>
              </Callout.Root>}
            </Flex>}
            <Flex align="center" justify="between" gap="2" wrap="wrap" style={{ flexShrink: 0 }}>
              <Text size="1" color="gray" style={{ overflowWrap: "anywhere" }}>SHA-256 {snapshot.packageSha256}</Text>
              {mode === TargetMode.EXPLICIT && reusableEligibleIds.length > 0 && <Button size="1" variant="soft" disabled={busy} onClick={() => {
                setDraft({ scope, ids: [...new Set([...selected, ...reusableEligibleIds])].slice(0, MAX_TARGETS) });
              }}>{t("plugin.agent_targets.reuse_previous_selection", "Reuse the previous package’s node selection")}</Button>}
            </Flex>
            <ScrollArea type="auto" style={{ flex: 1, minHeight: 0, maxHeight: "min(52vh, 440px)" }}>
              <Flex direction="column" gap="3" py="1" pr="3">
                {mode === TargetMode.ALL_READY ? <>
                  <Text as="div" size="2" weight="bold">
                    {t("plugin.agent_targets.ready_nodes_auto", "Ready nodes (auto-covered)")} ({readyTargets.length})
                  </Text>
                  {readyTargets.length === 0 && <Text size="2" color="gray">{t("plugin.agent_targets.empty", "No eligible nodes to enable.")}</Text>}
                  {readyTargets.map(node => <Flex key={node.agentId} align="center" justify="between" gap="2">
                    <Text size="2">{node.name || node.agentId}</Text>
                    <Badge color="green">{t("plugin.agent_targets.active", "Active")}</Badge>
                  </Flex>)}
                </> : <>
                  <Text as="div" size="2" weight="bold">{t("plugin.agent_targets.eligible_nodes", "Available nodes")}</Text>
                  {eligible.length === 0 && <Text size="2" color="gray">{t("plugin.agent_targets.empty", "No eligible nodes to enable.")}</Text>}
                  {eligible.map(renderTarget)}
                  <Text as="div" size="2" weight="bold">{t("plugin.agent_targets.enabled_nodes", "Enabled nodes")}</Text>
                  {enabled.map(renderTarget)}
                  {enabled.length === 0 && <Text size="2" color="gray">{t("plugin.agent_targets.none_enabled", "No nodes enabled.")}</Text>}
                </>}
                {preparationTargets.length > 0 && <details open={showPreparation} onToggle={event => setShowPreparation(event.currentTarget.open)}>
                  <summary>{t("plugin.agent_targets.preparation", "Unavailable nodes and setup instructions")} ({preparationTargets.length})</summary>
                  {showPreparation && <PluginJobTargetPreparation key={snapshot.packageSha256} short={short}
                    digest={snapshot.packageSha256} unavailable={preparationTargets} />}
                </details>}
              </Flex>
            </ScrollArea>
          </>}
          <Flex justify="between" gap="2" style={{ flexShrink: 0 }}>
            <Button variant="ghost" loading={loading} disabled={saving || !!approval} onClick={() => {
              setError("");
              setRevision(current => current + 1);
            }}>{t("common.refresh")}</Button>
            <Flex gap="2">
              <Dialog.Close><Button variant="soft" color="gray">{t("common.close", "Close")}</Button></Dialog.Close>
              <Button disabled={!changed || selectionUnavailable || busy} onClick={() => void save()}>{t("common.save", "Save")}</Button>
            </Flex>
          </Flex>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
    <SensitiveActionDialog request={approval} onClose={() => setApproval(null)} />
  </>;
}
