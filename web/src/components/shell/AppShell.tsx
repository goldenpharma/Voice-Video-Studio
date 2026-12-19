"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { ChevronsLeft, ChevronsRight, LogOut, Menu, X } from "lucide-react";
import { Spark, APP_NAME } from "@/components/brand/Wordmark";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { Pill } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { formatINR, percentUsed } from "@/lib/format";
import type { MeterReading } from "@/lib/budget-status";
import { BudgetMeter, meterTone } from "./BudgetMeter";
import { CREATE_ITEMS, FROM_PROMPT, HOME, MANAGE_ITEMS, NEW_VIDEO, SEARCH_ICON, isActive, titleForPath, type NavItem } from "./nav";
import { SearchDialog } from "./SearchDialog";
import { LimitBanners } from "./LimitBanners";
import { JobsBadge } from "@/components/jobs/JobsBadge";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { VersionMark } from "@/components/shell/VersionMark";

export type ShellMember = { name: string; email: string; role: "owner" | "editor" };
export type ShellMeters = { paid: MeterReading; claude: MeterReading } | null;

const FOLD_KEY = "dhamaka-sidebar-folded";

function NavLink({ item, folded, pathname, onNavigate }: { item: NavItem; folded: boolean; pathname: string; onNavigate?: () => void }) {
  const active = isActive(pathname, item.href);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      title={folded ? item.label : undefined}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors",
        folded && "justify-center px-0",
        active
          ? "bg-zinc-200 font-medium text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100"
          : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800/60",
      )}
    >
      <Icon className="h-5 w-5 shrink-0" aria-hidden />
      {folded ? <span className="sr-only">{item.label}</span> : <span className="truncate">{item.label}</span>}
    </Link>
  );
}

function GroupLabel({ children, folded }: { children: ReactNode; folded: boolean }) {
  if (folded) return <div className="mx-3 my-2 border-t border-zinc-200 dark:border-zinc-800" />;
  return <p className="mb-1 mt-4 px-3 text-xs font-medium uppercase tracking-wide text-zinc-400 dark:text-zinc-500">{children}</p>;
}

function SidebarBody({
  member,
  meters,
  folded,
  pathname,
  onNavigate,
  onSearch,
  onFold,
}: {
  member: ShellMember;
  meters: ShellMeters;
  folded: boolean;
  pathname: string;
  onNavigate?: () => void;
  onSearch: () => void;
  onFold?: () => void;
}) {
  const manage = MANAGE_ITEMS.filter((i) => !i.ownerOnly || member.role === "owner");
  const NewIcon = NEW_VIDEO.icon;
  return (
    <div className="flex h-full flex-col">
      <div className={cn("flex min-h-14 items-center gap-2 px-3", folded && "justify-center px-0")}>
        <Link href="/" onClick={onNavigate} className="flex min-h-11 min-w-0 items-center gap-2" aria-label={`${APP_NAME} home`}>
          <Spark />
          {folded ? null : <span className="truncate font-heading text-lg leading-tight">{APP_NAME}</span>}
        </Link>
      </div>

      <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 pb-2">
        <NavLink item={HOME} folded={folded} pathname={pathname} onNavigate={onNavigate} />
        <Link
          href={NEW_VIDEO.href}
          onClick={onNavigate}
          title={folded ? NEW_VIDEO.label : undefined}
          className={cn(
            "mt-1 flex min-h-11 items-center gap-3 rounded-lg bg-indigo-600 px-3 text-sm font-medium text-white hover:bg-indigo-500",
            folded && "justify-center px-0",
          )}
        >
          <NewIcon className="h-5 w-5 shrink-0" aria-hidden />
          {folded ? <span className="sr-only">{NEW_VIDEO.label}</span> : NEW_VIDEO.label}
        </Link>
        <div className="mt-1">
          <NavLink item={FROM_PROMPT} folded={folded} pathname={pathname.startsWith("/auto") ? FROM_PROMPT.href : pathname} onNavigate={onNavigate} />
        </div>
        <button
          type="button"
          onClick={onSearch}
          title={folded ? "Search" : undefined}
          className={cn(
            "mt-1 flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800/60",
            folded && "justify-center px-0",
          )}
        >
          <SEARCH_ICON className="h-5 w-5 shrink-0" aria-hidden />
          {folded ? <span className="sr-only">Search</span> : "Search"}
        </button>

        <GroupLabel folded={folded}>Create</GroupLabel>
        {CREATE_ITEMS.map((i) => (
          <NavLink key={i.href} item={i} folded={folded} pathname={pathname} onNavigate={onNavigate} />
        ))}
        <GroupLabel folded={folded}>Manage</GroupLabel>
        {manage.map((i) => (
          <NavLink key={i.href} item={i} folded={folded} pathname={pathname} onNavigate={onNavigate} />
        ))}
      </nav>

      <div className="space-y-3 border-t border-zinc-200 p-3 dark:border-zinc-800">
        {meters && !folded ? (
          <>
            <BudgetMeter reading={meters.paid} label="This month" />
            <BudgetMeter reading={meters.claude} label="Claude credit" small />
          </>
        ) : null}
        {meters && folded ? (
          <div title={`${formatINR(meters.paid.spentInr)} of ${formatINR(meters.paid.capInr ?? 0)} this month`}>
            <div className="h-1.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
              <div
                className={cn("h-full", { indigo: "bg-indigo-600", amber: "bg-amber-500", red: "bg-accent" }[meterTone(meters.paid.level)])}
                style={{ width: `${Math.min(100, meters.paid.percent)}%` }}
              />
            </div>
          </div>
        ) : null}
        <div className={cn("flex items-center gap-1", folded ? "flex-col" : "justify-between")}>
          <ThemeToggle />
          <JobsBadge folded={folded} onNavigate={onNavigate} active={isActive(pathname, "/jobs")} />
          {onFold ? (
            <button
              type="button"
              onClick={onFold}
              aria-label={folded ? "Open the menu wider" : "Fold the menu"}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              {folded ? <ChevronsRight className="h-5 w-5" aria-hidden /> : <ChevronsLeft className="h-5 w-5" aria-hidden />}
            </button>
          ) : null}
        </div>
        <div className={cn("flex items-center gap-2", folded && "flex-col")}>
          {folded ? null : (
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{member.name || member.email}</p>
              <p className="truncate text-xs text-zinc-500 dark:text-zinc-400">{member.role === "owner" ? "Owner" : "Editor"}</p>
            </div>
          )}
          <form action="/auth/signout" method="post">
            <button
              type="submit"
              title="Sign out"
              aria-label="Sign out"
              className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg px-2 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              <LogOut className="h-5 w-5" aria-hidden />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

export function AppShell({ member, meters, children }: { member: ShellMember; meters: ShellMeters; children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const [folded, setFolded] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [search, setSearch] = useState(false);

  useEffect(() => {
    setFolded(window.localStorage.getItem(FOLD_KEY) === "1");
  }, []);
  useEffect(() => {
    setDrawer(false);
  }, [pathname]);

  const toggleFold = () => {
    setFolded((f) => {
      window.localStorage.setItem(FOLD_KEY, f ? "0" : "1");
      return !f;
    });
  };
  const title = titleForPath(pathname);

  return (
    <div className="flex min-h-dvh">
      <aside
        className={cn(
          "sticky top-0 hidden h-dvh shrink-0 border-r border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900 md:block",
          folded ? "w-16" : "w-60",
        )}
      >
        <SidebarBody member={member} meters={meters} folded={folded} pathname={pathname} onSearch={() => setSearch(true)} onFold={toggleFold} />
      </aside>

      {drawer ? (
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-black/60" onClick={() => setDrawer(false)} />
          <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw] border-r border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
            <button
              type="button"
              onClick={() => setDrawer(false)}
              aria-label="Close menu"
              className="absolute right-2 top-2 z-10 inline-flex h-11 w-11 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <X className="h-5 w-5" aria-hidden />
            </button>
            <SidebarBody
              member={member}
              meters={meters}
              folded={false}
              pathname={pathname}
              onNavigate={() => setDrawer(false)}
              onSearch={() => {
                setDrawer(false);
                setSearch(true);
              }}
            />
          </div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-14 items-center gap-2 border-b border-zinc-200 bg-zinc-50/90 px-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/90 md:px-6">
          <button
            type="button"
            onClick={() => setDrawer(true)}
            aria-label="Open menu"
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 md:hidden"
          >
            <Menu className="h-5 w-5" aria-hidden />
          </button>
          <nav aria-label="Breadcrumb" className="min-w-0 flex-1 text-sm">
            <ol className="flex min-w-0 items-center gap-1 text-zinc-500 dark:text-zinc-400">
              <li className="hidden sm:block">
                <Link href="/" className="hover:underline">
                  Studio
                </Link>
              </li>
              <li className="hidden sm:block" aria-hidden>
                /
              </li>
              <li className="truncate font-medium text-zinc-900 dark:text-zinc-100" aria-current="page">
                {title}
              </li>
            </ol>
          </nav>
          {meters ? (
            <Pill tone={meters.paid.level === "stopped" ? "red" : meters.paid.level === "warn" ? "amber" : "grey"} className="md:hidden">
              {formatINR(meters.paid.spentInr)} / {formatINR(meters.paid.capInr ?? 0)}
              {meters.paid.level === "warn" ? ` · ${percentUsed(meters.paid.percent)}` : null}
            </Pill>
          ) : null}
          <NotificationBell />
        </header>
        <LimitBanners meters={meters} pathname={pathname} />
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 md:px-8">{children}</main>
        <VersionMark />
      </div>

      <SearchDialog open={search} onClose={() => setSearch(false)} />
    </div>
  );
}
