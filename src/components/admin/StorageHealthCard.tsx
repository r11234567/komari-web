import { AlertTriangle } from "lucide-react";
import { Button, Callout, Flex, Text } from "@radix-ui/themes";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { SettingCard } from "./SettingCard";

const storageHealth = z.object({
  primary_auto_vacuum: z.number().nullable(),
  monitoring_auto_vacuum: z.number().nullable().optional(),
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
  const archive = snapshot?.archive;
  const checkedAt = archive?.checked_at ? new Date(archive.checked_at).toLocaleString(i18n.resolvedLanguage) : "";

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
            <Text size="2">{t(`${key}.primary`)}: {mode(snapshot.primary_auto_vacuum)}</Text>
            <Text size="2">{t(`${key}.monitoring`)}: {mode(snapshot.monitoring_auto_vacuum)}</Text>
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
