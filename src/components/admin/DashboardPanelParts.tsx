import { Callout, Skeleton } from "@radix-ui/themes";
import {
    AlertCircle
} from "lucide-react";
import React from "react";
import { useTranslation } from "react-i18next";

import {
    type DashboardDatabaseStatus
} from "@/utils/dashboard";

export function OverviewSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {[0, 1, 2, 3].map((item) => (
        <div key={item} className="h-[112px] rounded-lg border border-[var(--gray-a5)] bg-transparent p-4">
          <Skeleton width="7rem" height="1rem" />
          <Skeleton className="mt-4" width="9rem" height="1.9rem" />
          <Skeleton className="mt-3" width="72%" height="0.85rem" />
        </div>
      ))}
    </div>
  );
}

export function SummaryPanel({
  icon,
  label,
  value,
  children,
  tone = "accent",
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  children: React.ReactNode;
  tone?: "accent" | "green" | "orange";
}) {
  const toneClass = {
    accent: "text-[var(--accent-11)]",
    green: "text-[var(--green-11)]",
    orange: "text-[var(--orange-11)]",
  }[tone];
  return (
    <section className="min-h-[112px] rounded-lg border border-[var(--gray-a5)] bg-transparent p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-muted-foreground">{label}</span>
        <span className={`flex size-7 items-center justify-center ${toneClass}`}>{icon}</span>
      </div>
      <div className="mt-2 text-2xl font-bold tabular-nums text-foreground">{value}</div>
      <div className="mt-2 text-sm text-muted-foreground">{children}</div>
    </section>
  );
}

export function PanelHeader({
  title,
  description,
  trailing,
  responsive = false,
}: {
  title: string;
  description?: string;
  trailing?: React.ReactNode;
  responsive?: boolean;
}) {
  return (
    <div className={`mb-3 flex items-start justify-between gap-3 ${responsive ? "@max-[28rem]:flex-col @max-[28rem]:gap-2" : ""}`}>
      <div className="min-w-0">
        <h2 className="text-base font-semibold text-foreground">{title}</h2>
        {description ? <p className="mt-0.5 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {responsive && trailing ? <div className="@max-[28rem]:ml-auto">{trailing}</div> : trailing}
    </div>
  );
}

export function DashboardRankingItemLink({ href, children }: { href?: string; children: React.ReactNode }) {
  const className = "block min-w-0 rounded px-1.5 py-0.5 text-inherit no-underline transition-colors hover:bg-[var(--gray-a2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-8)]";
  if (!href) return <div className={className}>{children}</div>;
  return (
    <a
      href={href}
      className={className}
    >
      {children}
    </a>
  );
}

export function DashboardRankingGrid({ limit, children }: { limit: number; children: React.ReactNode }) {
  return (
    <div className="@container">
      <div className={limit >= 15
        ? "grid grid-cols-1 gap-y-2 @min-[34rem]:grid-cols-2 @min-[34rem]:gap-x-5"
        : "grid grid-cols-1 gap-y-2"}
      >
        {children}
      </div>
    </div>
  );
}

export function DashboardRankingItem({
  index,
  name,
  value,
  valueClassName = "",
  progress,
  detail,
}: {
  index: number;
  name: string;
  value: React.ReactNode;
  valueClassName?: string;
  progress: React.ReactNode;
  detail?: React.ReactNode;
}) {
  return (
    <div className="grid min-h-[3.5rem] min-w-0 grid-rows-[1rem_0.375rem_1rem] gap-y-1.5">
      <div className="flex min-w-0 items-center justify-between gap-3 text-xs leading-4">
        <span className="min-w-0 truncate text-foreground">
          <span className="mr-1 text-muted-foreground">{index + 1}.</span>
          <span className="font-medium">{name}</span>
        </span>
        <strong className={`shrink-0 font-semibold tabular-nums ${valueClassName}`}>{value}</strong>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-[var(--gray-a4)]">
        {progress}
      </div>
      <div className="flex min-w-0 items-center justify-end text-[11px] leading-4 text-muted-foreground">
        {detail ?? <span aria-hidden="true">&nbsp;</span>}
      </div>
    </div>
  );
}

export function DatabaseStatusLine({ status }: { status: DashboardDatabaseStatus }) {
  const { t } = useTranslation();
  if (!status.error) return null;
  return (
    <Callout.Root color="red" size="1" className="mt-3">
      <Callout.Icon>
        <AlertCircle size={15} />
      </Callout.Icon>
      <Callout.Text>
        {t("admin_dashboard.database_read_failed")}: {status.error}
      </Callout.Text>
    </Callout.Root>
  );
}

export function relativeTime(value: string | null, locale: string, fallback: string): string {
  if (!value) return fallback;
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return fallback;
  const seconds = Math.round((timestamp - Date.now()) / 1000);
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (Math.abs(seconds) < 60) return formatter.format(seconds, "second");
  const minutes = Math.round(seconds / 60);
  if (Math.abs(minutes) < 60) return formatter.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return formatter.format(hours, "hour");
  return formatter.format(Math.round(hours / 24), "day");
}
