import { useEffect, useRef, useState } from "react";
import { Badge, Button, Callout } from "@radix-ui/themes";
import { Activity, Archive as ArchiveIcon, Download, RefreshCw, ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import AdminPageTitle, { AdminSectionTitle } from "@/components/admin/AdminPageTitle";
import { AdminPageLoading } from "@/components/admin/AdminLoading";
import { getAdminCache, setAdminCache } from "@/utils/adminCache";

const FORENSIC_ARCHIVES_CACHE_KEY = "admin:forensic:archives";
const FORENSIC_OBSERVATIONS_CACHE_KEY = "admin:forensic:observations";
import SensitiveActionDialog, { type SensitiveAction } from "@/components/SensitiveActionDialog";
import { isSudoFallbackAuthError } from "@/utils/sudoState";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBytes } from "@/utils/unitHelper";

type Archive = { name: string; size: number; stored_at: string };
type ArchiveStatus = { rows?: Archive[]; error?: boolean };

const normalName = /^[0-9a-f]{32}-[0-9a-f]{32}-[0-9]{20}\.tar\.gz$/;

const operations = {
  exec_requested: { label: "exec", color: "amber" },
  exec_status_requested: { label: "execStatus", color: "blue" },
  file_open_requested: { label: "fileOpen", color: "amber" },
  coverage_limited: { label: "limited", color: "gray" },
  helper_unavailable: { label: "unavailable", color: "red" },
} as const;
type Operation = keyof typeof operations;
type Observation = { id: string; node: string; node_name: string; operation: Operation; observed_at: string };
type ObservationStatus = { rows?: Observation[]; error?: boolean };

async function loadObservations(signal: AbortSignal): Promise<Observation[]> {
  const response = await fetch("/api/admin/qga/operations", { credentials: "same-origin", cache: "no-store", signal });
  if (!response.ok) throw new Error("QGA history request failed");
  const { data } = await response.json();
  if (!Array.isArray(data)) throw new Error("invalid QGA history response");
  return data.filter((row): row is Observation =>
    row && typeof row.id === "string" && typeof row.node === "string" && typeof row.node_name === "string" &&
    typeof row.operation === "string" && Object.prototype.hasOwnProperty.call(operations, row.operation) &&
    typeof row.observed_at === "string" && Number.isFinite(Date.parse(row.observed_at))
  );
}

async function archiveRPC(method: "List" | "Download", data: string, signal: AbortSignal, proof?: string) {
  const headers: Record<string, string> = { "Content-Type": "application/json", "Connect-Protocol-Version": "1" };
  if (proof) headers["X-Komari-Credential-Authorization"] = proof;
  // The protobuf JSON encoding of BytesValue is a single base64 string.
  const response = await fetch(`/komari.diag.v1.SealedRecordService/${method}`, {
    method: "POST", credentials: "same-origin", cache: "no-store", headers, body: JSON.stringify(btoa(data)), signal,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const message = typeof payload?.message === "string" && payload.message.trim()
      ? payload.message
      : `HTTP ${response.status}`;
    throw new Error(message);
  }
  const value: unknown = await response.json();
  if (typeof value !== "string") throw new Error("invalid forensic archive response");
  return Uint8Array.from(atob(value), (byte) => byte.charCodeAt(0));
}

function parseArchiveList(bytes: Uint8Array): Archive[] {
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!Array.isArray(parsed)) throw new Error("invalid archive list");
  return parsed.filter((value): value is Archive => !!value && typeof value.name === "string" && normalName.test(value.name) &&
    typeof value.size === "number" && Number.isSafeInteger(value.size) && value.size > 0 &&
    typeof value.stored_at === "string" && Number.isFinite(Date.parse(value.stored_at)));
}

export default function ForensicArchives() {
  const { t, i18n } = useTranslation();
  const links = useRef(new Set<string>());
  useEffect(() => {
    const urls = links.current;
    return () => { for (const url of urls) URL.revokeObjectURL(url); urls.clear(); };
  }, []);
  const [status, setStatus] = useState<ArchiveStatus>(() => {
    const cached = getAdminCache<Archive[]>(FORENSIC_ARCHIVES_CACHE_KEY);
    return cached ? { rows: cached } : {};
  });
  const [activity, setActivity] = useState<ObservationStatus>(() => {
    const cached = getAdminCache<Observation[]>(FORENSIC_OBSERVATIONS_CACHE_KEY);
    return cached ? { rows: cached } : {};
  });
  const [revision, setRevision] = useState(0);
  const [action, setAction] = useState<SensitiveAction | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    void archiveRPC("List", "", abort.signal).then(parseArchiveList).then(
      (rows) => {
        setAdminCache(FORENSIC_ARCHIVES_CACHE_KEY, rows);
        if (!abort.signal.aborted) setStatus({ rows });
      },
      () => { if (!abort.signal.aborted) setStatus((prev) => ({ ...prev, error: true })); },
    );
    void loadObservations(abort.signal).then(
      (rows) => {
        setAdminCache(FORENSIC_OBSERVATIONS_CACHE_KEY, rows);
        if (!abort.signal.aborted) setActivity({ rows });
      },
      () => { if (!abort.signal.aborted) setActivity((prev) => ({ ...prev, error: true })); },
    );
    return () => abort.abort();
  }, [revision]);

  function download(row: Archive) {
    setAction({
      action: "forensics:export", targets: [row.name], title: t("forensicArchives.download"),
      execute: async (token, signal) => {
        try {
          const bytes = await archiveRPC("Download", row.name, signal, token);
          if (signal.aborted) return;
          const url = URL.createObjectURL(new Blob([bytes], { type: "application/gzip" }));
          const link = document.createElement("a");
          link.href = url;
          link.download = row.name;
          links.current.add(url);
          link.click();
          // Keep a bounded number of downloads available while the save dialog is open.
          if (links.current.size > 8) {
            const first = links.current.values().next().value;
            if (first) { URL.revokeObjectURL(first); links.current.delete(first); }
          }
        } catch (reason) {
          if (signal.aborted) return;
          if (!token && isSudoFallbackAuthError(reason)) throw reason;
          throw new Error(t("forensicArchives.downloadError"));
        }
      },
    });
  }

  const date = new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: "medium", timeStyle: "medium" });

  return (
    <main className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <AdminPageTitle description={t("forensicArchives.monitorDescription")}>{t("forensicArchives.monitorTitle")}</AdminPageTitle>
        <Button variant="surface" color="gray" onClick={() => setRevision((value) => value + 1)}>
          <RefreshCw size={16} aria-hidden="true" /> {t("forensicArchives.refresh")}
        </Button>
      </div>
      {!activity.rows && !activity.error && !status.rows && !status.error ? (
        <AdminPageLoading variant="table" className="p-0 md:p-0" />
      ) : (
        <>
          <section className="overflow-hidden rounded-lg border border-[var(--gray-a5)] bg-transparent">
            <div className="flex items-start gap-3 border-b border-[var(--gray-a4)] p-4 sm:p-5">
              <Activity size={20} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div>
                <AdminSectionTitle>{t("forensicArchives.activityTitle")}</AdminSectionTitle>
                <p className="text-sm text-muted-foreground">{t("forensicArchives.activityDescription")}</p>
              </div>
            </div>
            {activity.error && <div className="p-4"><Callout.Root color="red" role="alert"><Callout.Text>{t("forensicArchives.activityError")}</Callout.Text></Callout.Root></div>}
            {!activity.rows && !activity.error && <div className="p-4"><AdminPageLoading variant="minimal" /></div>}
            {activity.rows?.length === 0 && <div className="flex items-start gap-3 p-5 text-sm">
              <ShieldAlert size={18} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              <div><p className="font-medium">{t("forensicArchives.activityEmpty")}</p><p className="mt-1 text-muted-foreground">{t("forensicArchives.activitySetup")}</p></div>
            </div>}
            {!!activity.rows?.length && <Table>
              <TableHeader><TableRow>
                <TableHead>{t("forensicArchives.observed")}</TableHead>
                <TableHead>{t("forensicArchives.operation")}</TableHead>
                <TableHead>{t("forensicArchives.node")}</TableHead>
              </TableRow></TableHeader>
              <TableBody>{activity.rows.map((row) => {
                const op = operations[row.operation];
                return <TableRow key={row.node + "/" + row.id}>
                  <TableCell className="whitespace-normal"><time dateTime={row.observed_at}>{date.format(new Date(row.observed_at))}</time></TableCell>
                  <TableCell className="whitespace-normal"><Badge color={op.color} className="whitespace-normal">{t(`forensicArchives.operations.${op.label}`)}</Badge></TableCell>
                  <TableCell className="whitespace-normal break-words"><span title={row.node}>{row.node_name || row.node}</span></TableCell>
                </TableRow>;
              })}</TableBody>
            </Table>}
          </section>
          <section className="overflow-hidden rounded-lg border border-[var(--gray-a5)] bg-transparent">
            <div className="flex items-start gap-3 border-b border-[var(--gray-a4)] p-4 sm:p-5">
              <ArchiveIcon size={20} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div>
                <AdminSectionTitle>{t("forensicArchives.archiveTitle")}</AdminSectionTitle>
                <p className="text-sm text-muted-foreground">{t("forensicArchives.archiveDescription")}</p>
              </div>
            </div>
            {status.error && <div className="p-4"><Callout.Root color="red" role="alert"><Callout.Text>{t("forensicArchives.loadError")}</Callout.Text></Callout.Root></div>}
            {!status.rows && !status.error && <div className="p-4"><AdminPageLoading variant="minimal" /></div>}
            {status.rows?.length === 0 && <p className="p-5 text-sm text-muted-foreground">{t("forensicArchives.empty")}</p>}
            {!!status.rows?.length && <ul className="divide-y divide-[var(--gray-a4)]">
              {status.rows.map((row) => <li key={row.name} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4 sm:flex-nowrap">
                <div className="min-w-0 flex-1 basis-full sm:basis-auto">
                  <p className="break-all font-mono text-xs font-medium">{row.name}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                    <time dateTime={row.stored_at}>{date.format(new Date(row.stored_at))}</time>
                    <span>{formatBytes(row.size)}</span>
                  </div>
                </div>
                <Button variant="soft" size="1" onClick={() => download(row)}><Download size={14} aria-hidden="true" /> {t("forensicArchives.download")}</Button>
              </li>)}
            </ul>}
          </section>
        </>
      )}
      <SensitiveActionDialog request={action} onClose={() => setAction(null)} />
    </main>
  );
}
