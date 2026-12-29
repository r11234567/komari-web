import React from "react";
import { Badge, Button, Callout, Dialog, DropdownMenu, Select, Tabs, TextField } from "@radix-ui/themes";
import { Activity, AlertCircle, CircleDollarSign, Plus, RefreshCw, Search, Server, WalletCards } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";

import AdminPageTitle from "@/components/admin/AdminPageTitle";
import { AdminChartPlaceholder, AdminPageLoading } from "@/components/admin/AdminLoading";
import { AdminPagination } from "@/components/admin/AdminPagination";
import { listAdminNodes } from "@/api/connect/admin";
import Flag from "@/components/Flag";
import { useAdminDefaultPageSize } from "@/hooks/useAdminDefaultPageSize";
import { ChartContainer } from "@/components/ui/chart";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  BILLING_CURRENCY_STORAGE_KEY,
  beijingBillingMonth,
  billingCurrencies,
  billingNativeCurrencies,
  billingMonthKeys,
  billingPeriodRange,
  formatExpiry,
  remainingExpiryDays,
  billingDateTime,
  billingQuery,
  billingRequest,
  formatBillingMoney,
  getBillingSnapshot,
  readStoredBillingCurrency,
  requestBillingCached,
  resetBillingCache,
  type BillingCurrency,
  type BillingEntry,
  type BillingEntryPage,
  type BillingOverview,
  type BillingPageInfo,
  type BillingPeriodPage,
  type BillingServer,
  type BillingServerPage,
} from "@/utils/billing";
import { formatBytes } from "@/utils/unitHelper";

const billingTabs = ["overview", "monthly", "yearly", "entries"] as const;
type FilterOption = { value: string; label: string };
const entryTypes = ["base_accrual", "traffic_reset", "ip_change", "adjustment"];

function useBillingData<T>(url: string, revision: number) {
  const [result, setResult] = React.useState<{ url: string; revision: number; data?: T; error?: string }>();
  React.useEffect(() => {
    if (!url) return;
    let active = true;
    void requestBillingCached<T>(url).then(
      (data) => { if (active) setResult({ url, revision, data }); },
      (error: unknown) => {
        if (active) setResult({ url, revision, error: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => { active = false; };
  }, [url, revision]);
  const current = result?.url === url && result.revision === revision ? result : undefined;
  const snapshot = getBillingSnapshot<T>(url);
  return {
    data: current?.data ?? snapshot ?? undefined,
    previousData: result?.data,
    loading: Boolean(url && !current && !snapshot),
    error: current?.error,
  };
}

function BillingFilter({ label, options, values, onChange, resetLabel }: {
  label: string;
  options: FilterOption[];
  values: string[];
  onChange: (values: string[]) => void;
  resetLabel?: string;
}) {
  const { t } = useTranslation();
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        <Button variant="surface" color="gray">{label}{values.length ? ` (${values.length})` : ""}<DropdownMenu.TriggerIcon /></Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content className="max-h-72 overflow-y-auto">
        <DropdownMenu.Item onSelect={() => onChange([])}>{resetLabel ?? t("common.all")}</DropdownMenu.Item>
        {options.map(({ value, label: optionLabel }) => (
          <DropdownMenu.CheckboxItem
            key={value}
            checked={values.includes(value)}
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(checked) => onChange(checked ? [...values, value] : values.filter((item) => item !== value))}
          >
            {optionLabel}
          </DropdownMenu.CheckboxItem>
        ))}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  );
}

function MoneyCard({ label, value, detail, icon }: { label: string; value: string; detail: string; icon: React.ReactNode }) {
  return (
    <section className="min-h-[112px] rounded-lg border border-[var(--gray-a5)] bg-transparent p-4">
      <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
        <span>{label}</span><span className="text-[var(--accent-11)]">{icon}</span>
      </div>
      <div className="mt-2 text-2xl font-bold tabular-nums text-foreground">{value}</div>
      <p className="mt-2 text-xs text-muted-foreground">{detail}</p>
    </section>
  );
}

function statusBadge(server: BillingServer, value: string) {
  return <Badge color={server.billing_status === "recurring" ? "green" : server.billing_status === "unconfigured" ? "gray" : "orange"}>{value}</Badge>;
}

export default function BillingCenter() {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const tab = billingTabs.find((value) => value === params.get("tab")) ?? "overview";
  const [currentYear, currentMonth] = beijingBillingMonth().split("-");
  const yearParam = params.get("year") ?? "";
  const monthlyYear = /^\d{4}$/.test(yearParam) && yearParam !== "0000" ? yearParam : currentYear;
  const monthParam = params.get("month");
  const monthlyMonth = monthParam === "all" ? "" : /^(0[1-9]|1[0-2])$/.test(monthParam ?? "") ? monthParam! : currentMonth;
  const [currency, setCurrency] = React.useState<BillingCurrency>(readStoredBillingCurrency);
  const [revision, setRevision] = React.useState(0);
  const [nodes, setNodes] = React.useState<Awaited<ReturnType<typeof listAdminNodes>>>([]);
  const [serverSearch, setServerSearch] = React.useState("");
  const [entrySearch, setEntrySearch] = React.useState("");
  const [regions, setRegions] = React.useState<string[]>([]);
  const [groups, setGroups] = React.useState<string[]>([]);
  const [expiry, setExpiry] = React.useState("all");
  const [clients, setClients] = React.useState<string[]>([]);
  const [types, setTypes] = React.useState<string[]>([]);
  const [nativeCurrencies, setNativeCurrencies] = React.useState<string[]>([]);
  const [years, setYears] = React.useState([currentYear]);
  const [detail, setDetail] = React.useState<{ title: string; client?: string; period?: string } | null>(null);
  const [feeServer, setFeeServer] = React.useState<BillingServer | null>(null);
  const [trafficServer, setTrafficServer] = React.useState<BillingServer | null>(null);
  const [voidEntry, setVoidEntry] = React.useState<BillingEntry | null>(null);
  const [saving, setSaving] = React.useState(false);
  const defaultPageSize = useAdminDefaultPageSize();
  const [pageSizeOverride, setPageSize] = React.useState<number>();
  const pageSize = pageSizeOverride ?? defaultPageSize;
  const [pagination, setPagination] = React.useState({ key: "", page: 1 });

  React.useEffect(() => {
    const controller = new AbortController();
    void listAdminNodes(controller.signal).then(
      (data) => { if (!controller.signal.aborted) setNodes(data); },
      () => {},
    );
    return () => controller.abort();
  }, [revision]);

  const refresh = React.useCallback(() => {
    resetBillingCache();
    setRevision((value) => value + 1);
  }, []);
  const periodFilters = { clients, types, native_currencies: nativeCurrencies };
  const path = tab === "overview" ? "servers" : tab === "entries" ? "entries" : `periods/${tab}`;
  const filters = {
    overview: { q: serverSearch.trim(), regions, groups, expiry: expiry === "all" ? undefined : expiry },
    monthly: { ...periodFilters, months: billingMonthKeys(monthlyYear, monthlyMonth) },
    yearly: { ...periodFilters, years },
    entries: { ...periodFilters, q: entrySearch.trim() },
  }[tab];
  const queryPath = `/api/admin/billing/${path}`;
  const pageKey = billingQuery(queryPath, { currency, ...filters, page_size: pageSize });
  const page = pagination.key === pageKey ? pagination.page : 1;
  const listURL = billingQuery(queryPath, { currency, ...filters, page, page_size: pageSize });
  const overviewState = useBillingData<BillingOverview>(billingQuery("/api/admin/billing/overview", { currency }), revision);
  const serverState = useBillingData<BillingServerPage>(tab === "overview" ? listURL : "", revision);
  const monthlyState = useBillingData<BillingPeriodPage>(tab === "monthly" ? listURL : "", revision);
  const yearlyState = useBillingData<BillingPeriodPage>(tab === "yearly" ? listURL : "", revision);
  const entryState = useBillingData<BillingEntryPage>(tab === "entries" ? listURL : "", revision);
  const list = { overview: serverState, monthly: monthlyState, yearly: yearlyState, entries: entryState }[tab];
  const pageInfo = list.data?.pagination;
  React.useEffect(() => {
    if (pageInfo && page > Math.max(1, pageInfo.pages)) {
      setPagination({ key: pageKey, page: Math.max(1, pageInfo.pages) });
    }
  }, [page, pageInfo, pageKey]);

  const overview = overviewState.data;
  const error = overviewState.error ?? list.error;
  const trend = (overview?.monthly_trend ?? []).map((item) => ({
    period: item.period,
    base: Number(item.base),
    extra: Number(item.extra),
    other: Number(item.other),
    oneTime: Number(item.one_time ?? 0),
  }));
  const yearOptions = [...new Set([
    currentYear, monthlyYear, ...years,
    ...(overview?.monthly_trend ?? []).map(({ period }) => period.slice(0, 4)),
    ...(monthlyState.previousData?.available_years ?? []).map(String),
    ...(yearlyState.previousData?.available_years ?? []).map(String),
  ])].sort().reverse();
  const monthFormatter = new Intl.DateTimeFormat(i18n.resolvedLanguage, { month: "long", timeZone: "UTC" });
  const serverOptions = serverState.data ?? serverState.previousData;
  const regionOptions = (serverOptions?.regions ?? [])
    .map((value) => ({ value, label: value === "UN" ? t("billing.unassigned") : value }));
  const groupOptions = (serverOptions?.groups ?? [])
    .map((value) => ({ value, label: value === "__none__" ? t("billing.unassigned") : value }));
  const typeOptions = entryTypes.map((type) => ({ value: type, label: t(`billing.type_${type}`) }));
  const setParam = (key: string, value: string) => {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set(key, value);
      return next;
    });
  };
  const openPeriod = (period: string) => setDetail({ title: period, period });

  return (
    <div className="flex flex-col gap-4 p-1 md:p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <AdminPageTitle description={t("billing.subtitle")}>{t("billing.title")}</AdminPageTitle>
        <div className="flex items-center gap-2">
          <Select.Root value={currency} onValueChange={(value: BillingCurrency) => {
            localStorage.setItem(BILLING_CURRENCY_STORAGE_KEY, value);
            setCurrency(value);
          }}>
            <Select.Trigger aria-label={t("billing.currency")} />
            <Select.Content>{billingCurrencies.map((item) => <Select.Item key={item} value={item}>{item}</Select.Item>)}</Select.Content>
          </Select.Root>
          <Button variant="surface" color="gray" onClick={refresh}><RefreshCw size={16} />{t("common.refresh")}</Button>
        </div>
      </div>

      {error ? <Callout.Root color="red"><Callout.Icon><AlertCircle size={16} /></Callout.Icon><Callout.Text>{error}</Callout.Text></Callout.Root> : null}
      {overviewState.loading && <AdminPageLoading variant="cards" className="p-0 md:p-0" />}
      {overview ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <MoneyCard label={t("billing.today")} value={formatBillingMoney(overview.summary.today.total, currency)} detail={overview.timezone} icon={<Activity size={18} />} />
          <MoneyCard label={t("billing.month")} value={formatBillingMoney(overview.summary.month.total, currency)} detail={t("billing.month_detail")} icon={<WalletCards size={18} />} />
          <MoneyCard label={t("billing.year")} value={formatBillingMoney(overview.summary.year.total, currency)} detail={t("billing.year_detail")} icon={<CircleDollarSign size={18} />} />
          <MoneyCard label={t("billing.remaining")} value={formatBillingMoney(overview.summary.remaining_value, currency)} detail={`${t("billing.expiring")} · ${overview.summary.expiring_within_30_days}`} icon={<Server size={18} />} />
        </div>
      ) : null}

      {overview && overview.pending_fx_entries > 0 && (
        <Callout.Root color="orange"><Callout.Text>{t("billing.pending_fx", { count: overview.pending_fx_entries })}</Callout.Text></Callout.Root>
      )}

      <Tabs.Root value={tab} onValueChange={(value) => setParam("tab", value)}>
        <Tabs.List>
          <Tabs.Trigger value="overview">{t("billing.overview")}</Tabs.Trigger>
          <Tabs.Trigger value="monthly">{t("billing.monthly")}</Tabs.Trigger>
          <Tabs.Trigger value="yearly">{t("billing.yearly")}</Tabs.Trigger>
          <Tabs.Trigger value="entries">{t("billing.entries")}</Tabs.Trigger>
        </Tabs.List>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {tab === "overview" ? (
            <>
              <TextField.Root className="w-56" aria-label={t("common.search")} placeholder={t("common.search")} value={serverSearch} onChange={(event) => setServerSearch(event.target.value)}>
                <TextField.Slot><Search size={14} /></TextField.Slot>
              </TextField.Root>
              <BillingFilter label={t("billing.region")} options={regionOptions} values={regions} onChange={setRegions} />
              <BillingFilter label={t("common.group")} options={groupOptions} values={groups} onChange={setGroups} />
              <Select.Root value={expiry} onValueChange={setExpiry}>
                <Select.Trigger aria-label={t("billing.expiry")} />
                <Select.Content>
                  <Select.Item value="all">{t("billing.all_expiries")}</Select.Item>
                  <Select.Item value="30">{t("billing.expiring")}</Select.Item>
                </Select.Content>
              </Select.Root>
            </>
          ) : (
            <>
              {tab === "monthly" && (
                <>
                  <Select.Root value={monthlyYear} onValueChange={(value) => setParam("year", value)}>
                    <Select.Trigger aria-label={t("billing.filter_year")} />
                    <Select.Content>{yearOptions.map((year) => <Select.Item key={year} value={year}>{year}</Select.Item>)}</Select.Content>
                  </Select.Root>
                  <Select.Root value={monthlyMonth || "all"} onValueChange={(value) => setParam("month", value)}>
                    <Select.Trigger aria-label={t("billing.filter_month")} />
                    <Select.Content>
                      <Select.Item value="all">{t("billing.all_months")}</Select.Item>
                      {billingMonthKeys(monthlyYear, "").map((key, index) => (
                        <Select.Item value={key.slice(5)} key={key}>{monthFormatter.format(new Date(Date.UTC(2000, index, 1)))}</Select.Item>
                      ))}
                    </Select.Content>
                  </Select.Root>
                </>
              )}
              {tab === "yearly" && <BillingFilter label={t("billing.filter_year")} options={yearOptions.map((value) => ({ value, label: value }))} values={years} resetLabel={currentYear} onChange={(value) => setYears(value.length ? value : [currentYear])} />}
              {tab === "entries" && (
                <TextField.Root className="w-56" aria-label={t("common.search")} placeholder={t("common.search")} value={entrySearch} onChange={(event) => setEntrySearch(event.target.value)}>
                  <TextField.Slot><Search size={14} /></TextField.Slot>
                </TextField.Root>
              )}
              <BillingFilter label={t("common.server")} options={nodes.map(({ uuid, name }) => ({ value: uuid, label: name || uuid }))} values={clients} onChange={setClients} />
              <BillingFilter label={t("common.type")} options={typeOptions} values={types} onChange={setTypes} />
              <BillingFilter label={t("billing.native_currency")} options={billingNativeCurrencies.map((value) => ({ value, label: value }))} values={nativeCurrencies} onChange={setNativeCurrencies} />
            </>
          )}
        </div>

        <Tabs.Content value="overview" className="mt-3 space-y-3">
          {trend.length > 0 ? (
            <section className="h-[280px] rounded-lg border border-[var(--gray-a5)] bg-transparent p-4">
              <h2 className="mb-2 text-sm font-semibold">{t("billing.trend")}</h2>
              <ChartContainer config={{}} className="h-[230px] w-full">
                <BarChart data={trend}>
                  <CartesianGrid vertical={false} stroke="var(--km-admin-divider, var(--gray-a4))" /><XAxis dataKey="period" tickLine={false} axisLine={false} /><YAxis width={56} tickLine={false} axisLine={false} />
                  <Tooltip formatter={(value) => formatBillingMoney(String(value), currency)} contentStyle={{ background: "var(--km-admin-surface-solid, var(--background))", border: "1px solid var(--km-admin-border, var(--gray-a5))", borderRadius: "8px", color: "var(--km-admin-text, var(--gray-12))" }} />
                  <Bar dataKey="base" name={t("billing.base")} stackId="cost" fill="var(--accent-9)" />
                  <Bar dataKey="extra" name={t("billing.type_traffic_reset")} stackId="cost" fill="var(--orange-9)" />
                  <Bar dataKey="other" name={t("billing.type_ip_change")} stackId="cost" fill="var(--blue-9)" />
                  <Bar dataKey="oneTime" name={t("billing.one_time")} stackId="cost" fill="var(--green-9)" />
                </BarChart>
              </ChartContainer>
            </section>
          ) : null}
          {serverState.data && <ServerTable servers={serverState.data.items} currency={currency} onAddFee={setFeeServer} onTraffic={setTrafficServer} onDetails={(server) => setDetail({ title: server.name || server.client, client: server.client })} />}
        </Tabs.Content>
        <Tabs.Content value="monthly" className="mt-3">{monthlyState.data && <PeriodTable data={monthlyState.data} currency={currency} monthly onDetails={openPeriod} />}</Tabs.Content>
        <Tabs.Content value="yearly" className="mt-3">{yearlyState.data && <PeriodTable data={yearlyState.data} currency={currency} onDetails={openPeriod} />}</Tabs.Content>
        <Tabs.Content value="entries" className="mt-3">{entryState.data && <EntryTable data={entryState.data} currency={currency} onVoid={setVoidEntry} />}</Tabs.Content>
        {list.loading && <AdminPageLoading variant="table" className="mt-3 p-0 md:p-0" />}
        {pageInfo && <BillingPagination info={pageInfo} onPage={(value) => setPagination({ key: pageKey, page: value })} onPageSize={setPageSize} />}
      </Tabs.Root>

      {detail && <EntryDetailsDialog detail={detail} currency={currency} filters={detail.period ? periodFilters : undefined} revision={revision} onClose={() => setDetail(null)} onVoid={setVoidEntry} />}
      <FeeDialog server={feeServer} onOpenChange={(open) => !open && setFeeServer(null)} onSaved={() => { setFeeServer(null); refresh(); }} saving={saving} setSaving={setSaving} />
      <TrafficDialog server={trafficServer} onOpenChange={(open) => !open && setTrafficServer(null)} />
      <VoidDialog entry={voidEntry} onOpenChange={(open) => !open && setVoidEntry(null)} onSaved={() => { setVoidEntry(null); refresh(); }} saving={saving} setSaving={setSaving} />
    </div>
  );
}

function BillingPagination({ info, onPage, onPageSize }: {
  info: BillingPageInfo;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
}) {
  return <AdminPagination page={info.page} total={info.total} pageSize={info.page_size} showSummary={false} onPageChange={onPage} onPageSizeChange={onPageSize} />;
}

function ServerTable({ servers, currency, onAddFee, onTraffic, onDetails }: {
  servers: BillingServer[];
  currency: BillingCurrency;
  onAddFee: (server: BillingServer) => void;
  onTraffic: (server: BillingServer) => void;
  onDetails: (server: BillingServer) => void;
}) {
  const { t } = useTranslation();
  if (servers.length === 0) return <p className="p-3 text-sm text-muted-foreground">{t("billing.no_results")}</p>;
  return (
    <section className="overflow-hidden rounded-xl">
      <Table>
        <TableHeader><TableRow>
          <TableHead>{t("common.server")}</TableHead>
          <TableHead>{t("billing.price")}</TableHead>
          <TableHead>{t("billing.month")}</TableHead>
          <TableHead>{t("billing.averages")}</TableHead>
          <TableHead>{t("billing.expiry")}</TableHead>
          <TableHead>{t("billing.remaining")}</TableHead>
          <TableHead />
        </TableRow></TableHeader>
        <TableBody>{servers.map((server) => {
          const days = server.remaining_days ?? remainingExpiryDays(server.expired_at);
          return (
            <TableRow key={server.client}>
              <TableCell>
                <div className="flex items-center">
                  <Flag flag={server.region} />
                  <div>
                    <div className="font-medium">{server.name || server.client}</div>
                    {server.group && <div className="text-xs text-muted-foreground">{server.group}</div>}
                  </div>
                </div>
              </TableCell>
              <TableCell>
                {statusBadge(server, t(`billing.status_${server.billing_status}`))}
                {(server.billing_status === "recurring" || server.billing_status === "one_time") && (
                  <div className="mt-1 text-xs">{formatBillingMoney(server.original_amount, server.original_currency)}</div>
                )}
              </TableCell>
              <TableCell>{formatBillingMoney(server.month_total, currency)}</TableCell>
              <TableCell className="whitespace-nowrap tabular-nums">
                {formatBillingMoney(server.daily_average, currency)} / {formatBillingMoney(server.monthly_average, currency)} / {formatBillingMoney(server.yearly_average, currency)}
              </TableCell>
              <TableCell className="whitespace-nowrap">
                {days == null ? t("common.long_term") : formatExpiry(server.expired_at, server.expiry_timezone)}
                {days != null && <div className="text-xs text-muted-foreground">{t("billing.days_remaining", { days, count: days })}</div>}
              </TableCell>
              <TableCell>{formatBillingMoney(server.remaining_value, currency)}</TableCell>
              <TableCell>
                <div className="flex items-center gap-3">
                  <Button variant="ghost" onClick={() => onDetails(server)}>{t("common.details")}</Button>
                  <Button variant="ghost" aria-label={t("billing.traffic_30d")} title={t("billing.traffic_30d")} onClick={() => onTraffic(server)}><Activity size={16} /></Button>
                  <Button variant="ghost" aria-label={t("billing.add_fee")} title={t("billing.add_fee")} onClick={() => onAddFee(server)}><Plus size={16} /></Button>
                </div>
              </TableCell>
            </TableRow>
          );
        })}</TableBody>
      </Table>
    </section>
  );
}

type DailyTrafficResponse = { client: string; name: string; timezone: string; days: Array<{ day: string; up: number; down: number; billable: number }> };

function TrafficDialog({ server, onOpenChange }: { server: BillingServer | null; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation();
  const [data, setData] = React.useState<DailyTrafficResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!server) return;
    let active = true;
    setData(null);
    setError(null);
    void billingRequest<DailyTrafficResponse>(`/api/admin/client/${server.client}/traffic/daily?days=30`).then((result) => {
      if (active) setData(result);
    }).catch((reason) => {
      if (active) setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => { active = false; };
  }, [server]);
  return <Dialog.Root open={Boolean(server)} onOpenChange={onOpenChange}><Dialog.Content maxWidth="860px"><Dialog.Title>{server?.name || server?.client}</Dialog.Title><Dialog.Description>{t("billing.traffic_30d_description")}</Dialog.Description>{error ? <Callout.Root className="mt-4" color="red"><Callout.Text>{error}</Callout.Text></Callout.Root> : null}{!data && !error ? <AdminChartPlaceholder minHeight="min-h-[280px]" className="mt-4" /> : null}{data ? <div className="mt-4 h-[300px]"><ResponsiveContainer width="100%" height="100%"><ComposedChart data={data.days}><CartesianGrid vertical={false} /><XAxis dataKey="day" tickFormatter={(value) => String(value).slice(5)} interval="preserveStartEnd" /><YAxis width={72} tickFormatter={(value) => formatBytes(Number(value))} /><Tooltip formatter={(value) => formatBytes(Number(value))} /><Legend /><Bar dataKey="up" name={t("admin_dashboard.upload")} stackId="traffic" fill="var(--accent-9)" /><Bar dataKey="down" name={t("admin_dashboard.download")} stackId="traffic" fill="var(--orange-9)" /><Line dataKey="billable" name={t("billing.billable")} type="monotone" stroke="var(--red-9)" strokeWidth={2} dot={false} /></ComposedChart></ResponsiveContainer></div> : null}<div className="mt-4 flex justify-end"><Dialog.Close><Button variant="soft">{t("common.close")}</Button></Dialog.Close></div></Dialog.Content></Dialog.Root>;
}

function PeriodTable({ data, currency, monthly, onDetails }: {
  data: BillingPeriodPage;
  currency: BillingCurrency;
  monthly?: boolean;
  onDetails: (period: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="overflow-hidden rounded-lg border border-[var(--gray-a5)] bg-transparent">
      <div className="flex flex-wrap gap-x-6 gap-y-2 border-b border-[var(--gray-a4)] px-3 py-2 text-sm">
        <span>{t("billing.total")} <strong className="tabular-nums">{formatBillingMoney(data.summary.total, currency)}</strong></span>
        <span>{t(monthly ? "billing.monthly_average" : "billing.yearly_average")}{" "}
          <strong className="tabular-nums">{formatBillingMoney(monthly ? data.monthly_average : data.yearly_average, currency)}</strong>
        </span>
      </div>
      {data.items.length === 0 ? <p className="p-3 text-sm text-muted-foreground">{t("billing.no_results")}</p> : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow>
              <TableHead>{t("billing.period")}</TableHead>
              <TableHead>{t("billing.base")}</TableHead>
              <TableHead>{t("billing.type_traffic_reset")}</TableHead>
              <TableHead>{t("billing.type_ip_change")}</TableHead>
              <TableHead>{t("billing.one_time")}</TableHead>
              <TableHead>{t("billing.total")}</TableHead>
              <TableHead>{t("billing.period_status")}</TableHead>
              <TableHead />
            </TableRow></TableHeader>
            <TableBody>{data.items.map((item) => (
              <TableRow key={item.period} className="whitespace-nowrap tabular-nums">
                <TableCell className="font-medium">{item.period}</TableCell>
                <TableCell>{formatBillingMoney(item.base, currency)}</TableCell>
                <TableCell>{formatBillingMoney(item.extra, currency)}</TableCell>
                <TableCell>{formatBillingMoney(item.other, currency)}</TableCell>
                <TableCell>{formatBillingMoney(item.one_time, currency)}</TableCell>
                <TableCell>{formatBillingMoney(item.total, currency)}</TableCell>
                <TableCell>{item.status ? t(`billing.period_${item.status}`) : "–"}</TableCell>
                <TableCell><Button variant="ghost" onClick={() => onDetails(item.period)}>{t("common.details")}</Button></TableCell>
              </TableRow>
            ))}</TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}

function EntryDetailsDialog({ detail, currency, filters, revision, onClose, onVoid }: {
  detail: { title: string; client?: string; period?: string };
  currency: BillingCurrency;
  filters?: { clients: string[]; types: string[]; native_currencies: string[] };
  revision: number;
  onClose: () => void;
  onVoid: (entry: BillingEntry) => void;
}) {
  const { t } = useTranslation();
  const defaultPageSize = useAdminDefaultPageSize();
  const [size, setSize] = React.useState<number>();
  const pageSize = size ?? defaultPageSize;
  const [search, setSearch] = React.useState("");
  const [types, setTypes] = React.useState<string[]>(filters?.types ?? []);
  const [pagination, setPagination] = React.useState({ key: "", page: 1 });
  const range = detail.period ? billingPeriodRange(detail.period) : {};
  const query = { currency, client: detail.client, ...filters, ...range, types, q: search.trim(), page_size: pageSize };
  const path = "/api/admin/billing/entries";
  const key = billingQuery(path, query);
  const page = pagination.key === key ? pagination.page : 1;
  const state = useBillingData<BillingEntryPage>(billingQuery(path, { ...query, page }), revision);
  const pageInfo = state.data?.pagination;
  React.useEffect(() => {
    if (pageInfo && page > Math.max(1, pageInfo.pages)) {
      setPagination({ key, page: Math.max(1, pageInfo.pages) });
    }
  }, [key, page, pageInfo]);
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Content maxWidth="960px">
        <Dialog.Title>{t("billing.entries")}</Dialog.Title>
        <Dialog.Description>{detail.title}</Dialog.Description>
        <div className="my-3 flex flex-wrap gap-2">
          <Input className="w-auto" aria-label={t("common.search")} placeholder={t("common.search")} value={search} onChange={(event) => setSearch(event.target.value)} />
          <BillingFilter label={t("common.type")} options={entryTypes.map((value) => ({ value, label: t(`billing.type_${value}`) }))} values={types} onChange={setTypes} />
        </div>
        {state.error && <Callout.Root color="red"><Callout.Text>{state.error}</Callout.Text></Callout.Root>}
        {state.loading && <AdminPageLoading variant="table" className="p-0 md:p-0" />}
        {state.data && <EntryTable data={state.data} currency={currency} onVoid={onVoid} />}
        {pageInfo && <BillingPagination info={pageInfo} onPage={(value) => setPagination({ key, page: value })} onPageSize={setSize} />}
        <div className="mt-4 flex justify-end"><Dialog.Close><Button variant="soft">{t("common.close")}</Button></Dialog.Close></div>
      </Dialog.Content>
    </Dialog.Root>
  );
}

function EntryTable({ data, currency, onVoid }: { data: BillingEntryPage; currency: BillingCurrency; onVoid: (entry: BillingEntry) => void }) {
  const { t, i18n } = useTranslation();
  if (data.items.length === 0) return <p className="p-3 text-sm text-muted-foreground">{t("billing.no_results")}</p>;
  return (
    <section className="overflow-hidden rounded-xl">
      <Table>
        <TableHeader><TableRow>
          <TableHead>{t("common.type")}</TableHead>
          <TableHead>{t("common.server")}</TableHead>
          <TableHead>{t("billing.amount")}</TableHead>
          <TableHead>{t("billing.time")}</TableHead>
          <TableHead>{t("billing.note")}</TableHead>
          <TableHead />
        </TableRow></TableHeader>
        <TableBody>{data.items.map((entry) => (
          <TableRow key={entry.id || `${entry.client}:${entry.day}:${entry.original_currency}`}>
            <TableCell>
              <Badge color={entry.voided || entry.type === "reversal" ? "red" : "gray"}>
                {t(`billing.type_${entry.type}`, { defaultValue: entry.type })}
              </Badge>
              {entry.voided && <Badge ml="1" color="red">{t("billing.voided")}</Badge>}
            </TableCell>
            <TableCell>{entry.client_name || entry.client}</TableCell>
            <TableCell>
              <div>{formatBillingMoney(entry.original_amount, entry.original_currency)}</div>
              {entry.original_currency !== currency && <div className="text-xs text-muted-foreground">
                {entry.pending_fx ? t("billing.fx_pending") : formatBillingMoney(entry.converted_amount, currency)}
              </div>}
            </TableCell>
            <TableCell>{entry.type === "base_accrual" ? entry.day : billingDateTime(entry.occurred_at, i18n.resolvedLanguage)}</TableCell>
            <TableCell className="max-w-[260px] truncate" title={entry.note}>{entry.note || "–"}</TableCell>
            <TableCell>{entry.voidable && <Button color="red" variant="ghost" onClick={() => onVoid(entry)}>{t("billing.void")}</Button>}</TableCell>
          </TableRow>
        ))}</TableBody>
      </Table>
    </section>
  );
}

function FeeDialog({ server, onOpenChange, onSaved, saving, setSaving }: { server: BillingServer | null; onOpenChange: (open: boolean) => void; onSaved: () => void; saving: boolean; setSaving: (value: boolean) => void }) {
  const { t } = useTranslation();
  const [amount, setAmount] = React.useState("");
  const [currency, setCurrency] = React.useState("USD");
  const [note, setNote] = React.useState("");
  React.useEffect(() => { if (server) { setAmount(""); setCurrency(server.original_currency || "USD"); setNote(""); } }, [server]);
  const submit = async () => {
    if (!server || !amount.trim()) return;
    setSaving(true);
    try {
      await billingRequest(`/api/admin/client/${server.client}/billing/one-time`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: amount.trim(), currency, note: note.trim(), idempotency_key: crypto.randomUUID() }),
      });
      onSaved();
      toast.success(t("billing.saved"));
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  };
  return <Dialog.Root open={Boolean(server)} onOpenChange={onOpenChange}><Dialog.Content maxWidth="440px"><Dialog.Title>{t("billing.add_fee")}</Dialog.Title><Dialog.Description>{server?.name || server?.client}</Dialog.Description><div className="mt-4 grid grid-cols-[1fr_110px] gap-3"><Input aria-label={t("billing.amount")} value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" placeholder="0.00" /><Input aria-label={t("billing.currency")} value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} maxLength={3} /></div><Textarea className="mt-3" value={note} onChange={(event) => setNote(event.target.value)} placeholder={t("billing.note")} /><div className="mt-4 flex justify-end gap-2"><Dialog.Close><Button variant="soft">{t("common.cancel")}</Button></Dialog.Close><Button onClick={() => void submit()} disabled={saving || !amount.trim()}>{t("common.confirm")}</Button></div></Dialog.Content></Dialog.Root>;
}

function VoidDialog({ entry, onOpenChange, onSaved, saving, setSaving }: { entry: BillingEntry | null; onOpenChange: (open: boolean) => void; onSaved: () => void; saving: boolean; setSaving: (value: boolean) => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = React.useState("");
  React.useEffect(() => { if (entry) setReason(""); }, [entry]);
  const submit = async () => {
    if (!entry || !reason.trim()) return;
    setSaving(true);
    try {
      await billingRequest(`/api/admin/billing/entries/${entry.id}/void`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      onSaved();
      toast.success(t("billing.voided_success"));
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  };
  return <Dialog.Root open={Boolean(entry)} onOpenChange={onOpenChange}><Dialog.Content maxWidth="420px"><Dialog.Title>{t("billing.void_title")}</Dialog.Title><Dialog.Description>{t("billing.void_description")}</Dialog.Description><Textarea className="mt-4" value={reason} onChange={(event) => setReason(event.target.value)} placeholder={t("billing.void_reason")} /><div className="mt-4 flex justify-end gap-2"><Dialog.Close><Button variant="soft">{t("common.cancel")}</Button></Dialog.Close><Button color="red" onClick={() => void submit()} disabled={saving || !reason.trim()}>{t("billing.void_confirm")}</Button></div></Dialog.Content></Dialog.Root>;
}
