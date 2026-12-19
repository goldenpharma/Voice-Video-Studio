import type { Metadata } from "next";
import Link from "next/link";
import { Hourglass, ShieldCheck } from "lucide-react";
import { requireMember } from "@/lib/auth";
import { getChannelById } from "@/lib/channels";
import { getProject, listActivity, listProjectFiles, type ActivityRow, type ProjectFile } from "@/lib/projects";
import { getSteps } from "@/lib/steps";
import { displayStatus, stepInfo, type Step } from "@/lib/steps-core";
import { formatAgo, formatDateTime } from "@/lib/format";
import { Card, Tabs } from "@/components/ui";
import { RetryError } from "@/components/projects/RetryError";
import type { Channel } from "@/lib/channels-core";
import type { Project } from "@/lib/projects-core";
import { ProjectTopBar } from "./ProjectTopBar";
import { TaskList } from "./TaskList";
import { ScriptTab } from "./ScriptTab";
import { FilesCard } from "./FilesCard";
import { VoiceStudio } from "@/components/voice/VoiceStudio";
import { loadVoiceStudio } from "@/lib/voice-studio-data";
import { VoiceoverPanel } from "@/components/voiceover/VoiceoverPanel";
import { voiceoverView, type VoiceoverView } from "@/lib/voiceovers";
import { workerConnected } from "@/lib/worker-config";
import { keptStatus } from "@/lib/retention";
import { keptMessages } from "@/lib/retention-core";
import { TimingsPanel } from "@/components/voiceover/TimingsPanel";
import { FactCheckPanel } from "@/components/facts/FactCheckPanel";
import { factPanel, type FactPanel } from "@/lib/facts";
import { TranscriptPanel } from "@/components/voiceover/TranscriptPanel";
import { timingsView, transcriptView, type TimingsView, type TranscriptView } from "@/lib/timings";
import { fileStem } from "@/lib/transcript-core";
import { scheduleView, type ScheduleView } from "@/lib/uploads";
import { ScheduleArea } from "@/components/upload/ScheduleArea";
import { CaptionsCard } from "@/components/voiceover/CaptionsCard";
import { captionsView, type CaptionsView } from "@/lib/captions";
import { ScenesTab } from "@/components/scenes/ScenesTab";
import { scenesView, type ScenesView } from "@/lib/scenes";
import { PhotosTab } from "@/components/photos/PhotosTab";
import { photosView, type PhotosView } from "@/lib/assets";
import { recordingsView, type RecordingsView } from "@/lib/recordings";
import { BuildPanel } from "@/components/build/BuildPanel";
import { CheckPanel } from "@/components/build/CheckPanel";
import { buildView, checkView, type BuildView, type CheckView } from "@/lib/render";
import { UploadPack } from "@/components/upload/UploadPack";
import { packView, type PackView } from "@/lib/upload-pack";

export const dynamic = "force-dynamic";

const TABS = [
  { id: "overview", label: "Overview", phase: null },
  { id: "script", label: "Script", phase: null },
  { id: "voice", label: "Voice", phase: null },
  { id: "scenes", label: "Scenes", phase: null },
  { id: "photos", label: "Photos", phase: null },
  { id: "build", label: "Build", phase: null },
  { id: "check", label: "Check", phase: null },
  { id: "upload", label: "Upload", phase: null },
] as const;
type TabId = (typeof TABS)[number]["id"];

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  try {
    const p = await getProject(id);
    return { title: p?.title ?? "Video" };
  } catch {
    return { title: "Video" };
  }
}

function NotHere() {
  return (
    <Card className="mx-auto mt-10 flex max-w-md flex-col items-center gap-3 text-center">
      <p className="font-medium">That video is not here.</p>
      <Link href="/" className="inline-flex min-h-11 items-center justify-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500">
        Go Home
      </Link>
    </Card>
  );
}

function WhatsNext({ projectId, steps, current, isOwner, status }: { projectId: string; steps: Step[]; current: number; isOwner: boolean; status: string }) {
  const failed = steps.find((s) => s.state === "failed");
  const waiting = steps.find((s) => s.state === "needs_owner");
  const info = stepInfo(failed?.step_no ?? waiting?.step_no ?? current);
  let line: string;
  let button: { href: string; label: string } = { href: `#step-${info.no}`, label: "Show step" };
  if (status === "done") {
    line = "This video is finished. Nice work.";
    button = { href: "/", label: "Go Home" };
  } else if (failed) {
    line = (failed.fail_count ?? 0) >= 2 ? `${info.name} failed twice. Read what failed and what to try instead.` : `${info.name} did not pass. Read what failed and what to try instead.`;
  } else if (waiting) {
    line = isOwner ? `${info.name} is waiting for your approval.` : `${info.name} is waiting for the owner.`;
    button = { href: `#step-${info.no}`, label: isOwner ? "Review and approve" : "Show step" };
  } else {
    line = `Next: ${info.name}.`;
    if (info.tab !== "overview") button = { href: `/projects/${projectId}?tab=${info.tab}`, label: info.button };
  }
  return (
    <Card>
      <h2 className="font-heading text-xl">What&apos;s next</h2>
      <p className="mt-2 text-sm">{line}</p>
      <Link
        href={button.href}
        className="mt-3 inline-flex min-h-11 items-center justify-center rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500"
      >
        {button.label}
      </Link>
    </Card>
  );
}

function ActivityCard({ rows, now }: { rows: ActivityRow[]; now: Date }) {
  return (
    <Card>
      <h2 className="font-heading text-xl">Activity</h2>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">Nothing yet. Every change to this video is listed here.</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {rows.map((a) => (
            <li key={a.id} className="text-sm">
              <p className="break-words">{a.text}</p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">{formatAgo(a.created_at, now)}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function TabComingLater({ label, phase }: { label: string; phase: number }) {
  return (
    <Card className="flex flex-col items-start gap-3">
      <Hourglass className="h-6 w-6 text-amber-500" aria-hidden />
      <h2 className="font-heading text-xl">{label} arrives in a later phase</h2>
      <p className="text-sm text-zinc-500 dark:text-zinc-400">Coming in Phase {phase}. Until then, use the task list on Overview to mark this step done or skip it.</p>
    </Card>
  );
}

/** Script tab, under the editor: sentence timings with chapters, and the clean transcript for subtitles (Phase 5). */
async function ScriptPanels({ projectId, title, archived, isOwner }: { projectId: string; title: string; archived: boolean; isOwner: boolean }) {
  let timings: TimingsView | null;
  let transcript: TranscriptView | null;
  let facts: FactPanel | null;
  let workerOn = false;
  try {
    [timings, transcript, facts, workerOn] = await Promise.all([timingsView(projectId), transcriptView(projectId), factPanel(projectId).catch(() => null), workerConnected()]);
  } catch {
    return <RetryError reason="Could not load the timings." fix="Reload the page." />;
  }
  return (
    <>
      {facts ? <FactCheckPanel projectId={projectId} data={facts} workerOn={workerOn} isOwner={isOwner} readOnly={archived} /> : <RetryError reason="Could not load the facts." fix="Reload the page." />}
      <TimingsPanel projectId={projectId} data={timings} readOnly={archived} />
      <TranscriptPanel projectId={projectId} fileStem={fileStem(title)} data={transcript} readOnly={archived} />
    </>
  );
}

/** Build tab: the video builder (Phase 9: readiness, sound + music, sample = STOP 2, full video) and Captions (Phase 5). */
async function BuildTab({ projectId, title, isOwner, archived }: { projectId: string; title: string; isOwner: boolean; archived: boolean }) {
  let captions: CaptionsView | null;
  let build: BuildView | null;
  let workerOn = false;
  try {
    [captions, build, workerOn] = await Promise.all([captionsView(projectId), buildView(projectId), workerConnected()]);
  } catch {
    return <RetryError reason="Could not load the build." fix="Reload the page." />;
  }
  return (
    <div className="space-y-4">
      {build ? <BuildPanel projectId={projectId} data={build} workerOn={workerOn} isOwner={isOwner} readOnly={archived} /> : <RetryError reason="Could not load the build." fix="Reload the page." />}
      {captions ? <CaptionsCard projectId={projectId} fileStem={fileStem(title)} data={captions} workerOn={workerOn} isOwner={isOwner} readOnly={archived} /> : null}
    </div>
  );
}

/** Check tab: the quality check of the full video (Phase 9, step 7). */
async function CheckTabServer({ projectId, isOwner, archived }: { projectId: string; isOwner: boolean; archived: boolean }) {
  let view: CheckView | null;
  let workerOn = false;
  try {
    [view, workerOn] = await Promise.all([checkView(projectId), workerConnected()]);
  } catch {
    return <RetryError reason="Could not load the quality check." fix="Reload the page." />;
  }
  if (!view) return <RetryError reason="Could not load the quality check." fix="Reload the page." />;
  return <CheckPanel projectId={projectId} data={view} isOwner={isOwner} workerOn={workerOn} readOnly={archived} />;
}

/** Upload tab: the upload pack — thumbnails, titles, description, tags, pinned comment (Phase 15, steps 8–10). */
async function UploadTabServer({ projectId, title, isOwner, archived, meName }: { projectId: string; title: string; isOwner: boolean; archived: boolean; meName: string }) {
  let view: PackView | null;
  try {
    view = await packView(projectId);
  } catch {
    return <RetryError reason="Could not load the upload pack." fix="Reload the page." />;
  }
  if (!view) return <RetryError reason="Could not load the upload pack." fix="Reload the page." />;
  let schedule: ScheduleView | null = null;
  try {
    schedule = await scheduleView(projectId);
  } catch {
    schedule = null;
  }
  return (
    <div className="space-y-4">
      <UploadPack data={view} isOwner={isOwner} readOnly={archived} fileStem={fileStem(title)} />
      {schedule ? <ScheduleArea data={schedule} isOwner={isOwner} readOnly={archived} meName={meName} /> : <RetryError reason="Could not load the schedule." fix="Reload the page." />}
    </div>
  );
}

/** Scenes tab: the scene plan with Claude and STOP 1 (Phase 7). */
async function ScenesTabServer({ projectId, isOwner, archived }: { projectId: string; isOwner: boolean; archived: boolean }) {
  let view: ScenesView | null;
  let workerOn = false;
  try {
    [view, workerOn] = await Promise.all([scenesView(projectId), workerConnected()]);
  } catch {
    return <RetryError reason="Could not load the scenes." fix="Reload the page." />;
  }
  if (!view) return <RetryError reason="Could not load the scenes." fix="Reload the page." />;
  return <ScenesTab projectId={projectId} data={view} isOwner={isOwner} workerOn={workerOn} readOnly={archived} />;
}

/** Photos tab: real photos and recordings for every scene that needs one, with the quality gate (Phase 8). */
async function PhotosTabServer({ projectId, isOwner, archived, scene }: { projectId: string; isOwner: boolean; archived: boolean; scene?: string }) {
  let view: PhotosView | null;
  let recordings: RecordingsView | null = null;
  let workerOn = false;
  try {
    [view, workerOn, recordings] = await Promise.all([photosView(projectId), workerConnected(), recordingsView(projectId)]);
  } catch {
    return <RetryError reason="Could not load the photos." fix="Reload the page." />;
  }
  if (!view) return <RetryError reason="Could not load the photos." fix="Reload the page." />;
  return <PhotosTab projectId={projectId} data={view} isOwner={isOwner} workerOn={workerOn} readOnly={archived} recordings={recordings} initialScene={scene} />;
}

/** The project's Voice tab: the voiceover and its check (Phase 5), and Voice Studio tied to this video (Phase 4). */
async function VoiceTab({
  member,
  project,
  channel,
  archived,
  make,
}: {
  member: Awaited<ReturnType<typeof requireMember>>;
  project: Project;
  channel: Channel | null;
  archived: boolean;
  make: boolean;
}) {
  if (archived) {
    return (
      <Card>
        <p className="text-sm">This video is archived. Restore it to make a voiceover.</p>
      </Card>
    );
  }
  let view: VoiceoverView | null;
  let workerOn = false;
  let kept: string[] = [];
  try {
    [view, workerOn] = await Promise.all([voiceoverView(project.id), workerConnected()]);
    // The message is a help, not the page: if it cannot be read the tab still opens.
    kept = keptMessages(await keptStatus(project.id).catch(() => ({ voiceoverKept: false, videoKept: false })));
  } catch {
    return <RetryError reason="Could not load the voiceover." fix="Reload the page." />;
  }
  let studio: Awaited<ReturnType<typeof loadVoiceStudio>> | null = null;
  if (make || !view) {
    try {
      studio = await loadVoiceStudio(member, { project });
    } catch {
      studio = null;
    }
  }
  const showStudio = Boolean(studio && (make || studio.history.length > 0));
  return (
    <div className="space-y-4">
      {kept.length ? (
        <div role="status" data-testid="files-kept" className="flex items-start gap-3 rounded-xl border border-green-600/30 bg-green-50 p-4 text-sm dark:border-green-500/30 dark:bg-green-950/40">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-green-600 dark:text-green-400" aria-hidden />
          <div className="space-y-1">
            {kept.map((m) => (
              <p key={m}>{m}</p>
            ))}
          </div>
        </div>
      ) : null}
      <VoiceoverPanel
        projectId={project.id}
        isOwner={member.role === "owner"}
        workerOn={workerOn}
        canMakeLine={(channel?.language ?? "en-US") === "en-US"}
        view={view}
        studioOpen={showStudio}
      />
      {showStudio && studio ? (
        <section id="voice-studio" aria-label="Voice Studio" className="scroll-mt-4">
          <VoiceStudio {...studio} />
        </section>
      ) : null}
    </div>
  );
}

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; make?: string; scene?: string }> }) {
  const member = await requireMember();
  const { id } = await params;
  const { tab: rawTab, make, scene: sceneParam } = await searchParams;
  const tab: TabId = TABS.some((t) => t.id === rawTab) ? (rawTab as TabId) : "overview";

  let project: Project | null;
  let channel: Channel | null = null;
  let steps: Step[] = [];
  let activity: ActivityRow[] = [];
  let files: ProjectFile[] = [];
  try {
    project = await getProject(id);
    if (project) {
      [channel, steps, activity, files] = await Promise.all([
        getChannelById(project.channel_id),
        getSteps(project.id),
        listActivity(project.id),
        listProjectFiles(project.id),
      ]);
    }
  } catch {
    return <RetryError reason="Could not load this video. Check your internet and try again." />;
  }
  if (!project) return <NotHere />;

  const now = new Date();
  const isOwner = member.role === "owner";
  const status = displayStatus(project.status, project.planned_publish_at, now);
  const archived = Boolean(project.archived_at);
  const publishText = project.planned_publish_at ? `Publish ${formatDateTime(project.planned_publish_at)}` : "No publish time yet";
  const tabInfo = TABS.find((t) => t.id === tab)!;

  return (
    <div>
      <ProjectTopBar
        project={{ id: project.id, title: project.title, archived }}
        channel={{ slug: channel?.slug ?? "", name: channel?.name ?? "Unknown channel" }}
        status={status}
        publishText={publishText}
      />
      <div className="mb-4">
        <Tabs label="Video sections" active={tab} items={TABS.map((t) => ({ id: t.id, label: t.label, href: `/projects/${project.id}?tab=${t.id}` }))} />
      </div>

      {/* No <Suspense> skeleton around the tabs: their panels run an action and then router.refresh(), and with a
          Suspense boundary here the refreshed data sometimes did not show (about 1 in 45 runs under load). */}
      {tab === "overview" ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <TaskList projectId={project.id} steps={steps} current={project.current_step} isOwner={isOwner} archived={archived} />
          <div className="space-y-4">
            <WhatsNext projectId={project.id} steps={steps} current={project.current_step} isOwner={isOwner} status={status} />
            <FilesCard files={files} now={now.toISOString()} />
            <ActivityCard rows={activity} now={now} />
          </div>
        </div>
      ) : tab === "script" ? (
        <div className="space-y-4">
          <ScriptTab
            projectId={project.id}
            initial={project.script_text}
            version={project.script_version}
            wpm={channel?.words_per_minute ?? 179}
            minSeconds={channel?.min_length_seconds ?? 0}
            archived={archived}
          />
          <ScriptPanels projectId={project.id} title={project.title} archived={archived} isOwner={isOwner} />
        </div>
      ) : tab === "build" ? (
        <BuildTab projectId={project.id} title={project.title} isOwner={isOwner} archived={archived} />
      ) : tab === "scenes" ? (
        <ScenesTabServer projectId={project.id} isOwner={isOwner} archived={archived} />
      ) : tab === "photos" ? (
        <PhotosTabServer projectId={project.id} isOwner={isOwner} archived={archived} scene={typeof sceneParam === "string" ? sceneParam.slice(0, 40) : undefined} />
      ) : tab === "check" ? (
        <CheckTabServer projectId={project.id} isOwner={isOwner} archived={archived} />
      ) : tab === "upload" ? (
        <UploadTabServer projectId={project.id} title={project.title} isOwner={isOwner} archived={archived} meName={member.display_name || member.email} />
      ) : tab === "voice" ? (
        <VoiceTab member={member} project={project} channel={channel} archived={archived} make={make === "1"} />
      ) : (
        <TabComingLater label={tabInfo.label} phase={tabInfo.phase ?? 0} />
      )}
    </div>
  );
}
