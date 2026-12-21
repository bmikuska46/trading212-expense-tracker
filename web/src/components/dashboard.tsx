"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { keepPreviousData, queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useHotkey } from "@tanstack/react-hotkeys";
import { ArrowDownToLine, ArrowLeftRight, CalendarDays, ChevronLeft, ChevronRight, ChevronRight as Chevron, Split, X } from "lucide-react";
import {
  ApiError, getDashboard, getStatistics, listAccounts, listCategories, listTransactions, registerSearch,
  type Dashboard as DashboardData, type DashboardQuery, type RegisterQuery, type Statistics, type Transaction,
} from "@/lib/api";
import { CategoryList, CategoryTile, categoryIcon, type CategorySlice } from "@/components/category-list";
import { dateFormat, defaultTimezone, formatEURCents, formatMoney, monthLabel, numberFormat, shiftMonth, todayIn } from "@/lib/format";
import { useSession } from "@/lib/session";
import { dialogOpen } from "@/components/keyboard-shortcuts";
import { PageToolbar } from "@/components/page-toolbar";
import { PanelHeader } from "@/components/panel";
import { Amount, TransactionBadges, categoryText, payeeText } from "@/components/transaction-bits";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Card } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

function ChartPlaceholder({ height }: { height: number }) {
  const t = useTranslations("dashboard");
  return <Skeleton role="status" aria-label={t("loadingChart")} style={{ height }} className="w-full" />;
}

const TrendChart = dynamic(() => import("@/components/dashboard-charts").then((mod) => mod.TrendChart),
  { ssr: false, loading: () => <ChartPlaceholder height={232} /> });
const TrendTable = dynamic(() => import("@/components/dashboard-charts").then((mod) => mod.TrendTable),
  { ssr: false, loading: () => <ChartPlaceholder height={232} /> });
const TrendLegend = dynamic(() => import("@/components/dashboard-charts").then((mod) => mod.TrendLegend), { ssr: false });

function readQuery(params: URLSearchParams): DashboardQuery {
  const query: DashboardQuery = {};
  const month = params.get("month");
  const account = params.get("account");
  if (month) query.month = month;
  if (account) query.account = account;
  return query;
}

type Filters = { month: string; account: string };
type Range = { from?: string; to?: string; account?: string };
// Focus is the spending category picked in the category list. Recent
// activity then lists that category for the list's period.
type Focus = { key: string; categoryId: number; name: string; color: string; from: string; to: string; period: string };

const percent = numberFormat({ style: "percent", maximumFractionDigits: 0 });
const signedPercent = numberFormat({ style: "percent", maximumFractionDigits: 1, signDisplay: "exceptZero" });
const monthShort = dateFormat({ month: "short", timeZone: "UTC" });
const shortMonth = (month: string) => monthShort.format(new Date(`${month}-01T00:00:00Z`));
const dayShort = dateFormat({ month: "short", day: "numeric", timeZone: "UTC" });
const shortDate = (date: string) => dayShort.format(new Date(`${date}T00:00:00Z`));

function Figure({ label, dot, value, detail, href, linkLabel, className }: {
  label: string; dot?: string; value: string; detail: ReactNode; href?: string; linkLabel?: string; className?: string;
}) {
  return <div className={cn("flex min-w-0 flex-col gap-0.5", className)}>
    <dt className="flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
      {dot && <span aria-hidden="true" className={cn("size-2 rounded-full", dot)} />}{label}
    </dt>
    <dd className="text-xl font-semibold tracking-tight whitespace-nowrap tabular-nums">
      {href ? <Link href={href} className="group/figure inline-flex items-center gap-1 underline-offset-4 hover:underline">
        {value}<span className="sr-only">{linkLabel}</span>
        <Chevron aria-hidden="true" className="size-4 text-faint transition-transform group-hover/figure:translate-x-0.5" />
      </Link> : value}
    </dd>
    <dd className="truncate text-xs text-faint">{detail}</dd>
  </div>;
}

function change(current: number, previous: number | undefined) {
  if (previous === undefined || previous === 0) return null;
  return signedPercent.format((current - previous) / Math.abs(previous));
}

// Summary answers the first question of the month in one card: how much is
// left, how much of the income went out and where the totals came from.
function Summary({ data }: { data: DashboardData }) {
  const t = useTranslations("dashboard.kpis");
  const trend = data.trend;
  const previous = trend.length > 1 && trend[trend.length - 1].month === data.month ? trend[trend.length - 2] : undefined;
  const balance = data.accounts.reduce((sum, account) => sum + account.balanceEurCents, 0);
  const moved = data.accounts.reduce((sum, account) => sum + account.changeEurCents, 0);
  const spent = data.incomeEurCents > 0 ? data.spendingEurCents / data.incomeEurCents : null;
  const versus = (current: number, before: number | undefined) => {
    const value = change(current, before);
    return value ? t("change", { change: value, month: previous ? shortMonth(previous.month) : "" })
      : previous ? t("nothingVersus", { month: shortMonth(previous.month) }) : t("nothing");
  };
  const register = (kind: string) =>
    `/transactions/${registerSearch({ from: data.from, to: data.to, account: data.accountId ? String(data.accountId) : undefined, kind })}`;

  return <section aria-labelledby="totals-heading">
    <Card className="gap-5 px-5 py-5 md:px-7 md:py-6">
      <h2 id="totals-heading" className="sr-only">{t("heading", { month: monthLabel(data.month) })}</h2>
      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] md:items-center md:gap-10">
      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted-foreground">{t("net", { month: monthLabel(data.month) })}</p>
        <p className={cn("text-[2.5rem] leading-none font-semibold tracking-[-0.025em] tabular-nums md:text-5xl", data.netEurCents < 0 && "text-spending-text")}>
          {formatEURCents(data.netEurCents, { signed: data.netEurCents < 0 })}
        </p>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {spent === null ? t("noIncome")
            : spent <= 1 ? t("spentShare", { percent: percent.format(spent) })
            : t("overspent", { amount: formatEURCents(data.spendingEurCents - data.incomeEurCents) })}
        </p>
      </div>
      {spent !== null && <Meter share={spent} spending={data.spendingEurCents} net={data.netEurCents} />}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-4 border-t pt-4 md:grid-cols-3">
        <Figure label={t("income")} dot="bg-income" value={formatEURCents(data.incomeEurCents)}
          href={register("income")} linkLabel={t("showTransactions")}
          detail={versus(data.incomeEurCents, previous?.incomeEurCents)} />
        <Figure label={t("spending")} dot="bg-spending" value={formatEURCents(data.spendingEurCents)}
          href={register("expense")} linkLabel={t("showTransactions")}
          detail={<>
            {versus(data.spendingEurCents, previous?.spendingEurCents)}
            {data.refundEurCents > 0 && t("afterRefunds", { amount: formatEURCents(data.refundEurCents) })}
          </>} />
        <Figure label={data.accountId ? t("balance") : t("balanceAll")} value={formatEURCents(balance)} className="col-span-2 md:col-span-1"
          detail={t("thisMonth", { amount: formatEURCents(moved, { signed: true }) })} />
      </dl>
    </Card>
  </section>;
}

const segments = 32;

// Meter is the dashboard's signature: income as a row of segments, filled
// from the left as it is spent. The text beside it already says the same in
// words, so the meter itself stays out of the accessibility tree.
function Meter({ share, spending, net }: { share: number; spending: number; net: number }) {
  const t = useTranslations("dashboard.kpis");
  const filled = share > 0 ? Math.max(1, Math.round(Math.min(share, 1) * segments)) : 0;
  const over = net < 0;
  return <div aria-hidden="true" className="flex flex-col gap-2">
    <div className="flex justify-between text-sm">
      <span className="font-semibold">{t("meterSpent")}</span>
      <span className={cn("text-muted-foreground", over && "text-spending-text")}>{over ? t("meterOver") : t("meterLeft")}</span>
    </div>
    <div className="flex h-7 gap-[3px]">
      {Array.from({ length: segments }, (_, index) => <span key={index}
        className={cn("flex-1 rounded-[3px] transition-colors duration-300 motion-reduce:transition-none",
          index < filled ? "bg-spending" : "bg-primary/20")}
        style={{ transitionDelay: `${index * 10}ms` }} />)}
    </div>
    <div className="flex justify-between text-sm font-semibold tabular-nums">
      <span>{formatEURCents(spending)}</span>
      <span className={cn(over && "text-spending-text")}>{formatEURCents(Math.abs(net))}</span>
    </div>
  </div>;
}

function TrendPanel({ data, onSelect }: { data: DashboardData; onSelect: (month: string) => void }) {
  const t = useTranslations("dashboard.trend");
  return <Card size="sm" className="h-full gap-0 py-0">
    <PanelHeader title={t("title")} action={<span className="text-xs text-muted-foreground">{t("months", { count: data.trend.length })}</span>} />
    <div className="flex flex-col items-center gap-3 px-4 pt-1 pb-4">
      <div className="w-full"><TrendChart trend={data.trend} selected={data.month} onSelect={onSelect} /></div>
      <TrendLegend />
      <div className="sr-only"><TrendTable trend={data.trend} selected={data.month} /></div>
    </div>
  </Card>;
}

function QueueDot({ tone }: { tone: "info" | "warn" }) {
  return <span aria-hidden="true" className={cn("size-2.5 rounded-full",
    tone === "info" ? "bg-primary" : "bg-spending")} />;
}

function QueueItem({ tone, title, description, href, action, label }: {
  tone: "info" | "warn"; title: ReactNode; description: ReactNode; href: string; action: string; label: string;
}) {
  return <Item role="listitem" className="rounded-none border-0 px-4 py-2.5">
    <ItemMedia><QueueDot tone={tone} /></ItemMedia>
    <ItemContent className="min-w-0">
      <ItemTitle>{title}</ItemTitle>
      <ItemDescription className="truncate text-xs text-faint">{description}</ItemDescription>
    </ItemContent>
    <ItemActions>
      <Button asChild size="sm" variant="secondary">
        <Link href={href}>{action}<span className="sr-only">: {label}</span></Link>
      </Button>
    </ItemActions>
  </Item>;
}

function ReviewQueue({ data }: { data: DashboardData }) {
  const t = useTranslations("dashboard.review");
  const { review } = data;
  const waiting = review.importCount + review.needsReviewCount + review.conflictCount;
  const account = data.accountId ? String(data.accountId) : undefined;
  if (waiting === 0) return null;
  return <Card size="sm" className="gap-0 py-0 pb-1.5">
    <PanelHeader title={t("title")} count={waiting} />
    <ItemGroup className="gap-0">
      {review.imports.map((batch) => <QueueItem key={batch.id} tone="info" href={`/transactions/?batch=${batch.id}`} action={t("review")}
        label={batch.filename}
        title={t("importTitle", { count: batch.insertedCount, account: batch.account.name })}
        description={<>
          {batch.filename}
          {batch.periodStart && batch.periodEnd && t("importPeriod", { start: batch.periodStart.slice(0, 10), end: batch.periodEnd.slice(0, 10) })}
        </>} />)}
      {review.importCount > review.imports.length && <QueueItem tone="info" href="/imports/" action={t("open")}
        label={t("moreImportsLabel")}
        title={t("moreImports", { count: review.importCount - review.imports.length })}
        description={t("allImports", { count: review.importCount })} />}
      {review.needsReviewCount > 0 && <QueueItem tone="warn" action={t("open")} label={t("needsReviewLabel")}
        href={`/transactions/${registerSearch({ review: "needs_review", account })}`}
        title={t("needsReview", { count: review.needsReviewCount })}
        description={t("needsReviewBody")} />}
      {review.conflictCount > 0 && <QueueItem tone="warn" action={t("resolve")} label={t("conflictLabel")}
        href={`/transactions/${registerSearch({ review: "source_conflict", account })}`}
        title={t("conflicts", { count: review.conflictCount })}
        description={t("conflictBody")} />}
    </ItemGroup>
  </Card>;
}

function RegisterSkeleton() {
  const t = useTranslations("transactions.register");
  return <div role="status" aria-label={t("loading")} className="flex flex-col gap-3 p-4">
    {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-6 w-full" />)}
  </div>;
}

// RecentActivity is a short, read only register for the month. Each row opens
// the transaction in the editor on the full register.
function RecentActivity({ month, range, focus, onClear }: { month: string; range: Range; focus: Focus | null; onClear: () => void }) {
  const t = useTranslations("dashboard.recent");
  const text = useTranslations("transactions");
  const scope: RegisterQuery = focus
    ? { from: focus.from, to: focus.to, account: range.account, category: String(focus.categoryId) }
    : range;
  const title = focus ? t("filtered", { category: focus.name, period: focus.period }) : t("title");
  const register = useQuery(recentQuery(scope));
  const year = useQuery(statisticsQuery({ from: `${shiftMonth(month, -11)}-01`, to: lastDay(month), account: range.account }));
  const colors = year.data ? categoryColors(year.data) : null;
  const tint = (row: Transaction) => {
    if (focus) return focus.color;
    const slot = row.kind !== "transfer" && row.splitCount === 0 ? colors?.get(sliceKey(row.categoryId)) : undefined;
    return slot === undefined ? undefined : `var(--series-${slot + 1})`;
  };
  const rows = register.data?.transactions ?? [];
  const edit = (row: Transaction) => `/transactions/${registerSearch({ ...scope, edit: String(row.id) })}`;

  return <Card id="recent-activity" size="sm" className="scroll-mt-20 gap-0 py-0 pb-2">
    <PanelHeader title={focus
      ? <><span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: focus.color }} /><span className="truncate">{title}</span></>
      : title}
      action={<>
        {focus && <Button type="button" size="sm" variant="ghost" onClick={onClear} aria-label={t("clearLabel")}>
          <X data-icon="inline-start" aria-hidden="true" />{t("clear")}
        </Button>}
        <Button asChild size="sm" variant="ghost" className="-mr-2 text-primary hover:text-primary">
          <Link href={`/transactions/${registerSearch(scope)}`}>{t("seeAll")}<Chevron data-icon="inline-end" aria-hidden="true" /></Link>
        </Button>
      </>} />
    {register.isPending && <RegisterSkeleton />}
    {register.isError && <p role="alert" className="p-4 text-sm text-destructive">{register.error.message}</p>}
    {register.data && rows.length === 0 && <p className="p-4 text-sm text-muted-foreground">
      {focus ? t("emptyFiltered", { category: focus.name, period: focus.period }) : t("empty", { month: monthLabel(month) })}
    </p>}
    {rows.length > 0 && <ul aria-label={focus ? title : t("list", { month: monthLabel(month) })}
      className={cn("px-2 transition-opacity", register.isPlaceholderData && "opacity-60")}>
      {rows.map((row) => {
        const category = categoryText(text, row);
        return <li key={row.id} className="border-b border-border/70 last:border-0">
          <Link href={edit(row)} className="grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-px rounded-xl px-2 py-2.5 transition-[background-color,transform] duration-150 hover:bg-muted/60 active:scale-[0.99]">
            <CategoryTile icon={row.kind === "transfer" ? ArrowLeftRight : row.splitCount > 0 ? Split : categoryIcon(row.categoryName)}
              color={tint(row)} className="row-span-2" />
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate font-medium">{payeeText(text, row)}</span>
              <TransactionBadges row={row} />
            </span>
            <Amount row={row} className="row-span-2 text-[0.9375rem]" />
            <span className="col-start-2 truncate text-xs text-faint">{shortDate(row.date)} · {category} · {row.accountName}</span>
          </Link>
        </li>;
      })}
    </ul>}
  </Card>;
}

const topCategories = 8;
const lastDay = (month: string) => new Date(Date.parse(`${shiftMonth(month, 1)}-01T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

const validMonth = (month: string) => /^(19|[2-9]\d)\d{2}-(0[1-9]|1[0-2])$/.test(month);

const recentQuery = (range: RegisterQuery) => queryOptions({
  queryKey: ["transactions", { ...range, pageSize: "10" }],
  queryFn: ({ signal }) => listTransactions({ ...range, pageSize: "10" }, { signal }),
  placeholderData: keepPreviousData,
});
const statisticsQuery = (range: Range) => queryOptions({
  queryKey: ["statistics", range],
  queryFn: ({ signal }) => getStatistics(range, { signal }),
});

// Spending periods end with the dashboard month: each of the twelve trend
// months on its own, or the last few of them together. They match the months
// the server returns in the trend, so the queries can start before it answers.
function spendingPeriods(month: string, t: ReturnType<typeof useTranslations<"dashboard.spending">>) {
  const months = Array.from({ length: 12 }, (_, index) => shiftMonth(month, index - 11));
  const span = (count: number) => ({ from: `${months[months.length - count]}-01`, to: lastDay(month) });
  const ranges = [3, 6, 12].map((count) => ({ value: `last-${count}`, label: t("lastMonths", { count }), ...span(count) }));
  const single = [...months].reverse().map((item) => ({ value: item, label: monthLabel(item), from: `${item}-01`, to: lastDay(item) }));
  return { ranges, single };
}

const sliceKey = (categoryId: number | null) => categoryId === null ? "none" : String(categoryId);

// categoryColors gives the categories with the most spending across all twelve
// months a fixed color each, so switching periods never repaints a category.
function categoryColors(yearly: Statistics) {
  const colors = new Map<string, number>();
  yearly.categories.filter((line) => line.spendingEurCents > 0).slice(0, topCategories)
    .forEach((line, index) => colors.set(sliceKey(line.categoryId), index));
  return colors;
}

// toSlices keeps the categories with the most spending in the period and
// folds the rest into Other. A category with a limit always gets its own
// row, so a limit can never disappear into Other. Categories whose refunds exceeded their
// expenses have no share to show and stay out of the list.
function toSlices(stats: Statistics, colors: Map<string, number>, names: { uncategorized: string; other: string }, limits: Map<number, number>): CategorySlice[] {
  const spent = stats.categories.filter((line) => line.spendingEurCents > 0);
  const limitOf = (id: number | null) => (id === null ? undefined : limits.get(id)) ?? null;
  const top = spent.filter((line, index) => index < topCategories || limitOf(line.categoryId) !== null);
  const taken = new Set(top.map((line) => colors.get(sliceKey(line.categoryId))).filter((slot) => slot !== undefined));
  const free = Array.from({ length: topCategories }, (_, slot) => slot).filter((slot) => !taken.has(slot));
  const slices = top.map((line) => {
    const key = sliceKey(line.categoryId);
    const slot = colors.get(key) ?? free.shift();
    return {
      key, name: line.categoryId === null ? names.uncategorized : line.categoryName, cents: line.spendingEurCents,
      color: slot === undefined ? "var(--chart-3)" : `var(--series-${slot + 1})`, categoryId: line.categoryId, other: false,
      limitCents: limitOf(line.categoryId),
    };
  });
  const rest = spent.filter((line) => !top.includes(line)).reduce((sum, line) => sum + line.spendingEurCents, 0);
  if (rest > 0) slices.push({ key: "other", name: names.other, cents: rest, color: "var(--chart-3)", categoryId: null, other: true, limitCents: null });
  return slices;
}

function SpendingPanel({ month, account, focus, onFocus }: {
  month: string; account?: string; focus: Focus | null; onFocus: (focus: Focus | null) => void;
}) {
  const t = useTranslations("dashboard.spending");
  const charts = useTranslations("dashboard.charts");
  const { ranges, single } = spendingPeriods(month, t);
  const [value, setValue] = useState(month);
  const period = [...single, ...ranges].find((item) => item.value === value) ?? single[0];
  const year = ranges[ranges.length - 1];
  const stats = useQuery({ ...statisticsQuery({ from: period.from, to: period.to, account }), placeholderData: keepPreviousData });
  const yearly = useQuery(statisticsQuery({ from: year.from, to: year.to, account }));
  // A limit covers one month and all accounts, so other views leave it out.
  const limited = !account && single.some((item) => item.value === period.value);
  const categories = useQuery({ queryKey: ["categories"], queryFn: listCategories });
  const limits = new Map((limited ? categories.data ?? [] : []).flatMap((category) => category.monthlyLimitCents ? [[category.id, category.monthlyLimitCents] as const] : []));
  const slices = stats.data && yearly.data
    ? toSlices(stats.data, categoryColors(yearly.data), { uncategorized: t("uncategorized"), other: t("other") }, limits) : [];

  return <Card size="sm" className="h-full gap-0 py-0">
    <PanelHeader title={t("title")} action={
      <Select value={period.value} onValueChange={(next) => { setValue(next); onFocus(null); }}>
        <SelectTrigger size="sm" aria-label={t("period")} className="w-40"><SelectValue /></SelectTrigger>
        <SelectContent align="end">
          <SelectGroup>
            <SelectLabel>{t("together")}</SelectLabel>
            {ranges.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
          </SelectGroup>
          <SelectSeparator />
          <SelectGroup>
            <SelectLabel>{t("oneMonth")}</SelectLabel>
            {single.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
          </SelectGroup>
        </SelectContent>
      </Select>
    } />
    {stats.isError && <p role="alert" className="p-4 text-sm text-destructive">{stats.error.message}</p>}
    {!stats.isError && (!stats.data || !yearly.data) && <RegisterSkeleton />}
    {stats.data && yearly.data && (slices.length === 0
      ? <p className="p-4 text-sm text-muted-foreground">{period.value.startsWith("last-") ? t("noneInLast", { count: Number(period.value.slice(5)) }) : t("none", { month: period.label })}</p>
      : <div aria-busy={stats.isFetching} className={cn("transition-opacity", stats.isPlaceholderData && "opacity-60")}>
        <CategoryList slices={slices} label={period.label} selected={focus?.key ?? null}
          onPick={(slice) => onFocus(focus?.key === slice.key || slice.categoryId === null ? null : {
            key: slice.key, categoryId: slice.categoryId, name: slice.name, color: slice.color,
            from: period.from, to: period.to, period: period.label,
          })}
          href={(category) => `/transactions/${registerSearch({ from: period.from, to: period.to, account, category: category === null ? undefined : String(category) })}`} />
        {limited && <Link href="/categories/" className="mx-4 mb-3 inline-block text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground">
          {limits.size > 0 ? t("changeLimits") : t("setLimits")}
        </Link>}
      </div>)}
    <p aria-live="polite" className="sr-only">{focus ? charts("focused", { category: focus.name }) : ""}</p>
  </Card>;
}

function AccountsPanel({ data }: { data: DashboardData }) {
  const t = useTranslations("dashboard.accounts");
  const range = { from: data.from, to: data.to };
  const total = data.accounts.reduce((sum, account) => sum + account.balanceEurCents, 0);
  return <Card size="sm" className="h-full gap-0 py-0 pb-2">
    <PanelHeader title={t("title")}
      action={<Button asChild size="sm" variant="ghost" className="-mr-2 text-primary hover:text-primary"><Link href="/accounts/">{t("manage")}</Link></Button>} />
    <ul aria-label={t("balances", { month: monthLabel(data.month) })} className="px-2">
      {data.accounts.map((account) => <li key={account.id}
        className="relative grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-px rounded-xl px-2 py-2 transition-colors hover:bg-muted/60">
        <Link href={`/transactions/${registerSearch({ ...range, account: String(account.id) })}`} className="truncate font-medium after:absolute after:inset-0 after:rounded-xl">
          {account.name}
        </Link>
        <span className="text-right font-medium tabular-nums">{formatMoney(account.balance, account.currency)}</span>
        <span className="text-xs text-faint">
          {account.currency}{account.archived && t("archived")}{account.currency !== "EUR" && `, ${formatEURCents(account.balanceEurCents)}`}
        </span>
        <span className="text-right text-xs text-faint tabular-nums">
          <span className="sr-only">{t("thisMonth")}</span>{formatMoney(account.change, account.currency, { signed: true })}
        </span>
      </li>)}
      <li className="mt-1 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-t px-2 pt-3 pb-1">
        <span className="text-muted-foreground">{t("total")}</span>
        <span className="text-right font-semibold tabular-nums">{formatEURCents(total)}</span>
      </li>
    </ul>
  </Card>;
}

function DashboardSkeleton() {
  const t = useTranslations("dashboard");
  return <div role="status" aria-label={t("loading")} className="grid gap-5 lg:grid-cols-12">
    <Skeleton className="h-60 rounded-2xl lg:col-span-12" />
    <Skeleton className="h-80 rounded-2xl lg:col-span-7" />
    <Skeleton className="h-80 rounded-2xl lg:col-span-5" />
  </div>;
}

function MonthControl({ month, thisMonth, invalid, onStep, onPick }: {
  month: string; thisMonth: string; invalid: boolean; onStep: (by: number) => void; onPick: (month?: string) => void;
}) {
  const t = useTranslations("dashboard.month");
  const valid = /^\d{4}-\d{2}$/.test(month);
  return <ButtonGroup aria-label={t("label")} className="flex-1 md:flex-none">
    <Button type="button" variant="outline" size="icon-sm" aria-label={t("previous")} aria-keyshortcuts="[" onClick={() => onStep(-1)}>
      <ChevronLeft aria-hidden="true" />
    </Button>
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" aria-invalid={invalid}
          className="flex-1 tabular-nums md:min-w-26" aria-label={t("choose", { month: valid ? monthLabel(month) : month })}>
          <CalendarDays data-icon="inline-start" aria-hidden="true" className="text-muted-foreground" />
          {valid ? monthLabel(month, "short") : month}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="center" className="flex w-64 flex-col gap-3">
        <Field>
          <FieldLabel htmlFor="dashboard-month">{t("label")}</FieldLabel>
          <Input id="dashboard-month" type="month" value={valid ? month : ""} required aria-invalid={invalid}
            onChange={(event) => event.target.value && onPick(event.target.value)} />
        </Field>
        {month !== thisMonth && <Button type="button" variant="outline" size="sm" onClick={() => onPick(undefined)}>{t("current")}</Button>}
      </PopoverContent>
    </Popover>
    <Button type="button" variant="outline" size="icon-sm" aria-label={t("next")} aria-keyshortcuts="]" onClick={() => onStep(1)}>
      <ChevronRight aria-hidden="true" />
    </Button>
  </ButtonGroup>;
}

export function Dashboard() {
  const t = useTranslations("dashboard");
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const query = readQuery(params);
  const session = useSession();
  const user = session.data?.user;
  const thisMonth = todayIn(user?.timezone ?? defaultTimezone).slice(0, 7);
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: listAccounts });
  const dashboard = useQuery({
    queryKey: ["dashboard", query],
    queryFn: ({ signal }) => getDashboard(query, { signal }),
    placeholderData: keepPreviousData,
  });
  const data = dashboard.data;
  // The URL month leads, so stepping quickly never starts from a month that
  // is still loading. Without one the server defaults to the current month in
  // the owner's timezone, which only the session or the response can tell.
  const known = query.month ?? (user ? thisMonth : dashboard.isPlaceholderData ? undefined : data?.month);
  const month = known ?? thisMonth;

  const apply = (changes: Partial<Filters>) => {
    const next = { ...query, ...changes };
    if (next.month === thisMonth) delete next.month;
    router.replace(`${pathname}${registerSearch(next)}`, { scroll: false });
  };
  const step = (by: number) => /^\d{4}-\d{2}$/.test(month) && apply({ month: shiftMonth(month, by) });
  useHotkey("[", () => { if (!dialogOpen()) step(-1); });
  useHotkey("]", () => { if (!dialogOpen()) step(1); });

  const fields = dashboard.error instanceof ApiError ? dashboard.error.fields : {};
  const rangeMonth = known && validMonth(known) ? known : undefined;
  const range: Range | undefined = rangeMonth === undefined ? undefined : { from: `${rangeMonth}-01`, to: lastDay(rangeMonth), account: query.account };
  // The panels below mount only once the dashboard answers. Starting their
  // requests now runs them alongside it instead of one round trip later.
  const client = useQueryClient();
  useEffect(() => {
    if (!rangeMonth) return;
    const to = lastDay(rangeMonth);
    void client.prefetchQuery(recentQuery({ from: `${rangeMonth}-01`, to, account: query.account }));
    void client.prefetchQuery(statisticsQuery({ from: `${rangeMonth}-01`, to, account: query.account }));
    void client.prefetchQuery(statisticsQuery({ from: `${shiftMonth(rangeMonth, -11)}-01`, to, account: query.account }));
  }, [client, rangeMonth, query.account]);
  const ready = data && (data.accounts.length > 0 || data.accountId);
  // A focus belongs to the month and account it was picked in, so changing
  // either one drops it without an effect.
  const scopeKey = `${month}|${query.account ?? ""}`;
  const [picked, setPicked] = useState<{ scope: string; focus: Focus } | null>(null);
  const focus = picked?.scope === scopeKey ? picked.focus : null;
  const pick = (next: Focus | null) => {
    setPicked(next && { scope: scopeKey, focus: next });
    // On one column the activity sits below the categories; bring it into view.
    if (next && window.matchMedia("(max-width: 63.99rem)").matches) {
      const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      requestAnimationFrame(() => document.getElementById("recent-activity")?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "nearest" }));
    }
  };

  return <>
    <PageToolbar>
      <MonthControl month={month} thisMonth={thisMonth} invalid={Boolean(fields.month)} onStep={step}
        onPick={(next) => apply({ month: next })} />
      <Select value={query.account ?? "all"} onValueChange={(value) => apply({ account: value === "all" ? undefined : value })}>
        <SelectTrigger size="sm" aria-label={t("account")} aria-invalid={Boolean(fields.account)} className="w-36 md:w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end">
          <SelectItem value="all">{t("allAccounts")}</SelectItem>
          {accounts.data?.map((account) => <SelectItem key={account.id} value={String(account.id)}>{account.name}</SelectItem>)}
        </SelectContent>
      </Select>
    </PageToolbar>

    {dashboard.isPending && <DashboardSkeleton />}
    {dashboard.isError && !data && <Card role="alert" className="items-start gap-3 px-4">
      <p className="font-medium text-destructive">
        {Object.keys(fields).length > 0 ? t("invalid") : dashboard.error.message}
      </p>
      {Object.values(fields).map((message) => <p key={message} className="text-sm text-muted-foreground">{message}</p>)}
      <Button variant="outline" size="sm" onClick={() => router.replace(pathname)}>{t("showCurrent")}</Button>
    </Card>}
    {data && !ready && <Empty className="rounded-2xl bg-card shadow-(--surface-shadow)">
      <EmptyHeader>
        <EmptyTitle>{t("empty.title")}</EmptyTitle>
        <EmptyDescription>{t("empty.body")}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row justify-center">
        <Button asChild><Link href="/accounts/">{t("empty.addAccount")}</Link></Button>
        <Button asChild variant="outline"><Link href="/imports/"><ArrowDownToLine data-icon="inline-start" aria-hidden="true" />{t("empty.import")}</Link></Button>
      </EmptyContent>
    </Empty>}
    {data && ready && <div aria-busy={dashboard.isFetching}
      className={cn("flex flex-col gap-5 transition-opacity", dashboard.isPlaceholderData && "opacity-60")}>
      <Summary data={data} />
      <ReviewQueue data={data} />
      <div className="grid gap-5 lg:grid-cols-12">
        {range && <>
          <div className="lg:col-span-7"><SpendingPanel key={month} month={month} account={range.account} focus={focus} onFocus={pick} /></div>
          <div className="lg:col-span-5"><RecentActivity month={month} range={range} focus={focus} onClear={() => pick(null)} /></div>
        </>}
        <div className="lg:col-span-7"><TrendPanel data={data} onSelect={(next) => apply({ month: next })} /></div>
        <div className="lg:col-span-5"><AccountsPanel data={data} /></div>
      </div>
    </div>}
  </>;
}
