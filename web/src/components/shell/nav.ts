import {
  Activity,
  AudioLines,
  BarChart3,
  CalendarClock,
  Clapperboard,
  FileText,
  Home,
  Images,
  Mic,
  Plus,
  Scissors,
  Search,
  Settings,
  Sparkles,
  Tv,
  type LucideIcon,
} from "lucide-react";

export type NavItem = { href: string; label: string; icon: LucideIcon; ownerOnly?: boolean };

export const HOME: NavItem = { href: "/", label: "Home", icon: Home };
export const NEW_VIDEO: NavItem = { href: "/projects/new", label: "New video", icon: Plus };
/** Auto video (A1): one idea in, the studio does the steps. Everyone sees it; only the owner can start one (G6). */
export const FROM_PROMPT: NavItem = { href: "/auto/new", label: "New video from prompt", icon: Sparkles };
export const AUTO_RUNS: NavItem = { href: "/auto", label: "Videos from a prompt", icon: Sparkles };
export const SEARCH_ICON = Search;
/** Jobs list: linked from the sidebar bottom with the running count, not from the main menu. */
export const JOBS: NavItem = { href: "/jobs", label: "Jobs", icon: Activity };

export const CREATE_ITEMS: NavItem[] = [
  { href: "/voice", label: "Voice Studio", icon: Mic },
  { href: "/voices", label: "Voices", icon: AudioLines },
  { href: "/research", label: "Research", icon: FileText },
  { href: "/assets", label: "Photos & media", icon: Images },
  { href: "/edit-by-text", label: "Edit by text", icon: Clapperboard },
  { href: "/shorts", label: "Shorts", icon: Scissors },
];

export const MANAGE_ITEMS: NavItem[] = [
  { href: "/channels", label: "Channels", icon: Tv },
  { href: "/schedule", label: "Schedule", icon: CalendarClock },
  { href: "/usage", label: "Usage", icon: BarChart3 },
  { href: "/settings", label: "Settings", icon: Settings, ownerOnly: true },
];

/** Tools not built yet, with the phase that brings them. Remove entries as phases land. */
export const COMING_LATER: Record<string, { title: string; phase: number; line: string }> = {};

const ALL: NavItem[] = [HOME, NEW_VIDEO, AUTO_RUNS, ...CREATE_ITEMS, ...MANAGE_ITEMS, JOBS];

export function titleForPath(pathname: string): string {
  if (pathname === "/") return "Home";
  if (pathname === "/projects/new") return "New video";
  if (pathname === "/auto/new") return "New video from prompt";
  if (pathname.startsWith("/projects/")) return "Video";
  const first = pathname.split("/")[1] ?? "";
  return ALL.find((i) => i.href === `/${first}`)?.label ?? "Studio";
}

export function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}
