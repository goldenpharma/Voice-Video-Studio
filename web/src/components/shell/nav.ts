import {
  Activity,
  AudioLines,
  BarChart3,
  Clapperboard,
  FileText,
  Home,
  Images,
  Mic,
  Plus,
  Scissors,
  Search,
  Settings,
  Tv,
  type LucideIcon,
} from "lucide-react";

export type NavItem = { href: string; label: string; icon: LucideIcon; ownerOnly?: boolean };

export const HOME: NavItem = { href: "/", label: "Home", icon: Home };
export const NEW_VIDEO: NavItem = { href: "/projects/new", label: "New video", icon: Plus };
export const SEARCH_ICON = Search;
/** Jobs list: linked from the sidebar bottom with the running count, not from the main menu. */
export const JOBS: NavItem = { href: "/jobs", label: "Jobs", icon: Activity };

export const CREATE_ITEMS: NavItem[] = [
  { href: "/voice", label: "Voice Studio", icon: Mic },
  { href: "/voices", label: "Voices", icon: AudioLines },
  { href: "/research", label: "Research", icon: FileText },
  { href: "/media", label: "Photos & media", icon: Images },
  { href: "/edit", label: "Edit by text", icon: Clapperboard },
  { href: "/shorts", label: "Shorts", icon: Scissors },
];

export const MANAGE_ITEMS: NavItem[] = [
  { href: "/channels", label: "Channels", icon: Tv },
  { href: "/usage", label: "Usage", icon: BarChart3 },
  { href: "/settings", label: "Settings", icon: Settings, ownerOnly: true },
];

/** Tools not built yet, with the phase that brings them. Remove entries as phases land. */
export const COMING_LATER: Record<string, { title: string; phase: number; line: string }> = {
  voice: { title: "Voice Studio", phase: 4, line: "Paste a script, pick a voice and get a checked voiceover." },
  voices: { title: "Voices", phase: 4, line: "Stock voices, paid voices and your own cloned voice." },
  research: { title: "Research", phase: 6, line: "Find competitor videos, titles and a script, with every fact checked." },
  media: { title: "Photos & media", phase: 8, line: "Find free real photos or upload your own." },
  edit: { title: "Edit by text", phase: 13, line: "Delete words in the transcript to cut the video." },
  shorts: { title: "Shorts", phase: 14, line: "Find the best moments and make tall Shorts with big captions." },
  usage: { title: "Usage", phase: 17, line: "Every rupee and credit used, month by month." },
};

const ALL: NavItem[] = [HOME, NEW_VIDEO, ...CREATE_ITEMS, ...MANAGE_ITEMS, JOBS];

export function titleForPath(pathname: string): string {
  if (pathname === "/") return "Home";
  if (pathname === "/projects/new") return "New video";
  if (pathname.startsWith("/projects/")) return "Video";
  const first = pathname.split("/")[1] ?? "";
  return ALL.find((i) => i.href === `/${first}`)?.label ?? "Studio";
}

export function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}
