import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, Button, Card, Flex, Heading, Text, TextField } from "@radix-ui/themes";
import { CredentialPurpose } from "@komari/proto/komari/credential/v1/credential_pb";
import TrustedCredentialVerification from "@/components/TrustedCredentialVerification";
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
  applyCredentialLifecycle,
  credentialActionPath,
  loadCredentialLifecycle,
  validCredentialPolicy,
} from "@/api/credentialLifecycle";
import type {
  CredentialLifecycle,
  CredentialLifecycleAction,
  CredentialPolicy,
} from "@/api/credentialLifecycle";
import { agentCredentialFallback } from "@/i18n/agentCredentialFallback";
import { grantOptimisticSudo } from "@/utils/sudoState";

const fields: { key: keyof Omit<CredentialPolicy, "revision">; min: number; max: number }[] = [
  { key: "idle_days", min: 1, max: 30 },
  { key: "absolute_days", min: 30, max: 365 },
  { key: "migration_grace_days", min: 1, max: 90 },
  { key: "warning_days", min: 1, max: 30 },
];

function formatDate(value: string | null, locale?: string) {
  return value ? new Date(value).toLocaleString(locale) : "—";
}

export default function AgentCredentialLifecycle() {
  const { t: translate, i18n, ready } = useTranslation();
  const t = ready ? translate : agentCredentialFallback.t;
  const locale = (ready ? i18n : agentCredentialFallback).resolvedLanguage;
  const [data, setData] = useState<CredentialLifecycle>();
  const [policy, setPolicy] = useState<CredentialPolicy>();
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [action, setAction] = useState<CredentialLifecycleAction>();
  const request = useRef<AbortController | null>(null);

  const reload = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const result = await loadCredentialLifecycle(page, controller.signal);
      if (controller.signal.aborted) return;
      const lastPage = Math.max(1, Math.ceil(result.total / result.page_size));
      if (page > lastPage) {
        setData(undefined);
        setPage(lastPage);
        return;
      }
      setData(result);
      setPolicy({ ...result.policy });
      setError("");
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    void reload();
    return () => request.current?.abort();
  }, [reload]);

  return (
    <Card className="km-agent-credential-lifecycle km-setting-card" size="3">
      <Flex direction="column" gap="4">
        <Flex direction="column" gap="1">
          <Heading size="4">{t("agent_credentials.title")}</Heading>
          <Text size="2" color="gray">{t("agent_credentials.description")}</Text>
        </Flex>
        {error && <Text role="alert" color="red">{error}</Text>}
        {policy && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {fields.map((field) => {
              const label = t("agent_credentials." + field.key);
              return (
                <label key={field.key} className="space-y-1">
                  <Text as="div" size="2">{label}</Text>
                  <TextField.Root
                    aria-label={label}
                    type="number"
                    min={field.min}
                    max={field.max}
                    step="1"
                    value={String(policy[field.key])}
                    disabled={loading || !!action}
                    onChange={(event) =>
                      setPolicy({
                        ...policy,
                        [field.key]: event.target.value === "" ? 0 : Number(event.target.value),
                      })
                    }
                  />
                </label>
              );
            })}
          </div>
        )}
        <Text size="2" color="gray">{t("agent_credentials.policy_scope")}</Text>
        <Flex gap="2" wrap="wrap">
          <Button
            disabled={loading || !!action || !policy || !validCredentialPolicy(policy)}
            onClick={() => policy && setAction({ kind: "policy", policy: { ...policy } })}
          >
            {t("agent_credentials.save_policy")}
          </Button>
          <Button variant="soft" color="gray" disabled={loading || !!action} onClick={() => void reload()}>
            {t("agent_credentials.refresh_status")}
          </Button>
        </Flex>
        {action && (
          <Card variant="surface">
            <Flex direction="column" gap="3">
              <Text weight="bold">
                {action.kind === "policy"
                  ? t("agent_credentials.verify_policy")
                  : t("agent_credentials.reapprove_agent", { name: action.agent.name || action.agent.agent_id })}
              </Text>
              <Text size="2">
                {action.kind === "policy"
                  ? t("agent_credentials.policy_preview", {
                      idle: action.policy.idle_days,
                      absolute: action.policy.absolute_days,
                    })
                  : t("agent_credentials.reapprove_scope")}
              </Text>
              <TrustedCredentialVerification
                purpose={CredentialPurpose.SENSITIVE_OPERATION}
                resource={"rest:POST:" + credentialActionPath(action)}
                onAuthorized={async (token, signal) => {
                  await applyCredentialLifecycle(action, token, signal);
                  grantOptimisticSudo();
                  if (signal.aborted) return;
                  setAction(undefined);
                  await reload();
                }}
              />
              <Button variant="soft" color="gray" onClick={() => setAction(undefined)}>
                {t("common.cancel")}
              </Button>
            </Flex>
          </Card>
        )}
        {data && <Text size="2">{t("agent_credentials.summary", { total: data.total, page: data.page })}</Text>}
        <div className="overflow-hidden rounded-xl">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("agent_credentials.machine_status")}</TableHead>
                <TableHead>{t("agent_credentials.last_refresh_idle")}</TableHead>
                <TableHead>{t("agent_credentials.absolute_and_grace")}</TableHead>
                <TableHead>{t("common.action")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data?.credentials
                .filter((agent) => agent.status !== "revoked")
                .map((agent) => (
                  <TableRow key={agent.agent_id}>
                    <TableCell>
                      <Flex direction="column" gap="1">
                        <Text weight="medium">{agent.name || agent.agent_id}</Text>
                        <Text size="1" color="gray">{agent.agent_id}</Text>
                        <Badge
                          color={agent.status === "expired" ? "red" : agent.status === "expiring" ? "orange" : "green"}
                          variant="soft"
                        >
                          {t("agent_credentials.status_" + agent.status, { defaultValue: agent.status })}
                        </Badge>
                        <Text size="1">
                          {t("agent_credentials.version", {
                            generation: agent.generation,
                            protocol: agent.protocol || 1,
                          })}
                        </Text>
                      </Flex>
                    </TableCell>
                    <TableCell>
                      <Text as="p" size="2">{formatDate(agent.last_refresh_at, locale)}</Text>
                      <Text size="2">{formatDate(agent.idle_expires_at, locale)}</Text>
                    </TableCell>
                    <TableCell>
                      <Text as="p" size="2">{formatDate(agent.absolute_expires_at, locale)}</Text>
                      <Text size="2" color="gray">{formatDate(agent.migration_grace_until, locale)}</Text>
                    </TableCell>
                    <TableCell>
                      <Button
                        size="1"
                        variant="soft"
                        disabled={!agent.can_reapprove || loading || !!action}
                        onClick={() => setAction({ kind: "reapprove", agent: { ...agent } })}
                      >
                        {t("agent_credentials.verify_reapprove")}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        </div>
        {data && data.total > data.page_size && (
          <AdminPagination
            page={page}
            total={data.total}
            pageSize={data.page_size}
            showSummary={false}
            onPageChange={setPage}
          />
        )}
      </Flex>
    </Card>
  );
}
