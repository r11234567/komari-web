import * as React from "react";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  Badge,
  Button,
  Callout,
  Card,
  Dialog,
  Flex,
  Select,
  Separator,
  Text,
  TextField,
} from "@radix-ui/themes";
import {
  CheckCircle2,
  Clock,
  Copy,
  KeyRound,
  Lock,
  MonitorSmartphone,
  RefreshCw,
  Server,
  ShieldAlert,
  Trash2,
  UserCheck,
  UserPlus,
  XCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Code, ConnectError } from "@connectrpc/connect";
import { connectClients, connectUnary } from "@/api/connect/client";
import { listAdminNodes } from "@/api/connect/admin";
import i18n from "@/i18n/config";
import {
  EnrollmentState,
  type EnrollmentCandidate,
  type PendingEnrollment,
} from "@komari/proto/komari/enrollment/v1/enrollment_pb";
import { AccountProvider, useAccount } from "@/contexts/AccountContext";
import type { NodeDetail } from "@/contexts/NodeDetailsContext";
import { EditNodeDialog } from "@/pages/admin/NodeActions";
import { BillingNodeDialog } from "@/pages/admin/NodeBillingButton";
import { formatTicketTime, getBindAuthorizationExpiry } from "@/utils/bindTicket";
import { bindLoginPath } from "@/utils/loginRedirect";
import { writeClipboardText } from "@/utils/clipboard";
import { agentInstallCommand, type InstallPlatform } from "@/utils/agentInstallCommand";
import { resolveBindConfirmTarget } from "@/utils/bindTarget";

const TICKET_FAILURE_REASONS = new Set([
  "bind_ticket_missing",
  "bind_ticket_expired",
  "bind_ticket_invalid",
  "bind_ticket_subject_mismatch",
  "console_session_required",
]);

function describeBindError(error: unknown, fallback: string) {
  const connectError = ConnectError.from(error);
  const reason = connectError.metadata.get("bind-ticket-reason") ?? "";
  return {
    message: connectError.rawMessage || fallback,
    reason,
    invalidatesTicket:
      TICKET_FAILURE_REASONS.has(reason) ||
      (reason === "" &&
        (connectError.code === Code.PermissionDenied ||
          connectError.code === Code.Unauthenticated)),
  };
}

function stateBadge(state: EnrollmentState, t: (key: string) => string) {
  switch (state) {
    case EnrollmentState.PENDING:
      return { label: t("bind.state.pending"), color: "orange" as const };
    case EnrollmentState.APPROVED:
      return { label: t("bind.state.approved"), color: "green" as const };
    case EnrollmentState.DENIED:
      return { label: t("bind.state.denied"), color: "red" as const };
    case EnrollmentState.EXPIRED:
      return { label: t("bind.state.expired"), color: "gray" as const };
    default:
      return { label: t("bind.state.unknown"), color: "gray" as const };
  }
}

type SimpleNode = {
  uuid: string;
  name: string;
};

type PreauthState = {
  token: string;
  fingerprint: string;
  endpoint: string;
  expiresAtMs: number;
};

type PreauthEnrolledNode = {
  agent_id: string;
  name: string;
  enrolled_at: string;
};

type PreauthStatus = {
  active: boolean;
  expiresAtMs: number;
  usedCount: number;
  remainingUses: number;
  maxUses: number;
  enrolledNodes: PreauthEnrolledNode[];
};

function parsePreauthStatus(data: unknown): PreauthStatus | null {
  if (!data || typeof data !== "object") return null;
  const raw = data as {
    active?: boolean;
    expires_at?: string;
    used_count?: number;
    remaining_uses?: number;
    max_uses?: number;
    enrolled_nodes?: PreauthEnrolledNode[];
  };
  const expiresAtMs = raw.expires_at ? Date.parse(raw.expires_at) : 0;
  return {
    active: Boolean(raw.active),
    expiresAtMs: Number.isFinite(expiresAtMs) ? expiresAtMs : 0,
    usedCount: typeof raw.used_count === "number" ? raw.used_count : 0,
    remainingUses: typeof raw.remaining_uses === "number" ? raw.remaining_uses : 0,
    maxUses: typeof raw.max_uses === "number" ? raw.max_uses : 32,
    enrolledNodes: Array.isArray(raw.enrolled_nodes) ? raw.enrolled_nodes : [],
  };
}

function makeFallbackNode(uuid: string, name: string): NodeDetail {
  return {
    uuid,
    token: "",
    name,
    cpu_name: "",
    virtualization: "",
    arch: "",
    cpu_cores: 0,
    os: "",
    gpu_name: "",
    ipv4: "",
    ipv6: "",
    region: "",
    mem_total: 0,
    swap_total: 0,
    disk_total: 0,
    version: "",
    weight: 0,
    price: 0,
    currency: "$",
    remark: "",
    public_remark: "",
    group: "",
    tags: "",
    hidden: false,
    billing_cycle: 0,
    auto_renewal: false,
    traffic_limit: 0,
    traffic_limit_type: "",
    expired_at: "",
    created_at: "",
    updated_at: "",
  };
}

interface BindPageContentProps {
  expiresAt: number;
}

const BindPageContent = ({ expiresAt }: BindPageContentProps) => {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { account } = useAccount();

  const initialCode = (params.get("code") ?? "").toUpperCase();
  const [code, setCode] = React.useState(initialCode);
  const [inputCode, setInputCode] = React.useState(initialCode);
  const [enrollment, setEnrollment] = React.useState<PendingEnrollment | null>(null);
  const [candidates, setCandidates] = React.useState<EnrollmentCandidate[]>([]);
  const [allServers, setAllServers] = React.useState<SimpleNode[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [approving, setApproving] = React.useState(false);
  const [denying, setDenying] = React.useState(false);
  const actionInFlightRef = React.useRef(false);
  const actionAbortRef = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => {
    actionAbortRef.current?.abort();
    actionAbortRef.current = null;
  }, []);
  const actionBusy = approving || denying;
  const [wizardNode, setWizardNode] = React.useState<NodeDetail | null>(null);
  const [wizardStep, setWizardStep] = React.useState<"edit" | "billing" | null>(null);
  const requestedAgentId = enrollment?.requestedAgentId ?? "";
  const requestedNode = candidates.find((candidate) => candidate.agentId === requestedAgentId);

  // Reusable two-minute authorization window created after a completed login.
  const [ticketTimeLeft, setTicketTimeLeft] = React.useState(() =>
    Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)),
  );

  // 15-minute pre-authorization install command + live enrollment status
  const [platform, setPlatform] = React.useState<InstallPlatform>("linux");
  const [preauth, setPreauth] = React.useState<PreauthState | null>(null);
  const [preauthStatus, setPreauthStatus] = React.useState<PreauthStatus | null>(null);
  const [preauthBusy, setPreauthBusy] = React.useState(false);
  const [preauthLeft, setPreauthLeft] = React.useState(0);
  const seenPreauthNodesRef = React.useRef<Set<string>>(new Set());
  const preauthStatusInitializedRef = React.useRef(false);

  // existing-machine binding
  const [bindTarget, setBindTarget] = React.useState("");
  const [confirmBindOpen, setConfirmBindOpen] = React.useState(false);

  const [lookupError, setLookupError] = React.useState<string | null>(null);
  const initialLookupDoneRef = React.useRef(false);
  const abortRef = React.useRef<AbortController | null>(null);

  const effectivePreauthExpiresAtMs =
    preauth?.expiresAtMs ?? (preauthStatus?.active ? preauthStatus.expiresAtMs : 0);
  const hasActivePreauth =
    effectivePreauthExpiresAtMs > Date.now() &&
    Boolean(preauth || preauthStatus?.active);

  const fetchPreauthStatus = React.useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/admin/bind/preauth", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        signal,
      });
      if (!response.ok) return;
      const payload = await response.json().catch(() => null);
      if (payload?.status !== "success") return;
      const parsed = parsePreauthStatus(payload.data);
      if (!parsed || signal?.aborted) return;

      if (!parsed.active) {
        setPreauthStatus(null);
        setPreauth(null);
        seenPreauthNodesRef.current.clear();
        preauthStatusInitializedRef.current = true;
        return;
      }

      if (preauthStatusInitializedRef.current) {
        for (const node of parsed.enrolledNodes) {
          if (!seenPreauthNodesRef.current.has(node.agent_id)) {
            seenPreauthNodesRef.current.add(node.agent_id);
            toast.success(i18n.t("bind.preauth.nodeEnrolledToast", { name: node.name }));
          }
        }
      } else {
        seenPreauthNodesRef.current = new Set(parsed.enrolledNodes.map((n) => n.agent_id));
        preauthStatusInitializedRef.current = true;
      }
      setPreauthStatus(parsed);
    } catch {
      // Ignore transient polling failures
    }
  }, []);

  // Load existing active preauth status on mount (survives page reload)
  React.useEffect(() => {
    const controller = new AbortController();
    void fetchPreauthStatus(controller.signal);
    return () => controller.abort();
  }, [fetchPreauthStatus]);

  // Preauth countdown timer (works for both newly issued and reloaded preauths)
  React.useEffect(() => {
    if (!effectivePreauthExpiresAtMs) {
      setPreauthLeft(0);
      return;
    }
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((effectivePreauthExpiresAtMs - Date.now()) / 1000));
      setPreauthLeft(remaining);
      if (remaining <= 0) {
        setPreauth(null);
        setPreauthStatus(null);
      }
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [effectivePreauthExpiresAtMs]);

  // Poll preauth enrollment status every 2s while an active preauth token exists
  React.useEffect(() => {
    if (!hasActivePreauth) return;
    const controller = new AbortController();
    const interval = setInterval(() => {
      if (document.hidden) return;
      void fetchPreauthStatus(controller.signal);
    }, 2000);
    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [fetchPreauthStatus, hasActivePreauth]);

  // Ticket live countdown timer (pause kicking out while wizard is open or a preauth token is active)
  React.useEffect(() => {
    if (wizardStep !== null) return;
    const updateCountdown = () => {
      const remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
      setTicketTimeLeft(remaining);
      if (remaining <= 0 && !hasActivePreauth) {
        toast.warning(i18n.t("bind.ticketExpiredToast"));
        navigate(bindLoginPath(location.pathname, location.search, location.hash), { replace: true });
      }
    };
    updateCountdown();
    const interval = setInterval(updateCountdown, 1000);
    return () => clearInterval(interval);
  }, [expiresAt, hasActivePreauth, location.hash, location.pathname, location.search, navigate, wizardStep]);

  const generatePreauth = async () => {
    if (Date.now() >= expiresAt) {
      toast.warning(t("bind.ticketExpiredToast"));
      navigate(bindLoginPath(location.pathname, location.search, location.hash), { replace: true });
      return;
    }
    setPreauthBusy(true);
    try {
      const response = await fetch("/api/admin/bind/preauth", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
      });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 401 || response.status === 403) {
        toast.error(payload?.message || t("bind.ticketExpiredToast"));
        navigate(bindLoginPath(location.pathname, location.search, location.hash), { replace: true });
        return;
      }
      if (!response.ok || payload?.status !== "success" || !payload?.data?.token) {
        throw new Error(payload?.message || `HTTP ${response.status}`);
      }
      const data = payload.data as {
        token: string;
        fingerprint: string;
        endpoint: string;
        expires_at?: string;
        expires_in?: number;
        used_count?: number;
        remaining_uses?: number;
        max_uses?: number;
        enrolled_nodes?: PreauthEnrolledNode[];
      };
      const expiresAtMs = data.expires_at
        ? Date.parse(data.expires_at)
        : Date.now() + (data.expires_in ?? 900) * 1000;
      const safeExpiry = Number.isFinite(expiresAtMs) ? expiresAtMs : Date.now() + 900_000;
      setPreauth({
        token: data.token,
        fingerprint: data.fingerprint,
        endpoint: data.endpoint,
        expiresAtMs: safeExpiry,
      });
      const nodes = Array.isArray(data.enrolled_nodes) ? data.enrolled_nodes : [];
      seenPreauthNodesRef.current = new Set(nodes.map((n) => n.agent_id));
      preauthStatusInitializedRef.current = true;
      setPreauthStatus({
        active: true,
        expiresAtMs: safeExpiry,
        usedCount: typeof data.used_count === "number" ? data.used_count : 0,
        remainingUses: typeof data.remaining_uses === "number" ? data.remaining_uses : 32,
        maxUses: typeof data.max_uses === "number" ? data.max_uses : 32,
        enrolledNodes: nodes,
      });
      toast.success(t("bind.preauth.generatedToast"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setPreauthBusy(false);
    }
  };

  const revokePreauth = async () => {
    setPreauthBusy(true);
    try {
      const response = await fetch("/api/admin/bind/preauth", {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload?.message || `HTTP ${response.status}`);
      }
      setPreauth(null);
      setPreauthStatus(null);
      seenPreauthNodesRef.current.clear();
      toast.success(t("bind.preauth.revokedToast"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setPreauthBusy(false);
    }
  };

  const preauthCommand = React.useMemo(() => {
    if (!preauth) return "";
    try {
      return agentInstallCommand(platform, preauth.endpoint, preauth.fingerprint, preauth.token);
    } catch {
      return "";
    }
  }, [platform, preauth]);

  const copyText = async (value: string, label: string) => {
    try {
      const result = await writeClipboardText(value);
      if (result.confirmed) toast.success(t("bind.clipboard.copied", { label }));
      else toast.info(t("bind.clipboard.unconfirmed"));
    } catch {
      toast.error(t("bind.clipboard.error"));
    }
  };

  const lookup = React.useCallback(async (lookupCode: string) => {
    const trimmed = lookupCode.trim().toUpperCase();
    if (!trimmed) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setLookupError(null);
    setEnrollment(null);
    setCandidates([]);
    setBindTarget("");
    setConfirmBindOpen(false);
    try {
      const response = await connectUnary({ signal: controller.signal }, (signal, timeoutMs) =>
        connectClients.enrollmentAdmin.getPendingEnrollment(
          { userCode: trimmed },
          { signal, timeoutMs },
        ),
      );
      if (!controller.signal.aborted) {
        setEnrollment(response.enrollment ?? null);
        setCandidates(response.candidates ?? []);
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        const failure = describeBindError(err, i18n.t("bind.lookup.notFound"));
        setLookupError(failure.message);
        toast.error(failure.message);
        if (failure.invalidatesTicket) {
          navigate(bindLoginPath(location.pathname, location.search, location.hash), {
            replace: true,
          });
        }
      }
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
      }
    }
  }, [location.hash, location.pathname, location.search, navigate]);

  const loadServers = React.useCallback(async () => {
    try {
      const res = await connectUnary({ signal: new AbortController().signal }, (signal, timeoutMs) =>
        connectClients.browser.listAgents({}, { signal, timeoutMs }),
      );
      setAllServers(res.agents.map((a) => ({ uuid: a.agentId, name: a.name })));
    } catch {
      // Non-critical; fallback to candidates
    }
  }, []);

  React.useEffect(() => {
    if (account?.logged_in) {
      void loadServers();
    }
  }, [account?.logged_in, loadServers]);

  React.useEffect(() => {
    if (initialCode && !initialLookupDoneRef.current) {
      initialLookupDoneRef.current = true;
      void lookup(initialCode);
    }
  }, [initialCode, lookup]);

  React.useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const refreshWizardNode = async (uuid: string, fallbackName: string): Promise<NodeDetail> => {
    try {
      const nodes = (await listAdminNodes(new AbortController().signal)) as NodeDetail[];
      const found = nodes.find((item) => item.uuid === uuid);
      if (found) return found;
    } catch {
      // Fall back to minimal record so the wizard still opens smoothly.
    }
    return makeFallbackNode(uuid, fallbackName);
  };

  const approveNew = async () => {
    if (!enrollment || requestedAgentId || actionInFlightRef.current) return;
    if (Date.now() >= expiresAt) {
      toast.error(t("bind.ticketExpiredToast"));
      navigate(bindLoginPath(location.pathname, location.search, location.hash), { replace: true });
      return;
    }
    const defaultName = enrollment.device?.hostname?.trim() || `node-${code.replace(/-/g, "")}`;
    actionInFlightRef.current = true;
    setApproving(true);
    actionAbortRef.current?.abort();
    const controller = new AbortController();
    actionAbortRef.current = controller;
    try {
      const response = await connectUnary({ signal: controller.signal }, (signal, timeoutMs) =>
        connectClients.enrollmentAdmin.approveEnrollment(
          {
            userCode: code,
            target: {
              case: "newAgent",
              value: {
                name: defaultName,
                group: "",
                remark: "",
              },
            },
          },
          { signal, timeoutMs },
        ),
      );
      if (controller.signal.aborted) return;
      toast.success(t("bind.newNode.createdToast", { name: defaultName }));
      const node = await refreshWizardNode(response.agentId, defaultName);
      if (controller.signal.aborted) return;
      setWizardNode(node);
      setWizardStep("edit");
    } catch (err) {
      if (controller.signal.aborted) return;
      const failure = describeBindError(err, t("bind.newNode.failedToast"));
      toast.error(failure.message);
      if (failure.invalidatesTicket) {
        navigate(bindLoginPath(location.pathname, location.search, location.hash), { replace: true });
      }
    } finally {
      if (actionAbortRef.current === controller) actionAbortRef.current = null;
      actionInFlightRef.current = false;
      setApproving(false);
    }
  };

  const approveBind = async () => {
    const target = requestedAgentId || bindTarget;
    if (!enrollment || !target || (requestedAgentId && !requestedNode) || actionInFlightRef.current) return;
    if (Date.now() >= expiresAt) {
      toast.error(t("bind.ticketExpiredToast"));
      navigate(bindLoginPath(location.pathname, location.search, location.hash), { replace: true });
      return;
    }
    actionInFlightRef.current = true;
    setApproving(true);
    setConfirmBindOpen(false);
    actionAbortRef.current?.abort();
    const controller = new AbortController();
    actionAbortRef.current = controller;
    try {
      await connectUnary({ signal: controller.signal }, (signal, timeoutMs) =>
        connectClients.enrollmentAdmin.approveEnrollment(
          {
            userCode: code,
            target: { case: "existingAgentId", value: target },
          },
          { signal, timeoutMs },
        ),
      );
      if (controller.signal.aborted) return;
      toast.success(t("bind.existing.boundToast"));
      navigate("/admin/servers");
    } catch (err) {
      if (controller.signal.aborted) return;
      const failure = describeBindError(err, t("bind.existing.failedToast"));
      toast.error(failure.message);
      if (failure.invalidatesTicket) {
        navigate(bindLoginPath(location.pathname, location.search, location.hash), { replace: true });
      }
    } finally {
      if (actionAbortRef.current === controller) actionAbortRef.current = null;
      actionInFlightRef.current = false;
      setApproving(false);
    }
  };

  const deny = async () => {
    if (!enrollment || actionInFlightRef.current) return;
    if (Date.now() >= expiresAt) {
      toast.error(t("bind.ticketExpiredToast"));
      navigate(bindLoginPath(location.pathname, location.search, location.hash), { replace: true });
      return;
    }
    actionInFlightRef.current = true;
    setDenying(true);
    actionAbortRef.current?.abort();
    const controller = new AbortController();
    actionAbortRef.current = controller;
    try {
      await connectUnary({ signal: controller.signal }, (signal, timeoutMs) =>
        connectClients.enrollmentAdmin.denyEnrollment(
          { userCode: code },
          { signal, timeoutMs },
        ),
      );
      if (controller.signal.aborted) return;
      toast.success(t("bind.deny.successToast"));
      setEnrollment(null);
    } catch (err) {
      if (controller.signal.aborted) return;
      const failure = describeBindError(err, t("bind.deny.failedToast"));
      toast.error(failure.message);
      if (failure.invalidatesTicket) {
        navigate(bindLoginPath(location.pathname, location.search, location.hash), { replace: true });
      }
    } finally {
      if (actionAbortRef.current === controller) actionAbortRef.current = null;
      actionInFlightRef.current = false;
      setDenying(false);
    }
  };

  const finishWizard = () => {
    setWizardStep(null);
    setWizardNode(null);
    navigate("/admin/servers");
  };

  const advanceToBilling = async () => {
    if (wizardNode) {
      const refreshed = await refreshWizardNode(wizardNode.uuid, wizardNode.name);
      setWizardNode(refreshed);
    }
    setWizardStep("billing");
  };

  const st = enrollment ? stateBadge(enrollment.state, t) : null;
  const isPending = enrollment?.state === EnrollmentState.PENDING;
  const confirmTarget = resolveBindConfirmTarget(
    requestedAgentId,
    bindTarget,
    candidates,
    allServers,
  );
  const showPreauthControls = Boolean(preauth || (preauthStatus?.active && preauthLeft > 0));
  const usedCount = preauthStatus?.usedCount ?? 0;
  const remainingUses = preauthStatus?.remainingUses ?? 32;
  const maxUses = preauthStatus?.maxUses ?? 32;
  const enrolledNodes = preauthStatus?.enrolledNodes ?? [];

  return (
    <div className="max-w-2xl mx-auto p-6 flex flex-col gap-6">
      <Flex justify="between" align="center" wrap="wrap" gap="2">
        <Flex align="center" gap="3" wrap="wrap">
          <UserPlus size={22} className="text-blue-500" />
          <Text size="5" weight="bold">{t("bind.title")}</Text>
          {ticketTimeLeft > 0 && wizardStep === null && (
            <Badge color={ticketTimeLeft > 30 ? "green" : "red"} variant="soft" size="2">
              <Clock size={12} className="mr-1" />
              {t("bind.ticketRemaining", { time: formatTicketTime(ticketTimeLeft) })}
            </Badge>
          )}
          {ticketTimeLeft <= 0 && hasActivePreauth && wizardStep === null && (
            <Flex align="center" gap="2" wrap="wrap">
              <Badge color="amber" variant="soft" size="2">
                <Clock size={12} className="mr-1" />
                {t("bind.ticketExpiredHint")}
              </Badge>
              <Button
                size="1"
                variant="soft"
                onClick={() =>
                  navigate(bindLoginPath(location.pathname, location.search, location.hash), {
                    replace: true,
                  })
                }
              >
                {t("bind.reloginAction")}
              </Button>
            </Flex>
          )}
        </Flex>
        <Flex align="center" gap="2">
          {account?.logged_in && (
            <Badge color="green" variant="soft" size="2">
              <UserCheck size={12} className="mr-1" />
              {account.username}
            </Badge>
          )}
          <Button size="1" variant="ghost" color="gray" onClick={() => navigate("/admin/servers")}>
            {t("bind.backToServers")}
          </Button>
        </Flex>
      </Flex>

      {/* ── 15-minute pre-authorized one-line install ── */}
      <Card>
        <Flex direction="column" gap="3" p="4">
          <Flex align="center" justify="between" wrap="wrap" gap="2">
            <Flex align="center" gap="2">
              <KeyRound size={18} className="text-blue-500" />
              <Text size="3" weight="bold">{t("bind.preauth.title")}</Text>
            </Flex>
            {showPreauthControls && preauthLeft > 0 && (
              <Badge color={preauthLeft > 120 ? "green" : "amber"} variant="soft" size="2">
                <Clock size={12} className="mr-1" />
                {t("bind.preauth.remaining", { time: formatTicketTime(preauthLeft) })}
              </Badge>
            )}
          </Flex>
          <Text size="2" color="gray">
            {t("bind.preauth.description")}
          </Text>
          {!showPreauthControls ? (
            <Flex gap="2" wrap="wrap">
              <Button disabled={preauthBusy} onClick={() => void generatePreauth()}>
                {preauthBusy ? <RefreshCw size={14} className="animate-spin" /> : <KeyRound size={14} />}
                {t("bind.preauth.generate")}
              </Button>
            </Flex>
          ) : (
            <Flex direction="column" gap="3">
              {!preauth && preauthStatus?.active && (
                <Callout.Root color="blue" size="1">
                  <Callout.Text>{t("bind.preauth.activeAfterReload")}</Callout.Text>
                </Callout.Root>
              )}
              <Flex gap="2" wrap="wrap" align="center">
                {preauth && (
                  <>
                    <Select.Root value={platform} onValueChange={(value) => setPlatform(value as InstallPlatform)}>
                      <Select.Trigger aria-label={t("bind.preauth.osLabel")} />
                      <Select.Content>
                        <Select.Item value="linux">Linux</Select.Item>
                        <Select.Item value="macos">macOS</Select.Item>
                        <Select.Item value="windows">Windows</Select.Item>
                      </Select.Content>
                    </Select.Root>
                    <Button
                      disabled={!preauthCommand}
                      onClick={() => void copyText(preauthCommand, t("bind.preauth.copyLabel"))}
                    >
                      <Copy size={14} /> {t("bind.preauth.copyButton")}
                    </Button>
                  </>
                )}
                <Button variant="soft" color="gray" disabled={preauthBusy} onClick={() => void generatePreauth()}>
                  <RefreshCw size={14} /> {t("bind.preauth.regenerate")}
                </Button>
                <Button variant="soft" color="red" disabled={preauthBusy} onClick={() => void revokePreauth()}>
                  <Trash2 size={14} /> {t("bind.preauth.revoke")}
                </Button>
              </Flex>
              {preauthCommand && (
                <details>
                  <summary className="cursor-pointer text-sm text-gray-500">{t("bind.preauth.viewCommand")}</summary>
                  <pre className="mt-2 rounded bg-[var(--gray-a3)] p-3 text-xs whitespace-pre-wrap break-all">{preauthCommand}</pre>
                </details>
              )}
              <Flex
                direction="column"
                gap="2"
                p="3"
                className="rounded-md bg-[var(--gray-a2)] border border-[var(--gray-a4)]"
              >
                <Flex align="center" justify="between" wrap="wrap" gap="2">
                  <Text size="2" weight="medium">
                    {t("bind.preauth.usageSummary", {
                      used: usedCount,
                      remaining: remainingUses,
                      max: maxUses,
                    })}
                  </Text>
                  {enrolledNodes.length > 0 && (
                    <Button size="1" variant="soft" onClick={() => navigate("/admin/servers")}>
                      {t("bind.preauth.viewServers")}
                    </Button>
                  )}
                </Flex>
                {enrolledNodes.length > 0 && (
                  <Flex align="center" gap="2" wrap="wrap">
                    <Text size="1" color="gray">{t("bind.preauth.enrolledNodesLabel")}</Text>
                    {enrolledNodes.map((node) => (
                      <Badge key={node.agent_id} color="green" variant="soft" size="1">
                        <CheckCircle2 size={11} className="mr-1" />
                        {node.name}
                      </Badge>
                    ))}
                  </Flex>
                )}
              </Flex>
            </Flex>
          )}
        </Flex>
      </Card>

      {/* ── code lookup ── */}
      <Card>
        <Flex direction="column" gap="3" p="4">
          <Text size="3" weight="bold">{t("bind.lookup.title")}</Text>
          <Text size="2" color="gray">
            {t("bind.lookup.description")}
          </Text>
          <Flex gap="2" align="center">
            <TextField.Root
              placeholder={t("bind.lookup.placeholder")}
              value={inputCode}
              onChange={(e) => setInputCode(e.target.value.toUpperCase())}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  setCode(inputCode);
                  void lookup(inputCode);
                }
              }}
              style={{ fontFamily: "monospace", letterSpacing: "0.1em", width: "200px" }}
            />
            <Button
              variant="solid"
              onClick={() => {
                setCode(inputCode);
                void lookup(inputCode);
              }}
              disabled={loading || !inputCode.trim()}
            >
              {loading ? <RefreshCw size={14} className="animate-spin" /> : t("bind.lookup.button")}
            </Button>
          </Flex>
          {lookupError && (
            <Callout.Root color="red" size="1">
              <Callout.Icon><XCircle size={14} /></Callout.Icon>
              <Callout.Text>{lookupError}</Callout.Text>
            </Callout.Root>
          )}
        </Flex>
      </Card>

      {/* ── enrollment info ── */}
      {enrollment && (
        <Card>
          <Flex direction="column" gap="3" p="4">
            <Flex align="center" justify="between">
              <Flex align="center" gap="2">
                <MonitorSmartphone size={18} className="text-blue-500" />
                <Text size="3" weight="bold">{t("bind.enrollment.title")}</Text>
              </Flex>
              {st && <Badge color={st.color} size="2">{st.label}</Badge>}
            </Flex>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm bg-[var(--gray-a2)] p-3 rounded-md">
              {enrollment.device?.hostname && (
                <div><span className="text-gray-500">{t("bind.enrollment.hostname")}</span><code>{enrollment.device.hostname}</code></div>
              )}
              {enrollment.device?.operatingSystem && (
                <div><span className="text-gray-500">{t("bind.enrollment.os")}</span>{enrollment.device.operatingSystem} ({enrollment.device?.architecture})</div>
              )}
              {enrollment.remoteIp && (
                <div><span className="text-gray-500">{t("bind.enrollment.remoteIp")}</span><code>{enrollment.remoteIp}</code></div>
              )}
            </div>

            {enrollment.agentKeyFingerprint && (
              <Flex direction="column" gap="1">
                <Text size="1" color="gray">{t("bind.enrollment.fingerprint")}</Text>
                <div className="p-2 bg-[var(--gray-a3)] rounded font-mono text-xs break-all">
                  {enrollment.agentKeyFingerprint}
                </div>
              </Flex>
            )}

            <Callout.Root color="blue" size="1">
              <Callout.Icon><ShieldAlert size={14} /></Callout.Icon>
              <Callout.Text>
                {t("bind.enrollment.verifyNotice")}
              </Callout.Text>
            </Callout.Root>

            {!isPending && (
              <Callout.Root color="gray" size="1">
                <Callout.Text>{t("bind.enrollment.alreadyHandled", { state: st?.label ?? "" })}</Callout.Text>
              </Callout.Root>
            )}
          </Flex>
        </Card>
      )}

      {/* ── action: new node (opens Edit -> Billing -> /admin/servers wizard) ── */}
      {enrollment && isPending && !requestedAgentId && (
        <Card>
          <Flex direction="column" gap="3" p="4">
            <Flex align="center" gap="2">
              <Server size={18} className="text-green-600" />
              <Text size="3" weight="bold">{t("bind.newNode.title")}</Text>
            </Flex>
            <Text size="2" color="gray">
              {t("bind.newNode.description")}
            </Text>
            <Flex gap="2" justify="end">
              <Button color="red" variant="soft" onClick={() => void deny()} disabled={actionBusy}>
                {denying ? <RefreshCw size={14} className="animate-spin" /> : <XCircle size={14} />}
                {t("bind.newNode.deny")}
              </Button>
              <Button onClick={() => void approveNew()} disabled={actionBusy}>
                {approving ? <RefreshCw size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                {t("bind.newNode.approve")}
              </Button>
            </Flex>
          </Flex>
        </Card>
      )}

      {/* ── action: migrate to existing ── */}
      {isPending && requestedAgentId && (
        <Card>
          <Flex direction="column" gap="3" p="4">
            <Text size="3" weight="bold">{t("bind.migrate.title")}</Text>
            <Text size="2">{requestedNode?.name || t("bind.migrate.notFound")}</Text>
            <code className="break-all text-xs">{requestedAgentId}</code>
            <Flex gap="2" justify="end">
              <Button color="red" variant="soft" onClick={() => void deny()} disabled={actionBusy}>
                {denying && <RefreshCw size={14} className="animate-spin" />}
                {t("bind.newNode.deny")}
              </Button>
              <Button onClick={() => setConfirmBindOpen(true)} disabled={actionBusy || !requestedNode}>{t("bind.migrate.reviewAndBind")}</Button>
            </Flex>
          </Flex>
        </Card>
      )}

      {enrollment && isPending && !requestedAgentId && (
        <Card>
          <Flex direction="column" gap="3" p="4">
            <Flex align="center" gap="2">
              <Lock size={18} className="text-orange-500" />
              <Text size="3" weight="bold">{t("bind.existing.title")}</Text>
            </Flex>
            <Text size="2" color="gray">
              {t("bind.existing.description")}
            </Text>
            <Separator size="4" />

            {candidates.length > 0 && (
              <Flex direction="column" gap="2">
                <Text size="2" weight="medium">{t("bind.existing.recommended")}</Text>
                {candidates.map((c) => (
                  <Flex key={c.agentId} align="center" justify="between" gap="2" p="2" className="border rounded-md">
                    <Flex direction="column" gap="1">
                      <Flex align="center" gap="2">
                        <Text size="2" weight="bold">{c.name}</Text>
                        {c.fingerprintMatch && <Badge color="green" size="1">{t("bind.existing.fingerprintMatch")}</Badge>}
                      </Flex>
                      <Text size="1" color="gray">{c.matchReason || c.agentId}</Text>
                    </Flex>
                    <Button
                      size="2"
                      variant="soft"
                      color="orange"
                      onClick={() => {
                        setBindTarget(c.agentId);
                        setConfirmBindOpen(true);
                      }}
                      disabled={actionBusy}
                    >
                      {t("bind.existing.bindHere")}
                    </Button>
                  </Flex>
                ))}
              </Flex>
            )}

            {allServers.length > 0 && (
              <Flex direction="column" gap="2" mt="2">
                <Text size="2" weight="medium">{t("bind.existing.manualSelect")}</Text>
                <Flex gap="2" align="center" wrap="wrap">
                  <Select.Root value={bindTarget || undefined} onValueChange={setBindTarget}>
                    <Select.Trigger placeholder={t("bind.existing.selectPlaceholder")} style={{ minWidth: "220px" }} />
                    <Select.Content>
                      {allServers.map((s) => (
                        <Select.Item key={s.uuid} value={s.uuid}>
                          {s.name} ({s.uuid.slice(0, 8)}...)
                        </Select.Item>
                      ))}
                    </Select.Content>
                  </Select.Root>
                  <Button
                    variant="soft"
                    color="orange"
                    disabled={!bindTarget || actionBusy}
                    onClick={() => setConfirmBindOpen(true)}
                  >
                    {t("bind.existing.bindButton")}
                  </Button>
                </Flex>
              </Flex>
            )}
          </Flex>
        </Card>
      )}

      {/* ── bind confirm dialog ── */}
      <Dialog.Root
        open={confirmBindOpen}
        onOpenChange={(open) => {
          if (!approving) setConfirmBindOpen(open);
        }}
      >
        <Dialog.Content maxWidth="420px">
          <Dialog.Title>{t("bind.confirmBind.title")}</Dialog.Title>
          <Dialog.Description size="2" color="gray">
            {t("bind.confirmBind.description")}
          </Dialog.Description>
          {confirmTarget && (
            <Text as="p" size="2" mt="2">
              {confirmTarget.name} · <code>{confirmTarget.agentId}</code>
            </Text>
          )}
          <Flex gap="2" justify="end" mt="4">
            <Dialog.Close>
              <Button variant="soft" color="gray" disabled={actionBusy}>{t("bind.confirmBind.cancel")}</Button>
            </Dialog.Close>
            <Button color="red" onClick={() => void approveBind()} disabled={actionBusy || !confirmTarget}>
              {approving ? <RefreshCw size={14} className="animate-spin" /> : t("bind.confirmBind.confirm")}
            </Button>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>

      {/* ── Post-approval wizard: Edit Info -> Billing -> /admin/servers ── */}
      {wizardNode && wizardStep === "edit" && (
        <EditNodeDialog
          node={wizardNode}
          open
          title={t("bind.wizard.editTitle")}
          saveLabel={t("bind.wizard.editSave")}
          skipLabel={t("bind.wizard.editSkip")}
          onOpenChange={(open) => { if (!open) finishWizard(); }}
          onSaved={() => void advanceToBilling()}
          onSkip={() => void advanceToBilling()}
        />
      )}
      {wizardNode && wizardStep === "billing" && (
        <BillingNodeDialog
          node={wizardNode}
          open
          title={t("bind.wizard.billingTitle")}
          saveLabel={t("bind.wizard.billingSave")}
          skipLabel={t("bind.wizard.billingSkip")}
          onOpenChange={(open) => { if (!open) finishWizard(); }}
          onSaved={finishWizard}
          onSkip={finishWizard}
        />
      )}
    </div>
  );
};

const BindAuthGate = () => {
  const { t } = useTranslation();
  const { account, loading: accountLoading } = useAccount();
  const location = useLocation();
  const loggedIn = account?.logged_in === true;
  const [expiresAt, setExpiresAt] = React.useState<number | null>();
  const [statusError, setStatusError] = React.useState(false);

  React.useEffect(() => {
    if (!loggedIn) return;
    const controller = new AbortController();
    getBindAuthorizationExpiry(controller.signal).then(
      (expiry) => { if (!controller.signal.aborted) setExpiresAt(expiry); },
      () => { if (!controller.signal.aborted) setStatusError(true); },
    );
    return () => controller.abort();
  }, [loggedIn]);

  if (statusError) {
    return <Text as="p" role="alert" className="p-6">{t("bind.statusLoadError")}</Text>;
  }
  if (accountLoading || (loggedIn && expiresAt === undefined)) {
    return (
      <Flex align="center" justify="center" p="6" style={{ minHeight: "50vh" }}>
        <RefreshCw size={24} className="animate-spin text-gray-400" />
      </Flex>
    );
  }

  if (!loggedIn || !expiresAt) {
    return (
      <Navigate
        to={bindLoginPath(location.pathname, location.search, location.hash)}
        replace
      />
    );
  }

  return <BindPageContent expiresAt={expiresAt} />;
};

export default function BindPage() {
  return (
    <AccountProvider>
      <BindAuthGate />
    </AccountProvider>
  );
}
