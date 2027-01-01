import { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback, type CSSProperties, type KeyboardEvent } from "react";
import { AdminPageLoading } from "@/components/admin/AdminLoading";
import { useNodeDetails } from "@/contexts/NodeDetailsContext";
import { useTranslation } from "react-i18next";
import {
    Button,
    Callout,
    Card,
    Flex,
    Text,
    Badge,
    Checkbox,
} from "@radix-ui/themes";
import { Play, AlertCircle, CheckCircle2, Copy, Clock, Square, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { writeClipboardText } from "@/utils/clipboard";
import AdminPageTitle from "@/components/admin/AdminPageTitle";
import NodeSelector from "@/components/NodeSelector";
import { SettingCardCollapse } from "@/components/admin/SettingCard";
import { cancelRemoteExecution, createRemoteExecutions, listRemoteAgentCapabilities, watchRemoteExecution } from "@/api/connect/remote";
import SensitiveActionDialog, { type SensitiveAction } from "@/components/SensitiveActionDialog";
import { executionCredentialTargets, resolveExecutionDefaults } from "@/utils/credentialAction";
import { createStreamOutputDecoder } from "@/utils/streamOutput";
import { resolveExecTaskStatus } from "@/utils/execTaskStatus";
import { OperationState } from "@komari/proto/komari/common/v1/common_pb";

interface TaskResult {
    task_id: string;
    client: string;
    client_info?: {
        uuid: string;
        name: string;
        [key: string]: any;
    };
    result: string;
    exit_code: number | null;
    finished_at: string | null;
    created_at: string;
    state?: OperationState;
    streamError?: string | null;
}

const COMMAND_EDITOR_ID = "remote-exec-command-editor";
const COMMAND_EDITOR_COLLAPSED_LINES = 3;
const COMMAND_EDITOR_LINE_HEIGHT_VAR = "--command-editor-line-height";
const COMMAND_EDITOR_VERTICAL_PADDING_VAR = "--command-editor-vertical-padding";
const COMMAND_EDITOR_COLLAPSED_HEIGHT = `calc(${COMMAND_EDITOR_COLLAPSED_LINES} * var(${COMMAND_EDITOR_LINE_HEIGHT_VAR}) + var(${COMMAND_EDITOR_VERTICAL_PADDING_VAR}))`;
const COMMAND_EDITOR_LINE_NUMBER_LIMIT = 500;

const parsePixelValue = (value: string) => {
    const parsedValue = Number.parseFloat(value);
    return Number.isFinite(parsedValue) ? parsedValue : 0;
};

const getCommandEditorBorderHeight = (element: HTMLElement | null) => {
    if (!element) {
        return 0;
    }

    const style = window.getComputedStyle(element);
    return parsePixelValue(style.borderTopWidth) + parsePixelValue(style.borderBottomWidth);
};

const getCommandEditorCollapsedHeight = (textarea: HTMLTextAreaElement, editor: HTMLElement | null) => {
    const style = window.getComputedStyle(textarea);
    const lineHeight = parsePixelValue(style.lineHeight);
    const verticalPadding = parsePixelValue(style.paddingTop) + parsePixelValue(style.paddingBottom);

    return COMMAND_EDITOR_COLLAPSED_LINES * lineHeight + verticalPadding + getCommandEditorBorderHeight(editor);
};

const ExecPage = () => {
    return <ExecContent />;
};

const ExecContent = () => {
    const { t } = useTranslation();
    const { nodeDetail, isLoading, error } = useNodeDetails();
    const [command, setCommand] = useState("");
    const [selectedNodes, setSelectedNodes] = useState<string[]>([]);
    const [executing, setExecuting] = useState(false);
    const [runAsRoot, setRunAsRoot] = useState(false);
    const [rootCapableNodes, setRootCapableNodes] = useState<Set<string>>(new Set());
    const [results, setResults] = useState<TaskResult[]>([]);
    const [taskId, setTaskId] = useState<string | null>(null);
    const [commandFocused, setCommandFocused] = useState(false);
    const [commandEditorHeight, setCommandEditorHeight] = useState(COMMAND_EDITOR_COLLAPSED_HEIGHT);
    const [twoFaState, setTwoFaState] = useState<"loading" | "enabled" | "disabled" | "error">("loading");
    const [twoFaError, setTwoFaError] = useState<string | null>(null);
    const twoFaAbortRef = useRef<AbortController | null>(null);
    const twoFaEnabled = twoFaState === "enabled";
    const [credentialAction, setCredentialAction] = useState<SensitiveAction | null>(null);
    const [executionCapableNodes, setExecutionCapableNodes] = useState<Set<string>>(new Set());
    const [capabilitiesState, setCapabilitiesState] = useState<"loading" | "ready" | "error">("loading");
    const [capabilitiesError, setCapabilitiesError] = useState<string | null>(null);
    const capabilitiesAbortRef = useRef<AbortController | null>(null);

    const executionControllersRef = useRef(new Map<string, AbortController>());
    const executionSequenceRef = useRef(new Map<string, bigint>());
    const executeInFlightRef = useRef(false);
    const commandTextareaRef = useRef<HTMLTextAreaElement | null>(null);
    const commandEditorRef = useRef<HTMLDivElement | null>(null);
    const commandLineGutterRef = useRef<HTMLDivElement | null>(null);

    const commandLineCount = useMemo(() => {
        return command === "" ? 1 : command.split("\n").length;
    }, [command]);

    const commandLineLabels = useMemo(() => {
        if (commandFocused) {
            const renderedLineCount = Math.min(commandLineCount, COMMAND_EDITOR_LINE_NUMBER_LIMIT);
            const labels = Array.from({ length: renderedLineCount }, (_, index) => String(index + 1));

            if (commandLineCount > renderedLineCount) {
                labels.push(`+${commandLineCount - renderedLineCount}`);
            }

            return labels;
        }

        if (commandLineCount <= COMMAND_EDITOR_COLLAPSED_LINES) {
            return Array.from({ length: commandLineCount }, (_, index) => String(index + 1));
        }

        const visibleNumberedLines = COMMAND_EDITOR_COLLAPSED_LINES - 1;
        const remainingLines = commandLineCount - visibleNumberedLines;
        return [
            ...Array.from({ length: visibleNumberedLines }, (_, index) => String(index + 1)),
            `+${remainingLines}`,
        ];
    }, [commandFocused, commandLineCount]);

    const commandEditorStyle = useMemo<CSSProperties>(() => ({
        [COMMAND_EDITOR_LINE_HEIGHT_VAR]: "1.5rem",
        [COMMAND_EDITOR_VERTICAL_PADDING_VAR]: "1.5rem",
        height: commandEditorHeight,
        maxHeight: commandFocused ? "60vh" : COMMAND_EDITOR_COLLAPSED_HEIGHT,
    }), [commandEditorHeight, commandFocused]);

    useEffect(() => {
        return () => {
            for (const controller of executionControllersRef.current.values()) {
                controller.abort();
            }
            executionControllersRef.current.clear();
        };
    }, []);

    const loadCapabilities = useCallback(() => {
        capabilitiesAbortRef.current?.abort();
        const controller = new AbortController();
        capabilitiesAbortRef.current = controller;
        setCapabilitiesState("loading");
        setCapabilitiesError(null);
        void listRemoteAgentCapabilities(controller.signal)
            .then((agents) => {
                if (controller.signal.aborted) return;
                const supported = new Set(
                    agents
                        .filter((agent) => agent.capabilities?.execution?.available === true)
                        .map((agent) => agent.agentId),
                );
                setExecutionCapableNodes(supported);
                setRootCapableNodes(new Set(
                    agents
                        .filter((agent) => agent.capabilities?.rootExecution?.available === true)
                        .map((agent) => agent.agentId),
                ));
                setSelectedNodes((current) => current.filter((agentId) => supported.has(agentId)));
                setCapabilitiesState("ready");
            })
            .catch((error) => {
                if (controller.signal.aborted) return;
                const message = error instanceof Error ? error.message : t("common.unknownError");
                setExecutionCapableNodes(new Set());
                setRootCapableNodes(new Set());
                setSelectedNodes([]);
                setCapabilitiesError(message);
                setCapabilitiesState("error");
                toast.error(message);
            });
    }, [t]);

    useEffect(() => {
        loadCapabilities();
        return () => {
            capabilitiesAbortRef.current?.abort();
        };
    }, [loadCapabilities]);

    const loadTwoFaState = useCallback(() => {
        twoFaAbortRef.current?.abort();
        const controller = new AbortController();
        twoFaAbortRef.current = controller;
        setTwoFaState("loading");
        setTwoFaError(null);
        fetch("/api/me", { signal: controller.signal })
            .then(async (response) => {
                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}`);
                }
                const data = await response.json().catch(() => null);
                if (!data || typeof data !== "object") {
                    throw new Error("Invalid account response");
                }
                if (!controller.signal.aborted) {
                    setTwoFaState((data.trusted_2fa_enabled ?? data["2fa_enabled"]) ? "enabled" : "disabled");
                }
            })
            .catch((err) => {
                if (!controller.signal.aborted) {
                    setTwoFaError(err instanceof Error ? err.message : t("common.unknownError"));
                    setTwoFaState("error");
                }
            });
    }, [t]);

    useEffect(() => {
        loadTwoFaState();
        return () => {
            twoFaAbortRef.current?.abort();
        };
    }, [loadTwoFaState]);

    useLayoutEffect(() => {
        const textarea = commandTextareaRef.current;
        if (!textarea) {
            return;
        }

        if (!commandFocused) {
            textarea.scrollTop = 0;
            if (commandLineGutterRef.current) {
                commandLineGutterRef.current.scrollTop = 0;
            }
            setCommandEditorHeight(COMMAND_EDITOR_COLLAPSED_HEIGHT);
            return;
        }

        textarea.style.height = "0px";

        const measuredHeight = textarea.scrollHeight + getCommandEditorBorderHeight(commandEditorRef.current);
        const collapsedHeight = getCommandEditorCollapsedHeight(textarea, commandEditorRef.current);

        setCommandEditorHeight(`${Math.max(collapsedHeight, measuredHeight)}px`);
        textarea.style.height = "100%";
    }, [command, commandFocused]);

    const startWatchExecution = useCallback((executionId: string, initialOutput = "", afterSequence = 0n) => {
        executionControllersRef.current.get(executionId)?.abort();
        const controller = new AbortController();
        executionControllersRef.current.set(executionId, controller);
        setResults((current) => current.map((result) => result.task_id === executionId
            ? { ...result, streamError: null }
            : result));
        void (async () => {
            const decoder = createStreamOutputDecoder();
            let output = initialOutput;
            let reachedTerminal = false;
            try {
                for await (const update of watchRemoteExecution({ executionId, afterSequence, signal: controller.signal })) {
                    const event = update.event;
                    if (!event) continue;
                    executionSequenceRef.current.set(executionId, event.sequence);
                    output += decoder.decode(event.stream, event.output);
                    const finished = [OperationState.CANCELLED, OperationState.DEADLINE_EXCEEDED, OperationState.FAILED, OperationState.SUCCEEDED].includes(event.state);
                    if (finished) {
                        reachedTerminal = true;
                        output += decoder.finish();
                    }
                    setResults((current) => current.map((result) => result.task_id === executionId ? {
                        ...result,
                        result: output,
                        state: event.state,
                        exit_code: event.exitCode ?? result.exit_code,
                        finished_at: finished ? new Date().toISOString() : result.finished_at,
                        streamError: null,
                    } : result));
                }
                if (!controller.signal.aborted && !reachedTerminal) {
                    const message = t("exec.status.streamDisconnected", "连接中断");
                    setResults((current) => current.map((result) => result.task_id === executionId
                        ? { ...result, streamError: message }
                        : result));
                }
            } catch (error) {
                if (!controller.signal.aborted) {
                    const message = error instanceof Error ? error.message : t("common.unknownError");
                    setResults((current) => current.map((result) => result.task_id === executionId
                        ? { ...result, streamError: message }
                        : result));
                    toast.error(message);
                }
            } finally {
                const tail = decoder.finish();
                if (tail && !controller.signal.aborted) {
                    setResults((current) => current.map((result) => result.task_id === executionId
                        ? { ...result, result: result.result + tail } : result));
                }
                if (executionControllersRef.current.get(executionId) === controller) {
                    executionControllersRef.current.delete(executionId);
                }
            }
        })();
    }, [t]);

    if (isLoading) {
        return <AdminPageLoading variant="form" />;
    }

    if (error) {
        return <div className="text-[var(--red-11)]">{error}</div>;
    }

    const executeCommand = async () => {
        if (executeInFlightRef.current || executing) return;
        if (twoFaState === "error" || twoFaState === "loading") {
            toast.error(t("common.unknownError"));
            return;
        }
		if (!twoFaEnabled) {
			toast.error(t("exec.errors.twoFactorRequired", "请先配置双重验证"));
			return;
		}
        if (capabilitiesState !== "ready") {
            toast.error(capabilitiesError || t("common.unknownError"));
            return;
        }
        if (!command.trim()) {
            toast.error(t("exec.errors.emptyCommand"));
            return;
        }

        if (selectedNodes.length === 0) {
            toast.error(t("exec.errors.noNodes"));
            return;
        }

        const targets = selectedNodes.map((id) => id.trim());
        const asRoot = runAsRoot;
        if (asRoot && targets.some((id) => !rootCapableNodes.has(id))) {
            toast.error(t("exec.rootNotAllowed"));
            return;
        }
        let resolvedExecution: ReturnType<typeof resolveExecutionDefaults>;
        let proofTargets: string[];
        let idempotencyKey: string;
        executeInFlightRef.current = true;
        try {
            resolvedExecution = resolveExecutionDefaults({
                command,
                runAsRoot: asRoot,
            });
            proofTargets = await executionCredentialTargets(targets, resolvedExecution.credentialSpec);
            idempotencyKey = crypto.randomUUID();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : t("common.unknownError"));
            return;
        } finally {
            executeInFlightRef.current = false;
        }
        setCredentialAction({ action: "execution:create", targets: proofTargets, title: asRoot ? t("exec.executeAsRoot") : t("exec.execute"), execute: async (authorizationToken, verificationSignal) => {
            for (const controller of executionControllersRef.current.values()) {
                controller.abort();
            }
            executionControllersRef.current.clear();
            executionSequenceRef.current.clear();

            setExecuting(true);
            setResults([]);
            setTaskId(null);

            try {
                const executions = await createRemoteExecutions({
                    agentIds: targets,
                    command,
                    runAsRoot: asRoot,
                    timeoutMs: resolvedExecution.timeoutMs,
                    maxOutputBytes: resolvedExecution.maxOutputBytes,
                    authorizationToken,
                    idempotencyKey,
                    signal: verificationSignal,
                });
                if (executions.length === 0) {
                    throw new Error(t("common.unknownError"));
                }
                setRunAsRoot(false);
                setTaskId(executions[0].executionId);
                setResults(executions.map((execution) => ({
                    task_id: execution.executionId,
                    client: execution.agentId,
                    client_info: { uuid: execution.agentId, name: nodeDetail.find((node) => node.uuid === execution.agentId)?.name ?? execution.agentId },
                    result: "",
                    exit_code: execution.exitCode ?? null,
                    finished_at: execution.finishedAt ? execution.finishedAt.toString() : null,
                    created_at: execution.createdAt?.toString() ?? new Date().toISOString(),
                    state: execution.state,
                    streamError: null,
                })));
                for (const execution of executions) {
                    startWatchExecution(execution.executionId);
                }
                toast.success(t("exec.taskStarted"));
            } catch (err) {
                const errorMessage = err instanceof Error ? err.message : t("common.unknownError");
                toast.error(errorMessage);
                throw err;
            } finally {
                setExecuting(false);
            }
        } });
    };

    const handleCommandKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
        if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) {
            return;
        }

        event.preventDefault();
        if (!executing) {
            executeCommand();
        }
    };

    const copyOutput = (output: string) => {
        void writeClipboardText(output)
            .then((result) => {
                if (result.confirmed) toast.success(t("common.success"));
                else toast.info(t("admin.nodeTable.addDialog.copyUnconfirmed"));
            })
            .catch(() => toast.error(t("admin.nodeTable.addDialog.copyError")));
    };

    const getSelectedNodeNames = () => {
        return selectedNodes.map(uuid => {
            const node = nodeDetail.find(n => n.uuid === uuid);
            return node ? node.name : uuid;
        }).join(", ");
    };

    const displayResultText = (result: TaskResult) => result.result;

    const getTaskStatus = (result: TaskResult) => {
        const resolved = resolveExecTaskStatus(result.state, result.finished_at, result.exit_code, result.streamError);
        switch (resolved.status) {
            case "cancelled":
                return { ...resolved, text: t("exec.status.cancelled", "已取消") };
            case "timeout":
                return { ...resolved, text: t("exec.status.timeout", "超时") };
            case "disconnected":
                return { ...resolved, text: t("exec.status.streamDisconnected", "连接中断") };
            case "cancelling":
                return { ...resolved, text: t("exec.status.cancelRequested", "正在取消") };
            case "running":
                return { ...resolved, text: t("exec.status.running") };
            case "success":
                return { ...resolved, text: t("common.success") };
            default:
                return { ...resolved, text: t("common.error") };
        }
    };

    const cancelExecution = async (result: TaskResult) => {
        try {
            const controller = new AbortController();
            const response = await cancelRemoteExecution({ executionId: result.task_id, reason: "cancelled by administrator", authorizationToken: "", signal: controller.signal });
            if (response.execution) {
                setResults((current) => current.map((item) => item.task_id === result.task_id ? { ...item, state: response.execution?.state } : item));
            }
        } catch (error) {
            toast.error(error instanceof Error ? error.message : String(error));
        }
    };

    return (
        <div className="km-page-admin-exec km-exec-header flex flex-col gap-4 p-1 md:p-4">
            <SensitiveActionDialog request={credentialAction} onClose={() => setCredentialAction(null)} />
            <AdminPageTitle description={t("exec.description")}>
                {t("exec.title")}
            </AdminPageTitle>

            {/* 命令输入区域 */}
            <section className="km-exec-editor-card rounded-lg border border-[var(--gray-a5)] bg-transparent p-5">
                <Flex direction="column" gap="4">

                    <label htmlFor={COMMAND_EDITOR_ID} className="text-base font-semibold text-foreground">
                        {t("exec.command")}
                    </label>
                    <div
                        ref={commandEditorRef}
                        className="grid grid-cols-[3.75rem_minmax(0,1fr)] overflow-hidden rounded-md border border-[var(--gray-a5)] bg-transparent transition-[height,border-color,box-shadow] duration-200 focus-within:border-[var(--accent-8)] focus-within:shadow-[0_0_0_1px_var(--accent-8)]"
                        style={commandEditorStyle}
                    >
                        <div
                            ref={commandLineGutterRef}
                            aria-hidden="true"
                            className="km-exec-editor-gutter select-none overflow-hidden border-r border-[var(--gray-a4)] bg-transparent px-2 text-right font-mono text-xs text-muted-foreground [line-height:var(--command-editor-line-height)] [padding-bottom:calc(var(--command-editor-vertical-padding)/2)] [padding-top:calc(var(--command-editor-vertical-padding)/2)]"
                        >
                            {commandLineLabels.map((label, index) => (
                                <div
                                    key={`${label}-${index}`}
                                    className={label.startsWith("+") ? "font-medium text-[var(--accent-11)]" : undefined}
                                >
                                    {label}
                                </div>
                            ))}
                        </div>
                        <textarea
                            id={COMMAND_EDITOR_ID}
                            ref={commandTextareaRef}
                            value={command}
                            onChange={(e) => setCommand(e.target.value)}
                            onFocus={() => setCommandFocused(true)}
                            onBlur={() => setCommandFocused(false)}
                            onKeyDown={handleCommandKeyDown}
                            onScroll={(event) => {
                                if (commandLineGutterRef.current) {
                                    commandLineGutterRef.current.scrollTop = event.currentTarget.scrollTop;
                                }
                            }}
                            placeholder={t("exec.commandPlaceholder")}
                            rows={COMMAND_EDITOR_COLLAPSED_LINES}
                            wrap="soft"
                            spellCheck={false}
                            className="km-exec-editor-input h-full w-full resize-none border-0 bg-transparent px-3 font-mono text-sm text-[var(--gray-12)] outline-none placeholder:text-[var(--gray-9)] [line-height:var(--command-editor-line-height)] [padding-bottom:calc(var(--command-editor-vertical-padding)/2)] [padding-top:calc(var(--command-editor-vertical-padding)/2)]"
                            style={{
                                maxHeight: commandFocused ? "60vh" : COMMAND_EDITOR_COLLAPSED_HEIGHT,
                                overflowY: commandFocused ? "auto" : "hidden",
                                overflowWrap: "break-word",
                                whiteSpace: "pre-wrap",
                            }}
                        />
                    </div>


                    <div>
                        {twoFaState === "error" && (
                            <Callout.Root color="red" size="1" className="mb-3" role="alert">
                                <Callout.Icon>
                                    <AlertCircle size={14} />
                                </Callout.Icon>
                                <Callout.Text>
                                    <Flex align="center" gap="2" wrap="wrap">
                                        <span>{twoFaError || t("common.unknownError")}</span>
                                        <Button size="1" variant="soft" onClick={loadTwoFaState}>
                                            <RefreshCw size={12} />
                                            {t("common.refresh", "Refresh")}
                                        </Button>
                                    </Flex>
                                </Callout.Text>
                            </Callout.Root>
                        )}
                        {capabilitiesState === "error" && (
                            <Callout.Root color="red" size="1" className="mb-3" role="alert">
                                <Callout.Icon>
                                    <AlertCircle size={14} />
                                </Callout.Icon>
                                <Callout.Text>
                                    <Flex align="center" gap="2" wrap="wrap">
                                        <span>{capabilitiesError || t("common.unknownError")}</span>
                                        <Button size="1" variant="soft" onClick={loadCapabilities}>
                                            <RefreshCw size={12} />
                                            {t("common.refresh", "Refresh")}
                                        </Button>
                                    </Flex>
                                </Callout.Text>
                            </Callout.Root>
                        )}
                        <SettingCardCollapse title={t("exec.selectNodes")} defaultOpen bordless>
                            <div className="mt-2 w-full">
                                <NodeSelector
                                    value={selectedNodes}
                                    onChange={(nodes) => {
                                        setSelectedNodes(nodes);
                                        setRunAsRoot(false);
                                    }}
                                    includeNode={(node) => capabilitiesState === "ready" && executionCapableNodes.has(node.uuid)}
                                    className="min-h-[200px]"
                                />
                            </div>
                        </SettingCardCollapse>
                        {selectedNodes.length > 0 && (
                            <Text size="2" color="gray" className="mt-2">
                                {t("exec.selectedNodes", "已选择节点")}: {getSelectedNodeNames()}
                            </Text>
                        )}
                    </div>

                    <Flex justify="end" gap="2" wrap="wrap">
                        <Flex align="center" gap="2" wrap="wrap">
                            <Checkbox
                                id="execution-run-as-root"
                                checked={runAsRoot}
                                disabled={executing || selectedNodes.length === 0 || selectedNodes.some((id) => !rootCapableNodes.has(id))}
                                onCheckedChange={(checked) => setRunAsRoot(checked === true)}
                            />
                            <Text as="label" htmlFor="execution-run-as-root" size="2">{t("exec.runAsRoot")}</Text>
                            {!runAsRoot && <Text size="1" color="gray">{t("exec.defaultUser")}</Text>}
                        </Flex>
                        <Button
                            onClick={executeCommand}
                            disabled={executing || !twoFaEnabled || capabilitiesState !== "ready" || !command.trim() || selectedNodes.length === 0}
                        >
                            {executing ? (
                                <>
                                    <div className="animate-spin rounded-full h-4 w-4 border-2 border-current border-t-transparent" />
                                    {t("exec.executing")}
                                </>
                            ) : (
                                <>
                                    <Play size={16} />
                                    {t("exec.execute")}
                                </>
                            )}
                        </Button>
                    </Flex>
                </Flex>
            </section>

            {/* 执行结果区域 */}
            {results.length > 0 && (
                <Card className="km-exec-output p-6">
                    <Flex direction="column" gap="4">
                        <Flex justify="between" align="center">
                            <Text size="4" weight="medium">
                                {t("exec.results", "执行结果")}
                            </Text>
                            {taskId && (
                                <Text size="2" color="gray">
                                    Task ID: {taskId}
                                </Text>
                            )}
                        </Flex>

                        <div className="space-y-4">
                            {results.map((result) => {
                                const status = getTaskStatus(result);
                                return (
                                    <Card key={result.client} className="p-4">
                                        <Flex direction="column" gap="3">
                                            {/* 节点信息和状态 */}
                                            <label className="text-xl font-medium">
                                                {nodeDetail.find(n => n.uuid === result.client)?.name || result.client}
                                            </label>
                                            <Flex justify="between" align="center">
                                                <Flex align="center" gap="2">
                                                    <Text weight="medium">{result.client_info?.name ?? result.client}</Text>
                                                    <Badge
                                                        color={status.color}
                                                        variant="soft"
                                                    >
                                                        {status.status === "running" || status.status === "cancelling" ? (
                                                            <>
                                                                <div className="animate-spin rounded-full h-3 w-3 border-2 border-current border-t-transparent" />
                                                                {status.text}
                                                            </>
                                                        ) : status.status === "cancelled" ? (
                                                            <>
                                                                <Square size={12} />
                                                                {status.text}
                                                            </>
                                                        ) : status.status === "success" ? (
                                                            <>
                                                                <CheckCircle2 size={12} />
                                                                {status.text}
                                                            </>
                                                        ) : status.status === "timeout" ? (
                                                            <>
                                                                <Clock size={12} />
                                                                {status.text}
                                                            </>
                                                        ) : (
                                                            <>
                                                                <AlertCircle size={12} />
                                                                {status.text}
                                                            </>
                                                        )}
                                                    </Badge>
                                                    {result.exit_code !== null && (
                                                        <Text size="1" color="gray">
                                                            Exit Code: {result.exit_code}
                                                        </Text>
                                                    )}
                                                </Flex>

                                                <Flex gap="2">
                                                {status.status === "disconnected" && (
                                                    <Button
                                                        variant="soft"
                                                        size="1"
                                                        onClick={() => startWatchExecution(
                                                            result.task_id,
                                                            result.result,
                                                            executionSequenceRef.current.get(result.task_id) ?? 0n,
                                                        )}
                                                        title={t("common.refresh", "Reconnect")}
                                                        aria-label={t("common.refresh", "Reconnect")}
                                                    >
                                                        <RefreshCw size={14} />
                                                    </Button>
                                                )}
                                                {result.finished_at === null && (
                                                    <Button
                                                        variant="soft"
                                                        color="red"
                                                        size="1"
                                                        onClick={() => cancelExecution(result)}
                                                        title={t("common.cancel")}
                                                        aria-label={t("common.cancel")}
                                                    >
                                                        <Square size={14} />
                                                    </Button>
                                                )}
                                                {result.result && (
                                                    <Button
                                                        variant="ghost"
                                                        size="1"
                                                        onClick={() => copyOutput(displayResultText(result))}
                                                        title={t("common.copy", "Copy")}
                                                        aria-label={t("common.copy", "Copy")}
                                                    >
                                                        <Copy size={14} />
                                                    </Button>
                                                )}
                                                </Flex>
                                            </Flex>

                                            {result.streamError && status.status === "disconnected" && (
                                                <Callout.Root color="orange" size="1" role="alert">
                                                    <Callout.Icon>
                                                        <AlertCircle size={14} />
                                                    </Callout.Icon>
                                                    <Callout.Text>{result.streamError}</Callout.Text>
                                                </Callout.Root>
                                            )}

                                            {/* 时间信息 */}
                                            {/* <Flex gap="4" className="text-sm text-gray-500">
                                                <Text size="1" color="gray">
                                                    创建时间: {new Date(result.created_at).toLocaleString()}
                                                </Text>
                                                {result.finished_at && (
                                                    <Text size="1" color="gray">
                                                        完成时间: {new Date(result.finished_at).toLocaleString()}
                                                    </Text>
                                                )}
                                            </Flex> */}

                                            {/* 输出内容 */}
                                            {result.result && (
                                                <div className="rounded-md border border-[var(--gray-a4)] bg-[var(--gray-a2)] p-3 font-mono text-sm overflow-x-auto">
                                                    <pre className="whitespace-pre-wrap">{displayResultText(result)}</pre>
                                                </div>
                                            )}
                                        </Flex>
                                    </Card>
                                );
                            })}
                        </div>
                    </Flex>
                </Card>
            )}
        </div>
    );
};

export default ExecPage;
