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
import { toast } from "sonner";
import { Code, ConnectError } from "@connectrpc/connect";
import { connectClients, connectUnary } from "@/api/connect/client";
import { listAdminNodes } from "@/api/connect/admin";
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

function stateLabel(state: EnrollmentState) {
  switch (state) {
    case EnrollmentState.PENDING:
      return { label: "待批准", color: "orange" as const };
    case EnrollmentState.APPROVED:
      return { label: "已批准", color: "green" as const };
    case EnrollmentState.DENIED:
      return { label: "已拒绝", color: "red" as const };
    case EnrollmentState.EXPIRED:
      return { label: "已过期", color: "gray" as const };
    default:
      return { label: "未知", color: "gray" as const };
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
  const [wizardNode, setWizardNode] = React.useState<NodeDetail | null>(null);
  const [wizardStep, setWizardStep] = React.useState<"edit" | "billing" | null>(null);
  const requestedAgentId = enrollment?.requestedAgentId ?? "";
  const requestedNode = candidates.find((candidate) => candidate.agentId === requestedAgentId);

  // Reusable two-minute authorization window created after a completed login.
  const [ticketTimeLeft, setTicketTimeLeft] = React.useState(() => Math.ceil((expiresAt - Date.now()) / 1000));

  // 15-minute pre-authorization install command
  const [platform, setPlatform] = React.useState<InstallPlatform>("linux");
  const [preauth, setPreauth] = React.useState<PreauthState | null>(null);
  const [preauthBusy, setPreauthBusy] = React.useState(false);
  const [preauthLeft, setPreauthLeft] = React.useState(0);

  // existing-machine binding
  const [bindTarget, setBindTarget] = React.useState("");
  const [confirmBindOpen, setConfirmBindOpen] = React.useState(false);

  const [lookupError, setLookupError] = React.useState<string | null>(null);
  const initialLookupDoneRef = React.useRef(false);
  const abortRef = React.useRef<AbortController | null>(null);

  // Ticket live countdown timer (pause redirecting while the post-approval wizard is open)
  React.useEffect(() => {
    if (wizardStep !== null) return;
    const updateCountdown = () => {
      const remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
      setTicketTimeLeft(remaining);
      if (remaining <= 0) {
        toast.warning("绑定小票已过期，请重新登录");
        navigate(bindLoginPath(location.pathname, location.search, location.hash), { replace: true });
      }
    };
    updateCountdown();
    const interval = setInterval(updateCountdown, 1000);
    return () => clearInterval(interval);
  }, [expiresAt, location.hash, location.pathname, location.search, navigate, wizardStep]);

  // Preauth countdown timer
  React.useEffect(() => {
    if (!preauth) {
      setPreauthLeft(0);
      return;
    }
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((preauth.expiresAtMs - Date.now()) / 1000));
      setPreauthLeft(remaining);
      if (remaining <= 0) {
        setPreauth(null);
      }
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [preauth]);

  const generatePreauth = async () => {
    setPreauthBusy(true);
    try {
      const response = await fetch("/api/admin/bind/preauth", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
      });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 401 || response.status === 403) {
        toast.error(payload?.message || "绑定小票已过期，请重新登录");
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
      };
      const expiresAtMs = data.expires_at
        ? Date.parse(data.expires_at)
        : Date.now() + (data.expires_in ?? 900) * 1000;
      setPreauth({
        token: data.token,
        fingerprint: data.fingerprint,
        endpoint: data.endpoint,
        expiresAtMs: Number.isFinite(expiresAtMs) ? expiresAtMs : Date.now() + 900_000,
      });
      toast.success("已生成 15 分钟预授权安装命令");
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
      toast.success("已撤销预授权命令");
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
      if (result.confirmed) toast.success(`已复制${label}`);
      else toast.info("复制请求已发出，请粘贴后核对");
    } catch {
      toast.error("无法访问剪贴板，请手动复制");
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
        const failure = describeBindError(err, "验证码不存在或已过期");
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
    if (!enrollment || requestedAgentId) return;
    if (Date.now() >= expiresAt) {
      toast.error("绑定小票已过期，请重新登录");
      navigate(bindLoginPath(location.pathname, location.search, location.hash), { replace: true });
      return;
    }
    const defaultName = enrollment.device?.hostname?.trim() || `node-${code.replace(/-/g, "")}`;
    setApproving(true);
    const controller = new AbortController();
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
      toast.success(`节点已创建：${defaultName}`);
      const node = await refreshWizardNode(response.agentId, defaultName);
      setWizardNode(node);
      setWizardStep("edit");
    } catch (err) {
      const failure = describeBindError(err, "注册失败");
      toast.error(failure.message);
      if (failure.invalidatesTicket) {
        navigate(bindLoginPath(location.pathname, location.search, location.hash), { replace: true });
      }
    } finally {
      setApproving(false);
    }
  };

  const approveBind = async () => {
    const target = requestedAgentId || bindTarget;
    if (!enrollment || !target || (requestedAgentId && !requestedNode)) return;
    if (Date.now() >= expiresAt) {
      toast.error("绑定小票已过期，请重新登录");
      navigate(bindLoginPath(location.pathname, location.search, location.hash), { replace: true });
      return;
    }
    setApproving(true);
    setConfirmBindOpen(false);
    const controller = new AbortController();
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
      toast.success("已成功绑定到已有节点");
      navigate("/admin/servers");
    } catch (err) {
      const failure = describeBindError(err, "绑定失败");
      toast.error(failure.message);
      if (failure.invalidatesTicket) {
        navigate(bindLoginPath(location.pathname, location.search, location.hash), { replace: true });
      }
    } finally {
      setApproving(false);
    }
  };

  const deny = async () => {
    if (!enrollment) return;
    if (Date.now() >= expiresAt) {
      toast.error("绑定小票已过期，请重新登录");
      navigate(bindLoginPath(location.pathname, location.search, location.hash), { replace: true });
      return;
    }
    const controller = new AbortController();
    try {
      await connectUnary({ signal: controller.signal }, (signal, timeoutMs) =>
        connectClients.enrollmentAdmin.denyEnrollment(
          { userCode: code },
          { signal, timeoutMs },
        ),
      );
      toast.success("申请已拒绝");
      setEnrollment(null);
    } catch (err) {
      const failure = describeBindError(err, "拒绝失败");
      toast.error(failure.message);
      if (failure.invalidatesTicket) {
        navigate(bindLoginPath(location.pathname, location.search, location.hash), { replace: true });
      }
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

  const st = enrollment ? stateLabel(enrollment.state) : null;
  const isPending = enrollment?.state === EnrollmentState.PENDING;

  return (
    <div className="max-w-2xl mx-auto p-6 flex flex-col gap-6">
      <Flex justify="between" align="center" wrap="wrap" gap="2">
        <Flex align="center" gap="3">
          <UserPlus size={22} className="text-blue-500" />
          <Text size="5" weight="bold">节点绑定与预授权</Text>
          {ticketTimeLeft > 0 && wizardStep === null && (
            <Badge color={ticketTimeLeft > 30 ? "green" : "red"} variant="soft" size="2">
              <Clock size={12} className="mr-1" />
              授权有效剩余时间：{formatTicketTime(ticketTimeLeft)}
            </Badge>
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
            返回服务器管理
          </Button>
        </Flex>
      </Flex>

      {/* ── 15-minute pre-authorized one-line install ── */}
      <Card>
        <Flex direction="column" gap="3" p="4">
          <Flex align="center" justify="between" wrap="wrap" gap="2">
            <Flex align="center" gap="2">
              <KeyRound size={18} className="text-blue-500" />
              <Text size="3" weight="bold">15 分钟预授权一键接入</Text>
            </Flex>
            {preauth && preauthLeft > 0 && (
              <Badge color={preauthLeft > 120 ? "green" : "amber"} variant="soft" size="2">
                <Clock size={12} className="mr-1" />
                剩余有效：{formatTicketTime(preauthLeft)}
              </Badge>
            )}
          </Flex>
          <Text size="2" color="gray">
            生成的命令自动携带面板 SHA-256 指纹与 15 分钟有效的预授权码，目标机运行后会自动完成接入并上线，无需再回来输入配对码。
          </Text>
          {!preauth ? (
            <Flex gap="2" wrap="wrap">
              <Button disabled={preauthBusy} onClick={() => void generatePreauth()}>
                {preauthBusy ? <RefreshCw size={14} className="animate-spin" /> : <KeyRound size={14} />}
                生成 15 分钟预授权命令
              </Button>
            </Flex>
          ) : (
            <Flex direction="column" gap="2">
              <Flex gap="2" wrap="wrap" align="center">
                <Select.Root value={platform} onValueChange={(value) => setPlatform(value as InstallPlatform)}>
                  <Select.Trigger aria-label="目标操作系统" />
                  <Select.Content>
                    <Select.Item value="linux">Linux</Select.Item>
                    <Select.Item value="macos">macOS</Select.Item>
                    <Select.Item value="windows">Windows</Select.Item>
                  </Select.Content>
                </Select.Root>
                <Button disabled={!preauthCommand} onClick={() => void copyText(preauthCommand, "预授权安装命令")}>
                  <Copy size={14} /> 复制预授权安装命令
                </Button>
                <Button variant="soft" color="gray" disabled={preauthBusy} onClick={() => void generatePreauth()}>
                  <RefreshCw size={14} /> 重新生成
                </Button>
                <Button variant="soft" color="red" disabled={preauthBusy} onClick={() => void revokePreauth()}>
                  <Trash2 size={14} /> 撤销
                </Button>
              </Flex>
              {preauthCommand && (
                <details>
                  <summary className="cursor-pointer text-sm text-gray-500">查看完整命令</summary>
                  <pre className="mt-2 rounded bg-[var(--gray-a3)] p-3 text-xs whitespace-pre-wrap break-all">{preauthCommand}</pre>
                </details>
              )}
            </Flex>
          )}
        </Flex>
      </Card>

      {/* ── code lookup ── */}
      <Card>
        <Flex direction="column" gap="3" p="4">
          <Text size="3" weight="bold">配对码绑定</Text>
          <Text size="2" color="gray">
            在目标机器运行通用安装命令后，将终端显示的 8 位配对码填入此处。
          </Text>
          <Flex gap="2" align="center">
            <TextField.Root
              placeholder="ABCD-EFGH"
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
              {loading ? <RefreshCw size={14} className="animate-spin" /> : "查询配对码"}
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
                <Text size="3" weight="bold">申请设备详情</Text>
              </Flex>
              {st && <Badge color={st.color} size="2">{st.label}</Badge>}
            </Flex>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm bg-[var(--gray-a2)] p-3 rounded-md">
              {enrollment.device?.hostname && (
                <div><span className="text-gray-500">主机名：</span><code>{enrollment.device.hostname}</code></div>
              )}
              {enrollment.device?.operatingSystem && (
                <div><span className="text-gray-500">系统：</span>{enrollment.device.operatingSystem} ({enrollment.device?.architecture})</div>
              )}
              {enrollment.remoteIp && (
                <div><span className="text-gray-500">来源 IP：</span><code>{enrollment.remoteIp}</code></div>
              )}
            </div>

            {enrollment.agentKeyFingerprint && (
              <Flex direction="column" gap="1">
                <Text size="1" color="gray">客户端公钥指纹 (SHA-256)</Text>
                <div className="p-2 bg-[var(--gray-a3)] rounded font-mono text-xs break-all">
                  {enrollment.agentKeyFingerprint}
                </div>
              </Flex>
            )}

            <Callout.Root color="blue" size="1">
              <Callout.Icon><ShieldAlert size={14} /></Callout.Icon>
              <Callout.Text>
                请确认设备信息与终端一致，再选择接入为新节点或绑定到已有节点。
              </Callout.Text>
            </Callout.Root>

            {!isPending && (
              <Callout.Root color="gray" size="1">
                <Callout.Text>该申请已处于「{st?.label}」状态，无法继续审批。</Callout.Text>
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
              <Text size="3" weight="bold">接入为新节点</Text>
            </Flex>
            <Text size="2" color="gray">
              点击后立即创建节点并进入「编辑信息」→「设置账单」向导（每步均可直接跳过），完成后自动返回服务器列表。
            </Text>
            <Flex gap="2" justify="end">
              <Button color="red" variant="soft" onClick={() => void deny()} disabled={approving}>
                <XCircle size={14} />拒绝申请
              </Button>
              <Button onClick={() => void approveNew()} disabled={approving}>
                {approving ? <RefreshCw size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                接入为新节点
              </Button>
            </Flex>
          </Flex>
        </Card>
      )}

      {/* ── action: migrate to existing ── */}
      {isPending && requestedAgentId && (
        <Card>
          <Flex direction="column" gap="3" p="4">
            <Text size="3" weight="bold">迁移到指定节点</Text>
            <Text size="2">{requestedNode?.name || "目标节点未找到"}</Text>
            <code className="break-all text-xs">{requestedAgentId}</code>
            <Flex gap="2" justify="end">
              <Button color="red" variant="soft" onClick={() => void deny()} disabled={approving}>拒绝申请</Button>
              <Button onClick={() => setConfirmBindOpen(true)} disabled={approving || !requestedNode}>核对并绑定</Button>
            </Flex>
          </Flex>
        </Card>
      )}

      {enrollment && isPending && !requestedAgentId && (
        <Card>
          <Flex direction="column" gap="3" p="4">
            <Flex align="center" gap="2">
              <Lock size={18} className="text-orange-500" />
              <Text size="3" weight="bold">绑定到已有节点</Text>
            </Flex>
            <Text size="2" color="gray">
              将申请客户端绑定到系统中已存在的节点，保留原有监控历史与配置。
            </Text>
            <Separator size="4" />

            {candidates.length > 0 && (
              <Flex direction="column" gap="2">
                <Text size="2" weight="medium">推荐匹配：</Text>
                {candidates.map((c) => (
                  <Flex key={c.agentId} align="center" justify="between" gap="2" p="2" className="border rounded-md">
                    <Flex direction="column" gap="1">
                      <Flex align="center" gap="2">
                        <Text size="2" weight="bold">{c.name}</Text>
                        {c.fingerprintMatch && <Badge color="green" size="1">指纹匹配</Badge>}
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
                      disabled={approving}
                    >
                      绑定到此节点
                    </Button>
                  </Flex>
                ))}
              </Flex>
            )}

            {allServers.length > 0 && (
              <Flex direction="column" gap="2" mt="2">
                <Text size="2" weight="medium">或手动选择：</Text>
                <Flex gap="2" align="center" wrap="wrap">
                  <Select.Root value={bindTarget || undefined} onValueChange={setBindTarget}>
                    <Select.Trigger placeholder="选择目标节点..." style={{ minWidth: "220px" }} />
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
                    disabled={!bindTarget || approving}
                    onClick={() => setConfirmBindOpen(true)}
                  >
                    绑定
                  </Button>
                </Flex>
              </Flex>
            )}
          </Flex>
        </Card>
      )}

      {/* ── bind confirm dialog ── */}
      <Dialog.Root open={confirmBindOpen} onOpenChange={setConfirmBindOpen}>
        <Dialog.Content maxWidth="420px">
          <Dialog.Title>确认绑定到已有节点</Dialog.Title>
          <Dialog.Description size="2" color="gray">
            绑定操作会将目标节点的历史记录及权限授予当前申请设备。请确认目标节点无误。
          </Dialog.Description>
          {requestedNode && <Text as="p" size="2" mt="2">{requestedNode.name} · <code>{requestedAgentId}</code></Text>}
          <Flex gap="2" justify="end" mt="4">
            <Dialog.Close>
              <Button variant="soft" color="gray">取消</Button>
            </Dialog.Close>
            <Button color="red" onClick={() => void approveBind()} disabled={approving}>
              {approving ? <RefreshCw size={14} className="animate-spin" /> : "确认并绑定"}
            </Button>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>

      {/* ── Post-approval wizard: Edit Info -> Billing -> /admin/servers ── */}
      {wizardNode && wizardStep === "edit" && (
        <EditNodeDialog
          node={wizardNode}
          open
          title="1/2 编辑节点信息"
          saveLabel="保存并设置账单"
          skipLabel="跳过"
          onOpenChange={(open) => { if (!open) finishWizard(); }}
          onSaved={() => void advanceToBilling()}
          onSkip={() => void advanceToBilling()}
        />
      )}
      {wizardNode && wizardStep === "billing" && (
        <BillingNodeDialog
          node={wizardNode}
          open
          title="2/2 设置账单"
          saveLabel="保存并前往服务器列表"
          skipLabel="跳过并完成"
          onOpenChange={(open) => { if (!open) finishWizard(); }}
          onSaved={finishWizard}
          onSkip={finishWizard}
        />
      )}
    </div>
  );
};

const BindAuthGate = () => {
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
    return <Text as="p" role="alert" className="p-6">暂时无法读取绑定授权，请刷新页面重试。</Text>;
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
