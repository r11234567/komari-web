import { formatBytes } from "@/utils/unitHelper";
import { Button, Callout, Dialog, Flex, Text } from "@radix-ui/themes";
import { DatabaseZap, RefreshCw } from "lucide-react";
import React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { z } from "zod";
import { getDatabaseStatus, vacuumDatabase } from "@/api/connect/maintenance";
import SensitiveActionDialog, { type SensitiveAction } from "@/components/SensitiveActionDialog";
import { isSudoFallbackAuthError } from "@/utils/sudoState";
import { SettingCard } from "./SettingCard";

const maintenanceActionSchema = z.enum([
  "vacuum",
  "optimize",
  "vacuum_full",
]);
const nullableSizeSchema = z.number().finite().nonnegative().nullable();
const databaseInfoSchema = z.object({
  driver: z.string().trim().min(1),
  location: z.enum(["local", "external"]),
  size: nullableSizeSchema,
  action: maintenanceActionSchema,
  error: z.string().optional(),
});
const databaseOverviewSchema = z.object({
  main: databaseInfoSchema,
  monitoring: databaseInfoSchema,
  traffic_evidence_bytes: nullableSizeSchema.optional(),
  local_total: nullableSizeSchema,
});
const maintenanceItemSchema = z.object({
  driver: z.string().trim().min(1),
  action: maintenanceActionSchema,
  before: nullableSizeSchema,
  after: nullableSizeSchema,
  success: z.boolean(),
  error: z.string().optional(),
  size_error: z.string().optional(),
});
const maintenanceResultSchema = z.object({
  all_succeeded: z.boolean(),
  main: maintenanceItemSchema,
  monitoring: maintenanceItemSchema,
});

type DatabaseInfo = z.infer<typeof databaseInfoSchema>;
type DatabaseOverview = z.infer<typeof databaseOverviewSchema>;
type DatabaseMaintenanceResult = z.infer<typeof maintenanceResultSchema>;
type TranslationFunction = ReturnType<typeof useTranslation>["t"];

function driverLabel(driver: string): string {
  switch (driver.toLowerCase()) {
    case "sqlite":
      return "SQLite";
    case "mysql":
    case "mariadb":
      return "MySQL / MariaDB";
    case "postgres":
    case "postgresql":
      return "PostgreSQL";
    default:
      return driver;
  }
}

function DatabaseSummaryRow({ label, info }: { label: string; info: DatabaseInfo }) {
  const { t } = useTranslation();

  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 border-b border-[var(--gray-a5)] py-3">
      <div className="min-w-0">
        <Text as="div" size="2" weight="medium">
          {label}
        </Text>
        <Text as="div" size="1" color="gray">
          {driverLabel(info.driver)} / {t(`settings.database.locations.${info.location}`)}
        </Text>
        {info.error ? (
          <Text as="div" size="1" color="red" className="break-words">
            {info.error}
          </Text>
        ) : null}
      </div>
      <Text size="2" weight="medium" className="whitespace-nowrap">
        {info.size === null ? t("common.unknown") : formatBytes(info.size)}
      </Text>
    </div>
  );
}

function StorageBreakdownRow({
  label,
  description,
  size,
}: {
  label: string;
  description: string;
  size: number;
}) {
  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 border-b border-[var(--gray-a5)] py-3">
      <div className="min-w-0">
        <Text as="div" size="2" weight="medium">
          {label}
        </Text>
        <Text as="div" size="1" color="gray">
          {description}
        </Text>
      </div>
      <Text size="2" weight="medium" className="whitespace-nowrap">
        {formatBytes(size)}
      </Text>
    </div>
  );
}

function deriveColdArchiveBytes(overview: DatabaseOverview): number | null {
  if (overview.local_total === null) return null;
  const localMain = overview.main.location === "local" ? (overview.main.size ?? 0) : 0;
  const localMonitoring =
    overview.monitoring.location === "local" ? (overview.monitoring.size ?? 0) : 0;
  const knownStores = localMain + localMonitoring;
  const evidence = overview.traffic_evidence_bytes ?? 0;
  if (overview.traffic_evidence_bytes != null && knownStores + evidence <= overview.local_total) {
    return overview.local_total - knownStores - evidence;
  }
  return Math.max(0, overview.local_total - knownStores);
}

function LocalDatabaseTotalRow({ size }: { size: number }) {
  const { t } = useTranslation();

  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 py-3">
      <div className="min-w-0">
        <Text as="div" size="2" weight="medium">
          {t("settings.database.local_total")}
        </Text>
        <Text as="div" size="1" color="gray">
          {t("settings.database.local_total_description")}
        </Text>
      </div>
      <Text size="2" weight="bold" className="whitespace-nowrap">
        {formatBytes(size)}
      </Text>
    </div>
  );
}

function MaintenanceActionRow({
  label,
  info,
}: {
  label: string;
  info: DatabaseInfo;
}) {
  const { t } = useTranslation();

  return (
    <div className="grid grid-cols-1 gap-1 border-b border-[var(--gray-a5)] py-3 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-4">
      <div className="min-w-0">
        <Text as="div" size="2" weight="medium">
          {label}
        </Text>
        <Text as="div" size="1" color="gray">
          {driverLabel(info.driver)} / {t(`settings.database.locations.${info.location}`)}
        </Text>
      </div>
      <Text
        as="div"
        size="2"
        weight="medium"
        className="break-words sm:text-right"
      >
        {t(`settings.database.actions.${info.action}`)}
      </Text>
    </div>
  );
}

function isDeferredMaintenanceError(error?: string): boolean {
  if (!error) return false;
  return /vacuum deferred|active readers hold WAL snapshot/i.test(error);
}

function classifyMaintenanceOutcome(
  result: DatabaseMaintenanceResult,
): "success" | "deferred" | "error" {
  const allItemsSucceeded = result.main.success && result.monitoring.success;
  if (result.all_succeeded && allItemsSucceeded) {
    return "success";
  }
  const failedItems = [result.main, result.monitoring].filter((item) => !item.success);
  if (failedItems.every((item) => isDeferredMaintenanceError(item.error))) {
    return "deferred";
  }
  return "error";
}

function maintenanceFailureDescription(
  result: DatabaseMaintenanceResult,
  t: TranslationFunction,
): string | undefined {
  const failures = (
    [
      [t("settings.database.main"), result.main],
      [t("settings.database.monitoring"), result.monitoring],
    ] as const
  )
    .filter(([, item]) => !item.success)
    .map(
      ([label, item]) =>
        `${label}: ${
          item.error || item.size_error || t("settings.database.operation_failed")
        }`,
    );

  return failures.length > 0 ? failures.join("; ") : undefined;
}

export function DatabaseMaintenanceCard() {
  const { t } = useTranslation();
  const [overview, setOverview] = React.useState<DatabaseOverview | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [maintaining, setMaintaining] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [sensitiveAction, setSensitiveAction] = React.useState<SensitiveAction | null>(null);
  const [lastNotice, setLastNotice] = React.useState<{
    kind: "deferred" | "error";
    title: string;
    description?: string;
  } | null>(null);

  const fetchOverview = React.useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const fallbackMessage = t("settings.database.load_error");

    try {
      const data = await getDatabaseStatus();
      const parsed = databaseOverviewSchema.safeParse(data);
      if (!parsed.success) {
        throw new Error(t("settings.database.invalid_response"));
      }

      setOverview(parsed.data);
      setLoadError(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setOverview(null);
      setLoadError(
        message === fallbackMessage
          ? fallbackMessage
          : `${fallbackMessage}: ${message}`,
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  React.useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  const handleMaintenance = () => {
    if (!overview || maintaining) return;

    setConfirmOpen(false);
    setSensitiveAction({
      action: "maintenance:vacuum_database",
      targets: [],
      title: t("settings.database.maintenance_button"),
      execute: async (token, signal) => {
        setMaintaining(true);
        setLastNotice(null);
        let authFallback = false;
        try {
          const data = await vacuumDatabase(signal, token);
          const parsed = maintenanceResultSchema.safeParse(data);
          if (!parsed.success) {
            throw new Error(t("settings.database.invalid_response"));
          }

          const result = parsed.data;
          const outcome = classifyMaintenanceOutcome(result);
          const description = maintenanceFailureDescription(result, t);
          if (outcome === "success") {
            setLastNotice(null);
            toast.success(t("settings.database.maintenance_success"));
          } else if (outcome === "deferred") {
            const title = t("settings.database.maintenance_deferred");
            setLastNotice({
              kind: "deferred",
              title,
              description: description || t("settings.database.maintenance_deferred_hint"),
            });
            toast.warning(title, {
              description: description || t("settings.database.maintenance_deferred_hint"),
            });
          } else {
            const title = t("settings.database.maintenance_partial_failure");
            setLastNotice({ kind: "error", title, description });
            toast.error(title, { description });
          }
        } catch (error) {
          if (!token && isSudoFallbackAuthError(error)) {
            authFallback = true;
            throw error;
          }
          const message = error instanceof Error ? error.message : String(error);
          setLastNotice({
            kind: "error",
            title: t("settings.database.maintenance_error"),
            description: message,
          });
          toast.error(t("settings.database.maintenance_error"), {
            description: message,
          });
        } finally {
          if (!authFallback) {
            await fetchOverview();
          }
          setMaintaining(false);
        }
      },
    });
  };

  const actionDisabled = loading || maintaining;

  const coldArchiveBytes = React.useMemo(
    () => (overview ? deriveColdArchiveBytes(overview) : null),
    [overview],
  );

  return (
    <SettingCard
      title={t("settings.database.maintenance_title")}
      description={t("settings.database.maintenance_description")}
      className="km-admin-db-maintenance-card"
    >
      <Flex direction="column" className="w-full pt-2" gap="0">
        {overview ? (
          <>
            <DatabaseSummaryRow
              label={t("settings.database.main")}
              info={overview.main}
            />
            <DatabaseSummaryRow
              label={t("settings.database.monitoring")}
              info={overview.monitoring}
            />
            {coldArchiveBytes !== null && coldArchiveBytes > 0 ? (
              <StorageBreakdownRow
                label={t("settings.database.cold_archive")}
                description={t("settings.database.cold_archive_description")}
                size={coldArchiveBytes}
              />
            ) : null}
            {overview.traffic_evidence_bytes !== null &&
            overview.traffic_evidence_bytes !== undefined ? (
              <StorageBreakdownRow
                label={t("settings.database.traffic_evidence")}
                description={t("settings.database.traffic_evidence_description")}
                size={overview.traffic_evidence_bytes}
              />
            ) : null}
            {overview.local_total !== null ? (
              <LocalDatabaseTotalRow size={overview.local_total} />
            ) : null}
          </>
        ) : loading ? (
          <Text size="2" color="gray" className="py-3">
            {t("loading")}
          </Text>
        ) : null}

        {loadError ? (
          <Text size="2" color="red" className="break-words py-3">
            {loadError}
          </Text>
        ) : null}

        {lastNotice ? (
          <Callout.Root
            color={lastNotice.kind === "deferred" ? "amber" : "red"}
            size="1"
            className="mt-2"
          >
            <Callout.Text>
              <Text as="div" size="2" weight="medium">
                {lastNotice.title}
              </Text>
              {lastNotice.description ? (
                <Text as="div" size="1" className="mt-0.5 break-words">
                  {lastNotice.description}
                </Text>
              ) : null}
            </Callout.Text>
          </Callout.Root>
        ) : null}

        <Flex justify="end" className="pt-3">
          {!overview && loadError ? (
            <Button
              variant="soft"
              disabled={loading}
              onClick={() => void fetchOverview()}
            >
              <RefreshCw
                size={16}
                className={loading ? "animate-spin" : undefined}
              />
              {t("common.retry")}
            </Button>
          ) : overview ? (
            <Dialog.Root open={confirmOpen} onOpenChange={setConfirmOpen}>
              <Dialog.Trigger>
                <Button
                  variant="solid"
                  color="orange"
                  disabled={actionDisabled}
                >
                  <DatabaseZap size={16} />
                  {maintaining
                    ? t("settings.database.maintaining")
                    : t("settings.database.maintenance_button")}
                </Button>
              </Dialog.Trigger>
              <Dialog.Content maxWidth="520px">
                <Dialog.Title>
                  {t("settings.database.confirm_title")}
                </Dialog.Title>
                <Dialog.Description size="2">
                  {t("settings.database.confirm_description")}
                </Dialog.Description>

                <Flex direction="column" mt="3">
                  <MaintenanceActionRow
                    label={t("settings.database.main")}
                    info={overview.main}
                  />
                  <MaintenanceActionRow
                    label={t("settings.database.monitoring")}
                    info={overview.monitoring}
                  />
                </Flex>

                <Flex gap="3" mt="4" justify="end">
                  <Dialog.Close>
                    <Button variant="soft" color="gray">
                      {t("common.cancel")}
                    </Button>
                  </Dialog.Close>
                  <Button
                    variant="solid"
                    color="orange"
                    onClick={() => void handleMaintenance()}
                  >
                    <DatabaseZap size={16} />
                    {t("settings.database.maintenance_button")}
                  </Button>
                </Flex>
              </Dialog.Content>
            </Dialog.Root>
          ) : null}
        </Flex>
      </Flex>
      <SensitiveActionDialog request={sensitiveAction} onClose={() => setSensitiveAction(null)} />
    </SettingCard>
  );
}
