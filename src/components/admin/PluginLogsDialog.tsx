import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, Dialog, Flex, Switch, Text } from "@radix-ui/themes";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { writeClipboardText } from "@/utils/clipboard";
import { getAdminPluginLogs } from "@/api/connect/admin";
import { connectClients } from "@/api/connect/client";
import { startForegroundPolling } from "@/utils/foregroundPolling";

const errorLine = /(?:\[(?:error|fatal)\]|\b(?:error|fatal|exception|panic|failed)\b)/i;

export default function PluginLogsDialog({ short, onClose }: { short: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [logs, setLogs] = useState<string>();
  const [error, setError] = useState("");
  const [clearing, setClearing] = useState(false);
  const [follow, setFollow] = useState(true);
  const viewport = useRef<HTMLPreElement>(null);
  const epoch = useRef(0);

  useEffect(() => {
    if (clearing) return;
    return startForegroundPolling(async (signal) => {
      const revision = epoch.current;
      try {
        const next = await getAdminPluginLogs(short, AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
        if (!signal.aborted && revision === epoch.current) {
          setLogs(next);
          setError("");
        }
      } catch (cause) {
        if (!signal.aborted && revision === epoch.current) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      }
    }, 2500);
  }, [short, clearing]);

  useLayoutEffect(() => {
    if (follow && viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [follow, logs]);

  const clear = async () => {
    epoch.current++;
    setClearing(true);
    try {
      await connectClients.plugin.clearPluginLogs({ shortName: short }, { signal: AbortSignal.timeout(10_000) });
      setLogs("");
      setError("");
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setClearing(false);
    }
  };

  const copy = async () => {
    if (!logs) return;
    try {
      const result = await writeClipboardText(logs);
      if (result.confirmed) toast.success(t("plugin.logs_copied", "Logs copied"));
      else toast.info(t("admin.nodeTable.addDialog.copyUnconfirmed"));
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const download = () => {
    if (!logs) return;
    const url = URL.createObjectURL(new Blob([logs], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${short}.log`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Content maxWidth="900px" aria-describedby={undefined}>
        <Dialog.Title>{t("logs.title", "Logs")} · {short}</Dialog.Title>
        <Flex align="center" wrap="wrap" gap="2" mb="3">
          <Flex asChild align="center" gap="2" mr="auto">
            <label><Switch size="1" checked={follow} onCheckedChange={setFollow} />
              <Text size="2">{t("plugin.logs_follow", "Follow latest")}</Text>
            </label>
          </Flex>
          <Button size="1" variant="soft" disabled={!logs} onClick={() => void copy()}>{t("common.copy", "Copy")}</Button>
          <Button size="1" variant="soft" disabled={!logs} onClick={download}>{t("common.download", "Download")}</Button>
          <Button size="1" variant="soft" color="red" disabled={!logs || clearing} onClick={() => void clear()}>{t("plugin.logs_clear", "Clear logs")}</Button>
        </Flex>
        {error && <Text as="p" role="alert" size="2" color="red" mb="2">{error}</Text>}
        <pre ref={viewport} tabIndex={0} onWheel={(event) => { if (event.deltaY < 0) setFollow(false); }}
          className="h-[min(55vh,34rem)] overflow-auto whitespace-pre-wrap wrap-anywhere rounded-md border border-[var(--gray-a5)] bg-[var(--gray-a2)] p-3 text-xs">
          {logs ? logs.split("\n").map((line, index) => (
            <span key={index} className={errorLine.test(line) ? "text-[var(--red-11)]" : undefined}>{line}{"\n"}</span>
          )) : logs === undefined && !error ? t("common.loading", "Loading…") : t("plugin.no_logs", "No logs")}
        </pre>
        <Flex justify="end" mt="3"><Dialog.Close><Button variant="soft">{t("common.close", "Close")}</Button></Dialog.Close></Flex>
      </Dialog.Content>
    </Dialog.Root>
  );
}
