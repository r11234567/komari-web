import { useCallback, useEffect, useRef, useState } from "react";
import {
  Badge,
  Button,
  Callout,
  Card,
  Checkbox,
  Dialog,
  DropdownMenu,
  Flex,
  Heading,
  Text,
  TextField,
} from "@radix-ui/themes";
import { BookOpen, Copy, KeyRound, Plus, RefreshCw, RotateCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { timestampDate, timestampFromDate } from "@bufbuild/protobuf/wkt";
import type { ApiToken, ListApiTokensResponse } from "@komari/proto/komari/admin/v1/api_token_pb";
import type { AgentSummary } from "@komari/proto/komari/browser/v1/browser_pb";
import { connectClients } from "@/api/connect/client";
import { useTranslation } from "react-i18next";
import ConfirmActionDialog, { type ConfirmAction } from "@/components/ConfirmActionDialog";
import SensitiveActionDialog, { type SensitiveAction } from "@/components/SensitiveActionDialog";
import { AdminPagination } from "@/components/admin/AdminPagination";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  API_TOKEN_SCOPES,
  API_TOKEN_SCOPE_MAP,
  apiTokenExpiryInput,
  apiTokenPolicyTargets,
} from "@/utils/apiTokenPolicy";
import { isSudoFallbackAuthError } from "@/utils/sudoState";

function formatTimestamp(value: ApiToken["expiresAt"], locale?: string) {
  return value ? timestampDate(value).toLocaleString(locale) : "—";
}

const PAGE_SIZE = 25;

const BASIC_SCOPES = API_TOKEN_SCOPES.filter((scope) => scope.group === "basic");
const SENSITIVE_SCOPES = API_TOKEN_SCOPES.filter((scope) => scope.group === "sensitive");

export default function ApiTokenManager() {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState<ListApiTokensResponse>();
  const [nodes, setNodes] = useState<AgentSummary[]>([]);
  const [page, setPage] = useState(1);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["nodes:read"]);
  const [agentIds, setAgentIds] = useState<string[]>([]);
  const [allAgents, setAllAgents] = useState(false);
  const [expiry, setExpiry] = useState(apiTokenExpiryInput);
  const [cidrs, setCidrs] = useState("");
  const [replaces, setReplaces] = useState("");
  const [formError, setFormError] = useState("");
  const [issuedToken, setIssuedToken] = useState<{ secret: string; name: string; scopes: string[] } | null>(null);
  const [mcpGuideOpen, setMcpGuideOpen] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [action, setAction] = useState<SensitiveAction | null>(null);
  const [confirmation, setConfirmation] = useState<ConfirmAction | null>(null);
  const createSucceededRef = useRef(false);
  const blocked = !!action || !!confirmation;

  const reload = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const [result, agents] = await Promise.all([
        connectClients.apiToken.listApiTokens({ page }, { signal }),
        connectClients.browser.listAgents({}, { signal }),
      ]);
      if (signal?.aborted) return;
      const lastPage = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
      if (page > lastPage) {
        setData(undefined);
        setPage(lastPage);
        return;
      }
      setData(result);
      setNodes(agents.agents);
      setError("");
    } catch (cause) {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    const controller = new AbortController();
    void reload(controller.signal);
    return () => controller.abort();
  }, [reload]);

  const toggle = (items: string[], item: string, enabled: boolean) =>
    enabled ? [...items.filter((value) => value !== item), item] : items.filter((value) => value !== item);

  const resetForm = () => {
    setName("");
    setScopes(["nodes:read"]);
    setAgentIds([]);
    setAllAgents(false);
    setExpiry(apiTokenExpiryInput());
    setCidrs("");
    setReplaces("");
    setFormError("");
  };

  const openCreate = () => {
    resetForm();
    setDialogOpen(true);
  };

  const openRotate = (token: ApiToken) => {
    setReplaces(token.id);
    setName(token.name);
    setScopes([...token.scopes]);
    setAllAgents(token.allAgents);
    setAgentIds([...token.agentIds]);
    setCidrs(token.allowedCidrs.join(", "));
    setExpiry(apiTokenExpiryInput());
    setFormError("");
    setIssuedToken(null);
    setDialogOpen(true);
  };

  const scopeLabel = (value: string) => {
    const def = API_TOKEN_SCOPE_MAP[value];
    return def ? t(def.i18nKey) : value;
  };

  const submitCreate = () => {
    const expiryDate = new Date(expiry);
    if (
      !name.trim() ||
      !scopes.length ||
      (!allAgents && !agentIds.length) ||
      !Number.isFinite(expiryDate.getTime()) ||
      expiryDate.getTime() <= Date.now() ||
      expiryDate.getTime() > Date.now() + 365 * 86400_000
    ) {
      setFormError(t("api_tokens.invalid_input"));
      return;
    }
    const input = {
      name: name.trim(),
      scopes: [...scopes],
      agentIds: allAgents ? [] : [...agentIds],
      allAgents,
      expiresAt: timestampFromDate(expiryDate),
      allowedCidrs: cidrs.split(/[\s,]+/).filter(Boolean),
      replacesTokenId: replaces,
    };
    createSucceededRef.current = false;
    setFormError("");
    setIssuedToken(null);
    setDialogOpen(false);
    const range = allAgents
      ? t("api_tokens.all_future")
      : t("api_tokens.selected_count", { count: agentIds.length });
    setAction({
      action: "api-token:create",
      targets: apiTokenPolicyTargets(input),
      title: t(replaces ? "api_tokens.rotate_title" : "api_tokens.create_title", {
        name: input.name,
        scopes: input.scopes.map(scopeLabel).join(" / "),
        range,
        expiry: expiryDate.toLocaleString(i18n.resolvedLanguage),
      }),
      execute: async (authorizationToken, signal) => {
        try {
          const result = await connectClients.apiToken.createApiToken(
            { ...input, twoFactor: { authorizationToken } },
            { signal },
          );
          if (signal.aborted) return;
          createSucceededRef.current = true;
          setIssuedToken({ secret: result.secret, name: input.name, scopes: [...input.scopes] });
          resetForm();
          await reload(signal);
        } catch (cause) {
          if (signal.aborted) return;
          if (!authorizationToken && isSudoFallbackAuthError(cause)) {
            throw cause;
          }
          setFormError(cause instanceof Error ? cause.message : String(cause));
        }
      },
    });
  };

  const mcpEndpoint = typeof window !== "undefined" ? `${window.location.origin}/api/mcp` : "/api/mcp";
  const buildMcpConfig = (tokenValue: string) =>
    JSON.stringify(
      {
        mcpServers: {
          komari: {
            type: "http",
            url: mcpEndpoint,
            headers: {
              Authorization: `Bearer ${tokenValue}`,
            },
          },
        },
      },
      null,
      2,
    );
  const copyText = (value: string, successKey = "api_tokens.copied") => {
    void navigator.clipboard
      .writeText(value)
      .then(() => toast.success(t(successKey)))
      .catch(() => toast.error(t("api_tokens.clipboard_error")));
  };
  const mcpScopeTools = [
    { scope: "nodes:read", tools: "list_nodes" },
    { scope: "metrics:read", tools: "list_metric_definitions, query_metrics" },
    { scope: "latency:read", tools: "list_ping_tasks, get_ping_stats, get_return_route_status" },
    { scope: "traffic:read", tools: "get_traffic_evidence_overview, get_traffic_evidence_node" },
    { scope: "qga:read", tools: "list_qga_operations, list_qga_archives" },
    { scope: "qga:archives:read", tools: "download_qga_archive" },
    { scope: "plugins:read", tools: "list_plugins" },
  ];
  const curlExample = `curl -sS -X POST "${mcpEndpoint}" \\\n  -H "Authorization: Bearer <YOUR_API_TOKEN>" \\\n  -H "Content-Type: application/json" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`;

  const activeTokens = data?.tokens.filter((token) => !token.revokedAt) ?? [];

  const renderScopeGroup = (
    titleKey: string,
    items: typeof API_TOKEN_SCOPES,
  ) => (
    <div className="space-y-2">
      <Text size="1" weight="medium" color="gray">
        {t(titleKey)}
      </Text>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {items.map((scope) => {
          const checked = scopes.includes(scope.value);
          return (
            <label
              key={scope.value}
              className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[var(--gray-a5)] bg-transparent p-2.5 transition-colors hover:border-[var(--accent-a7)]"
            >
              <Checkbox
                className="mt-0.5"
                checked={checked}
                disabled={blocked}
                onCheckedChange={(value) => setScopes(toggle(scopes, scope.value, value === true))}
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Text size="2" weight="medium">
                    {t(scope.i18nKey)}
                  </Text>
                  {scope.sensitive && (
                    <Badge size="1" color="amber" variant="soft">
                      {t("api_tokens.sensitive_badge", "Sensitive")}
                    </Badge>
                  )}
                </div>
                <Text as="div" size="1" color="gray">
                  {t(scope.descKey)}
                </Text>
              </div>
            </label>
          );
        })}
      </div>
    </div>
  );

  return (
    <Card className="km-setting-card" size="3">
      <Flex direction="column" gap="4">
        <Flex align="start" justify="between" gap="3" wrap="wrap">
          <Flex direction="column" gap="1" className="min-w-0 flex-1">
            <Heading size="4">{t("api_tokens.title")}</Heading>
            <Text size="2" color="gray">
              {t("api_tokens.description")}
            </Text>
            <Text size="1" color="gray">
              {t(
                "api_tokens.mcp_hint",
                "Read-only MCP endpoint: POST /api/mcp (Bearer token, exposes only tools matching granted scopes).",
              )}
            </Text>
          </Flex>
          <Flex gap="2" wrap="wrap" className="shrink-0">
            <Button variant="soft" color="gray" onClick={() => setMcpGuideOpen(true)}>
              <BookOpen size={14} />
              {t("api_tokens.mcp_guide_button")}
            </Button>
            <Button variant="soft" color="gray" disabled={loading || blocked} onClick={() => void reload()}>
              <RefreshCw size={14} className={loading ? "animate-spin" : undefined} />
              {t("api_tokens.refresh")}
            </Button>
            <Button disabled={loading || blocked} onClick={openCreate}>
              <Plus size={14} />
              {t("api_tokens.new_token", "New token")}
            </Button>
          </Flex>
        </Flex>

        {error && (
          <Callout.Root color="red" role="alert" size="1">
            <Callout.Text>{error}</Callout.Text>
          </Callout.Root>
        )}

        {activeTokens.length === 0 ? (
          <div className="flex items-center gap-2.5 rounded-lg border border-[var(--gray-a5)] bg-transparent px-4 py-5 text-sm text-muted-foreground">
            <KeyRound size={16} className="shrink-0" />
            <span>{t("api_tokens.empty")}</span>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("api_tokens.name_status")}</TableHead>
                  <TableHead>{t("api_tokens.scope_nodes")}</TableHead>
                  <TableHead>{t("api_tokens.expiry_usage")}</TableHead>
                  <TableHead className="text-right">{t("api_tokens.actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {activeTokens.map((token) => {
                  const expired = token.expiresAt && timestampDate(token.expiresAt).getTime() <= Date.now();
                  return (
                    <TableRow key={token.id}>
                      <TableCell>
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{token.name}</span>
                            <Badge size="1" color={expired ? "gray" : "green"} variant="soft">
                              {t(expired ? "api_tokens.expired" : "api_tokens.active")}
                            </Badge>
                          </div>
                          <div className="font-mono text-xs text-muted-foreground">{token.id}</div>
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap gap-1">
                            {token.scopes.map((scope) => {
                              const def = API_TOKEN_SCOPE_MAP[scope];
                              return (
                                <Badge
                                  key={scope}
                                  size="1"
                                  color={def?.sensitive ? "amber" : "gray"}
                                  variant="soft"
                                >
                                  {scopeLabel(scope)}
                                </Badge>
                              );
                            })}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {token.allAgents
                              ? t("api_tokens.all_future")
                              : token.agentIds
                                  .map((id) => nodes.find((node) => node.agentId === id)?.name || id)
                                  .join(i18n.resolvedLanguage?.toLowerCase().startsWith("zh") ? "、" : ", ")}
                          </div>
                          {token.allowedCidrs.length > 0 && (
                            <div className="font-mono text-xs text-muted-foreground">
                              {token.allowedCidrs.join(", ")}
                            </div>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="space-y-0.5 text-xs tabular-nums">
                          <div>{formatTimestamp(token.expiresAt, i18n.resolvedLanguage)}</div>
                          <div className="text-muted-foreground">
                            {formatTimestamp(token.lastUsedAt, i18n.resolvedLanguage)}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <Flex gap="2" justify="end">
                          <Button
                            size="1"
                            variant="soft"
                            disabled={loading || blocked}
                            onClick={() => openRotate(token)}
                          >
                            <RotateCw size={13} />
                            {t("api_tokens.rotate")}
                          </Button>
                          <Button
                            size="1"
                            color="red"
                            variant="soft"
                            disabled={loading || blocked}
                            onClick={() =>
                              setConfirmation({
                                title: t("api_tokens.delete_title", { name: token.name }),
                                description: t("api_tokens.delete_confirm"),
                                label: t("common.delete"),
                                execute: async (signal) => {
                                  await connectClients.apiToken.revokeApiToken(
                                    { id: token.id },
                                    { signal },
                                  );
                                  if (signal.aborted) return;
                                  if (replaces === token.id) setReplaces("");
                                  setData(
                                    (current) =>
                                      current && {
                                        ...current,
                                        total: Math.max(0, current.total - 1),
                                        tokens: current.tokens.filter((row) => row.id !== token.id),
                                      },
                                  );
                                  await reload(signal);
                                },
                              })
                            }
                          >
                            <Trash2 size={13} />
                            {t("common.delete")}
                          </Button>
                        </Flex>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}

        {(data?.total ?? 0) > PAGE_SIZE && (
          <AdminPagination
            page={page}
            total={data?.total ?? 0}
            pageSize={PAGE_SIZE}
            showSummary={false}
            onPageChange={setPage}
          />
        )}
      </Flex>

      <Dialog.Root
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) resetForm();
        }}
      >
        <Dialog.Content maxWidth="620px">
          <Dialog.Title>
            {replaces
              ? t("api_tokens.dialog_rotate_title", "Rotate API Token")
              : t("api_tokens.dialog_create_title", "Create API Token")}
          </Dialog.Title>
          <Dialog.Description size="2" color="gray">
            {t("api_tokens.dialog_description", "Policies are immutable after creation. Secrets are shown only once.")}
          </Dialog.Description>

          <Flex direction="column" gap="4" mt="4">
            {replaces && (
              <Callout.Root color="amber" size="1">
                <Callout.Text>{t("api_tokens.rotation_notice", { id: replaces })}</Callout.Text>
              </Callout.Root>
            )}
            {formError && (
              <Callout.Root color="red" role="alert" size="1">
                <Callout.Text>{formError}</Callout.Text>
              </Callout.Root>
            )}

            <div className="space-y-2">
              <Text size="2" weight="bold">
                {t("api_tokens.section_basic", "Basic info")}
              </Text>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <Text as="div" size="2">
                    {t("api_tokens.name")}
                  </Text>
                  <TextField.Root
                    value={name}
                    maxLength={80}
                    onChange={(event) => setName(event.target.value)}
                    disabled={blocked}
                  />
                </label>
                <label className="space-y-1">
                  <Text as="div" size="2">
                    {t("api_tokens.expires_at")}
                  </Text>
                  <TextField.Root
                    type="datetime-local"
                    value={expiry}
                    onChange={(event) => setExpiry(event.target.value)}
                    disabled={blocked}
                  />
                </label>
              </div>
            </div>

            <div className="space-y-3 border-t border-[var(--gray-a4)] pt-3">
              <Text size="2" weight="bold">
                {t("api_tokens.section_scopes", "Read-only permissions")}
              </Text>
              {renderScopeGroup("api_tokens.scope_group_basic", BASIC_SCOPES)}
              {renderScopeGroup("api_tokens.scope_group_sensitive", SENSITIVE_SCOPES)}
            </div>

            <div className="space-y-3 border-t border-[var(--gray-a4)] pt-3">
              <Text size="2" weight="bold">
                {t("api_tokens.section_access", "Node & source network scope")}
              </Text>
              <Flex align="center" justify="between" gap="3" wrap="wrap">
                <label>
                  <Flex gap="2" align="center">
                    <Checkbox
                      checked={allAgents}
                      disabled={blocked}
                      onCheckedChange={(value) => setAllAgents(value === true)}
                    />
                    <Text size="2">{t("api_tokens.all_future")}</Text>
                  </Flex>
                </label>
                {!allAgents && (
                  <DropdownMenu.Root>
                    <DropdownMenu.Trigger>
                      <Button
                        variant="surface"
                        disabled={blocked || loading}
                        aria-label={t("api_tokens.select_nodes")}
                      >
                        {agentIds.length
                          ? t("api_tokens.selected_count", { count: agentIds.length })
                          : t("api_tokens.select_nodes")}
                        <DropdownMenu.TriggerIcon />
                      </Button>
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Content style={{ minWidth: 240, maxHeight: 320, overflowY: "auto" }}>
                      {nodes.map((node) => (
                        <DropdownMenu.CheckboxItem
                          key={node.agentId}
                          disabled={blocked}
                          checked={agentIds.includes(node.agentId)}
                          onSelect={(event) => event.preventDefault()}
                          onCheckedChange={(value) =>
                            setAgentIds(toggle(agentIds, node.agentId, value))
                          }
                        >
                          {node.name || node.agentId}
                        </DropdownMenu.CheckboxItem>
                      ))}
                      {agentIds
                        .filter((id) => !nodes.some((node) => node.agentId === id))
                        .map((id) => (
                          <DropdownMenu.CheckboxItem
                            key={id}
                            disabled={blocked}
                            checked
                            onSelect={(event) => event.preventDefault()}
                            onCheckedChange={(value) =>
                              setAgentIds(toggle(agentIds, id, value))
                            }
                          >
                            {id}
                          </DropdownMenu.CheckboxItem>
                        ))}
                      {!nodes.length && !agentIds.length && (
                        <DropdownMenu.Item disabled>{t("api_tokens.no_nodes")}</DropdownMenu.Item>
                      )}
                    </DropdownMenu.Content>
                  </DropdownMenu.Root>
                )}
              </Flex>
              <label className="block space-y-1">
                <Text as="div" size="2">
                  {t("api_tokens.cidrs")}
                </Text>
                <TextField.Root
                  value={cidrs}
                  placeholder="203.0.113.10/32, 2001:db8::/32"
                  disabled={blocked}
                  onChange={(event) => setCidrs(event.target.value)}
                />
              </label>
            </div>

            <Flex justify="end" gap="2" pt="2">
              <Button variant="soft" color="gray" onClick={() => setDialogOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button disabled={loading || blocked} onClick={submitCreate}>
                {t(replaces ? "api_tokens.verify_rotate" : "api_tokens.verify_create")}
              </Button>
            </Flex>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>

      <Dialog.Root
        open={Boolean(issuedToken)}
        onOpenChange={() => {
          // Force explicit acknowledgement via the Saved button so the one-time secret is not dismissed accidentally.
        }}
      >
        <Dialog.Content
          maxWidth="620px"
          onEscapeKeyDown={(event) => event.preventDefault()}
          onPointerDownOutside={(event) => event.preventDefault()}
        >
          <Dialog.Title>
            <Flex align="center" gap="2">
              <KeyRound size={18} className="text-[var(--accent-11)]" />
              <span>{t("api_tokens.secret_dialog_title")}</span>
            </Flex>
          </Dialog.Title>
          <Dialog.Description>{t("api_tokens.save_secret")}</Dialog.Description>
          {issuedToken && (
            <Flex direction="column" gap="4" mt="4">
              <div className="space-y-1.5">
                <Text size="2" weight="medium">
                  {t("api_tokens.new_secret")} ({issuedToken.name})
                </Text>
                <Flex gap="2" align="center">
                  <TextField.Root
                    aria-label={t("api_tokens.new_secret")}
                    readOnly
                    value={issuedToken.secret}
                    autoComplete="off"
                    className="flex-1 font-mono"
                  />
                  <Button variant="soft" onClick={() => copyText(issuedToken.secret)}>
                    <Copy size={14} />
                    {t("api_tokens.copy_secret")}
                  </Button>
                </Flex>
              </div>
              <div className="space-y-1.5 rounded-lg border border-[var(--gray-a5)] bg-transparent p-3">
                <Flex align="center" justify="between" gap="2" wrap="wrap">
                  <Text size="2" weight="medium">
                    {t("api_tokens.secret_dialog_mcp_title")}
                  </Text>
                  <Button
                    size="1"
                    variant="soft"
                    color="gray"
                    onClick={() => copyText(buildMcpConfig(issuedToken.secret))}
                  >
                    <Copy size={12} />
                    {t("api_tokens.mcp_copy_config")}
                  </Button>
                </Flex>
                <pre className="overflow-x-auto rounded-md border border-[var(--gray-a4)] p-2.5 text-xs font-mono">
                  {buildMcpConfig(issuedToken.secret)}
                </pre>
              </div>
              <Flex justify="end">
                <Button onClick={() => setIssuedToken(null)}>
                  {t("api_tokens.saved_secret")}
                </Button>
              </Flex>
            </Flex>
          )}
        </Dialog.Content>
      </Dialog.Root>

      <Dialog.Root open={mcpGuideOpen} onOpenChange={setMcpGuideOpen}>
        <Dialog.Content maxWidth="660px">
          <Dialog.Title>{t("api_tokens.mcp_guide_title")}</Dialog.Title>
          <Dialog.Description>{t("api_tokens.mcp_guide_description")}</Dialog.Description>
          <Flex direction="column" gap="4" mt="4">
            <div className="space-y-1.5 rounded-lg border border-[var(--gray-a5)] bg-transparent p-3 text-xs">
              <div>
                <Text weight="medium">{t("api_tokens.mcp_endpoint_label")}: </Text>
                <code className="font-mono break-all">POST {mcpEndpoint}</code>
              </div>
              <div>
                <Text weight="medium">{t("api_tokens.mcp_auth_label")}: </Text>
                <code className="font-mono">Authorization: Bearer &lt;API Token&gt;</code>
              </div>
              <Text as="p" size="1" color="gray">
                {t("api_tokens.mcp_protocol_note")}
              </Text>
            </div>

            <div className="space-y-1.5">
              <Flex align="center" justify="between" gap="2">
                <Text size="2" weight="medium">{t("api_tokens.mcp_client_config_label")}</Text>
                <Button
                  size="1"
                  variant="soft"
                  color="gray"
                  onClick={() => copyText(buildMcpConfig("<YOUR_API_TOKEN>"))}
                >
                  <Copy size={12} />
                  {t("api_tokens.mcp_copy_config")}
                </Button>
              </Flex>
              <pre className="overflow-x-auto rounded-md border border-[var(--gray-a4)] p-2.5 text-xs font-mono">
                {buildMcpConfig("<YOUR_API_TOKEN>")}
              </pre>
            </div>

            <div className="space-y-1.5">
              <Flex align="center" justify="between" gap="2">
                <Text size="2" weight="medium">{t("api_tokens.mcp_curl_label")}</Text>
                <Button size="1" variant="soft" color="gray" onClick={() => copyText(curlExample)}>
                  <Copy size={12} />
                  {t("api_tokens.mcp_copy_curl")}
                </Button>
              </Flex>
              <pre className="overflow-x-auto rounded-md border border-[var(--gray-a4)] p-2.5 text-xs font-mono">
                {curlExample}
              </pre>
            </div>

            <div className="space-y-1.5">
              <Text size="2" weight="medium">{t("api_tokens.mcp_scopes_table_label")}</Text>
              <div className="space-y-1 rounded-lg border border-[var(--gray-a5)] bg-transparent p-3 text-xs">
                {mcpScopeTools.map((item) => (
                  <Flex key={item.scope} align="baseline" justify="between" gap="3" wrap="wrap">
                    <code className="font-mono font-medium">{item.scope}</code>
                    <code className="font-mono text-muted-foreground">{item.tools}</code>
                  </Flex>
                ))}
              </div>
              <Text as="p" size="1" color="gray">
                {t("api_tokens.mcp_scopes_note")}
              </Text>
            </div>

            <Flex justify="end">
              <Dialog.Close>
                <Button variant="soft" color="gray">{t("common.close", "Close")}</Button>
              </Dialog.Close>
            </Flex>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>

      <SensitiveActionDialog
        request={action}
        onClose={() => {
          if (action?.action === "api-token:create" && !createSucceededRef.current) {
            setDialogOpen(true);
          }
          setAction(null);
        }}
      />
      <ConfirmActionDialog request={confirmation} onClose={() => setConfirmation(null)} />
    </Card>
  );
}
