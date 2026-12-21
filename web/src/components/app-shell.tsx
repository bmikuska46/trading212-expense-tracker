"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useHotkey } from "@tanstack/react-hotkeys";
import { ChevronsUpDown, Keyboard, Languages, LayoutDashboard, List, LogOut, Menu, Plus, Search, Settings, ArrowDownToLine, SunMoon } from "lucide-react";
import { listNotifications, safeNext, signOut, type Session } from "@/lib/api";
import { useSession, useSetSession } from "@/lib/session";
import { CommandMenu } from "@/components/command-menu";
import { LocaleMenu, LocaleOptions } from "@/components/locale";
import { dialogOpen, KeyboardShortcuts } from "@/components/keyboard-shortcuts";
import { navigation, navigationGroups } from "@/components/navigation";
import { Notifications } from "@/components/notifications";
import { ToolbarSlot } from "@/components/page-toolbar";
import { ThemeMenu, ThemeOptions } from "@/components/theme";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub,
  DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarInset,
  SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarProvider, useSidebar,
} from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

// Bare pages are shown without the workspace around them.
const bareRoutes = new Set(["/login/", "/onboarding/", "/change-password/"]);

// redirectFor decides where the user belongs. The server enforces access on
// every financial endpoint; this only keeps the interface consistent with it.
// A user signed in with a temporary password must replace it first.
function redirectFor(current: string, session: Session | undefined): string | null {
  if (!session) return null;
  if (session.setupRequired) return current === "/onboarding/" ? null : "/onboarding/";
  if (!session.authenticated) {
    if (current === "/login/") return null;
    const next = current === "/" && !window.location.search ? "" : `?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    return `/login/${next}`;
  }
  if (session.user?.mustChangePassword) return current === "/change-password/" ? null : "/change-password/";
  if (current === "/change-password/") return "/";
  return current === "/login/" ? safeNext(new URLSearchParams(window.location.search).get("next")) : null;
}

function Brand({ className }: { className?: string }) {
  const t = useTranslations("shell");
  return <Link href="/" className={cn("flex items-center gap-2.5 rounded-lg text-[0.9375rem] font-semibold tracking-tight", className)}>
    <svg aria-hidden="true" viewBox="0 0 64 64" className="size-7 shadow-sm rounded-[0.5rem]">
      <rect width="64" height="64" rx="16" fill="#fa552f" />
      <path fill="#fff7df" d="M15 10l6 5 6-5 5 5 6-5 5 5 6-5v44l-6-5-5 5-6-5-5 5-6-5-6 5Z" />
      <path stroke="#b12b13" strokeWidth="5" strokeLinecap="round" d="M24 26h16m-16 11h9" />
    </svg>
    {t("brand")}
  </Link>;
}

// useReviewCount counts imports waiting for review, shown as a badge on the
// Imports link. It shares the query that the alerts above each page use.
function useReviewCount(): number {
  const query = useQuery({ queryKey: ["notifications"], queryFn: listNotifications, refetchInterval: 60_000 });
  return query.data?.filter((item) => item.kind === "import_review").length ?? 0;
}

function AppSidebar({ current, email, reviewCount, onShortcuts, onSignOut, signingOut }: {
  current: string; email: string; reviewCount: number;
  onShortcuts: () => void; onSignOut: () => void; signingOut: boolean;
}) {
  const t = useTranslations("shell");
  const app = useTranslations("app");
  const { isMobile, setOpenMobile } = useSidebar();
  const close = () => { if (isMobile) setOpenMobile(false); };
  return <Sidebar collapsible="icon"
    className="border-r-0! md:top-(--header-height)! md:bottom-0! md:h-auto!">
    <SidebarContent className="gap-1 px-1 pt-2">
      {isMobile && <div className="px-4 pt-3 pb-1"><Brand /></div>}
      {navigationGroups.map((group) => <SidebarGroup key={group.hrefs[0]}>
        {group.title && <SidebarGroupLabel className="text-xs font-medium text-muted-foreground">{app(`groups.${group.title}`)}</SidebarGroupLabel>}
        <SidebarGroupContent>
          <SidebarMenu className="gap-0.5">
            {group.hrefs.map((href) => {
              const item = navigation.find((entry) => entry.href === href)!;
              const Icon = item.icon;
              const label = app(`pages.${item.page}`);
              const active = current === href;
              const badge = href === "/imports/" && reviewCount > 0;
              return <SidebarMenuItem key={href}>
                <SidebarMenuButton asChild isActive={active} tooltip={label}
                  className="h-9 rounded-lg text-[0.875rem] text-foreground/80 transition-[background-color,color,transform] active:scale-[0.98] data-active:bg-card data-active:text-foreground data-active:shadow-(--surface-shadow) [&_svg]:size-[1.125rem] [&_svg]:text-muted-foreground data-active:[&_svg]:text-primary">
                  <Link href={href} aria-current={active ? "page" : undefined} onClick={close}>
                    <Icon aria-hidden="true" /><span>{label}</span>
                  </Link>
                </SidebarMenuButton>
                {badge && <SidebarMenuBadge className="top-2! rounded-full bg-spending px-1.5 text-[0.6875rem] font-semibold tabular-nums text-white peer-data-active/menu-button:text-white">
                  {reviewCount}<span className="sr-only"> {t("importsNeedReview", { count: reviewCount })}</span>
                </SidebarMenuBadge>}
              </SidebarMenuItem>;
            })}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>)}
    </SidebarContent>
    <SidebarFooter className="px-3 pb-3">
      <SidebarMenu>
        <SidebarMenuItem>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <SidebarMenuButton size="lg" tooltip={email} className="rounded-xl text-muted-foreground data-[state=open]:bg-sidebar-accent">
                <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/12 text-sm font-semibold text-primary uppercase">
                  {email.slice(0, 1)}
                </span>
                <span className="min-w-0 flex-1 truncate text-[0.8125rem]">{email}</span>
                <ChevronsUpDown className="ml-auto size-4" aria-hidden="true" />
              </SidebarMenuButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent side={isMobile ? "top" : "right"} align="end" className="min-w-56">
              <DropdownMenuLabel className="truncate font-normal text-muted-foreground">{t("signedInAs", { email })}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild><Link href="/settings/" onClick={close}><Settings aria-hidden="true" />{app("pages.settings")}</Link></DropdownMenuItem>
              <DropdownMenuItem onSelect={() => { close(); onShortcuts(); }}><Keyboard aria-hidden="true" />{t("keyboardShortcuts")}</DropdownMenuItem>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger><SunMoon aria-hidden="true" />{app("theme.label")}</DropdownMenuSubTrigger>
                <DropdownMenuSubContent><ThemeOptions /></DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger><Languages aria-hidden="true" />{app("language")}</DropdownMenuSubTrigger>
                <DropdownMenuSubContent><LocaleOptions /></DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={signingOut} onSelect={onSignOut}>
                <LogOut aria-hidden="true" />{signingOut ? t("signingOut") : t("signOut")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarFooter>
  </Sidebar>;
}

function TopBar({ onSearch, onNew, setSlot, reviewCount }: {
  onSearch: () => void; onNew: () => void; setSlot: (node: HTMLElement | null) => void; reviewCount: number;
}) {
  const t = useTranslations("shell");
  return <header className="sticky top-0 z-30 flex h-(--header-height) shrink-0 items-center gap-3 bg-background/75 px-4 backdrop-blur-xl backdrop-saturate-150 md:px-0 supports-[not(backdrop-filter:blur(1px))]:bg-background">
    <div className="flex items-center md:w-(--sidebar-width) md:px-5"><Brand /></div>
    <button type="button" onClick={onSearch} aria-keyshortcuts="Meta+K Control+K"
      className="hidden h-9 max-w-sm flex-1 items-center gap-2 rounded-full bg-secondary px-3.5 text-left text-sm text-muted-foreground transition-[background-color,transform] duration-150 hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_6%)] active:scale-[0.98] md:flex">
      <Search className="size-4 shrink-0" aria-hidden="true" />
      <span className="flex-1 truncate">{t("search")}</span>
    </button>
    <div className="ml-auto flex items-center gap-2 md:pr-6">
      <div ref={setSlot} className="hidden items-center gap-2 md:flex" />
      <ThemeMenu />
      <Button onClick={onNew} aria-keyshortcuts="N" className="hidden md:inline-flex">
        <Plus data-icon="inline-start" aria-hidden="true" />{t("recordActivity")}
      </Button>
      <Button variant="outline" size="icon" className="md:hidden" onClick={onSearch} aria-label={t("searchAndCommands")}>
        <Search aria-hidden="true" />
      </Button>
      <Button variant="outline" size="icon" className="relative md:hidden" asChild>
        <Link href="/imports/" aria-label={t("importsWaiting", { count: reviewCount })}>
          <ArrowDownToLine aria-hidden="true" />
          {reviewCount > 0 && <span aria-hidden="true" className="absolute top-1.5 right-1.5 size-2 rounded-full bg-spending ring-2 ring-secondary" />}
        </Link>
      </Button>
    </div>
  </header>;
}

// MobileNav is the floating tab bar on phones. More opens the full
// navigation as a sheet.
function MobileNav({ current, onNew, reviewCount }: { current: string; onNew: () => void; reviewCount: number }) {
  const t = useTranslations("shell");
  const app = useTranslations("app");
  const { setOpenMobile } = useSidebar();
  const tab = "flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-[0.6875rem] font-medium text-muted-foreground transition-transform duration-150 active:scale-95 aria-[current=page]:text-primary [&_svg]:size-[1.375rem]";
  const tabs = [
    { href: "/", label: app("pages.overview"), icon: LayoutDashboard },
    { href: "/transactions/", label: app("pages.transactions"), icon: List },
  ];
  return <nav aria-label={t("quickNavigation")} className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-30 grid grid-cols-5 rounded-[1.375rem] border border-border/60 bg-card/80 p-1.5 shadow-[0_8px_32px_rgb(0_0_0/0.12)] backdrop-blur-xl backdrop-saturate-150 md:hidden">
    {tabs.map(({ href, label, icon: Icon }) => <Link key={href} href={href} aria-current={current === href ? "page" : undefined} className={tab}>
      <Icon aria-hidden="true" />{label}
    </Link>)}
    <button type="button" onClick={onNew} aria-label={t("recordActivity")} className="mx-auto grid size-12 place-items-center self-center rounded-full bg-primary text-primary-foreground shadow-sm transition-transform duration-150 active:scale-90 [&_svg]:size-6">
      <Plus aria-hidden="true" />
    </button>
    <Link href="/imports/" aria-current={current === "/imports/" ? "page" : undefined} className={cn(tab, "relative")}>
      <ArrowDownToLine aria-hidden="true" />{app("pages.imports")}
      {reviewCount > 0 && <span className="absolute top-0.5 right-[calc(50%-1.25rem)] rounded-full bg-spending px-1.5 text-[0.625rem] leading-4 font-semibold tabular-nums text-white">
        {reviewCount}<span className="sr-only"> {t("waitingForReview")}</span>
      </span>}
    </Link>
    <button type="button" onClick={() => setOpenMobile(true)} className={tab}>
      <Menu aria-hidden="true" />{t("more")}
    </button>
  </nav>;
}

function Workspace({ current, email, children }: { current: string; email: string; children: ReactNode }) {
  const t = useTranslations("shell");
  const router = useRouter();
  const setSession = useSetSession();
  const session = useSession();
  const reviewCount = useReviewCount();
  const [notice, setNotice] = useState({ text: "", error: false });
  const [commandOpen, setCommandOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const leave = useMutation({
    mutationFn: signOut,
    onSuccess: () => {
      if (session.data) setSession({ ...session.data, setupRequired: false, authenticated: false, user: null });
    },
  });
  // The register owns the transaction editor, so recording activity from
  // anywhere opens it there. On the register itself the filters are kept.
  const create = () => {
    // Each request carries a fresh value so the register tells it apart
    // from one it already handled.
    const stamp = String(Date.now());
    if (current !== "/transactions/") return router.push(`/transactions/?new=${stamp}`);
    const params = new URLSearchParams(window.location.search);
    params.set("new", stamp);
    router.replace(`/transactions/?${params}`, { scroll: false });
  };
  // The register handles N itself so the editor opens without a navigation.
  useHotkey("N", () => { if (!dialogOpen()) create(); }, { enabled: current !== "/transactions/", conflictBehavior: "allow" });

  return <SidebarProvider className="flex-col" style={{ "--sidebar-width": "13.75rem" } as CSSProperties}>
    <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-background focus:p-3">{t("skipToContent")}</a>
    <TopBar onSearch={() => setCommandOpen(true)} onNew={create} setSlot={setSlot} reviewCount={reviewCount} />
    <div className="flex flex-1">
      <AppSidebar current={current} email={email} reviewCount={reviewCount}
        onShortcuts={() => setShortcutsOpen(true)} onSignOut={() => leave.mutate()} signingOut={leave.isPending} />
      <SidebarInset id="main" tabIndex={-1} className="min-w-0 outline-none">
        <ToolbarSlot value={slot}>
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 pt-3 pb-32 md:px-8 md:pt-6 md:pb-12">
            {leave.isError && <p role="alert" className="text-sm text-destructive">{leave.error.message}</p>}
            <p aria-live="polite" role={notice.error ? "alert" : undefined}
              className={cn("text-sm empty:hidden", notice.error ? "text-destructive" : "text-muted-foreground")}>{notice.text}</p>
            <Notifications report={(text, error) => setNotice({ text, error })} />
            {children}
          </div>
        </ToolbarSlot>
      </SidebarInset>
    </div>
    <MobileNav current={current} onNew={create} reviewCount={reviewCount} />
    <CommandMenu open={commandOpen} onOpenChange={setCommandOpen} onNew={create}
      onShortcuts={() => setShortcutsOpen(true)} onSignOut={() => leave.mutate()} />
    <KeyboardShortcuts open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
  </SidebarProvider>;
}

export function AppShell({ children }: { children: ReactNode }) {
  const t = useTranslations("shell");
  const pathname = usePathname();
  const router = useRouter();
  const current = pathname === "/" ? "/" : `${pathname.replace(/\/$/, "")}/`;
  const session = useSession();
  const target = redirectFor(current, session.data);
  useEffect(() => {
    if (target) router.replace(target);
  }, [router, target]);

  if (session.isError && !session.data) {
    return <main id="main" className="mx-auto flex min-h-svh max-w-md flex-col justify-center gap-4 px-6">
      <Brand className="w-fit" />
      <p role="alert" className="text-destructive">{session.error.message}</p>
      <Button className="w-fit" onClick={() => { void session.refetch(); }}>{t("tryAgain")}</Button>
    </main>;
  }
  if (!session.data || target) {
    return <main id="main" className="flex min-h-svh items-center justify-center" aria-busy="true">
      <p className="text-sm text-muted-foreground" role="status">{t("loadingWorkspace")}</p>
    </main>;
  }
  if (bareRoutes.has(current)) {
    return <div className="flex min-h-svh flex-col">
      <header className="flex h-(--header-height) items-center justify-between px-4 md:px-6">
        <Brand className="w-fit" /><span className="flex items-center gap-2"><LocaleMenu /><ThemeMenu /></span>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-4 py-10 outline-none md:py-16">{children}</main>
    </div>;
  }
  return <Workspace current={current} email={session.data.user?.email ?? ""}>{children}</Workspace>;
}
