import Link from "next/link";
import { Suspense, cache } from "react";
import { FileText, Mic, Search, Sparkles } from "lucide-react";
import { PageHeader } from "@/components/shell/PageHeader";
import { Card, EmptyState, Pill, Skeleton } from "@/components/ui";
import { cn } from "@/components/ui/cn";
import { ProjectCardView, type CardData } from "@/components/projects/ProjectCardView";
import { RetryError } from "@/components/projects/RetryError";
import { afterLiveReminders, type Reminder } from "@/lib/uploads";
import { wentLiveAgo } from "@/lib/schedule/slots";
import { requireMember } from "@/lib/auth";
import { listChannels } from "@/lib/channels";
import { listProjects } from "@/lib/projects";
import { unresolvedNoteCounts } from "@/lib/editor";
import { displayStatus, stepLine } from "@/lib/steps-core";
import type { Channel } from "@/lib/channels-core";
import type { ProjectCard } from "@/lib/projects-core";
import { listRuns } from "@/lib/auto/engine";
import { RunList } from "@/components/auto/RunList";

export const dynamic = "force-dynamic";

const START = [
  { href: "/projects/new?start=script", title: "Paste a script", line: "Turn your words into a voiceover and video.", icon: FileText },
  { href: "/projects/new?start=voiceover", title: "Upload a voiceover", line: "Start from a voice file you already have.", icon: Mic },
  { href: "/projects/new?start=research", title: "Research a topic", line: "Find what works, then write the script.", icon: Search },
];

type Params = { channel?: string; archived?: string };

// One read per page load: "Needs you" and "Your projects" share the channel list and (unfiltered) the project list.
const homeChannels = cache(listChannels);
const homeProjects = cache((channelId: string | null, archived: boolean) => listProjects({ channelId, archived }));

function homeHref(p: Params): string {
  const q = new URLSearchParams();
  if (p.channel) q.set("channel", p.channel);
  if (p.archived === "1") q.set("archived", "1");
  const s = q.toString();
  return s ? `/?${s}` : "/";
}

function Chip({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "true" : undefined}
      className={cn(
        "inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm font-medium transition-colors",
        active
          ? "bg-indigo-600 text-white"
          : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700",
      )}
    >
      {children}
    </Link>
  );
}

function GridSkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Loading your videos">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="space-y-2 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
          <Skeleton className="aspect-video w-full" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}

function toCard(p: ProjectCard, channels: Map<string, Channel>, now: Date, notes?: Map<string, number>): CardData {
  const c = channels.get(p.channel_id);
  return {
    id: p.id,
    title: p.title,
    status: displayStatus(p.status, p.planned_publish_at, now),
    currentStep: p.current_step,
    updatedAt: p.updated_at,
    archived: Boolean(p.archived_at),
    channel: { slug: c?.slug ?? "", name: c?.name ?? "Unknown channel" },
    notes: notes?.get(p.id) ?? 0,
  };
}

async function NeedsYou({ isOwner }: { isOwner: boolean }) {
  let channels: Channel[];
  let waiting: ProjectCard[];
  let reminders: Reminder[];
  try {
    [channels, waiting, reminders] = await Promise.all([homeChannels(), isOwner ? homeProjects(null, false) : Promise.resolve([]), afterLiveReminders().catch(() => [])]);
  } catch {
    return null; // the projects list below shows the error card
  }
  const now = new Date();
  const byId = new Map(channels.map((c) => [c.id, c]));
  const needsYou = waiting.filter((p) => displayStatus(p.status, p.planned_publish_at, now) === "needs_approval");
  if (needsYou.length === 0 && reminders.length === 0) return null;
  return (
    <section aria-labelledby="needs-you" className="mb-8">
      <h2 id="needs-you" className="mb-3 font-heading text-xl">
        Needs you
      </h2>
      <ul className="space-y-2">
        {reminders.map((r) => (
          <li key={`live-${r.projectId}`}>
            <Card className="flex flex-col gap-3 sm:flex-row sm:items-center" data-testid="after-live-reminder">
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium">
                  Check &lsquo;{r.title}&rsquo; — it {wentLiveAgo(new Date(r.publishAt), now)}
                </p>
                <p className="text-sm text-zinc-500 dark:text-zinc-400">A/B test, subtitles and chapters (step 12)</p>
              </div>
              <Pill tone="amber">After it goes live</Pill>
              <Link
                href={`/projects/${r.projectId}?tab=upload#after-live`}
                aria-label={`Check ${r.title}`}
                className="inline-flex min-h-11 items-center justify-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500"
              >
                Check
              </Link>
            </Card>
          </li>
        ))}
        {needsYou.map((p) => (
          <li key={p.id}>
            <Card className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{p.title}</p>
                <p className="truncate text-sm text-zinc-500 dark:text-zinc-400">
                  {byId.get(p.channel_id)?.name ?? ""} · {stepLine(p.current_step)}
                </p>
              </div>
              <Pill tone="red">Needs approval</Pill>
              <Link
                href={`/projects/${p.id}`}
                aria-label={`Open ${p.title}`}
                className="inline-flex min-h-11 items-center justify-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500"
              >
                Open
              </Link>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Auto video (A1): runs that are working, paused or waiting for the owner. Hidden when there are none. */
async function ActiveRuns() {
  const runs = await listRuns({ activeOnly: true, limit: 10 }).catch(() => null);
  if (!runs || runs.length === 0) return null;
  return (
    <section aria-labelledby="active-runs" className="mb-8">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="active-runs" className="font-heading text-xl">
          Videos from a prompt
        </h2>
        <Link href="/auto" className="inline-flex min-h-11 items-center text-sm text-indigo-600 hover:underline dark:text-indigo-400">
          See all
        </Link>
      </div>
      <RunList runs={runs} />
    </section>
  );
}

async function Projects({ params }: { params: Params }) {
  let channels: Channel[];
  let projects: ProjectCard[];
  let notes: Map<string, number>;
  const showArchived = params.archived === "1";
  try {
    channels = await homeChannels();
    const filterChannel = channels.find((c) => c.slug === params.channel) ?? null;
    projects = await homeProjects(filterChannel?.id ?? null, showArchived);
    notes = await unresolvedNoteCounts(projects.map((p) => p.id));
  } catch {
    return <RetryError reason="Could not load your videos. Check your internet and try again." />;
  }
  const now = new Date();
  const byId = new Map(channels.map((c) => [c.id, c]));
  const activeSlug = channels.some((c) => c.slug === params.channel) ? params.channel : undefined;

  return (
      <section aria-labelledby="your-projects">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="your-projects" className="font-heading text-xl">
            Your projects
          </h2>
          <Link
            href={homeHref({ channel: activeSlug, archived: showArchived ? undefined : "1" })}
            role="switch"
            aria-checked={showArchived}
            className="inline-flex min-h-11 items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400"
          >
            <span className={cn("relative h-6 w-10 rounded-full transition-colors", showArchived ? "bg-indigo-600" : "bg-zinc-300 dark:bg-zinc-700")}>
              <span className={cn("absolute top-1 h-4 w-4 rounded-full bg-white transition-all", showArchived ? "left-5" : "left-1")} />
            </span>
            Show archived
          </Link>
        </div>
        <div className="-mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1" aria-label="Filter by channel">
          <Chip href={homeHref({ archived: params.archived })} active={!activeSlug}>
            All
          </Chip>
          {channels.map((c) => (
            <Chip key={c.id} href={homeHref({ channel: c.slug, archived: params.archived })} active={activeSlug === c.slug}>
              {c.name}
            </Chip>
          ))}
        </div>
        {projects.length === 0 ? (
          <EmptyState
            text={
              showArchived
                ? "No archived videos."
                : activeSlug
                  ? "No videos for this channel yet. Start with one of the cards above."
                  : "No videos yet. Start with one of the cards above."
            }
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {projects.map((p) => (
              <ProjectCardView key={p.id} card={toCard(p, byId, now, notes)} now={now.toISOString()} />
            ))}
          </div>
        )}
      </section>
  );
}

export default async function HomePage({ searchParams }: { searchParams: Promise<Params> }) {
  const member = await requireMember();
  const params = await searchParams;
  const isOwner = member.role === "owner";

  // Phone: heading, Needs you, then the rest. Desktop: banner and start cards come before Needs you.
  return (
    <div className="flex flex-col">
      <div className="order-1">
        <PageHeader title="Home" line="Your videos and the quickest ways to start a new one." />
      </div>

      <div className="order-2 md:order-5">
        <Suspense fallback={null}>
          <NeedsYou isOwner={isOwner} />
        </Suspense>
        <Suspense fallback={null}>
          <ActiveRuns />
        </Suspense>
      </div>

      <Card className="order-3 mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <Sparkles className="mt-1 h-5 w-5 shrink-0 text-accent" aria-hidden />
          <div>
            <h2 className="font-heading text-xl">Make a video</h2>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">Paste a script, upload a voiceover, or research a topic.</p>
          </div>
        </div>
        <Link
          href="/projects/new"
          className="inline-flex min-h-11 items-center justify-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500"
        >
          New video
        </Link>
      </Card>
      {isOwner ? (
        <Link href="/auto/new" className="group order-3 mb-8 -mt-4 block">
          <Card className="flex flex-col gap-1 transition-colors group-hover:border-indigo-500 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-heading text-lg">New video from prompt</h2>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">Type one idea; the studio makes the whole video and stops at Ready to schedule.</p>
            </div>
          </Card>
        </Link>
      ) : null}

      <div className="order-4">
        <h2 className="mb-3 font-heading text-xl">Start creating</h2>
        <div className="mb-8 grid gap-4 sm:grid-cols-3">
          {START.map(({ href, title, line, icon: Icon }) => (
            <Link key={title} href={href} className="group">
              <Card className="h-full transition-colors group-hover:border-indigo-500">
                <Icon className="mb-3 h-6 w-6 text-indigo-600 dark:text-indigo-400" aria-hidden />
                <h3 className="font-heading text-lg">{title}</h3>
                <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{line}</p>
              </Card>
            </Link>
          ))}
        </div>
      </div>

      <div className="order-6">
        <Suspense key={`${params.channel ?? ""}-${params.archived ?? ""}`} fallback={<GridSkeleton />}>
          <Projects params={params} />
        </Suspense>
      </div>
    </div>
  );
}
