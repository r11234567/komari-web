import { SegmentedControl, Select, TextField } from "@radix-ui/themes";
import { CalendarDays, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { CustomTimeRange, TimeView } from "./loadChartCatalog";

export function LoadChartTimeControls({
  viewKey, setViewKey, timeViews, customRange, changeRange, error, max, selectRecentRange, applyCustomRange,
}: {
  viewKey: string;
  setViewKey: (key: string) => void;
  timeViews: TimeView[];
  customRange: CustomTimeRange | null;
  changeRange: (field: keyof CustomTimeRange, value: string) => void;
  error: string | null;
  max: string;
  selectRecentRange: (days: number) => void;
  applyCustomRange: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <div className="w-full overflow-x-auto px-2">
        <div className="w-max mx-auto">
          <SegmentedControl.Root value={viewKey} onValueChange={setViewKey}>
            {timeViews.map((view) => (
              <SegmentedControl.Item key={view.key} value={view.key} className="capitalize">
                {view.label}
              </SegmentedControl.Item>
            ))}
          </SegmentedControl.Root>
        </div>
      </div>

      {customRange && (
        <div className="w-full max-w-[1100px] px-2">
          <div className="flex flex-col gap-3 border-y border-accent-5 py-3 sm:flex-row sm:flex-wrap sm:items-end">
            <div className="flex items-center gap-2 text-sm font-medium sm:self-center">
              <CalendarDays className="size-4 text-muted-foreground" />
              <span>{t("chart.customRange")}</span>
            </div>
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground sm:min-w-56">
              <span>{t("chart.startTime")}</span>
              <TextField.Root
                type="datetime-local"
                value={customRange.start}
                max={max}
                onChange={(event) => changeRange("start", event.target.value)}
                aria-label={t("chart.startTime")}
              />
            </label>
            <span className="hidden pb-2 text-muted-foreground sm:block">-</span>
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground sm:min-w-56">
              <span>{t("chart.endTime")}</span>
              <TextField.Root
                type="datetime-local"
                value={customRange.end}
                max={max}
                onChange={(event) => changeRange("end", event.target.value)}
                aria-label={t("chart.endTime")}
              />
            </label>
            <Select.Root
              value=""
              onValueChange={(value) => selectRecentRange(Number(value))}
            >
              <Select.Trigger
                placeholder={t("chart.quickRange")}
                aria-label={t("chart.quickRange")}
              />
              <Select.Content>
                <Select.Item value="1">{t("chart.recentDay")}</Select.Item>
                <Select.Item value="7">{t("chart.recentWeek")}</Select.Item>
                <Select.Item value="15">
                  {t("chart.recentDays", { count: 15 })}
                </Select.Item>
                <Select.Item value="30">
                  {t("chart.recentDays", { count: 30 })}
                </Select.Item>
              </Select.Content>
            </Select.Root>
            <Button type="button" size="sm" onClick={applyCustomRange}>
              <Search className="size-4" />
              {t("chart.query")}
            </Button>
          </div>
          {error && (
            <div className="pt-2 text-sm text-red-500">{error}</div>
          )}
        </div>
      )}

    </>
  );
}
