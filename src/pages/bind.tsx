import * as React from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  Badge,
  Button,
  Card,
  Callout,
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
  Lock,
  MonitorSmartphone,
  RefreshCw,
  Server,
  ShieldAlert,
  UserCheck,
  UserPlus,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Code, ConnectError } from "@connectrpc/connect";
import { connectUnary, connectClients } from "@/api/connect/client";
import {
  EnrollmentState,
  type PendingEnrollment,
  type EnrollmentCandidate,
} from "@komari/proto/komari/enrollment/v1/enrollment_pb";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { SignatureAlgorithm, type PublicKey } from "@komari/proto/komari/security/v1/security_pb";
import { AccountProvider, useAccount } from "@/contexts/AccountContext";
import {
  getBindAuthorizationExpiry,
  formatTicketTime,
} from "@/utils/bindTicket";
import { bindLoginPath } from "@/utils/loginRedirect";
import { writeClipboardText } from "@/utils/clipboard";
import { agentInstallCommand, agentInstallEndpoint, type InstallPlatform } from "@/utils/agentInstallCommand";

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

function signingAlgorithmName(algorithm: SignatureAlgorithm) {
  if (algorithm === SignatureAlgorithm.MLDSA65) return "ML-DSA-65";
  if (algorithm === SignatureAlgorithm.ED25519) return "Ed25519";
  return "未知";
}

function PanelSigningKey({ signingKey, installOrigin }: { signingKey: PublicKey; installOrigin?: string }) {
  const [fingerprint, setFingerprint] = React.useState<string | null>();
  const encoded = btoa(String.fromCharCode(...signingKey.value));
  const cryptoAvailable = Boolean(globalThis.crypto?.subtle);
  const [platform, setPlatform] = React.useState<InstallPlatform>("linux");
  const endpoint = installOrigin ? agentInstallEndpoint(installOrigin, "") : null;
  const installCommand = endpoint && fingerprint ? agentInstallCommand(platform, endpoint, fingerprint) : null;
  React.useEffect(() => {
    let current = true;
    if (globalThis.crypto?.subtle) {
      void crypto.subtle.digest("SHA-256", Uint8Array.from(signingKey.value)).then(
        (digest) => {
          if (current) setFingerprint(Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""));
        },
        () => { if (current) setFingerprint(null); },
      );
    }
    return () => { current = false; };
  }, [signingKey.value]);
  const copy = async (value: string) => {
    try {
      const result = await writeClipboardText(value);
      if (result.confirmed) toast.success("已复制");
      else toast.info("复制请求已发出，请粘贴后核对");
    } catch {
      toast.error("无法访问剪贴板，请手动复制");
    }
  };
  return (
    <div className="rounded bg-[var(--gray-a3)] p-3">
      <Flex direction="column" gap="2">
        <Text size="2" weight="medium">面板签名公钥 · {signingAlgorithmName(signingKey.algorithm)}</Text>
        <Text size="2">密钥 ID <code className="break-all">{signingKey.keyId}</code></Text>
        <Text size="2">SHA-256 指纹 <code className="break-all">{!cryptoAvailable || fingerprint === null ? "当前页面无法显示指纹" : fingerprint ?? "计算中…"}</code></Text>
        <Flex gap="2" wrap="wrap">
          {fingerprint && (
            <Button size="1" onClick={() => void copy(fingerprint)}>复制 SHA-256 指纹</Button>
          )}
          <Button size="1" variant="soft" onClick={() => void copy(signingKey.keyId)}>复制密钥 ID</Button>
          <Button size="1" variant="soft" onClick={() => void copy(encoded)}>复制公钥</Button>
          {signingKey.algorithm === SignatureAlgorithm.MLDSA65 && (
            <Button asChild size="1" variant="soft">
              <a href={`data:text/plain;charset=utf-8,${encodeURIComponent(encoded + "\n")}`} download="panel-pq.pub">
                下载 panel-pq.pub
              </a>
            </Button>
          )}
        </Flex>
        {installCommand && (
          <Flex direction="column" gap="2" mt="2">
            <Flex gap="2" wrap="wrap">
              <Select.Root value={platform} onValueChange={(value) => setPlatform(value as InstallPlatform)}>
                <Select.Trigger aria-label="目标操作系统" />
                <Select.Content>
                  <Select.Item value="linux">Linux</Select.Item>
                  <Select.Item value="macos">macOS</Select.Item>
                  <Select.Item value="windows">Windows</Select.Item>
                </Select.Content>
              </Select.Root>
              <Button onClick={() => void copy(installCommand)}>复制安装及登记命令</Button>
            </Flex>
            <Text size="2" color="gray">{platform === "windows" ? "在目标机的管理员 PowerShell 中运行。" : "在目标机终端运行。"} 随后在本页输入终端显示的设备码并批准。</Text>
            {platform === "macos" && <Text size="2" color="gray">macOS 安装器会在终端显示登记及启动命令。</Text>}
            <details>
              <summary className="cursor-pointer text-sm">查看完整命令</summary>
              <pre className="whitespace-pre-wrap break-all text-xs">{installCommand}</pre>
            </details>
          </Flex>
        )}
        <details>
          <summary className="cursor-pointer text-sm">查看 Base64 公钥</summary>
          <code className="break-all text-xs">{encoded}</code>
        </details>
      </Flex>
    </div>
  );
}

type SimpleNode = {
  uuid: string;
  name: string;
};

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
  const [approvedAgent, setApprovedAgent] = React.useState("");
  const [panelKeys, setPanelKeys] = React.useState<PublicKey[]>();
  const [enrollmentPin, setEnrollmentPin] = React.useState<PublicKey>();
  const [installOrigin, setInstallOrigin] = React.useState<string>();
  const [installError, setInstallError] = React.useState("");
  const requestedAgentId = enrollment?.requestedAgentId ?? "";
  const requestedNode = candidates.find((candidate) => candidate.agentId === requestedAgentId);
  const requestedAlgorithm = enrollment?.agentKeyAlgorithm;

  // Reusable two-minute authorization window created after a completed login.
  const [ticketTimeLeft, setTicketTimeLeft] = React.useState(() => Math.ceil((expiresAt - Date.now()) / 1000));

  // new-machine form
  const [newName, setNewName] = React.useState("");
  const [newGroup, setNewGroup] = React.useState("");
  const [newRemark, setNewRemark] = React.useState("");

  // existing-machine binding
  const [bindTarget, setBindTarget] = React.useState("");
  const [confirmBindOpen, setConfirmBindOpen] = React.useState(false);

  const [lookupError, setLookupError] = React.useState<string | null>(null);
  const initialLookupDoneRef = React.useRef(false);
  const abortRef = React.useRef<AbortController | null>(null);

  // Ticket live countdown timer
  React.useEffect(() => {
    if (approvedAgent) return;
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
  }, [approvedAgent, expiresAt, location.hash, location.pathname, location.search, navigate]);

  React.useEffect(() => {
    const controller = new AbortController();
    void connectUnary({ signal: controller.signal }, (signal, timeoutMs) =>
      connectClients.enrollment.getTrustBundle({}, {
        signal,
        timeoutMs,
        onHeader: (headers) => {
          if (!controller.signal.aborted) setInstallOrigin(headers.get("X-Komari-Agent-Origin") ?? undefined);
        },
      }),
    ).then(({ signingKeys }) => {
      if (controller.signal.aborted) return;
      const now = Date.now();
      setEnrollmentPin(signingKeys.find((key) =>
        key.algorithm === SignatureAlgorithm.MLDSA65 && key.value.length === 1952 && key.keyId &&
        (!key.notBefore || timestampDate(key.notBefore).getTime() <= now) &&
        !key.notAfter,
      ));
    }, (error: unknown) => {
      if (!controller.signal.aborted) setInstallError(describeBindError(error, "无法读取后量子登记配置").message);
    });
    return () => controller.abort();
  }, []);

  React.useEffect(() => {
    if (!approvedAgent) return;
    const controller = new AbortController();
    void connectUnary({ signal: controller.signal }, (signal, timeoutMs) =>
      connectClients.enrollment.getTrustBundle({ agentId: approvedAgent }, { signal, timeoutMs }),
    ).then(
      ({ signingKeys }) => {
        if (controller.signal.aborted) return;
        const now = Date.now();
        setPanelKeys(signingKeys.filter((key) =>
          ((key.algorithm === SignatureAlgorithm.ED25519 && key.value.length === 32) ||
            (key.algorithm === SignatureAlgorithm.MLDSA65 && key.value.length === 1952)) && key.keyId &&
          (!requestedAlgorithm || key.algorithm === requestedAlgorithm) &&
          (!key.notBefore || timestampDate(key.notBefore).getTime() <= now) &&
          (!key.notAfter || timestampDate(key.notAfter).getTime() > now),
        ));
      },
      () => { if (!controller.signal.aborted) setPanelKeys([]); },
    );
    return () => controller.abort();
  }, [approvedAgent, requestedAlgorithm]);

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
        if (response.enrollment?.device?.hostname) {
          setNewName((prev) => prev || response.enrollment?.device?.hostname || "");
        }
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

  // Load all server nodes for manual bind selection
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

  const approveNew = async () => {
    if (!enrollment || requestedAgentId) return;
    if (Date.now() >= expiresAt) {
      toast.error("绑定小票已过期，请重新登录");
      navigate(bindLoginPath(location.pathname, location.search, location.hash), { replace: true });
      return;
    }
    if (!newName.trim()) {
      toast.error("机器名称不能为空");
      return;
    }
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
                name: newName.trim(),
                group: newGroup.trim(),
                remark: newRemark.trim(),
              },
            },
          },
          { signal, timeoutMs },
        ),
      );
      toast.success(`机器已成功注册：${response.agentId}`);
      setApprovedAgent(response.agentId);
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
      const response = await connectUnary({ signal: controller.signal }, (signal, timeoutMs) =>
        connectClients.enrollmentAdmin.approveEnrollment(
          {
            userCode: code,
            target: { case: "existingAgentId", value: target },
          },
          { signal, timeoutMs },
        ),
      );
      toast.success("已成功绑定到已有机器");
      setApprovedAgent(response.agentId || target);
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

  const st = enrollment ? stateLabel(enrollment.state) : null;
  const isPending = enrollment?.state === EnrollmentState.PENDING;

  if (approvedAgent) {
    return (
      <div className="max-w-2xl mx-auto p-6">
        <Card>
          <Flex direction="column" gap="3" p="4">
            <Text size="4" weight="bold">机器绑定已批准</Text>
            <Text size="2">节点 <code>{approvedAgent}</code></Text>
            <Text size="2" color="gray">配置主机操作时可使用同一 SHA-256 指纹。</Text>
            {panelKeys === undefined ? <Text size="2" role="status">正在读取面板签名公钥…</Text> : panelKeys.length === 0 ? (
              <Text size="2" color="orange" role="status">暂时无法读取有效的面板签名公钥。绑定审批已完成。</Text>
            ) : panelKeys.map((key) => (
              <PanelSigningKey key={`${key.algorithm}:${key.keyId}`} signingKey={key} />
            ))}
            <Button variant="soft" onClick={() => navigate("/admin/servers")}>返回服务器管理</Button>
          </Flex>
        </Card>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto p-6 flex flex-col gap-6">
      <Flex justify="between" align="center" wrap="wrap" gap="2">
        <Flex align="center" gap="3">
          <UserPlus size={22} className="text-blue-500" />
          <Text size="5" weight="bold">机器绑定与授权</Text>
          {ticketTimeLeft > 0 && (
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
              控制台登录：{account.username}
            </Badge>
          )}
          <Button
            size="1"
            variant="ghost"
            color="gray"
            onClick={() => navigate("/admin/servers")}
          >
            返回服务器管理
          </Button>
        </Flex>
      </Flex>

      {installError && (
        <Callout.Root color="amber" role="alert">
          <Callout.Text>{installError} <Link className="underline" to="/admin/settings/general#trusted-proxies">网络接入设置</Link></Callout.Text>
        </Callout.Root>
      )}
      {enrollmentPin && (
        <Card>
          <Flex direction="column" gap="2" p="4">
            <Text size="3" weight="bold">后量子 Agent 登记</Text>
            {!installOrigin && <Text size="2" color="orange">当前入口未提供同源安装地址。请在面板的 HTTPS 地址打开绑定页，或在网络接入中核对代理和 Agent 地址。</Text>}
            <PanelSigningKey key={enrollmentPin.keyId} signingKey={enrollmentPin} installOrigin={installOrigin} />
          </Flex>
        </Card>
      )}

      {/* ── code lookup ── */}
      <Card>
        <Flex direction="column" gap="3" p="4">
          <Text size="3" weight="bold">1. 输入设备验证码</Text>
          <Text size="2" color="gray">
            在目标机器上运行 <code>komari-agent login</code> 或 <code>komari-agent enroll</code>，将终端中显示的 8 位验证码填入此处进行查询。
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
              {loading ? <RefreshCw size={14} className="animate-spin" /> : "查询验证码"}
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
                <Text size="3" weight="bold">2. 申请设备详情</Text>
              </Flex>
              {st && <Badge color={st.color} size="2">{st.label}</Badge>}
            </Flex>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm bg-[var(--gray-a2)] p-3 rounded-md">
              {enrollment.device?.hostname && (
                <div><span className="text-gray-500">报告主机名：</span><code>{enrollment.device.hostname}</code></div>
              )}
              {enrollment.device?.operatingSystem && (
                <div><span className="text-gray-500">操作系统：</span>{enrollment.device.operatingSystem} ({enrollment.device?.architecture})</div>
              )}
              {enrollment.remoteIp && (
                <div><span className="text-gray-500">来源 IP：</span><code>{enrollment.remoteIp}</code></div>
              )}
            </div>

            {enrollment.agentKeyFingerprint && (
              <Flex direction="column" gap="1" mt="1">
                <Text size="1" color="gray">客户端公钥指纹 (SHA-256)</Text>
                <div className="p-2 bg-[var(--gray-a3)] rounded font-mono text-xs break-all">
                  {enrollment.agentKeyFingerprint}
                </div>
              </Flex>
            )}
            {requestedAlgorithm ? (
              <Text size="2">Agent 签名算法 <code>{signingAlgorithmName(requestedAlgorithm)}</code></Text>
            ) : null}

            <Callout.Root color="blue" size="1">
              <Callout.Icon><ShieldAlert size={14} /></Callout.Icon>
              <Callout.Text>
                安全核验：请确认终端打印的公钥指纹与上方一致，防止中间人伪造请求。
              </Callout.Text>
            </Callout.Root>

            {!isPending && (
              <Callout.Root color="gray" size="1">
                <Callout.Text>该验证码申请已处于「{st?.label}」状态，无法继续执行审批。</Callout.Text>
              </Callout.Root>
            )}
          </Flex>
        </Card>
      )}

      {/* ── action: new machine ── */}
      {enrollment && isPending && !requestedAgentId && (
        <Card>
          <Flex direction="column" gap="3" p="4">
            <Flex align="center" gap="2">
              <Server size={18} className="text-green-600" />
              <Text size="3" weight="bold">选项 A：接入为新机器</Text>
            </Flex>
            <Text size="2" color="gray">
              在监控面板中创建一台全新的节点记录并分配新的机器编号。
            </Text>
            <Flex direction="column" gap="2">
              <Flex direction="column" gap="1">
                <Text size="1" color="gray">机器名称 *</Text>
                <TextField.Root
                  placeholder={enrollment.device?.hostname ?? "my-server"}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
              </Flex>
              <Flex direction="column" gap="1">
                <Text size="1" color="gray">分组（可选）</Text>
                <TextField.Root
                  placeholder="default"
                  value={newGroup}
                  onChange={(e) => setNewGroup(e.target.value)}
                />
              </Flex>
              <Flex direction="column" gap="1">
                <Text size="1" color="gray">备注（可选）</Text>
                <TextField.Root
                  placeholder="节点备注信息"
                  value={newRemark}
                  onChange={(e) => setNewRemark(e.target.value)}
                />
              </Flex>
            </Flex>
            <Flex gap="2" justify="end" mt="2">
              <Button color="red" variant="soft" onClick={() => void deny()} disabled={approving}>
                <XCircle size={14} />拒绝申请
              </Button>
              <Button onClick={() => void approveNew()} disabled={approving || !newName.trim()}>
                <CheckCircle2 size={14} />确认作为新机器接入
              </Button>
            </Flex>
          </Flex>
        </Card>
      )}

      {/* ── action: bind to existing ── */}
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
              <Text size="3" weight="bold">选项 B：绑定到已有机器</Text>
            </Flex>
            <Text size="2" color="gray">
              将申请客户端绑定到系统中已存在的节点（保留原有监控历史与数据）。当前两分钟授权已覆盖此操作，请核对目标机器后确认。
            </Text>
            <Separator size="4" />

            {candidates.length > 0 && (
              <Flex direction="column" gap="2">
                <Text size="2" weight="medium">推荐匹配的机器：</Text>
                {candidates.map((c) => (
                  <Flex key={c.agentId} align="center" justify="between" gap="2" p="2" className="border rounded-md">
                    <Flex direction="column" gap="1">
                      <Flex align="center" gap="2">
                        <Text size="2" weight="bold">{c.name}</Text>
                        {c.fingerprintMatch && <Badge color="green" size="1">指纹完全匹配</Badge>}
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
                      绑定到此机器
                    </Button>
                  </Flex>
                ))}
              </Flex>
            )}

            {allServers.length > 0 && (
              <Flex direction="column" gap="2" mt="2">
                <Text size="2" weight="medium">或者从所有机器中手动选择：</Text>
                <Flex gap="2" align="center">
                  <Select.Root value={bindTarget || undefined} onValueChange={setBindTarget}>
                    <Select.Trigger placeholder="选择目标机器..." style={{ minWidth: "220px" }} />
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
          <Dialog.Title>确认绑定到已有机器</Dialog.Title>
          <Dialog.Description size="2" color="gray">
            绑定操作会将目标机器的历史记录及权限授予当前申请设备。请确认设备信息和目标机器无误。
          </Dialog.Description>
          {requestedNode && <Text as="p" size="2" mt="2">{requestedNode.name} · <code>{requestedAgentId}</code></Text>}
          <Flex gap="2" justify="end" mt="4">
            <Dialog.Close>
              <Button variant="soft" color="gray">取消</Button>
            </Dialog.Close>
            <Button
              color="red"
              onClick={() => void approveBind()}
              disabled={approving}
            >
              {approving ? <RefreshCw size={14} className="animate-spin" /> : "确认并绑定"}
            </Button>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>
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
