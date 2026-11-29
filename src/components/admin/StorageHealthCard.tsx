import { AlertTriangle } from "lucide-react";
import { Button, Callout, Flex, Text } from "@radix-ui/themes";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { SettingCard } from "./SettingCard";

const maintenanceGuide = "https://github.com/r11234567/komari/blob/main/docs/guides/operations/storage-maintenance.md";

const sqliteStatus = z.object({
  auto_vacuum: z.number(),
  free_bytes: z.number(),
  last_batch: z.object({
    at: z.string(),
    reclaimed_bytes: z.number(),
    failed: z.boolean(),
  }).optional(),
});

const storageHealth = z.object({
  primary_auto_vacuum: z.number().nullable(),
  monitoring_auto_vacuum: z.number().nullable().optional(),
  primary_sqlite: sqliteStatus.nullable().optional(),
  monitoring_sqlite: sqliteStatus.nullable().optional(),
  traffic_evidence_sqlite: sqliteStatus.nullable().optional(),
  archive: z.object({
    running: z.boolean(),
    check_failed: z.boolean().optional(),
    checked_at: z.string().optional(),
    issue_count: z.number(),
    issues: z.array(z.object({
      kind: z.enum(["missing", "corrupt", "orphan"]),
      path: z.string(),
      segment: z.string().optional(),
    })).optional(),
  }).optional(),
});

export function StorageHealthCard() {
  const { t, i18n } = useTranslation();
  const key = "storage_health";
  const [snapshot, setSnapshot] = useState<z.infer<typeof storageHealth>>();
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/admin/diagnostics/storage", {
          signal: controller.signal,
          credentials: "same-origin",
        });
        if (!response.ok) throw new Error("Storage diagnostics unavailable");
        const result = storageHealth.parse((await response.json()).data);
        if (!controller.signal.aborted) {
          setSnapshot(result);
          setFailed(false);
        }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [refresh]);

  const mode = (value?: number | null) => t(`${key}.${
    value === 2 ? "incremental" : value === 0 ? "disabled" : value === 1 ? "full" : "unavailable"
  }`);
  const localTime = (value: string) => new Date(value).toLocaleString(i18n.resolvedLanguage);
  const size = (value: number) => {
    const units = ["B", "KiB", "MiB", "GiB", "TiB"];
    let index = 0;
    while (value >= 1024 && index < units.length - 1) {
      value /= 1024;
      index++;
    }
    return `${value.toLocaleString(i18n.resolvedLanguage, { maximumFractionDigits: 1 })} ${units[index]}`;
  };
  const databases = [
    { name: "primary", status: snapshot?.primary_sqlite, legacyMode: snapshot?.primary_auto_vacuum },
    { name: "monitoring", status: snapshot?.monitoring_sqlite, legacyMode: snapshot?.monitoring_auto_vacuum },
    { name: "traffic_evidence", status: snapshot?.traffic_evidence_sqlite },
  ];
  const needsConversion = databases.some(({ status, legacyMode }) => (status?.auto_vacuum ?? legacyMode) === 0);
  const archive = snapshot?.archive;
  const checkedAt = archive?.checked_at ? localTime(archive.checked_at) : "";

  return (
    <SettingCard title={t(`${key}.title`)} description={t(`${key}.description`)}>
      <SettingCard.Action>
        <Button variant="soft" loading={loading} onClick={() => {
          setLoading(true);
          setRefresh((value) => value + 1);
        }}>{t(`${key}.refresh`)}</Button>
      </SettingCard.Action>
      <Flex direction="column" gap="2" className="w-full py-2">
        {failed && <Text color="red" role="status">{t(`${key}.failed`)}</Text>}
        {snapshot && (
          <>
            <dl className="grid gap-2 sm:grid-cols-3">
              {databases.map(({ name, status, legacyMode }) => {
                const last = status?.last_batch;
                return <div key={name} className="rounded-md border p-2 text-sm">
                  <dt className="font-medium">{t(`${key}.${name}`)}</dt>
                  <dd>{mode(status?.auto_vacuum ?? legacyMode)}</dd>
                  {status && <dd className="text-muted-foreground">
                    {t(`${key}.free_pages`, { size: size(status.free_bytes) })}
                  </dd>}
                  {status?.auto_vacuum === 2 && <dd className="text-muted-foreground">
                    {last ? t(`${key}.${last.failed ? "last_failed" : "last_reclaimed"}`, {
                      time: localTime(last.at), size: size(last.reclaimed_bytes),
                    }) : t(`${key}.no_batch`)}
                  </dd>}
                </div>;
              })}
            </dl>
            {needsConversion && <Callout.Root color="amber">
              <Callout.Icon><AlertTriangle size={16} /></Callout.Icon>
              <Callout.Text>
                {t(`${key}.conversion_hint`)}{" "}
                <a className="underline" href={maintenanceGuide} target="_blank" rel="noreferrer">{t(`${key}.maintenance_guide`)}</a>
              </Callout.Text>
            </Callout.Root>}
            <Text size="2" role="status">
              {archive?.check_failed ? t(`${key}.scan_failed`) : archive?.running ? t(`${key}.running`) : checkedAt ? t(`${key}.finished`, { time: checkedAt }) : t(`${key}.pending`)}
            </Text>
            {archive && archive.issue_count > 0 && (
              <Callout.Root color="amber">
                <Callout.Icon><AlertTriangle size={16} /></Callout.Icon>
                <Callout.Text>
                  {t(`${key}.issues`, { count: archive.issue_count })}
                </Callout.Text>
                <ul className="col-start-2 mt-1 list-disc break-all pl-5">
                  {archive.issues?.map((issue) => (
                    <li key={`${issue.kind}:${issue.path}:${issue.segment ?? ""}`}>
                      {t(`${key}.${issue.kind}`)}: <code>{issue.path}</code>
                      {issue.segment ? <span> ({issue.segment})</span> : null}
                    </li>
                  ))}
                </ul>
              </Callout.Root>
            )}
            {checkedAt && !archive?.running && !archive?.check_failed && archive?.issue_count === 0 && <Text size="2" color="gray">{t(`${key}.clean`)}</Text>}
          </>
        )}
      </Flex>
    </SettingCard>
  );
}
